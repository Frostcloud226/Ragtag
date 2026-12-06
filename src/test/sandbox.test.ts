import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { PERMISSIONS } from '../settings/globalConfig.js';
import { planCommand } from '../ai/commandGuard.js';
import type {
  CommandPlan,
  ConfinedCommandPlan,
} from '../ai/commandGuard.js';
import type { Env } from '../types.js';
import {
  commandNeedsNetwork,
  resolveSandboxBinary,
  sandboxCapability,
  sandboxMode,
  sandboxNetworkEnabled,
} from '../ai/sandbox.js';
import { executeTool } from '../ai/tools.js';

function isConfined(plan: CommandPlan): plan is ConfinedCommandPlan {
  return plan.shell === false;
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-sandbox-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Run a test body with a temporary environment, restoring it afterwards. */
function withEnv(t: TestContext, values: Env, body: () => unknown): unknown {
  const saved: Env = {};
  for (const [key, value] of Object.entries(values)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  return body();
}

test('sandbox mode parsing falls back to auto', () => {
  assert.equal(sandboxMode({}), 'auto');
  assert.equal(sandboxMode({ RAGTAG_SANDBOX: 'off' }), 'off');
  assert.equal(sandboxMode({ RAGTAG_SANDBOX: 'REQUIRED' }), 'required');
  assert.equal(sandboxMode({ RAGTAG_SANDBOX: 'nonsense' }), 'auto');
  assert.equal(sandboxNetworkEnabled({}), false);
  assert.equal(sandboxNetworkEnabled({ RAGTAG_SANDBOX_NETWORK: '1' }), true);
  assert.equal(sandboxNetworkEnabled({ RAGTAG_SANDBOX_NETWORK: '0' }), false);
});

test('network-hungry commands are recognised', () => {
  assert.equal(commandNeedsNetwork('npm', ['npm', 'install']), true);
  assert.equal(commandNeedsNetwork('npm', ['npm', 'test']), false);
  assert.equal(commandNeedsNetwork('git', ['git', 'status']), false);
  assert.equal(commandNeedsNetwork('git', ['git', 'fetch', 'origin']), true);
  assert.equal(commandNeedsNetwork('npx', ['npx', 'prettier']), true);
  assert.equal(commandNeedsNetwork('cargo', ['cargo', 'build']), false);
  assert.equal(commandNeedsNetwork('ls', ['ls', '-1']), false);
});

test('a missing binary is reported, not guessed', (t) => {
  withEnv(t, { RAGTAG_SANDBOX_BIN: '/nonexistent/ragtag-sandbox' }, () => {
    assert.equal(resolveSandboxBinary(process.env), null);
    const capability = sandboxCapability(process.env);
    assert.equal(capability.available, false);
    assert.match(capability.detail, /not found|Linux-only/);
  });
});

test('required mode refuses to run unconfined commands', (t) => {
  const root = fixture(t);

  withEnv(t, { RAGTAG_SANDBOX_BIN: '/nonexistent/ragtag-sandbox', RAGTAG_SANDBOX: 'required' }, () => {
    assert.throws(
      () => planCommand('ls -1', { root, cwd: root }),
      /sandbox is required but unavailable/,
    );
  });
});

test('auto mode falls back with a visible reason', (t) => {
  const root = fixture(t);

  withEnv(t, { RAGTAG_SANDBOX_BIN: '/nonexistent/ragtag-sandbox', RAGTAG_SANDBOX: 'auto' }, () => {
    const plan = planCommand('ls -1', { root, cwd: root });
    assert.ok(isConfined(plan));
    assert.equal(plan.sandboxed, false);
    assert.equal(typeof plan.sandboxDetail, 'string');
    assert.equal(plan.file, 'ls');
  });
});

test('off mode never involves the launcher', (t) => {
  const root = fixture(t);

  withEnv(t, { RAGTAG_SANDBOX: 'off' }, () => {
    const plan = planCommand('ls -1', { root, cwd: root });
    assert.ok(isConfined(plan));
    assert.equal(plan.sandboxed, false);
    assert.equal(plan.file, 'ls');
  });
});

test('npm install explains the network policy instead of failing in connect()', (t) => {
  const root = fixture(t);

  withEnv(t, { RAGTAG_SANDBOX_NETWORK: undefined }, () => {
    if (!sandboxCapability(process.env).available) {
      t.skip('sandbox binary not built');
      return;
    }

    assert.throws(
      () => planCommand('npm install', { root, cwd: root }),
      /needs network access/,
    );
  });
});

test('the launcher keeps a workspace script inside the workspace', async (t) => {
  if (!sandboxCapability(process.env).available) {
    t.skip('sandbox binary not built');
    return;
  }

  const root = fixture(t);
  const outside = fixture(t);
  const secret = join(outside, 'secret.txt');
  writeFileSync(secret, 'TOP-SECRET\n');
  writeFileSync(join(root, 'inside.txt'), 'inside-ok\n');
  writeFileSync(
    join(root, 'probe.js'),
    [
      "import { readFileSync } from 'node:fs';",
      `try { console.log('leaked:', readFileSync(${JSON.stringify(secret)}, 'utf8').trim()); }`,
      "catch (error) { console.log('denied:', error.code); }",
      `console.log('inside:', readFileSync(${JSON.stringify(join(root, 'inside.txt'))}, 'utf8').trim());`,
    ].join('\n'),
  );

  const output = await executeTool(
    'run_command',
    { command: 'node probe.js' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );

  assert.equal(output.ok, true, output.context);
  assert.ok(output.meta);
  const stdout = output.meta.stdout;
  assert.ok(typeof stdout === 'string');
  assert.match(stdout, /denied: EACCES/);
  assert.doesNotMatch(stdout, /leaked:/);
  assert.match(stdout, /inside: inside-ok/);
  assert.equal(output.meta.sandboxed, true);
});

test('the launcher still allows writes inside the workspace', async (t) => {
  if (!sandboxCapability(process.env).available) {
    t.skip('sandbox binary not built');
    return;
  }

  const root = fixture(t);
  writeFileSync(join(root, 'write.js'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('created.txt', 'hi');\n");

  const output = await executeTool(
    'run_command',
    { command: 'node write.js' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );

  assert.equal(output.ok, true, output.context);
  assert.equal(readFileSync(join(root, 'created.txt'), 'utf8'), 'hi');
});
