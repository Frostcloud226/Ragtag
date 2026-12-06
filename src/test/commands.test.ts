import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMAND_IDS, resolveSlashInput, suggestCommands } from '../commands.js';
import { translate } from '../i18n/index.js';
import type { TranslateFn } from '../i18n/index.js';

const t: TranslateFn = (key, values) => translate('en', key, values);

test('suggestCommands stays quiet for normal chat input', () => {
  assert.deepEqual(suggestCommands('', t), []);
  assert.deepEqual(suggestCommands('explain this repo', t), []);
  assert.deepEqual(suggestCommands('/usr/bin/node is missing', t), []);
});

test('a bare slash lists every command in display order', () => {
  const items = suggestCommands('/', t);
  assert.deepEqual(items.map(item => item.id), COMMAND_IDS);
});

test('prefixes rank first and narrow the list', () => {
  const items = suggestCommands('/se', t);
  assert.deepEqual(items.map(item => item.id), ['sessions']);
  assert.equal(items[0].completion, '/sessions');

  const cl = suggestCommands('/cl', t);
  assert.deepEqual(cl.map(item => item.id), ['clear']);
});

test('subsequence matches still find a command', () => {
  const items = suggestCommands('/ses', t);
  assert.deepEqual(items.map(item => item.id), ['sessions']);

  const fuzzy = suggestCommands('/sessns', t);
  assert.deepEqual(fuzzy.map(item => item.id), ['sessions']);
});

test('commands that take an argument complete with a trailing space', () => {
  const [lang] = suggestCommands('/lang', t).filter(item => item.id === 'lang');
  assert.equal(lang.completion, '/lang ');
  assert.match(lang.label, /^\/lang/);
  assert.ok(lang.detail.length > 0);
});

test('arguments are suggested for the selected command', () => {
  assert.deepEqual(
    suggestCommands('/lang ', t).map(item => item.label),
    ['en', 'zh'],
  );
  assert.deepEqual(
    suggestCommands('/lang e', t).map(item => item.completion),
    ['/lang en'],
  );
  assert.deepEqual(suggestCommands('/lang z', t).map(item => item.label), ['zh']);
  assert.deepEqual(suggestCommands('/lang en extra', t), []);
  assert.deepEqual(suggestCommands('/help anything', t), []);
});

test('resolveSlashInput expands unique prefixes before dispatch', () => {
  assert.equal(resolveSlashInput('/se'), '/sessions');
  assert.equal(resolveSlashInput('/new'), '/new');
  assert.equal(resolveSlashInput('/HELP'), '/help');
  assert.equal(resolveSlashInput('/lang e'), '/lang en');
  assert.equal(resolveSlashInput('/lang z'), '/lang zh');
});

test('resolveSlashInput leaves ambiguous or unknown input alone', () => {
  assert.equal(resolveSlashInput('/'), '/');
  assert.equal(resolveSlashInput('/nope'), '/nope');
  assert.equal(resolveSlashInput('/lang zz'), '/lang zz');
  assert.equal(resolveSlashInput('hello there'), 'hello there');
  assert.equal(resolveSlashInput('/clear now'), '/clear now');
});
