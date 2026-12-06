import assert from 'node:assert/strict';
import test from 'node:test';
import { parseArgs } from '../cli.js';

test('parseArgs returns no resume session by default', () => {
  assert.deepEqual(parseArgs([]), { resume: null, error: null });
  assert.deepEqual(parseArgs(['--unknown']), { resume: null, error: null });
});

test('parseArgs accepts --resume, -r and --resume=', () => {
  assert.equal(parseArgs(['--resume', '20260101-101500-a1b2c3']).resume, '20260101-101500-a1b2c3');
  assert.equal(parseArgs(['-r', 'abc']).resume, 'abc');
  assert.equal(parseArgs(['--resume=abc']).resume, 'abc');
  assert.equal(parseArgs(['--resume', 'abc', '--resume', 'def']).resume, 'def');
});

function errorOf(argv: string[]): string {
  const { error } = parseArgs(argv);
  assert.ok(error);
  return error;
}

test('parseArgs reports a missing session id', () => {
  assert.match(errorOf(['--resume']), /requires a session id/);
  assert.match(errorOf(['--resume', '--other']), /requires a session id/);
  assert.match(errorOf(['--resume=']), /requires a session id/);
  assert.equal(parseArgs(['--resume']).resume, null);
});
