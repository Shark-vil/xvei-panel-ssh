import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultShortcuts, readShortcuts, shortcutFromEvent } from '../src/shortcuts.mjs';

test('records physical keys regardless of keyboard layout and modifiers', () => {
  assert.equal(shortcutFromEvent({ key: 'л', code: 'KeyK', ctrlKey: true }), 'Ctrl+K');
  assert.equal(shortcutFromEvent({ key: 'Л', code: 'KeyK', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+K');
  assert.equal(shortcutFromEvent({ key: 'k', code: 'KeyK' }), undefined);
  assert.equal(shortcutFromEvent({ code: 'KeyK', ctrlKey: true, isComposing: true }), undefined);
});

test('restores saved bindings and falls back on invalid or conflicting settings', () => {
  assert.equal(readShortcuts('{"comment":"Alt+G"}').comment, 'Alt+G');
  assert.deepEqual(readShortcuts('{"comment":"Ctrl+F"}'), defaultShortcuts);
  assert.deepEqual(readShortcuts('invalid'), defaultShortcuts);
});

test('adds the save shortcut to existing settings and retains custom bindings', () => {
  assert.equal(shortcutFromEvent({ key: 'ы', code: 'KeyS', ctrlKey: true }), defaultShortcuts.save);
  assert.equal(readShortcuts('{"comment":"Alt+G"}').save, 'Ctrl+S');
  assert.equal(readShortcuts('{"save":"Alt+W"}').save, 'Alt+W');
  assert.deepEqual(readShortcuts('{"comment":"Ctrl+S"}'), {
    ...defaultShortcuts, comment: 'Ctrl+S', save: 'Ctrl+Shift+S'
  });
});
