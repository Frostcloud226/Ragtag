import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import {
  CommandRejected,
  approvedCommandPlan,
  planCommand,
  sanitizedEnv,
  tokenizeCommand,
} from '../ai/commandGuard.js';
import type {
  CommandPlan,
  ConfinedCommandPlan,
  PlanCommandOptions,
} from '../ai/commandGuard.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function isConfined(plan: CommandPlan): plan is ConfinedCommandPlan {
  return plan.shell === false;
}

function rejects(
  t: TestContext,
  command: string,
  pattern: RegExp,
  options: Partial<PlanCommandOptions> = {},
) {
  const root = options.root ?? fixture(t);
  assert.throws(
    () => planCommand(command, { ...options, root }),
    error => {
      assert.ok(error instanceof CommandRejected, `expected CommandRejected for ${command}`);
      assert.match(error.message, pattern);
      return true;
    },
  );
}

test('tokenizer splits quoted arguments without a shell', () => {
  assert.deepEqual(tokenizeCommand('git status --short'), ['git', 'status', '--short']);
  assert.deepEqual(tokenizeCommand("grep -r 'a b' ."), ['grep', '-r', 'a b', '.']);
  assert.deepEqual(tokenizeCommand('echo "a \\"b\\""'), ['echo', 'a "b"']);
  assert.deepEqual(tokenizeCommand('echo ""'), ['echo', '']);
  // Escaped whitespace and shell syntax join one argument…
  assert.deepEqual(tokenizeCommand('code a\\ b'), ['code', 'a b']);
  assert.deepEqual(tokenizeCommand('code a\\;b'), ['code', 'a;b']);
  // …while Windows-style separators stay literal, so they cannot hide a path.
  assert.deepEqual(tokenizeCommand('cat C:\\Users\\dev\\a.txt'), [
    'cat',
    'C:\\Users\\dev\\a.txt',
  ]);
});

test('tokenizer rejects shell syntax, globs and expansion', () => {
  for (const command of [
    'echo a; rm -rf .',
    'echo a && echo b',
    'echo a || echo b',
    'ls | wc -l',
    'echo x > out.txt',
    'cat < in.txt',
    'echo $(whoami)',
    'echo `whoami`',
    'echo $HOME',
    'rm *.log',
    'ls ?',
    'echo {a,b}',
  ]) {
    assert.throws(() => tokenizeCommand(command), CommandRejected, command);
  }
});

test('tokenizer rejects malformed input', () => {
  assert.throws(() => tokenizeCommand('   '), /must not be empty/);
  assert.throws(() => tokenizeCommand('echo "unterminated'), /unterminated quote/);
  assert.throws(() => tokenizeCommand('echo \\'), /dangling backslash/);
  assert.throws(() => tokenizeCommand('echo a\0b'), /NUL byte/);
  assert.throws(() => tokenizeCommand(`echo ${'a'.repeat(5000)}`), /longer than/);
});

test('confined commands run without a shell', () => {
  const plan = planCommand('npm test -- --watch=false', { root: '/work' });

  assert.equal(plan.shell, false);
  assert.ok(isConfined(plan));
  // The spawned file may be the sandbox launcher; the requested program is
  // kept separately so policy tests do not depend on the OS.
  assert.equal(plan.program, 'npm');
  assert.deepEqual(plan.programArgs, ['test', '--', '--watch=false']);
  assert.equal(plan.cwd, '/work');
});

test('full access keeps the shell path and the raw environment', () => {
  const plan = planCommand('ls | head', {
    root: '/work',
    allowOutside: true,
    env: { SECRET_KEY: 'x' },
  });

  assert.equal(plan.shell, true);
  assert.equal(plan.command, 'ls | head');
  assert.deepEqual(plan.env, { SECRET_KEY: 'x' });
});

