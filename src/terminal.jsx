import React, { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ClipboardPaste, Copy, SquareTerminal, X } from 'lucide-react';
import { terminalPaste, terminalShortcut } from './terminal-input.mjs';
import '@xterm/xterm/css/xterm.css';

export function Terminal({ id, visible, report }) {
  const host = useRef(null);
  const instance = useRef(null);
  const actions = useRef(null);
  const [opened, setOpened] = useState(false);
  const [state, setState] = useState('');
  const [ready, setReady] = useState(false);
  const [selection, setSelection] = useState(false);
  useEffect(() => {
    if (visible && ready) instance.current?.focus();
  }, [visible, ready]);
  useEffect(() => {
    if (!opened) return;
    const api = window.panel;
    const token = crypto.randomUUID();
    let live = true;
    let connected = false;
    const term = new XTerm({ fontSize: 13, fontFamily: 'Consolas, Menlo, monospace', scrollback: 3000, rightClickSelectsWord: false,
      cursorBlink: true, theme: { background: '#101622', foreground: '#e5e9f4', cursor: '#94a1ff', selectionBackground: '#37456a' } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const element = host.current;
    term.open(element);
    const focus = () => { if (live && element.offsetWidth) term.focus(); };
    const copy = async () => {
      const selectedText = term.getSelection();
      if (!selectedText) return;
      try {
        await api.copy(selectedText);
        if (live && term.getSelection() === selectedText) term.clearSelection();
      } catch (error) { if (live) report(error); }
      focus();
    };
    const insert = raw => {
      if (!live || !connected || !element.offsetWidth) return;
      const text = terminalPaste(raw);
      if (!text) return;
      if (text.includes('\n') && !term.modes.bracketedPasteMode &&
          !window.confirm('Вставить несколько строк? Терминал сервера может выполнить их сразу.')) return;
      term.paste(text);
      focus();
    };
    const paste = async () => {
      if (!connected) return;
      try { insert(await api.paste()); }
      catch (error) { if (live) report(error); }
    };
    actions.current = { copy, paste };
    term.attachCustomKeyEventHandler(event => {
      const action = terminalShortcut(event, term.hasSelection());
      if (!action) return true;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'keydown' && !event.repeat) {
        if (action === 'copy') void copy();
        if (action === 'paste') void paste();
        if (action === 'select-all') term.selectAll();
        if (action === 'interrupt') term.input('\x03', true);
        if (action === 'line-start') term.input('\x01', true);
      }
      return false;
    });
    const onPaste = event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.clipboardData) insert(event.clipboardData.getData('text/plain'));
      else void paste();
    };
    const onContextMenu = event => {
      event.preventDefault();
      event.stopPropagation();
      if (term.modes.mouseTrackingMode !== 'none' && !event.shiftKey) return;
      void (term.hasSelection() ? copy() : paste());
    };
    element.addEventListener('paste', onPaste, true);
    element.addEventListener('contextmenu', onContextMenu);
    const selectionChange = term.onSelectionChange(() => setSelection(term.hasSelection()));
    let remoteSize = '';
    const resize = () => {
      if (!element.offsetWidth || !live) return;
      fit.fit();
      const size = term.cols + 'x' + term.rows;
      if (connected && size !== remoteSize) {
        remoteSize = size;
        api.shellResize(id, token, term.cols, term.rows).catch(() => {});
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    instance.current = term;
    const unsubscribe = api.onShell(event => {
      if (event.id !== id || event.token !== token || !live) return;
      if (event.closed) { connected = false; setReady(false); setState('Терминал закрыт.'); }
      else term.write(event.data);
    });
    const data = term.onData(input => { if (connected) api.shellWrite(id, token, input).catch(report); });
    resize();
    api.shellStart(id, token, term.cols, term.rows).then(() => {
      if (!live) return;
      connected = true;
      setReady(true);
      resize();
      focus();
    }).catch(error => { if (live) setState(error.message); });
    return () => {
      live = false;
      void api.shellStop(id, token).catch(() => {});
      unsubscribe();
      observer.disconnect();
      element.removeEventListener('paste', onPaste, true);
      element.removeEventListener('contextmenu', onContextMenu);
      selectionChange.dispose();
      data.dispose();
      term.dispose();
      instance.current = null;
      actions.current = null;
    };
  }, [id, opened]);

  if (!opened) return <div className="blank compact">
    <SquareTerminal size={30} /><h2>SSH-терминал</h2><p>Откройте сеанс для ручных команд на этом сервере.</p>
    <button className="primary" onClick={() => { setState(''); setReady(false); setSelection(false); setOpened(true); }}><SquareTerminal size={16} />Открыть терминал</button>
  </div>;
  return <section className="terminal-card" hidden={!visible}>
    <div className="section-toolbar"><h2>SSH-терминал</h2><div className="inline">
      <button disabled={!selection} title="Ctrl+Shift+C или Ctrl+Insert" onClick={() => void actions.current?.copy()}><Copy size={15} />Копировать</button>
      <button disabled={!ready} title="Ctrl+V или Shift+Insert" onClick={() => void actions.current?.paste()}><ClipboardPaste size={15} />Вставить</button>
      <button onClick={() => setOpened(false)}><X size={15} />Закрыть терминал</button>
    </div></div>
    {state && <p className="banner warning">{state}</p>}<div className="terminal-host" ref={host} />
    <p className="terminal-shortcuts">Ctrl+C — прервать команду или копировать выделение · Ctrl+Shift+A — выделить вывод · Правая кнопка — копировать выделение или вставить</p>
  </section>;
}
