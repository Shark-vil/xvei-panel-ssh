import React, { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ClipboardPaste, SquareTerminal, X } from 'lucide-react';
import '@xterm/xterm/css/xterm.css';

export function Terminal({ id, visible, report }) {
  const host = useRef(null);
  const instance = useRef(null);
  const [opened, setOpened] = useState(false);
  const [state, setState] = useState('');
  useEffect(() => {
    if (!opened) return;
    const api = window.panel;
    const token = crypto.randomUUID();
    let live = true;
    let connected = false;
    const term = new XTerm({ fontSize: 13, fontFamily: 'Consolas, Menlo, monospace', scrollback: 3000,
      cursorBlink: true, theme: { background: '#101622', foreground: '#e5e9f4', cursor: '#94a1ff', selectionBackground: '#37456a' } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    const resize = () => {
      if (!host.current?.offsetWidth || !live) return;
      fit.fit();
      if (connected) api.shellResize(id, token, term.cols, term.rows).catch(() => {});
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    instance.current = term;
    const unsubscribe = api.onShell(event => {
      if (event.id !== id || event.token !== token || !live) return;
      if (event.closed) { connected = false; setState('Терминал закрыт.'); }
      else term.write(event.data);
    });
    const data = term.onData(input => { if (connected) api.shellWrite(id, token, input).catch(report); });
    resize();
    api.shellStart(id, token, term.cols, term.rows).then(() => {
      if (!live) return;
      connected = true;
      term.focus();
    }).catch(error => { if (live) setState(error.message); });
    return () => {
      live = false;
      void api.shellStop(id, token).catch(() => {});
      unsubscribe();
      observer.disconnect();
      data.dispose();
      term.dispose();
      instance.current = null;
    };
  }, [id, opened]);

  if (!opened) return <div className="blank compact">
    <SquareTerminal size={30} /><h2>SSH-терминал</h2><p>Откройте сеанс для ручных команд на этом сервере.</p>
    <button className="primary" onClick={() => { setState(''); setOpened(true); }}><SquareTerminal size={16} />Открыть терминал</button>
  </div>;
  return <section className="terminal-card" hidden={!visible}>
    <div className="section-toolbar"><h2>SSH-терминал</h2><div className="inline">
      <button onClick={async () => { try { instance.current?.paste(await window.panel.paste()); } catch (error) { report(error); } }}><ClipboardPaste size={15} />Вставить</button>
      <button onClick={() => setOpened(false)}><X size={15} />Закрыть терминал</button>
    </div></div>
    {state && <p className="banner warning">{state}</p>}<div className="terminal-host" ref={host} />
  </section>;
}