test('git config that runs programs is rejected', t => {
  const root = fixture(t);

  rejects(t, "git -c alias.pwn='!echo pwned' pwn", /can execute programs/, { root });
  rejects(t, 'git -c core.pager=less log', /can execute programs/, { root });
  rejects(t, 'git --exec-path=/tmp pwn', /exec-path/, { root });
  rejects(t, 'git --config-env=alias.pwn=CMD pwn', /config-env/, { root });

  // Harmless configuration still works; only execution surfaces are blocked.
  const plan = planCommand('git -c advice.detachedHead=false status', { root, cwd: root });
  assert.ok(isConfined(plan));
  assert.equal(plan.program, 'git');
});

test('paths outside the workspace are rejected', t => {
  const root = fixture(t);

  rejects(t, 'cat /etc/passwd', /escapes the workspace/, { root });
  rejects(t, 'cat ../secrets', /escapes the workspace/, { root });
  rejects(t, 'cat ~/.ssh/id_rsa', /"~" points outside/, { root });
  rejects(t, 'tar -cf out.tar /', /escapes the workspace/, { root });
  rejects(t, 'git --git-dir=/tmp/repo log', /escapes the workspace/, { root });
  rejects(t, 'node script.js --out=/etc/passwd', /escapes the workspace/, { root });
  rejects(t, 'cat ./a/../../etc/passwd', /escapes the workspace/, { root });
  rejects(t, 'cat C:\\Windows\\System32\\config', /escapes the workspace/, { root });
});

test('paths inside the workspace are allowed', t => {
  const root = fixture(t);

  for (const command of [
    'cat ./package.json',
    `cat ${join(root, 'a.txt')}`,
    'find . -name "*.js"',
    'git status',
    'npm run build',
  ]) {
    assert.doesNotThrow(() => planCommand(command, { root }), command);
  }
});

test('privilege, system, container and remote commands are denied', t => {
  const root = fixture(t);

  for (const command of [
    'sudo ls',
    'su root',
    'systemctl restart nginx',
    'mount /dev/sda1 /mnt',
    'docker run -v /:/host alpine',
    'ssh attacker.example.com',
    'curl https://example.com',
    'sh -c echo',
    'bash',
  ]) {
    rejects(t, command, /not allowed in workspace mode/, { root });
  }
});

test('deny list still applies through wrappers and env', t => {
  const root = fixture(t);

  rejects(t, 'timeout 5 sudo ls', /not allowed in workspace mode/, { root });
  rejects(t, 'nice -n 5 docker ps', /not allowed in workspace mode/, { root });
  rejects(t, 'nohup curl https://example.com', /not allowed in workspace mode/, { root });
  rejects(t, 'env FOO=1 sudo ls', /not allowed in workspace mode/, { root });
  rejects(t, 'env -i /bin/sh', /not allowed in workspace mode/, { root });
  rejects(t, 'env env sudo ls', /not allowed in workspace mode/, { root });
  rejects(t, 'cd /tmp', /not allowed in workspace mode/, { root });
});

test('deeply nested wrappers are refused instead of trusted', t => {
  const root = fixture(t);
  const chain = `${'nohup '.repeat(20)}sudo ls`;

  rejects(t, chain, /too many nested command wrappers/, { root });
});

test('wrapper arguments are still path-checked', t => {
  const root = fixture(t);
  rejects(t, 'timeout 30 cat /etc/passwd', /escapes the workspace/, { root });
  rejects(t, 'nice -n 5 cat ../x', /escapes the workspace/, { root });
});

test('inline code flags and out-of-workspace flags are denied', t => {
  const root = fixture(t);

  rejects(t, 'node -e "console.log(1)"', /inline code flags/, { root });
  rejects(t, 'node --eval=1', /inline code flags/, { root });
  rejects(t, 'python3 -c "print(1)"', /inline code flags/, { root });
  rejects(t, 'perl -e "print 1"', /inline code flags/, { root });
  rejects(t, 'git config --global user.name x', /writes outside the workspace/, { root });
  rejects(t, 'npm install -g left-pad', /writes outside the workspace/, { root });
  rejects(t, 'find . -exec rm {} \\;', /shell syntax|find -exec/, { root });
});

