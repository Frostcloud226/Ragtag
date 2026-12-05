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

test('parseArgs reports a missing session id', () => {
  assert.match(parseArgs(['--resume']).error, /requires a session id/);
  assert.match(parseArgs(['--resume', '--other']).error, /requires a session id/);
  assert.match(parseArgs(['--resume=']).error, /requires a session id/);
  assert.equal(parseArgs(['--resume']).resume, null);
});
