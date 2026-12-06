//! End-to-end checks for the Landlock launcher.
//!
//! These run the real binary against a real ruleset, because the whole point
//! is kernel-enforced behaviour: a mock would only test the argument parser.

#![cfg(target_os = "linux")]

use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn launcher() -> &'static str {
    env!("CARGO_BIN_EXE_ragtag-sandbox")
}

/// A throwaway directory tree: `root/` (the workspace), `outside/` (must be
/// unreachable) and `tmp/` (the private temporary directory).
struct Scratch {
    base: PathBuf,
}

impl Scratch {
    fn new() -> Self {
        let unique = format!(
            "{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let base = std::env::temp_dir().join(format!("ragtag-sandbox-test-{unique}"));
        fs::create_dir_all(base.join("root")).unwrap();
        fs::create_dir_all(base.join("outside")).unwrap();
        fs::create_dir_all(base.join("tmp")).unwrap();
        Scratch { base }
    }

    fn root(&self) -> PathBuf {
        self.base.join("root")
    }

    fn outside(&self) -> PathBuf {
        self.base.join("outside")
    }

    fn tmp(&self) -> PathBuf {
        self.base.join("tmp")
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

fn run(scratch: &Scratch, flags: &[&str], program: &str, args: &[&str]) -> Output {
    let mut command = Command::new(launcher());
    command
        // Keep kernel/bashing error strings in English so assertions are
        // locale-independent.
        .env("LC_ALL", "C")
        .arg("run")
        .arg("--root")
        .arg(scratch.root())
        .arg("--cwd")
        .arg(scratch.root())
        .arg("--tmp")
        .arg(scratch.tmp());
    command.args(flags);
    command.arg("--").arg(program).args(args);
    command.output().expect("launcher should start")
}

fn debug(output: &Output) -> String {
    format!(
        "status={:?}\nstdout={}\nstderr={}",
        output.status,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

#[test]
fn check_reports_landlock_abi() {
    let output = Command::new(launcher())
        .env("LC_ALL", "C")
        .arg("check")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", debug(&output));
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(stdout.contains("landlock abi"), "{stdout}");
}

#[test]
fn files_inside_the_workspace_are_writable() {
    let scratch = Scratch::new();
    let output = run(
        &scratch,
        &[],
        "bash",
        &["-c", "echo hello > inside.txt && cat inside.txt"],
    );

    assert!(output.status.success(), "{}", debug(&output));
    assert_eq!(
        fs::read_to_string(scratch.root().join("inside.txt")).unwrap(),
        "hello\n"
    );
}

#[test]
fn writes_outside_the_workspace_are_rejected() {
    let scratch = Scratch::new();
    let target = scratch.outside().join("escaped.txt");
    let script = format!("echo pwned > {}", target.display());

    let output = run(&scratch, &[], "bash", &["-c", &script]);

    assert!(!output.status.success(), "{}", debug(&output));
    assert!(!target.exists(), "sandboxed write escaped to {target:?}");
}

#[test]
fn reads_outside_the_workspace_are_rejected() {
    let scratch = Scratch::new();
    let secret = scratch.outside().join("secret.txt");
    fs::write(&secret, "top secret").unwrap();

    let output = run(&scratch, &[], "cat", &[secret.to_str().unwrap()]);

    assert!(!output.status.success(), "{}", debug(&output));
    assert!(
        !String::from_utf8_lossy(&output.stdout).contains("top secret"),
        "secret leaked: {}",
        debug(&output)
    );
}

#[test]
fn system_files_remain_readable() {
    let scratch = Scratch::new();
    let output = run(&scratch, &[], "cat", &["/etc/os-release"]);

    assert!(output.status.success(), "{}", debug(&output));
    assert!(!output.stdout.is_empty());
}

#[test]
fn private_tmp_is_writable_but_the_shared_tmp_is_not() {
    let scratch = Scratch::new();
    let private = scratch.tmp().join("ok.txt");
    let script = format!("echo private > {} && echo shared > /tmp/ragtag-shared-probe", private.display());

    let output = run(&scratch, &[], "bash", &["-c", &script]);

    assert!(private.exists(), "{}", debug(&output));
    assert!(!output.status.success(), "shared /tmp must stay denied");
    assert!(!Path::new("/tmp/ragtag-shared-probe").exists());
}

#[test]
fn executing_a_binary_outside_the_workspace_is_rejected() {
    let scratch = Scratch::new();
    let program = scratch.outside().join("prog");
    fs::copy("/bin/true", &program).unwrap();
    make_executable(&program);

    let output = run(&scratch, &[], program.to_str().unwrap(), &[]);

    assert!(!output.status.success(), "{}", debug(&output));
}

#[test]
fn network_is_denied_by_default() {
    // A listener proves the denial is Landlock's EACCES, not a refused port.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let scratch = Scratch::new();
    let script = format!("exec 3<>/dev/tcp/127.0.0.1/{port}");

    let output = run(&scratch, &[], "bash", &["-c", &script]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(!output.status.success(), "{}", debug(&output));
    assert!(
        stderr.contains("Permission denied") || stderr.contains("Operation not permitted"),
        "expected a sandbox denial, got: {stderr}"
    );
}

#[test]
fn network_is_allowed_with_the_flag() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let scratch = Scratch::new();
    let script = format!("exec 3<>/dev/tcp/127.0.0.1/{port}");

    let output = run(&scratch, &["--network"], "bash", &["-c", &script]);

    assert!(output.status.success(), "{}", debug(&output));
}

#[test]
fn misuse_exits_with_the_usage_code() {
    let output = Command::new(launcher())
        .args(["run", "--root", "/"])
        .output()
        .unwrap();

    assert_eq!(output.status.code(), Some(126), "{}", debug(&output));
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let mut permissions = fs::metadata(path).unwrap().permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(path, permissions).unwrap();
}
