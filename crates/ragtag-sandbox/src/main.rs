//! `ragtag-sandbox` — OS-level confinement for Ragtag's `run_command` tool.
//!
//! Ragtag's JavaScript `commandGuard` already refuses shell syntax and obvious
//! escapes, but it cannot stop the program it starts from reading `~/.ssh` or
//! writing outside the project. This launcher closes that hole: it applies a
//! Linux Landlock ruleset to itself, then `execvp`s the target command, so the
//! confinement is inherited by the whole process tree.
//!
//! Contract with the Node side:
//!
//! * `ragtag-sandbox check`          → exit 0 when Landlock works, 125 otherwise.
//! * `ragtag-sandbox run <flags> -- <program> [args…]`
//!   → applies the policy and execs the program; the program's exit status
//!     passes through unchanged.
//! * exit 125 means "could not enforce"; the caller must not pretend the
//!   command was confined.
//! * exit 126 means the launcher was used wrong (bad flags, exec failure).

#[cfg(not(unix))]
compile_error!("ragtag-sandbox only builds for Unix targets (Linux Landlock, macOS Seatbelt)");

use std::ffi::CString;
use std::path::PathBuf;
use std::process::exit;

/// Sandboxing is impossible here; the caller falls back to the JS-only guard.
const EXIT_UNAVAILABLE: i32 = 125;
/// The launcher itself was misused.
const EXIT_USAGE: i32 = 126;

struct Policy {
    root: PathBuf,
    cwd: Option<PathBuf>,
    read: Vec<PathBuf>,
    write: Vec<PathBuf>,
    tmp: Option<PathBuf>,
    network: bool,
    /// argv[0] is the program to execute.
    argv: Vec<CString>,
}

fn main() {
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    let first = args.first().and_then(|arg| arg.to_str()).unwrap_or("");

    match first {
        "check" => return check(),
        "--version" | "-V" => {
            println!("ragtag-sandbox {}", env!("CARGO_PKG_VERSION"));
            return;
        }
        "--help" | "-h" | "help" => {
            print_usage();
            return;
        }
        "run" => {}
        "" => {
            print_usage();
            exit(EXIT_USAGE);
        }
        other => {
            eprintln!("ragtag-sandbox: unknown subcommand `{other}`");
            print_usage();
            exit(EXIT_USAGE);
        }
    }

    let policy = match parse_policy(&args[1..]) {
        Ok(policy) => policy,
        Err(message) => {
            eprintln!("ragtag-sandbox: {message}");
            exit(EXIT_USAGE);
        }
    };

    #[cfg(target_os = "linux")]
    if let Err(message) = linux::confine(&policy) {
        eprintln!("ragtag-sandbox: {message}");
        exit(EXIT_UNAVAILABLE);
    }

    #[cfg(not(target_os = "linux"))]
    {
        eprintln!("ragtag-sandbox: this build only enforces on Linux (Landlock)");
        exit(EXIT_UNAVAILABLE);
    }

    exec(policy);
}

fn check() {
    #[cfg(target_os = "linux")]
    match linux::abi_version() {
        Ok(abi) => {
            println!("landlock abi {abi}");
            return;
        }
        Err(message) => {
            eprintln!("ragtag-sandbox: {message}");
            exit(EXIT_UNAVAILABLE);
        }
    }

    #[cfg(not(target_os = "linux"))]
    {
        eprintln!("ragtag-sandbox: this build only enforces on Linux (Landlock)");
        exit(EXIT_UNAVAILABLE);
    }
}

fn exec(policy: Policy) -> ! {
    if let Some(cwd) = &policy.cwd {
        if let Err(error) = std::env::set_current_dir(cwd) {
            eprintln!("ragtag-sandbox: cannot enter {}: {error}", cwd.display());
            exit(EXIT_USAGE);
        }
    }

    let mut pointers: Vec<*const std::os::raw::c_char> =
        policy.argv.iter().map(|arg| arg.as_ptr()).collect();
    pointers.push(std::ptr::null());

    // Only reached while the process still exists, so exec failed.
    unsafe {
        sys::execvp(policy.argv[0].as_ptr(), pointers.as_ptr());
    }

    let error = std::io::Error::last_os_error();
    eprintln!(
        "ragtag-sandbox: cannot execute {}: {error}",
        policy.argv[0].to_string_lossy()
    );
    exit(EXIT_USAGE);
}

