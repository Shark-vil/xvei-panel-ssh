import React, { useEffect, useRef, useState } from 'react';
import { Modal } from './dialogs.jsx';

const api = window.panel;
const permissionModes = {
  read: ['Только просмотр', 'Агент может собирать сведения о сервере. Предложения правок отключены.'],
  ask: ['Подтверждать каждый инструмент', 'Панель запрашивает разрешение на каждый вызов. Перед применением правки будет отдельное подтверждение.'],
  changes: ['Подтверждать изменения', 'Агент сам собирает сведения и готовит предложения. Любое изменение на сервере требует подтверждения.']
};

export function AgentSettings({ settings, onSave }) {
  const [form, setForm] = useState({ ...settings, apiKey: '', clearKey: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(settings.error);
  const [notice, setNotice] = useState('');
  const field = key => event => setForm(previous => ({ ...previous, [key]: event.target.value }));
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const state = await api.saveAgent(form);
      setForm({ ...state, apiKey: '', clearKey: false });
      onSave(state);
      setNotice('Настройки сохранены.');
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  async function copyToken() {
    try {
      const token = await api.agentMcpToken();
      if (token) { await api.copy(token); setNotice('Токен MCP скопирован.'); }
    } catch (problem) { setError(problem.message); }
  }
  return <form className="profile-form" onSubmit={save} autoComplete="off">
    <fieldset disabled={busy}>
      <label className="check"><input type="checkbox" checked={form.enabled}
        onChange={event => setForm({ ...form, enabled: event.target.checked })} />Включить AI агента и локальный MCP</label>
      <label>Режим разрешений<select value={form.permissionMode} onChange={field('permissionMode')} aria-describedby="agent-permissions">
        {Object.entries(permissionModes).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <p className="muted" id="agent-permissions">{permissionModes[form.permissionMode][1]}</p>
      <label>URL API (OpenAI Chat Completions)<input type="url" required={form.enabled} maxLength={2048}
        value={form.baseUrl} onChange={field('baseUrl')} placeholder="https://api.openai.com/v1" /></label>
      <label>Прокси<input type="url" maxLength={2048} value={form.proxy} onChange={field('proxy')} placeholder="socks5://127.0.0.1:1080" /></label>
      <label>Модель<input maxLength={256} required={form.enabled} value={form.model} onChange={field('model')} /></label>
      <label>API ключ<input type="password" autoComplete="new-password" maxLength={4096} value={form.apiKey} onChange={field('apiKey')}
        disabled={form.clearKey} placeholder={settings.hasKey ? 'Ключ сохранён' : 'Если требуется сервером'} /></label>
      {settings.hasKey && <label className="check"><input type="checkbox" checked={form.clearKey}
        onChange={event => setForm({ ...form, clearKey: event.target.checked })} />Удалить сохранённый ключ</label>}
      {!settings.persistent && <p>Настройки доступны до выхода из приложения.</p>}
      {settings.mcpUrl && <>
        <label>Локальный MCP<input readOnly value={settings.mcpUrl} /></label>
        <div className="inline"><button type="button" onClick={copyToken}>Копировать Bearer-токен MCP</button></div>
      </>}
      {error && <p className="banner error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="dialog-actions"><button className="primary">{busy ? 'Сохранение…' : 'Сохранить'}</button></div>
    </fieldset>
  </form>;
}

export function AgentChat({ servers, initialServer, settings, proposals, close, openServer }) {
  const [serverId, setServerId] = useState(initialServer);
  const [allowData, setAllowData] = useState(false);
  const [history, setHistory] = useState([]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const log = useRef(null);
  useEffect(() => () => { void api.cancelAgent().catch(() => {}); }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [history, pending]);

  async function send(event) {
    event.preventDefault();
    if (pending || !message.trim()) return;
    const text = message.trim();
    setMessage('');
    setPending(text);
    setError('');
    try {
      const answer = await api.agentChat({ serverId, allowData, message: text, history: history.slice(-12) });
      setHistory(previous => [...previous, { role: 'user', content: text }, { role: 'assistant', content: answer }].slice(-24));
    } catch (problem) { setError(problem.message); setMessage(text); }
    finally { setPending(''); }
  }
  const count = proposals.filter(item => item.serverId === serverId).length;
  const disconnected = serverId && !servers.some(profile => profile.id === serverId);
  return <Modal title="AI агент" wide onClose={close}>
    <form className="profile-form" onSubmit={send}>
      <label>Сервер<select value={serverId} disabled={Boolean(pending)} onChange={event => {
        setServerId(event.target.value); setHistory([]); setAllowData(false); setError('');
      }}>
        <option value="">Справка по панели</option>
        {disconnected && <option value={serverId}>Сервер отключён</option>}
        {servers.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
      </select></label>
      <p className="muted">{permissionModes[settings.permissionMode][0]}</p>
      {serverId && <label className="check"><input type="checkbox" checked={allowData} disabled={Boolean(pending) || disconnected}
        onChange={event => setAllowData(event.target.checked)} />Разрешить отправку конфигов и журналов на {new URL(settings.baseUrl).host}</label>}
      {(history.length > 0 || pending) && <div className="agent-log" role="log" ref={log}>
        {[...history, ...(pending ? [{ role: 'user', content: pending }] : [])].map(({ role, content }, index) =>
          <div className={'agent-message ' + role} key={index}><strong>{role === 'assistant' ? 'Агент' : 'Вы'}</strong><p>{content}</p></div>)}
      </div>}
      <label>Задача<textarea rows={3} maxLength={16000} value={message} onChange={event => setMessage(event.target.value)}
        disabled={Boolean(pending)} placeholder="Например, предложи новое правило маршрутизации в Xray" /></label>
      {error && <p className="banner error" role="alert">{error}</p>}
      <div className="dialog-actions">
        {count > 0 && !disconnected && <button className="push" type="button" onClick={() => openServer(serverId)}>К предложениям ({count})</button>}
        {pending ? <button type="button" onClick={() => api.cancelAgent().catch(problem => setError(problem.message))}>Отменить запрос</button> :
          <button className="primary" disabled={!message.trim() || disconnected}>Отправить</button>}
      </div>
      {pending && <p role="status">Агент работает…</p>}
    </form>
  </Modal>;
}
