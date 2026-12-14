import { apiBase, openRouter, fileLimit } from '../app/agent-provider.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { Modal } from './dialogs.jsx';
import Markdown from 'react-markdown';
import { Send, Minus, Plus, ChevronRight, Trash2, Paperclip, Brain } from 'lucide-react';

const api = window.panel;
const toolLabels = { list_servers: 'Список серверов', list_services: 'Поиск служб', read_config: 'Чтение конфигурации',
  read_logs: 'Чтение журнала', xvei_status: 'Проверка XVEI', firewall_status: 'Проверка UFW',
  propose_firewall_edit: 'Подготовка правил UFW',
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
  const [models, setModels] = useState([]);
  const router = apiBase(form.baseUrl) === openRouter;
  const query = form.model.trim().toLowerCase();
  const matches = models.some(({ id }) => id === form.model) ? models : models.filter(({ id }) => id.toLowerCase().includes(query));
  const field = key => event => {
    if (key !== 'model' && key !== 'permissionMode') setModels([]);
    setForm({ ...form, [key]: event.target.value, ...(key === 'baseUrl' ? { allowData: false, apiKey: '' } : {}) });
  };
  async function loadModels() {
    setBusy(true);
    setError('');
    setNotice('Загрузка моделей…');
    try {
      const list = await api.agentModels(form);
      setModels(list);
      setNotice(list.length ? '' : 'Список пуст. Проверьте настройки или введите ID вручную.');
    } catch (problem) {
      setNotice('');
      setError(problem.message + ' Можно ввести ID вручную.');
    } finally { setBusy(false); }
  }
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
      {router && <label className="check"><input type="checkbox" checked={Boolean(form.zdr)}
        onChange={event => { setModels([]); setForm({ ...form, zdr: event.target.checked }); }} />
        OpenRouter · Только провайдеры без хранения данных (ZDR)</label>}
      <label>Прокси<input type="url" maxLength={2048} value={form.proxy} onChange={field('proxy')} placeholder="socks5://127.0.0.1:1080" /></label>
      <label>API ключ<input type="password" autoComplete="new-password" maxLength={4096} value={form.apiKey} onChange={field('apiKey')}
        disabled={form.clearKey} placeholder={settings.hasKey && settings.baseUrl === form.baseUrl && !form.clearKey ? 'Ключ сохранён' : 'Если требуется сервером'} /></label>
      {settings.hasKey && <label className="check"><input type="checkbox" checked={form.clearKey}
        onChange={event => { setModels([]); setForm({ ...form, clearKey: event.target.checked }); }} />Удалить сохранённый ключ</label>}
      <div className="inline"><button type="button" onClick={loadModels} disabled={!form.baseUrl}>Загрузить модели</button>
        <small>Или введите ID из каталога провайдера.</small></div>
      <label>Модель<input maxLength={256} required={form.enabled} value={form.model} onChange={field('model')}
        placeholder={router ? 'openai/gpt-4o' : 'gpt-4o'} /></label>
      {models.length > 0 && <label>Поиск по полю «Модель»<select value="" onChange={field('model')}>
        <option value="" disabled>{matches.length ? 'Выбрать из списка (' + matches.length + ')' : 'Нет совпадений'}</option>
        {matches.map(({ id }) => <option key={id}>{id}</option>)}
      </select></label>}
      {!settings.persistent && <p>Настройки доступны до выхода из приложения.</p>}
      {settings.mcpUrl && <>
        <label>Локальный MCP<input readOnly value={settings.mcpUrl} /></label>
        <div className="inline"><button type="button" onClick={copyToken}>Копировать Bearer-токен MCP</button></div>
      </>}
      {error && <p className="banner error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="dialog-actions"><button className="primary">Сохранить</button></div>
    </fieldset>
  </form>;
}

const reasoningLabels = { on: 'Вкл.', off: 'Выкл.', minimal: 'Минимальная', low: 'Низкая', medium: 'Средняя',
  high: 'Высокая', xhigh: 'Очень высокая', max: 'Максимальная' };

export function AgentChat({ servers, initialServer, settings, proposals, close, openServer, collapsed }) {
  const [serverId, setServerId] = useState(initialServer);
  const [scale, setScale] = useState(() => Number(localStorage.getItem('agentScale')) || 100);
  const [width, setWidth] = useState(() => Number(localStorage.getItem('agentWidth')) || 400);
  const resize = value => { const next = Math.max(320, Math.min(innerWidth * .65, value)); setWidth(next); localStorage.setItem('agentWidth', next); };
  const [history, setHistory] = useState([]);
  const [files, setFiles] = useState([]);
  const picker = useRef(null);
  const [options, setOptions] = useState([]);
  const [reasoning, setReasoning] = useState('');
  useEffect(() => {
    let current = true;
    setOptions([]);
    setReasoning('');
    api.agentModels().then(models => {
      if (current) setOptions(models.find(item => item.id === settings.model)?.options || []);
    }).catch(() => {}); // Manual models and APIs without a catalog use provider defaults.
    return () => { current = false; };
  }, [settings]);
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
    const display = [text, ...files.map(file => file.name)].join('\n');
    setPending(display);
    setStarted(Date.now());
    setNow(Date.now());
    progressRef.current = [{ phase: 'prepare', time: Date.now() }];
    setProgress(progressRef.current);
    setError('');
    try {
      const attachments = await Promise.all(files.map(async file => ({ name: file.name, bytes: await file.arrayBuffer() })));
      const answer = await api.agentChat({ serverId, message: text, files: attachments, reasoning, baseUrl: settings.baseUrl, zdr: settings.zdr,
        history: history.slice(-12).map(({ role, content }) => ({ role, content })) });
      setFiles([]);
      setHistory(previous => [...previous, { role: 'user', content: display }, { role: 'assistant', content: answer, progress: progressRef.current }].slice(-24));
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
        setServerId(event.target.value); setHistory([]); setFiles([]); setError('');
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
      {!pending && <>
        <div className="inline agent-inputs">
          <input hidden ref={picker} type="file" multiple onChange={event => {
            const next = [...files, ...event.target.files];
            event.target.value = '';
            if (next.length > 5 || next.some(file => !file.size) || next.reduce((sum, file) => sum + file.size, 0) > fileLimit) {
              setError('Выберите до пяти непустых файлов общим размером до 1 МиБ.');
              return;
            }
            setError('');
            setFiles(next);
          }} />
          <button type="button" className="icon-button agent-attach" aria-label="Прикрепить файлы" title="Прикрепить: UTF-8, PDF и изображения · до 5 файлов, всего 1 МиБ" onClick={() => picker.current.click()} disabled={disconnected}><Paperclip size={16} /></button>
          {options.length > 0 && <label className="agent-reasoning"><Brain size={14} aria-hidden="true" /><select aria-label="Глубина рассуждений" title="Глубина рассуждений" value={reasoning} onChange={event => setReasoning(event.target.value)}>
            <option value="">Авто</option>
            {options.map(level => <option key={level} value={level}>{reasoningLabels[level]}</option>)}
          </select></label>}
        </div>
        {files.length > 0 && <small>Файлы будут отправлены на {new URL(settings.baseUrl).host} с этим сообщением.</small>}
        {files.map((file, index) => <button type="button" className="agent-file" key={index}
          aria-label={'Убрать ' + file.name} onClick={() => setFiles(files.filter((_, i) => i !== index))}>{file.name} ×</button>)}
      </>}
      <label className="agent-composer"><textarea aria-label="Сообщение агенту" placeholder={`Сообщение… · Enter — отправить; Shift+Enter — новая строка${files.length ? ` · вложения: ${files.map(file => file.name).join(', ')}` : ''}`} rows={2} maxLength={16000} value={message} onChange={event => setMessage(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(event); } }}
        disabled={Boolean(pending) || disconnected} />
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
        <button className="danger" onClick={() => { setHistory([]); setFiles([]); setProgress([]); progressRef.current = []; setError(''); setConfirmClear(false); }}>Очистить</button></div>
    </Modal>}
  </aside>;
}

function RequestProgress({ items }) {
  return <details className="message-progress"><summary>Ход запроса ({items.length})</summary><ol className="agent-progress">
    {items.map((item, index) => <li key={index}>{new Date(item.time).toLocaleTimeString()} · {progressLabel(item)}{item.detail && <pre>{item.detail}</pre>}</li>)}
  </ol></details>;
}
