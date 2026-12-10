import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { pickedCompletion } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import JSON5 from 'json5';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { inspectConfig } from '../app/config.mjs';
import { configValue, suggestXrayValues, xrayRegexps } from './xray-assist.mjs';

const punctuation = new Set(['[', ']', ',']);
const arrayValue = node => !punctuation.has(node.name) && !node.name.endsWith('Comment');
function propertyName(state, node) {
  const key = node.getChild('PropertyName');
  if (!key) return '';
  const value = state.sliceDoc(key.from, key.to);
  try { return Object.keys(JSON5.parse('{' + value + ':0}'))[0]; } catch { return value; }
}

function jsonPath(state, node) {
  const path = [];
  for (let current = node; current?.parent; current = current.parent) {
    if (current.name === 'Property') path.unshift(propertyName(state, current));
    if (current.parent.name === 'Array' && arrayValue(current)) {
      let index = 0;
      for (let sibling = current.prevSibling; sibling; sibling = sibling.prevSibling) {
        if (arrayValue(sibling)) index++;
      }
      path.unshift(index);
    }
  }
  return path;
}

function jsonContext(state, pos) {
  const tree = ensureSyntaxTree(state, pos, 50) || syntaxTree(state);
  let node = tree.resolveInner(pos, -1);
  if (node.name.endsWith('Comment')) return;
  if (node.name === 'String' || node.name === 'PropertyName') {
    const raw = state.sliceDoc(node.from, node.to);
    const quote = /^['"]/.test(raw);
    if (quote && (pos <= node.from || pos >= node.to && raw.endsWith(raw[0]))) return;
    return { path: jsonPath(state, node), key: node.name === 'PropertyName',
      from: node.from, to: node.to, typed: state.sliceDoc(node.from + Number(quote), pos) };
  }
  while (node.parent && node.name !== 'Property' && node.name !== 'Array') node = node.parent;
  if (node.name === 'Property') {
    const colon = node.getChild('PropertyColon');
    if (!colon || pos < colon.to || state.sliceDoc(colon.to, pos).trim()) return;
  } else if (node.name === 'Array') {
    const before = state.sliceDoc(node.from, pos);
    if (!/[\[,]\s*$/.test(before)) return;
  } else return;
  return { path: jsonPath(state, node), from: pos, to: pos, typed: '' };
}

function yamlTokens(text) {
  const document = parseDocument(text, { prettyErrors: false });
  const tokens = [];
  function walk(node, path) {
    if (isMap(node)) {
      for (const pair of node.items) {
        if (!isScalar(pair.key)) continue;
        const next = [...path, String(pair.key.value)];
        tokens.push({ path: next, range: pair.key.range, key: true });
        walk(pair.value, next);
      }
    } else if (isSeq(node)) node.items.forEach((value, index) => walk(value, [...path, index]));
    else if (isScalar(node) && typeof node.value === 'string') tokens.push({ path, range: node.range });
  }
  walk(document.contents, []);
  return tokens;
}

function yamlContext(state, pos) {
  const token = yamlTokens(state.doc.toString()).find(({ range }) => range && range[0] <= pos && pos <= range[1]);
  if (!token) return;
  const [from, to] = token.range;
  const raw = state.sliceDoc(from, to);
  const quote = /^['"]/.test(raw);
  if (quote && (pos <= from || pos >= to && raw.endsWith(raw[0]))) return;
  return { ...token, from, to, typed: state.sliceDoc(from + Number(quote), pos) };
}

function localConfig(local, options, path = options.rootPath, at = 0) {
  if (!path || at === path.length) return local;
  const parent = configValue(options.config, path.slice(0, at));
  const key = path[at];
  const value = localConfig(local, options, path, at + 1);
  if (Array.isArray(parent) || typeof key === 'number') {
    const copy = [...(Array.isArray(parent) ? parent : [])];
    copy[key] = value;
    return copy;
  }
  return { ...parent, [key]: value };
}

export function xrayCompletion(format, settings) {
  let previous;
  return async context => {
    const options = settings();
    if (context.state.facet(EditorState.readOnly)) return null;
    const token = format === 'yaml' ? yamlContext(context.state, context.pos) : jsonContext(context.state, context.pos);
    if (!token || !token.typed && token.from === token.to && !context.explicit) return null;
    const prefix = options.rootPath || [];
    const path = [...prefix, ...token.path];
    const dnsHost = path.length === 3 && path[0] === 'dns' && path[1] === 'hosts';
    if (Boolean(token.key) !== dnsHost) return null;
    context.addEventListener('abort', () => {}, { onDocChange: true });
    let data;
    try { data = previous = inspectConfig(format, context.state.doc.toString()); } catch { data = previous; }
    const values = await suggestXrayValues(path, localConfig(data, options), options.geo, token.typed);
    if (context.aborted || !values.length) return null;
    return { from: token.from, to: token.to, filter: false, options: values.map(label => ({
      label, type: 'constant',
      apply(view, completion, from, to) {
        const insert = JSON.stringify(label);
        const anchor = from + insert.length - Number(label.endsWith(':'));
        view.dispatch({ changes: { from, to, insert }, selection: { anchor },
          annotations: pickedCompletion.of(completion), userEvent: 'input.complete' });
      }
    })) };
  };
}

function nodeAt(state, tree, path, key) {
  let node = tree.topNode.firstChild;
  for (let index = 0; index < path.length; index++) {
    const part = path[index];
    if (typeof part === 'number') node = node && arrayChild(node, part);
    else {
      const property = node?.getChildren('Property').find(item => propertyName(state, item) === part);
      if (key && index === path.length - 1) return property?.getChild('PropertyName');
      node = property?.getChild('PropertyColon')?.nextSibling;
      while (node?.name.endsWith('Comment')) node = node.nextSibling;
    }
  }
  return node;
}

function arrayChild(node, index) {
  if (node.name !== 'Array') return;
  for (let entry = node.firstChild; entry; entry = entry.nextSibling) {
    if (arrayValue(entry) && index-- === 0) return entry;
  }
}

export async function checkXrayRegexps(items, check = window.panel.regexpErrors) {
  const diagnostics = [];
  for (let index = 0; index < items.length; index += 1024) {
    const batch = items.slice(index, index + 1024);
    const errors = await check(batch.map(item => item.pattern));
    batch.forEach((item, i) => { if (errors[i]) diagnostics.push({ ...item, message: errors[i] }); });
  }
  return diagnostics;
}

export function xrayLinter(format, settings) {
  return async view => {
    const state = view.state;
    const text = state.doc.toString();
    let data;
    try { data = inspectConfig(format, text); } catch { return []; }
    const opts = settings();
    const prefix = opts.rootPath || [];
    const items = xrayRegexps(localConfig(data, opts)).filter(item => prefix.every((part, i) => item.path[i] === part));
    if (!items.length) return [];
    const diagnostics = await checkXrayRegexps(items);
    const yaml = format === 'yaml' ? yamlTokens(text) : null;
    const tree = yaml ? null : ensureSyntaxTree(state, state.doc.length, 100);
    return diagnostics.flatMap(({ path, key, message }) => {
      const relative = path.slice(prefix.length);
      const token = yaml?.find(item => Boolean(item.key) === key && item.path.length === relative.length &&
        relative.every((part, i) => part === item.path[i]));
      const node = tree && nodeAt(state, tree, relative, key);
      const [from, to] = token?.range || (node ? [node.from, node.to] : [0, 0]);
      return [{ from, to, severity: 'error', message: 'Некорректное регулярное выражение Xray: ' + message }];
    });
  };
}
