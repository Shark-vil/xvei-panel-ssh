import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSON5 from 'json5';
import { readRawNode, replaceRawNode } from '../src/xray-form-json.mjs';

test('object editor removes outer indentation and restores it without losing comments', () => {
  for (const separator of ['\n', '\r\n']) {
    const text = ['{', '    "clients": [', '        {', '            // keep me',
      '            "id": "uuid",', '            "email": "old",', '        }', '    ]', '}'].join(separator);
    const path = ['clients', 0];
    const raw = readRawNode(text, path);
    assert.equal(raw, ['{', '    // keep me', '    "id": "uuid",', '    "email": "old",', '}'].join(separator));
    assert.equal(replaceRawNode(text, path, raw), text);
    const edited = replaceRawNode(text, path, raw.replace('"old"', '"new"'));
    assert.equal(edited, text.replace('"old"', '"new"'));
    assert.equal(JSON5.parse(edited).clients[0].email, 'new');
    assert.equal(readRawNode(text, ['missing']), undefined);
    assert.throws(() => replaceRawNode(text, ['missing'], '{}'), /не найден/);
  }
});

test('replacing a property object preserves its surrounding document', () => {
  const text = '{\n  "routing": {\n    "rules": []\n  },\n  "inbounds": []\n}';
  assert.equal(replaceRawNode(text, ['routing'], readRawNode(text, ['routing'])), text);
});