fn parse_policy(args: &[std::ffi::OsString]) -> Result<Policy, String> {
    let mut root: Option<PathBuf> = None;
    let mut cwd: Option<PathBuf> = None;
    let mut read = Vec::new();
    let mut write = Vec::new();
    let mut tmp: Option<PathBuf> = None;
    let mut network = false;
    let mut index = 0;
    let mut argv: Vec<CString> = Vec::new();

    while index < args.len() {
        let flag = args[index]
            .to_str()
            .ok_or_else(|| format!("argument {:?} is not valid UTF-8", args[index]))?;

        if flag == "--" {
            index += 1;
            break;
        }

        match flag {
            "--root" => root = Some(take_value(args, &mut index, "--root")?),
            "--cwd" => cwd = Some(take_value(args, &mut index, "--cwd")?),
            "--read" => read.push(take_value(args, &mut index, "--read")?),
            "--rw" => write.push(take_value(args, &mut index, "--rw")?),
            "--tmp" => tmp = Some(take_value(args, &mut index, "--tmp")?),
            "--network" => network = true,
            other => return Err(format!("unknown flag `{other}`")),
        }

        index += 1;
    }

    for arg in &args[index..] {
        argv.push(cstring(arg)?);
    }

    if argv.is_empty() {
        return Err("missing `-- <program> [args…]`".into());
    }

    let root = root.ok_or_else(|| "--root is required".to_string())?;
    if !root.is_dir() {
        return Err(format!("--root is not a directory: {}", root.display()));
    }

    Ok(Policy {
        root,
        cwd,
        read,
        write,
        tmp,
        network,
        argv,
    })
}

fn take_value(
    args: &[std::ffi::OsString],
    index: &mut usize,
    name: &str,
) -> Result<PathBuf, String> {
    *index += 1;
    let next = args
        .get(*index)
        .ok_or_else(|| format!("{name} needs a value"))?;
    Ok(PathBuf::from(next))
}

fn cstring(value: &std::ffi::OsStr) -> Result<CString, String> {
    use std::os::unix::ffi::OsStrExt;
    CString::new(value.as_bytes()).map_err(|_| format!("argument {value:?} contains a NUL byte"))
}

fn print_usage() {
    eprintln!(
        "usage: ragtag-sandbox run --root DIR [options] -- PROGRAM [ARGS...]

Confine PROGRAM (and everything it spawns) to DIR using Linux Landlock.

options:
  --root DIR     workspace root; readable, writable and executable
  --cwd DIR      working directory before exec (default: inherited)
  --read PATH    extra read-only path (repeatable)
  --rw PATH      extra read-write path (repeatable)
  --tmp DIR      private temporary directory (read-write)
  --network      allow outbound TCP (denied by default)
  --             end of flags

exit codes: the program's own status, 125 = cannot enforce,
126 = launcher misuse."
    );
}

#[cfg(target_os = "linux")]
mod linux {
    use super::Policy;
    use crate::sys;
    use std::ffi::CString;
    use std::io;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    // Landlock syscalls share one number on every architecture.
    const SYS_CREATE_RULESET: std::os::raw::c_long = 444;
    const SYS_ADD_RULE: std::os::raw::c_long = 445;
    const SYS_RESTRICT_SELF: std::os::raw::c_long = 446;

    const CREATE_RULESET_VERSION: std::os::raw::c_uint = 1;
    const RULE_PATH_BENEATH: std::os::raw::c_uint = 1;

    // `landlock_access_fs` bits.
    const EXECUTE: u64 = 1 << 0;
    const WRITE_FILE: u64 = 1 << 1;
    const READ_FILE: u64 = 1 << 2;
    const READ_DIR: u64 = 1 << 3;
    const REMOVE_DIR: u64 = 1 << 4;
    const REMOVE_FILE: u64 = 1 << 5;
    const MAKE_CHAR: u64 = 1 << 6;
    const MAKE_DIR: u64 = 1 << 7;
    const MAKE_REG: u64 = 1 << 8;
    const MAKE_SOCK: u64 = 1 << 9;
    const MAKE_FIFO: u64 = 1 << 10;
    const MAKE_BLOCK: u64 = 1 << 11;
    const MAKE_SYM: u64 = 1 << 12;
    const REFER: u64 = 1 << 13;
    const TRUNCATE: u64 = 1 << 14;

    // `landlock_access_net` bits (ABI 4+).
    const BIND_TCP: u64 = 1 << 0;
    const CONNECT_TCP: u64 = 1 << 1;

