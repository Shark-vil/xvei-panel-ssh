import React, { useEffect, useRef, useState } from 'react';
import { Modal } from './dialogs.jsx';
import Markdown from 'react-markdown';
import { Send, Minus, Plus, ChevronRight, Trash2 } from 'lucide-react';

const api = window.panel;
const toolLabels = { list_servers: 'Список серверов', list_services: 'Поиск служб', read_config: 'Чтение конфигурации',
  read_logs: 'Чтение журнала', xvei_status: 'Проверка XVEI', firewall_status: 'Проверка UFW',
  propose_config_edit: 'Подготовка правки', propose_service_action: 'Подготовка действия службы',
  propose_xvei_action: 'Заполнение формы XVEI', run_ssh_command: 'Выполнение SSH-команды' };
function progressLabel({ phase, step, tool }) {
  if (phase === 'prepare') return 'Подготовка запроса';
  if (phase === 'request') return `Ожидание ответа API · шаг ${step}`;
  if (phase === 'response') return 'Получение ответа API';
  if (phase === 'approval') return 'Ожидание вашего подтверждения';
  if (phase === 'resume') return 'Продолжение запроса';
  return (toolLabels[tool] || tool) + (phase === 'tool-done' ? ' · завершено' : phase === 'tool-error' ? ' · ошибка' : '…');
}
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
  const field = key => event => setForm(previous => ({ ...previous, [key]: event.target.value, ...(key === 'baseUrl' ? { allowData: false, apiKey: '' } : {}) }));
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
      <div className="inline"><button type="button" onClick={() => api.showAudit().catch(problem => setError(problem.message))}>Показать журнал AI в папке</button>
        <small>Локальный журнал операций и результатов. Вместо команд и конфигураций сохраняются их хеши.</small></div>
      <label>Режим разрешений<select value={form.permissionMode} onChange={field('permissionMode')} aria-describedby="agent-permissions">
        {Object.entries(permissionModes).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <p className="muted" id="agent-permissions">{permissionModes[form.permissionMode][1]}</p>
      <label className="check"><input type="checkbox" checked={form.allowData === true}
        onChange={event => setForm({ ...form, allowData: event.target.checked })} />Разрешить отправку конфигов, журналов и вывода SSH на {form.baseUrl}</label>
      <label>URL API (OpenAI Chat Completions)<input type="url" required={form.enabled} maxLength={2048}
        value={form.baseUrl} onChange={field('baseUrl')} placeholder="https://api.openai.com/v1" /></label>
      <label>Прокси<input type="url" maxLength={2048} value={form.proxy} onChange={field('proxy')} placeholder="socks5://127.0.0.1:1080" /></label>
      <label>Модель<input maxLength={256} required={form.enabled} value={form.model} onChange={field('model')} /></label>
      <label>API ключ<input type="password" autoComplete="new-password" maxLength={4096} value={form.apiKey} onChange={field('apiKey')}
        disabled={form.clearKey} placeholder={settings.hasKey && settings.baseUrl === form.baseUrl && !form.clearKey ? 'Ключ сохранён' : 'Если требуется сервером'} /></label>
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

export function AgentChat({ servers, initialServer, settings, proposals, close, openServer, collapsed }) {
  const [serverId, setServerId] = useState(initialServer);
  const [scale, setScale] = useState(() => Number(localStorage.getItem('agentScale')) || 100);
  const [width, setWidth] = useState(() => Number(localStorage.getItem('agentWidth')) || 400);
  const resize = value => { const next = Math.max(320, Math.min(innerWidth * .65, value)); setWidth(next); localStorage.setItem('agentWidth', next); };
  const [history, setHistory] = useState([]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const log = useRef(null);
  const [progress, setProgress] = useState([]);
  const progressRef = useRef([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => api.onAgentProgress(update => {
    progressRef.current = [...progressRef.current, { ...update, time: Date.now() }].slice(-60);
    setProgress(progressRef.current);
  }), []);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending]);
  useEffect(() => () => { void api.cancelAgent().catch(() => {}); }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [history, pending]);

  async function send(event) {
    event.preventDefault();
    if (pending || !message.trim()) return;
    const text = message.trim();
    setMessage('');
    setPending(text);
    setStarted(Date.now());
    setNow(Date.now());
    progressRef.current = [{ phase: 'prepare', time: Date.now() }];
    setProgress(progressRef.current);
    setError('');
    try {
      const answer = await api.agentChat({ serverId, message: text, history: history.slice(-12).map(({ role, content }) => ({ role, content })) });
      setHistory(previous => [...previous, { role: 'user', content: text }, { role: 'assistant', content: answer, progress: progressRef.current }].slice(-24));
    } catch (problem) { setError(problem.message); setMessage(text); }
    finally { setPending(''); }
  }
  const count = proposals.filter(item => item.serverId === serverId).length;
  const disconnected = serverId && !servers.some(profile => profile.id === serverId);
  return <aside className="agent-sidebar" hidden={collapsed} aria-label="AI агент" style={{ fontSize: scale + '%', width }}>
    <div className="agent-resizer" role="separator" aria-label="Ширина панели агента" aria-orientation="vertical" tabIndex={0}
      onKeyDown={event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); resize(event.currentTarget.parentElement.offsetWidth + (event.key === 'ArrowLeft' ? 20 : -20)); } }}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(innerWidth - event.clientX); }}
      onPointerUp={event => event.currentTarget.releasePointerCapture(event.pointerId)} />
    <header className="dialog-head"><h2>AI агент</h2><div className="inline">
      <button type="button" className="icon-button" aria-label="Очистить чат" title="Очистить чат" disabled={Boolean(pending) || !history.length} onClick={() => setConfirmClear(true)}><Trash2 size={16} /></button>
      <button type="button" className="icon-button" aria-label="Уменьшить текст" onClick={() => setScale(value => { const next = Math.max(80, value - 10); localStorage.setItem('agentScale', next); return next; })}><Minus size={16} /></button>
      <button type="button" className="icon-button" aria-label="Увеличить текст" onClick={() => setScale(value => { const next = Math.min(150, value + 10); localStorage.setItem('agentScale', next); return next; })}><Plus size={16} /></button>
      <button type="button" className="icon-button" aria-label="Свернуть агента" onClick={close}><ChevronRight size={18} /></button>
    </div></header>
    <form className="profile-form" onSubmit={send}>
      {(servers.length > 1 || disconnected || !serverId) && <label className="agent-server"><select aria-label="Сервер" value={serverId} disabled={Boolean(pending)} onChange={event => {
        setServerId(event.target.value); setHistory([]); setError('');
      }}>
        <option value="">Справка по панели</option>
        {disconnected && <option value={serverId}>Сервер отключён</option>}
        {servers.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
      </select></label>}
      <details className="agent-context"><summary>{servers.find(server => server.id === serverId)?.label || 'Справка по панели'}</summary>
        <small>{permissionModes[settings.permissionMode][0]} · Передача данных: {settings.allowData ? 'разрешена' : 'отключена'}</small></details>
      {(history.length > 0 || pending) && <div className="agent-log" role="log" ref={log}>
        {[...history, ...(pending ? [{ role: 'user', content: pending }] : [])].map(({ role, content, progress: trace }, index) =>
          <div className={'agent-message ' + role} key={index}>{role === 'assistant' && trace?.length > 0 && <RequestProgress items={trace} />}<strong>{role === 'assistant' ? 'Агент' : 'Вы'}</strong>
            {role === 'assistant' ? <Markdown skipHtml components={{ img: () => null, a: ({ children }) => <span>{children}</span> }}>{content}</Markdown> : <p>{content}</p>}</div>)}
      </div>}
      {pending && <p role="status">{progressLabel(progress.at(-1) || { phase: 'request', step: 1 })} · {Math.max(0, Math.floor((now - started) / 1000))} с
        {progress.at(-1)?.phase !== 'approval' && now - (progress.at(-1)?.time || started) >= 15000 && ' · Новых событий пока нет; запрос ожидает API или сервер.'}</p>}
      {pending && <RequestProgress items={progress} />}
      <label className="agent-composer"><textarea aria-label="Сообщение агенту" rows={2} maxLength={16000} value={message} onChange={event => setMessage(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(event); } }}
        disabled={Boolean(pending) || disconnected} placeholder="Сообщение…" />
        {!pending && <button className="primary icon-button agent-send" aria-label="Отправить" title="Enter — отправить; Shift+Enter — новая строка" disabled={!message.trim() || disconnected}><Send size={18} /></button>}
      </label>
      {error && <p className="banner error" role="alert">{error}</p>}
      <div className="dialog-actions">
        {count > 0 && !disconnected && <button className="push" type="button" onClick={() => openServer(serverId)}>К предложениям ({count})</button>}
        {pending ? <button type="button" onClick={() => api.cancelAgent().catch(problem => setError(problem.message))}>Отменить запрос</button> : null}
      </div>
    </form>
    {confirmClear && <Modal title="Очистить чат" onClose={() => setConfirmClear(false)}>
      <p>Удалить переписку и ход запросов? Настройки и предложения агента сохранятся.</p>
      <div className="dialog-actions"><button onClick={() => setConfirmClear(false)}>Отмена</button>
        <button className="danger" onClick={() => { setHistory([]); setProgress([]); progressRef.current = []; setError(''); setConfirmClear(false); }}>Очистить</button></div>
    </Modal>}
  </aside>;
}

function RequestProgress({ items }) {
  return <details className="message-progress"><summary>Ход запроса ({items.length})</summary><ol className="agent-progress">
    {items.map((item, index) => <li key={index}>{new Date(item.time).toLocaleTimeString()} · {progressLabel(item)}{item.detail && <pre>{item.detail}</pre>}</li>)}
  </ol></details>;
}
