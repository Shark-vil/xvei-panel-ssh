import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { formatDocument, normalizeLineBreaks } from '../src/editor-format.mjs';

test('pasted line breaks become separate editor lines with either document separator', () => {
  for (const separator of ['\n', '\r\n']) {
    const state = EditorState.create({ doc: '', extensions: [EditorState.lineSeparator.of(separator)] });
    const insert = state.toText(normalizeLineBreaks('first\nsecond\r\nthird\rfourth', separator));
    assert.equal(insert.lines, 4);
    assert.equal(insert.line(3).text, 'third');
  }
});

test('formats JSON, JSON5 and YAML while preserving comments and line endings', async () => {
  assert.equal(await formatDocument('{"a":1}', 'json', '\n'), '{\n  "a": 1\n}\n');
  assert.match(await formatDocument('{a:1, // comment\nb:2}', 'json5', '\r\n'), /a: 1, \/\/ comment\r\n/);
  assert.match(await formatDocument('# comment\na: [1,2]', 'yaml', '\n'), /# comment\na: \[1, 2\]/);
  await assert.rejects(formatDocument('{"a":}', 'json', '\n'));
});