    /// Rights that make sense on a non-directory inode. Requesting a directory
    /// right (READ_DIR, MAKE_*) for a file makes the kernel reject the rule.
    const FILE_RIGHTS: u64 = EXECUTE | WRITE_FILE | READ_FILE | TRUNCATE;

    /// Reading and running, but never writing.
    const READ_ONLY_DIR: u64 = EXECUTE | READ_FILE | READ_DIR;

    #[repr(C)]
    struct RulesetAttr {
        handled_access_fs: u64,
        // Only passed to the kernel on ABI 4+, where the struct is 16 bytes.
        handled_access_net: u64,
    }

    #[repr(C, packed)]
    struct PathBeneathAttr {
        allowed_access: u64,
        parent_fd: i32,
    }

    pub fn abi_version() -> Result<i32, String> {
        let result = unsafe {
            sys::syscall(
                SYS_CREATE_RULESET,
                std::ptr::null::<RulesetAttr>(),
                0usize,
                CREATE_RULESET_VERSION as std::os::raw::c_long,
            )
        };

        if result < 0 {
            return Err(format!(
                "Landlock is unavailable: {}",
                io::Error::last_os_error()
            ));
        }

        Ok(result as i32)
    }

    /// Filesystem rights handled by this Landlock ABI. Handling a right means
    /// "deny it unless a rule grants it", so the mask grows with the ABI.
    fn handled_fs(abi: i32) -> u64 {
        let mut mask = EXECUTE
            | WRITE_FILE
            | READ_FILE
            | READ_DIR
            | REMOVE_DIR
            | REMOVE_FILE
            | MAKE_CHAR
            | MAKE_DIR
            | MAKE_REG
            | MAKE_SOCK
            | MAKE_FIFO
            | MAKE_BLOCK
            | MAKE_SYM;

        if abi >= 2 {
            // REFER: renaming or linking across directories.
            mask |= REFER;
        }
        if abi >= 3 {
            // TRUNCATE: allows O_TRUNC without write access otherwise.
            mask |= TRUNCATE;
        }

        mask
    }

    pub fn confine(policy: &Policy) -> Result<(), String> {
        let abi = abi_version()?;
        let fs_mask = handled_fs(abi);

        // Landlock network rules can only allow specific ports, never "all".
        // So the only way to permit network is to leave the right unhandled.
        let net_mask = if abi >= 4 && !policy.network {
            BIND_TCP | CONNECT_TCP
        } else {
            0
        };

        let attr = RulesetAttr {
            handled_access_fs: fs_mask,
            handled_access_net: net_mask,
        };
        let attr_size = if abi >= 4 {
            std::mem::size_of::<RulesetAttr>()
        } else {
            std::mem::size_of::<u64>()
        };

        let ruleset = unsafe {
            sys::syscall(
                SYS_CREATE_RULESET,
                &attr as *const RulesetAttr as *const std::os::raw::c_void,
                attr_size,
                0 as std::os::raw::c_long,
            )
        };

        if ruleset < 0 {
            return Err(format!(
                "cannot create Landlock ruleset: {}",
                io::Error::last_os_error()
            ));
        }

        let ruleset = ruleset as i32;

        let result = (|| {
            // The workspace is the only place that can be modified freely.
            add_path_rule(ruleset, &policy.root, fs_mask, true)
                .map_err(|error| format!("workspace rule: {error}"))?;

            for path in &policy.write {
                add_path_rule(ruleset, path, fs_mask, true)
                    .map_err(|error| format!("--rw {}: {error}", path.display()))?;
            }

            if let Some(tmp) = &policy.tmp {
                add_path_rule(ruleset, tmp, fs_mask, true)
                    .map_err(|error| format!("--tmp {}: {error}", tmp.display()))?;
            }

            // System locations every program needs to start: the dynamic
            // loader, shared libraries, the interpreter, certificates.
            for path in SYSTEM_READ_PATHS {
                // Missing paths are normal (`/lib32`), and a failed rule only
                // leaves that path denied — the safe direction.
                let _ = add_path_rule(ruleset, Path::new(path), READ_ONLY_DIR, false);
            }

            // /proc/self resolves to this process, and exec keeps the pid, so
            // this rule covers the child while the parent's
            // /proc/<ppid>/environ (which holds the API keys) stays denied.
            for path in PROC_PATHS {
                let _ = add_path_rule(ruleset, Path::new(path), READ_ONLY_DIR, false);
            }

            for path in &policy.read {
                add_path_rule(ruleset, path, READ_ONLY_DIR, true)
                    .map_err(|error| format!("--read {}: {error}", path.display()))?;
            }

            // Character devices are handed out one by one; /dev as a whole
            // would let a program talk to anything.
            for path in DEVICE_PATHS {
                let _ = add_path_rule(
                    ruleset,
                    Path::new(path),
                    READ_FILE | WRITE_FILE | TRUNCATE,
                    false,
                );
            }

            // Landlock only accepts a ruleset if privileges cannot be regained.
            let no_new_privs = unsafe { sys::prctl(sys::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) };
            if no_new_privs != 0 {
                return Err(format!(
                    "cannot set no_new_privs: {}",
                    io::Error::last_os_error()
                ));
            }

            let restricted = unsafe { sys::syscall(SYS_RESTRICT_SELF, ruleset as std::os::raw::c_long, 0 as std::os::raw::c_long) };
            if restricted != 0 {
                return Err(format!(
                    "cannot restrict self: {}",
                    io::Error::last_os_error()
                ));
            }

            Ok(())
        })();

        unsafe {
            sys::close(ruleset);
        }

        result
    }