test('the project root and .git are protected from destructive commands', t => {
  const root = fixture(t);

  rejects(t, 'rm -rf .', /refusing to modify the working directory/, { root });
  rejects(t, `rm -rf ${root}`, /refusing to modify the working directory/, { root });
  rejects(t, 'rm -rf .git', /refusing to modify .git/, { root });
  rejects(t, 'mv sub/.git .git.bak', /refusing to modify .git/, { root });

  assert.doesNotThrow(() => planCommand('rm -rf dist', { root }));
});

test('confined commands get a scrubbed environment', () => {
  const env = sanitizedEnv({
    PATH: '/usr/bin',
    HOME: '/home/dev',
    OPENAI_API_KEY: 'sk-secret',
    GITHUB_TOKEN: 'ghp-secret',
    npm_config_registry: 'https://registry.npmjs.org',
    NODE_OPTIONS: '--require /tmp/inject.js',
    LD_PRELOAD: '/tmp/evil.so',
    BASH_ENV: '/tmp/env.sh',
  });

  assert.deepEqual(env, {
    PATH: '/usr/bin',
    HOME: '/home/dev',
    npm_config_registry: 'https://registry.npmjs.org',
  });
});

test('bare environment assignments are rejected with a hint', t => {
  rejects(t, 'FOO=bar ls', /environment assignment/, { root: fixture(t) });
  assert.doesNotThrow(() => planCommand('env FOO=bar ls', { root: fixture(t) }));
});

test('the working directory must stay inside the workspace', t => {
  const root = fixture(t);

  assert.throws(
    () => planCommand('pwd', { root, cwd: `${root}/..` }),
    /working directory escapes the workspace/,
  );
  assert.doesNotThrow(() => planCommand('pwd', { root, cwd: `${root}/sub` }));
});

test('reviewable rejections carry approval metadata', t => {
  const root = fixture(t);

  const capture = (command: string): CommandRejected => {
    try {
      planCommand(command, { root });
    } catch (error) {
      assert.ok(error instanceof CommandRejected, `expected CommandRejected for ${command}`);
      return error;
    }

    assert.fail(`expected a rejection for ${command}`);
  };

  assert.equal(capture('cat /etc/passwd').escalation?.kind, 'workspace');
  assert.equal(capture('cat ../secrets').escalation?.kind, 'workspace');
  assert.equal(capture('sudo ls').escalation?.kind, 'high-risk');
  assert.equal(capture('node -e "1"').escalation?.kind, 'high-risk');
  assert.equal(capture('printf hi | wc -c').escalation?.kind, 'shell');
  assert.equal(capture('rm -rf .').escalation?.kind, 'high-risk');
  // Deleting or overwriting something outside is harder to undo than reading it.
  assert.equal(capture('rm ../notes.txt').escalation?.kind, 'destructive');
  assert.equal(capture('mv ../notes.txt ./x').escalation?.kind, 'destructive');

  // Malformed input is not a boundary the user can approve.
  assert.equal(capture('echo "unterminated').escalation, null);
  assert.equal(capture('   ').escalation, null);
});

test('an approved command lifts checks but stays shell-free when possible', () => {
  const env = { PATH: '/usr/bin', SECRET_KEY: 'approved-for-one-run' };

  const direct = approvedCommandPlan('cat /etc/passwd', { root: '/work', env });
  assert.ok(isConfined(direct));
  assert.equal(direct.program, 'cat');
  assert.deepEqual(direct.programArgs, ['/etc/passwd']);
  assert.equal(direct.sandboxed, false);
  assert.deepEqual(direct.env, env);
  assert.equal(direct.cwd, '/work');

  // The user approved the exact string, so shell syntax is allowed now.
  const shell = approvedCommandPlan('printf hi | wc -c', { root: '/work', env });
  assert.equal(shell.shell, true);
  assert.equal(shell.command, 'printf hi | wc -c');
  assert.deepEqual(shell.env, env);

  // A malformed command is still not runnable.
  assert.throws(
    () => approvedCommandPlan('echo "unterminated', { root: '/work', env }),
    /unterminated quote/,
  );
});
