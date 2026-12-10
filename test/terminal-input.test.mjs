import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terminalPaste, terminalShortcut } from '../src/terminal-input.mjs';

test('clipboard shortcuts coexist with shell control keys', () => {
  const shortcut = (key, extra = {}, selection = false) => terminalShortcut({ key, ctrlKey: true, ...extra }, selection);
  assert.equal(shortcut('c'), 'interrupt');
  assert.equal(shortcut('c', {}, true), 'copy');
  assert.equal(shortcut('c', { shiftKey: true }), 'copy');
  assert.equal(shortcut('Insert', { ctrlKey: false, shiftKey: true }), 'paste');
  assert.equal(shortcut('м', { code: 'KeyV' }), 'paste');
  assert.equal(shortcut('a'), 'line-start');
  assert.equal(shortcut('a', { shiftKey: true }), 'select-all');
  assert.equal(shortcut('l'), undefined);
  assert.equal(shortcut('v', { altKey: true }), undefined);
});

test('clipboard text drops terminal control codes and trailing Enter, preserving pasted lines', () => {
  assert.equal(terminalPaste('printf OK\r\n'), 'printf OK');
  assert.equal(terminalPaste('one\r\ntwo\n'), 'one\ntwo');
  assert.equal(terminalPaste('one\x1btwo\x03\r'), 'onetwo');
});