    /// Paths every program needs at startup. Read-only.
    const SYSTEM_READ_PATHS: &[&str] = &[
        "/usr",
        "/bin",
        "/sbin",
        "/lib",
        "/lib32",
        "/lib64",
        "/libx32",
        "/etc",
        "/opt",
        "/nix",
        "/run/current-system",
        "/snap",
    ];

    /// Just enough of /proc to start a runtime, minus other processes' memory.
    const PROC_PATHS: &[&str] = &[
        "/proc/self",
        "/proc/thread-self",
        "/proc/meminfo",
        "/proc/cpuinfo",
        "/proc/stat",
        "/proc/uptime",
        "/proc/version",
        "/proc/loadavg",
    ];

    const DEVICE_PATHS: &[&str] = &[
        "/dev/null",
        "/dev/zero",
        "/dev/full",
        "/dev/random",
        "/dev/urandom",
        "/dev/tty",
    ];

    /// Add one `LANDLOCK_RULE_PATH_BENEATH` rule.
    ///
    /// `required` separates "the workspace must work" (fail the launch) from
    /// "this path would be nice to have" (skip it; it just stays denied).
    fn add_path_rule(ruleset: i32, path: &Path, access: u64, required: bool) -> Result<(), String> {
        let metadata = match std::fs::metadata(path) {
            Ok(metadata) => metadata,
            Err(error) if !required && error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.to_string()),
        };

        let allowed = if metadata.is_dir() {
            access
        } else {
            access & FILE_RIGHTS
        };
        if allowed == 0 {
            return Ok(());
        }

        let cpath = CString::new(path.as_os_str().as_bytes())
            .map_err(|_| "path contains a NUL byte".to_string())?;
        let fd = unsafe { sys::open(cpath.as_ptr(), sys::O_PATH | sys::O_CLOEXEC) };
        if fd < 0 {
            return Err(io::Error::last_os_error().to_string());
        }

        let attr = PathBeneathAttr {
            allowed_access: allowed,
            parent_fd: fd,
        };
        let result = unsafe {
            sys::syscall(
                SYS_ADD_RULE,
                ruleset as std::os::raw::c_long,
                RULE_PATH_BENEATH as std::os::raw::c_long,
                &attr as *const PathBeneathAttr as *const std::os::raw::c_void,
                0 as std::os::raw::c_long,
            )
        };
        let error = io::Error::last_os_error();
        unsafe {
            sys::close(fd);
        }

        if result < 0 {
            return Err(error.to_string());
        }

        Ok(())
    }
}

/// Minimal libc surface. Declared here instead of depending on the `libc`
/// crate so the sandbox builds offline from a bare toolchain — a security
/// boundary should not need the network to compile.
mod sys {
    use std::os::raw::{c_char, c_int, c_long};

    // Values from asm-generic/fcntl.h. The same on x86_64, aarch64, arm and
    // riscv64; exotic ports (alpha, sparc) are not supported.
    pub const O_PATH: c_int = 0o10000000;
    pub const O_CLOEXEC: c_int = 0o2000000;

    // From linux/prctl.h.
    pub const PR_SET_NO_NEW_PRIVS: c_int = 38;

    extern "C" {
        pub fn syscall(number: c_long, ...) -> c_long;
        pub fn open(path: *const c_char, flags: c_int, ...) -> c_int;
        pub fn close(fd: c_int) -> c_int;
        pub fn prctl(option: c_int, ...) -> c_int;
        pub fn execvp(file: *const c_char, argv: *const *const c_char) -> c_int;
    }
}
