import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { normalizeLineBreaks } from './editor-format.mjs';

const rawNode = (text, path) => findNodeAtLocation(parseTree(text, [], { allowTrailingComma: true }), path);
const indentation = (text, offset) => /^\s*/.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset))[0];

export function readRawNode(text, path) {
  const node = rawNode(text, path);
  if (!node) return;
  const indent = indentation(text, node.offset);
  return text.slice(node.offset, node.offset + node.length).split('\n')
    .map((line, index) => index && line.startsWith(indent) ? line.slice(indent.length) : line).join('\n');
}

export function replaceRawNode(text, path, raw) {
  const node = rawNode(text, path);
  if (!node) throw new Error('Объект не найден в черновике.');
  const indent = indentation(text, node.offset);
  const lineBreak = text.includes('\r\n') ? '\r\n' : '\n';
  const replacement = normalizeLineBreaks(raw.trim(), '\n').split('\n')
    .map((line, index) => (index ? indent : '') + line).join(lineBreak);
  return text.slice(0, node.offset) + replacement + text.slice(node.offset + node.length);
}
