import React, { useContext, useEffect, useRef, useState } from 'react';
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, lineComment, lineUncomment } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search';
import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { oneDark } from '@codemirror/theme-one-dark';
import { json5Language } from 'codemirror-json5';
import { Copy, ClipboardPaste, Replace, Search, AlignLeft } from 'lucide-react';
import { xrayCompletion, xrayLinter } from './xray-editor.mjs';
import { formatDocument, normalizeLineBreaks } from './editor-format.mjs';
import { ShortcutContext } from './shortcut-context.jsx';
import { shortcutFromEvent } from './shortcuts.mjs';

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

export function Editor({ value, format, dark, readOnly, onChange, report, xray, compact = false }) {
  const [hasSelection, setHasSelection] = useState(false);
  const host = useRef(null);
  const view = useRef(null);
  const theme = useRef(new Compartment());
  const writable = useRef(new Compartment());
  const change = useRef(onChange);
  const assist = useRef(xray);
  const last = useRef(value);
  const shortcuts = useContext(ShortcutContext);
  const bindings = useRef(shortcuts);
  const formatAction = useRef(null);
  bindings.current = shortcuts;
  change.current = onChange;
  last.current = value;
  assist.current = xray;

  useEffect(() => {
    const extensions = [
      lineNumbers(), drawSelection(), history(), highlightActiveLine(), highlightActiveLineGutter(),
      bracketMatching(), highlightSelectionMatches(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      Prec.highest(EditorView.domEventHandlers({ keydown(event, editor) {
        const key = shortcutFromEvent(event);
        if (!key) return false;
        const action = Object.keys(bindings.current).find(id => bindings.current[id] === key);
        if (!action || action === 'save') return false;
        if (action === 'search') openSearchPanel(editor);
        else if (!editor.state.readOnly && action === 'comment') lineComment(editor);
        else if (!editor.state.readOnly && action === 'uncomment') lineUncomment(editor);
        else if (!editor.state.readOnly && action === 'format') void formatAction.current?.();
        event.preventDefault();
        return true;
      } })),
      keymap.of([...defaultKeymap.filter(binding => binding.key !== 'Mod-/' && binding.key !== 'Shift-Mod-k'),
        ...historyKeymap, ...searchKeymap.filter(binding => binding.key !== 'Mod-f'), indentWithTab]),
      EditorState.languageData.of(() => [{ commentTokens: { line: format === 'yaml' || format === 'ini' || format === 'caddyfile' ? '#' : '//' } }]),
      EditorView.clipboardInputFilter.of((text, state) => normalizeLineBreaks(text, state.lineBreak)),
      theme.current.of(dark ? oneDark : []), writable.current.of(EditorState.readOnly.of(readOnly)),
      EditorView.contentAttributes.of({ 'aria-label': 'Текст конфигурации', spellcheck: 'false' }),
      EditorView.updateListener.of(update => {
        if (update.selectionSet || update.docChanged) setHasSelection(!update.state.selection.main.empty);
        if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(external))) {
          change.current(update.state.sliceDoc());
        }
      })
    ];
    if (format === 'yaml') extensions.push(yaml());
    if (format === 'json') extensions.push(json());
    if (format === 'json5') extensions.push(json5Language,
      json5Language.data.of({ commentTokens: { line: '//', block: { open: '/*', close: '*/' } } }));
    if (xray) extensions.push(closeBrackets(), keymap.of(closeBracketsKeymap),
      autocompletion({ override: [xrayCompletion(format, () => assist.current)],
        activateOnCompletion: option => option.label.endsWith(':') }),
      linter(xrayLinter(format, () => assist.current)));
    extensions.push(EditorState.lineSeparator.of(last.current.includes('\r\n') ? '\r\n' : '\n'));
    const editor = new EditorView({ parent: host.current, state: EditorState.create({ doc: last.current, extensions }) });
    view.current = editor;
    setHasSelection(false);
    return () => { view.current = null; editor.destroy(); };
  }, [format, Boolean(xray)]);

  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.sliceDoc() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value }, annotations: external.of(true) });
    }
  }, [value]);
  useEffect(() => { view.current?.dispatch({ effects: theme.current.reconfigure(dark ? oneDark : []) }); }, [dark]);
  useEffect(() => { view.current?.dispatch({ effects: writable.current.reconfigure(EditorState.readOnly.of(readOnly)) }); }, [readOnly]);

  const [copied, setCopied] = useState('');
  const copyTimer = useRef();
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copy = async kind => {
    try {
      const text = kind === 'all' ? view.current.state.sliceDoc() : selectedBlock(view.current);
      if (!text) throw new Error('Нет текста для копирования.');
      await window.panel.copy(text);
      clearTimeout(copyTimer.current);
      setCopied(kind);
      copyTimer.current = setTimeout(() => setCopied(''), 1800);
    } catch (error) { report(error); }
  };
  const paste = async (replaceSelection = false) => {
    const editor = view.current;
    if (!editor || editor.state.readOnly) return;
    const { doc, selection } = editor.state;
    const range = selection.main;
    if (replaceSelection && range.empty) return;
    try {
      const text = await window.panel.paste();
      if (!text || view.current !== editor || editor.state.readOnly ||
          editor.state.doc !== doc || !editor.state.selection.eq(selection)) return;
      const { from, to } = replaceSelection ? range : { from: range.head, to: range.head };
      const line = editor.state.doc.lineAt(from);
      const before = line.text.slice(0, from - line.from);
      const content = /^\s*$/.test(before) ? alignBlock(text, before) : text;
      const insert = editor.state.toText(normalizeLineBreaks(content, editor.state.lineBreak));
      editor.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
      editor.focus();
    } catch (error) { report(error); }
  };
  const prettify = async () => {
    const editor = view.current;
    if (!editor || editor.state.readOnly || !['json', 'json5', 'yaml'].includes(format)) return;
    const original = editor.state.sliceDoc();
    try {
      const formatted = await formatDocument(original, format, editor.state.lineBreak);
      if (view.current !== editor || editor.state.readOnly || editor.state.sliceDoc() !== original) return;
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: formatted }, userEvent: 'input.format' });
      editor.focus();
    } catch (error) { report(error); }
  };
  formatAction.current = prettify;
  return <div className={compact ? 'editor-frame object-editor-frame' : 'editor-frame'}>
    {!compact && <div className="editor-tools">
      <span className="format-tag">{format === 'caddyfile' ? 'Caddyfile' : format.toUpperCase()}</span>
      <button type="button" disabled={!value} onClick={() => void copy('all')} aria-live="polite">
        {copied === 'all' ? '✓ Скопировано' : <><Copy size={15} />Копировать всё</>}</button>
      {['json', 'json5', 'yaml'].includes(format) && <button type="button" disabled={!value} onClick={() => void copy('block')}
        aria-live="polite" title="Копировать выделение или блок под курсором">
        {copied === 'block' ? '✓ Скопировано' : <><Copy size={15} />Копировать блок</>}</button>}
      <button disabled={readOnly} onClick={() => void paste()}><ClipboardPaste size={15} />Вставить</button>
      <button disabled={readOnly || !hasSelection} onClick={() => void paste(true)} title="Заменить выделение содержимым буфера обмена"><Replace size={15} />Заменить</button>
      {['json', 'json5', 'yaml'].includes(format) && <button disabled={readOnly} onClick={() => void prettify()} title="Форматировать документ"><AlignLeft size={15} />Pretty Print</button>}
      <span className="editor-shortcut" title="Поиск по тексту"><Search size={14} />{shortcuts.search.replaceAll('+', ' + ')}</span>
    </div>}
    <div className="editor-host" ref={host} />
  </div>;
}
