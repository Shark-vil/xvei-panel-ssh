import React, { useEffect, useRef } from 'react';
import { Annotation, Compartment, EditorState } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { oneDark } from '@codemirror/theme-one-dark';
import { Copy, ClipboardPaste, Search } from 'lucide-react';

const external = Annotation.define();
const blockNames = new Set(['Object', 'Array', 'Property', 'BlockMapping', 'BlockSequence', 'FlowMapping', 'FlowSequence']);

export function alignBlock(text, indentation) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length < 2) return text;
  const nonempty = lines.filter(line => line.trim());
  const min = Math.min(...nonempty.map(line => /^\s*/.exec(line)[0].length));
  if (!Number.isFinite(min)) return text;
  return lines.map((line, index) => line.trim() ? (index ? indentation : '') + line.slice(min) : '').join('\n');
}

function selectedBlock(view) {
  const { from, to } = view.state.selection.main;
  if (from !== to) return view.state.sliceDoc(from, to);
  let node = syntaxTree(view.state).resolveInner(from, -1);
  while (node.parent && !blockNames.has(node.name)) node = node.parent;
  if (blockNames.has(node.name) && node.parent) {
    const first = view.state.doc.lineAt(node.from);
    const start = first.text.slice(0, node.from - first.from).trim() ? node.from : first.from;
    return view.state.sliceDoc(start, node.to);
  }
  return view.state.doc.lineAt(from).text;
}

export function Editor({ value, format, dark, readOnly, onChange, report }) {
  const host = useRef(null);
  const view = useRef(null);
  const theme = useRef(new Compartment());
  const writable = useRef(new Compartment());
  const change = useRef(onChange);
  const last = useRef(value);
  change.current = onChange;
  last.current = value;

  useEffect(() => {
    const extensions = [
      lineNumbers(), drawSelection(), history(), highlightActiveLine(), highlightActiveLineGutter(),
      bracketMatching(), highlightSelectionMatches(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      theme.current.of(dark ? oneDark : []), writable.current.of(EditorState.readOnly.of(readOnly)),
      EditorView.contentAttributes.of({ 'aria-label': 'Текст конфигурации', spellcheck: 'false' }),
      EditorView.updateListener.of(update => {
        if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(external))) {
          change.current(update.state.sliceDoc());
        }
      })
    ];
    if (format === 'yaml') extensions.push(yaml());
    if (format === 'json' || format === 'json5') extensions.push(json());
    extensions.push(EditorState.lineSeparator.of(last.current.includes('\r\n') ? '\r\n' : '\n'));
    const editor = new EditorView({ parent: host.current, state: EditorState.create({ doc: last.current, extensions }) });
    view.current = editor;
    return () => { view.current = null; editor.destroy(); };
  }, [format]);

  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.sliceDoc() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value }, annotations: external.of(true) });
    }
  }, [value]);
  useEffect(() => { view.current?.dispatch({ effects: theme.current.reconfigure(dark ? oneDark : []) }); }, [dark]);
  useEffect(() => { view.current?.dispatch({ effects: writable.current.reconfigure(EditorState.readOnly.of(readOnly)) }); }, [readOnly]);

  const copy = async () => {
    try {
      const text = selectedBlock(view.current);
      if (text) { await window.panel.copy(text); report('Блок скопирован', 'success'); }
    } catch (error) { report(error); }
  };
  const paste = async () => {
    const editor = view.current;
    try {
      const text = await window.panel.paste();
      if (!text || view.current !== editor || editor.state.readOnly) return;
      const { from, to } = editor.state.selection.main;
      const line = editor.state.doc.lineAt(from);
      const before = line.text.slice(0, from - line.from);
      const content = /^\s*$/.test(before) ? alignBlock(text, before) : text;
      const insert = editor.state.toText(content.replace(/\r?\n/g, editor.state.lineBreak));
      editor.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
      editor.focus();
    } catch (error) { report(error); }
  };
  return <div className="editor-frame">
    <div className="editor-tools">
      <span className="format-tag">{format === 'caddyfile' ? 'Caddyfile' : format.toUpperCase()}</span>
      <button onClick={() => void copy()} title="Копировать выделение или блок под курсором"><Copy size={15} />Копировать блок</button>
      <button disabled={readOnly} onClick={() => void paste()}><ClipboardPaste size={15} />Вставить</button>
      <span className="editor-shortcut" title="Поиск по тексту"><Search size={14} />Ctrl/⌘ + F</span>
    </div>
    <div className="editor-host" ref={host} />
  </div>;
}
