import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownUp, ChevronDown, CircleHelp, Laptop, Moon, Plus, Search, Server, Sun, Terminal as TerminalIcon,
  X, Cable, ShieldCheck, Pencil, Plug, Network, LoaderCircle, CheckCircle2,
  Settings, RefreshCw, Download, Bot } from 'lucide-react';
import { ProfileDialog, ConnectDialog, Modal } from './dialogs.jsx';
import { AgentChat, AgentSettings } from './agent.jsx';
import { Workspace } from './workspace.jsx';
import { ShortcutContext } from './shortcut-context.jsx';
import { defaultShortcuts, readShortcuts, shortcutFromEvent, shortcutLabels } from './shortcuts.mjs';
import './style.css';

const api = window.panel;

function App() {
  const [vault, setVault] = useState({ profiles: [], available: false, loading: true });
  const [connections, setConnections] = useState({});
  const [selected, setSelected] = useState([]);
  const [active, setActive] = useState(null);
  const [search, setSearch] = useState('');
  const activeTab = useRef(null);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const [stickyNotice, setStickyNotice] = useState(null);
  const [version, setVersion] = useState('');
  const [updateInfo, setUpdateInfo] = useState(null);
  const [checking, setChecking] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [autoUpdate, setAutoUpdate] = useState(() => localStorage.getItem('autoUpdate') !== 'off');
  const [shortcuts, setShortcuts] = useState(() => readShortcuts(localStorage.getItem('editorShortcuts')));
  const [settingsPage, setSettingsPage] = useState('appearance');
  const [agent, setAgent] = useState(null);
  const [agentOpen, setAgentOpen] = useState(false);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, agentOpen]);
  const [agentMounted, setAgentMounted] = useState(false);
  const [approval, setApproval] = useState(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  useEffect(() => api.onAgentApproval(value => { setApproval(value); setApprovalBusy(false); }), []);
  const [proposals, setProposals] = useState([]);
  const [recording, setRecording] = useState(null);
  const [shortcutError, setShortcutError] = useState('');
  const updateBusy = useRef(false);
  const notifiedVersion = useRef('');
  const checkedAt = useRef(0);
  const dirtyServices = useRef(new Map());
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'system');
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = theme === 'dark' || theme === 'system' && systemDark;
  const profiles = vault.profiles;
  const markDirty = useCallback((profileId, serviceId, dirty) => {
    const services = dirtyServices.current.get(profileId) || new Set();
    if (dirty) services.add(serviceId);
    else services.delete(serviceId);
    if (services.size) dirtyServices.current.set(profileId, services);
    else dirtyServices.current.delete(profileId);
  }, []);

  const report = (error, type = 'error') => {
    const message = { message: error?.message || String(error), type };
    if (['error', 'warning'].includes(type)) setStickyNotice(message);
    else setNotice(message);
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(current => current === notice ? null : current), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => { api.version().then(setVersion).catch(report); }, []);
  useEffect(() => {
    api.agentSettings().then(setAgent).catch(report);
    return api.onAgentProposal(proposal => setProposals(previous =>
      [...previous.filter(item => item.serverId !== proposal.serverId),
        ...previous.filter(item => item.serverId === proposal.serverId).slice(-7), proposal]));
  }, []);
  useEffect(() => {
    localStorage.setItem('autoUpdate', autoUpdate ? 'on' : 'off');
    if (!autoUpdate) return;
    const initial = setTimeout(() => void checkUpdates(false), 1500);
    const timer = setInterval(() => void checkUpdates(false), 6 * 60 * 60 * 1000);
    const focus = () => void checkUpdates(false);
    window.addEventListener('focus', focus);
    window.addEventListener('online', focus);
    return () => { clearTimeout(initial); clearInterval(timer); window.removeEventListener('focus', focus); window.removeEventListener('online', focus); };
  }, [autoUpdate]);
  async function checkUpdates(manual = true) {
    if (updateBusy.current || !manual && Date.now() - checkedAt.current < 10 * 60 * 1000) return;
    updateBusy.current = true;
    setChecking(true);
    setUpdateError('');
    try {
      const info = await api.update();
      checkedAt.current = Date.now();
      setUpdateInfo(info);
      if (info.update && notifiedVersion.current !== info.latest) {
        notifiedVersion.current = info.latest;
        report('Доступна новая версия ' + info.latest + '. Откройте «Настройки → Обновления», чтобы скачать её.', 'warning');
      }
    }
    catch (error) { if (manual) setUpdateError(error.message); }
    finally { updateBusy.current = false; setChecking(false); }
  }
  const refreshProfiles = async () => setVault(await api.profiles());
  useEffect(() => {
    refreshProfiles().catch(error => {
      setVault(previous => ({ ...previous, loading: false }));
      report(error);
    });
    return api.onSession(({ id, type }) => {
      if (type === 'closed') {
        setProposals(previous => previous.filter(item => item.serverId !== id));
        setConnections(previous => previous[id] ?
          { ...previous, [id]: { ...previous[id], status: 'closed', error: 'SSH-соединение закрыто.' } } : previous);
      }
    });
  }, []);
  useEffect(() => {
    const preventClose = event => {
      if (!dirtyServices.current.size) return;
      event.preventDefault();
      event.returnValue = false;
    };
    window.addEventListener('beforeunload', preventClose);
    return () => window.removeEventListener('beforeunload', preventClose);
  }, []);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const onChange = event => setSystemDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('theme', theme);
  }, [dark, theme]);
  useEffect(() => { localStorage.setItem('editorShortcuts', JSON.stringify(shortcuts)); }, [shortcuts]);

  function recordShortcut(event, id) {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { setRecording(null); setShortcutError(''); return; }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
    const key = shortcutFromEvent(event);
    if (!key) { setShortcutError('Используйте Ctrl, Alt или ⌘ вместе с буквой, цифрой или F1–F12.'); return; }
    if (Object.entries(shortcuts).some(([other, value]) => other !== id && value === key)) {
      setShortcutError('Это сочетание уже назначено другому действию.'); return;
    }
    if (/^(Ctrl|Meta)\+(?:A|C|V|X|Z|Y)$/.test(key)) {
      setShortcutError('Это сочетание используется для редактирования текста.'); return;
    }
    setShortcuts(previous => ({ ...previous, [id]: key }));
    setRecording(null);
    setShortcutError('');
  }

  const filtered = useMemo(() => profiles.filter(profile =>
    (profile.label + ' ' + profile.host + ' ' + profile.username).toLocaleLowerCase().includes(search.toLocaleLowerCase().trim())),
  [profiles, search]);

  function updateConnection(id, value) {
    setConnections(previous => ({ ...previous, [id]: { loaded: previous[id]?.loaded, ...value } }));
  }
  async function connect(profile, credentials, trusted, focus = true) {
    if (connections[profile.id]?.status === 'connecting' && !trusted) return;
    if (focus) setActive(profile.id);
    updateConnection(profile.id, { status: 'connecting' });
    try {
      const result = await api.connect(profile.id, credentials, trusted);
      if (result.trust) {
        updateConnection(profile.id, { status: 'trust', fingerprint: result.trust, credentials });
      } else {
        updateConnection(profile.id, { status: 'ready', loaded: true });
        await refreshProfiles();
      }
    } catch (error) {
      updateConnection(profile.id, { status: 'error', error: error.message });
    }
  }

  function requestConnect(profile, focus = true) {
    if (focus) setActive(profile.id);
    if (connections[profile.id]?.status === 'ready') return;
    if (connections[profile.id]?.status === 'trust' || connections[profile.id]?.status === 'connecting') return;
    if (!profile.hasSecret && profile.auth === 'password') {
      updateConnection(profile.id, { status: 'credentials' });
    } else {
      void connect(profile, {}, undefined, focus);
    }
  }

  async function closeTab(id, confirmed = false) {
    if (!confirmed && dirtyServices.current.has(id)) {
      setDialog({ kind: 'close', id });
      return;
    }
    try {
      await api.disconnect(id);
      setConnections(previous => {
        const updated = { ...previous };
        delete updated[id];
        return updated;
      });
      if (active === id) setActive(Object.keys(connections).find(other => other !== id) || null);
    } catch (error) { report(error); }
  }

  async function save(form) {
    const profile = await api.saveProfile(form);
    await refreshProfiles();
    setDialog(null);
    if (form.connect) {
      await connect(profile, { secret: form.secret, sudoSecret: form.sudoSecret });
    } else report('Профиль сохранён', 'success');
  }

  async function remove(profile) {
    try {
      await api.deleteProfile(profile.id);
      setSelected(previous => previous.filter(id => id !== profile.id));
      if (connections[profile.id]) await closeTab(profile.id, true);
      await refreshProfiles();
      setDialog(null);
      report('Профиль удалён', 'success');
    } catch (error) { report(error); }
  }

  function connectSelected() {
    const list = profiles.filter(profile => selected.includes(profile.id));
    if (list.length) {
      setActive(list[0].id);
      for (const profile of list) requestConnect(profile, false);
    }
  }

  const tabs = Object.keys(connections).map(id => profiles.find(profile => profile.id === id)).filter(Boolean);
  const online = tabs.filter(p => connections[p.id]?.status === 'ready').length;
  const themeIcon = { system: Laptop, dark: Moon, light: Sun };
  const ThemeIcon = themeIcon[theme] ?? Laptop;
  const themeLabels = { system: 'Системная', dark: 'Тёмная', light: 'Светлая' };

  return <ShortcutContext.Provider value={shortcuts}><div className="app">
    <header className="top">
      <div className="brand"><div className="brand-mark"><Network size={20} /></div><div><strong>XVEI Panel</strong><small>SSH Manager</small></div></div>
      <div className="top-actions">
        <span className="online-count"><i className={'status-dot' + (online ? ' ready' : '')} />{online} подключено</span>
        {updateInfo?.update && <button className="primary" onClick={() => { setSettingsPage('updates'); setDialog({ kind: 'settings' }); }}><Download size={16} />Доступна {updateInfo.latest}</button>}
        {agentOpen && <button className="show-servers" onClick={() => setAgentOpen(false)}><Server size={16} />Серверы</button>}
        {agent?.mcpUrl && <button aria-expanded={agentOpen} onClick={() => { setAgentMounted(true); setAgentOpen(value => !value); }}><Bot size={17} />AI агент</button>}
        <button className="icon-button" title="Настройки" aria-label="Настройки" onClick={() => setDialog({ kind: 'settings' })}><Settings size={19} /></button>
        <button className="icon-button" title="Справка" aria-label="Справка" onClick={() => setDialog({ kind: 'help' })}><CircleHelp size={18} /></button>
      </div>
    </header>
    <aside className="sidebar">
      <div className="sidebar-head"><div className="sidebar-title"><h2>Серверы</h2><span className="count">{profiles.length}</span></div><button className="icon-button add-button" title="Добавить сервер" aria-label="Добавить сервер" onClick={() => setDialog({ kind: 'profile' })}><Plus size={18} /></button></div>
      <label className="search"><Search size={16} /><input type="search" placeholder="Найти сервер" aria-label="Найти сервер" value={search}
        onKeyDown={event => {
          if (event.key === 'Enter' && search.trim() && filtered.length === 1 && !event.nativeEvent.isComposing) requestConnect(filtered[0]);
        }} onChange={event => setSearch(event.target.value)} /></label>
      <div className="server-list">
        {filtered.map(profile => {
          const status = connections[profile.id]?.status || '';
          return <div className={'server-row' + (active === profile.id ? ' current' : '')} key={profile.id}>
            <input type="checkbox" aria-label={'Выбрать ' + profile.label} checked={selected.includes(profile.id)} onChange={event => setSelected(previous => event.target.checked ? [...previous, profile.id] : previous.filter(id => id !== profile.id))} />
            <button className="server-name" type="button" onClick={() => requestConnect(profile)} title={profile.label + ' · ' + profile.username + '@' + profile.host + ':' + profile.port}>
              <i className={'status-dot ' + status} />
              <span><strong>{profile.label}</strong><small>{profile.username}@{profile.host}</small></span>
            </button>
            <button className="icon-button edit-profile" title="Настройки сервера" aria-label={'Настройки ' + profile.label} onClick={() => setDialog({ kind: 'profile', profile })}><Pencil size={14} /></button>
          </div>;
        })}
        {!filtered.length && <div className="sidebar-empty">{vault.loading ? 'Загрузка…' : search ? 'Серверы не найдены' : 'Список серверов пуст'}</div>}
      </div>
      <div className="sidebar-foot">
        {!!selected.length && <div className="inline"><button className="primary full" onClick={connectSelected}><Plug size={16} />Подключить ({selected.length})</button>
          <button className="icon-button" title="Снять выделение" aria-label="Снять выделение" onClick={() => setSelected([])}><X size={17} /></button></div>}
        <div className="vault-state"><ShieldCheck size={17} /><span>{vault.available ? 'Профили зашифрованы' : 'Профили на время сеанса'}</span></div>
      </div>
    </aside>
    <main className="main">
      {!!tabs.length && <nav className="tabs" aria-label="Подключения">
        {tabs.map(profile => <div key={profile.id} ref={active === profile.id ? activeTab : null} className={'tab' + (active === profile.id ? ' active' : '')}>
          <button title={profile.label} onClick={() => setActive(profile.id)} aria-current={active === profile.id ? 'page' : undefined}><i className={'status-dot ' + connections[profile.id].status} />{profile.label}</button>
          <button className="icon-button close-tab" title="Закрыть подключение" aria-label={'Закрыть ' + profile.label} disabled={connections[profile.id].status === 'connecting'} onClick={() => void closeTab(profile.id)}><X size={14} /></button>
        </div>)}
        <button className="icon-button tab-add" title="Добавить сервер" aria-label="Добавить сервер" onClick={() => setDialog({ kind: 'profile' })}><Plus size={17} /></button>
      </nav>}
      {vault.vaultError && <p className="banner warning">{vault.vaultError}</p>}
      <div className="content" id="workspace-content">
        {!active && <div className="welcome">
          <div className="welcome-mark"><Cable size={36} /></div>
          <h1>{profiles.length ? 'Выберите сервер' : 'Управление серверами'}</h1>
          <p>{profiles.length ? 'Выберите профиль в разделе «Серверы». Чтобы подключиться сразу к нескольким серверам, отметьте их в списке.' :
            'Добавьте SSH-профиль, чтобы управлять службами, редактировать конфигурации и работать в терминале.'}</p>
          <button className={profiles.length ? '' : 'primary'} onClick={() => setDialog({ kind: 'profile' })}><Plus size={18} />Добавить сервер</button>
        </div>}
        {tabs.map(profile => {
          const connection = connections[profile.id];
          return <div className="work-host" hidden={active !== profile.id} key={profile.id}>
            {connection.loaded && <div hidden={connection.status !== 'ready'}>
              <Workspace profile={profile} dark={dark} report={report} visible={active === profile.id}
                connected={connection.status === 'ready'} markDirty={markDirty} proposals={proposals.filter(item => item.serverId === profile.id)}
                dismissProposal={id => setProposals(previous => previous.filter(item => item.id !== id))} />
            </div>}
            {connection.status !== 'ready' &&
              <div className="connection-card">
                <div className="welcome-mark">{connection.status === 'connecting' ? <LoaderCircle className="spin" size={28} /> : <Server size={28} />}</div>
                <h1>{profile.label}</h1><p>{profile.username}@{profile.host}:{profile.port}</p>
                {connection.status === 'connecting' && <p>Подключение по SSH…</p>}
                {connection.status === 'trust' && <div className="trust"><h2>Подтвердите ключ сервера</h2><p>Сверьте отпечаток с отпечатком своего сервера.</p><code>{connection.fingerprint}</code><button className="primary" onClick={() => void connect(profile, connection.credentials, connection.fingerprint)}><ShieldCheck size={17} />Подтвердить и подключиться</button></div>}
                {['error', 'closed', 'credentials'].includes(connection.status) && <ConnectDialog profile={profile} error={connection.error} onConnect={credentials => connect(profile, credentials)} />}
              </div>}
          </div>;
        })}
      </div>
    </main>
    {(notice || stickyNotice) && <div className="toast-stack">
      {[stickyNotice, notice].filter(Boolean).map(message => <div key={message.type} role={message.type === 'error' ? 'alert' : 'status'} className={'toast ' + message.type}>
        {message.type === 'success' ? <CheckCircle2 size={18} /> : <CircleHelp size={18} />}<span>{message.message}</span>
        <button className="icon-button" title="Закрыть уведомление" aria-label="Закрыть уведомление"
          onClick={() => message === stickyNotice ? setStickyNotice(null) : setNotice(null)}><X size={16} /></button>
      </div>)}
    </div>}
    {dialog?.kind === 'profile' && <ProfileDialog profile={dialog.profile} available={vault.available}
      disabled={['connecting', 'ready'].includes(connections[dialog.profile?.id]?.status)}
      onClose={() => setDialog(null)} onSave={save} onRemove={profile => setDialog({ kind: 'remove', profile })} />}
    {dialog?.kind === 'remove' && <Modal title="Удалить профиль" onClose={() => setDialog(null)}><p>Удалить профиль «{dialog.profile.label}» с этого компьютера?</p><div className="dialog-actions"><button onClick={() => setDialog(null)}>Отмена</button><button className="danger" onClick={() => void remove(dialog.profile)}>Удалить</button></div></Modal>}
    {dialog?.kind === 'close' && <Modal title="Закрыть вкладку" onClose={() => setDialog(null)}><p>Закрыть подключение и сбросить неприменённые изменения?</p><div className="dialog-actions"><button onClick={() => setDialog(null)}>Отмена</button><button className="danger" onClick={() => { void closeTab(dialog.id, true); setDialog(null); }}>Закрыть</button></div></Modal>}
    {dialog?.kind === 'help' && <Modal title="Управление по SSH" onClose={() => setDialog(null)}>
      <ul className="help-list"><li><Plug size={18} />Нажмите на сервер для подключения. Отметьте несколько профилей, чтобы открыть их одновременно.</li><li><ArrowDownUp size={18} />Копируйте выделенные блоки в редакторе и вставляйте их в других вкладках.</li><li><TerminalIcon size={18} />Откройте «SSH», чтобы работать с сервером вручную.</li></ul>
    </Modal>}
    {agentMounted && agent && <AgentChat collapsed={!agentOpen} servers={tabs.filter(profile => connections[profile.id]?.status === 'ready')}
      initialServer={connections[active]?.status === 'ready' ? active : ''} settings={agent} proposals={proposals}
      close={() => setAgentOpen(false)} openServer={id => { setActive(id); }} />}
    {approval && <Modal title="Разрешение для AI агента" onClose={() => { if (!approvalBusy) { setApprovalBusy(true); api.approveAgent(approval.id, false).catch(report); } }}>
      <h3>{approval.message}</h3><pre className="output">{approval.detail}</pre>
      <div className="dialog-actions">{[[false, 'Отклонить'], [true, 'Разрешить один раз']].map(([allowed, label]) =>
        <button key={label} disabled={approvalBusy} onClick={() => { setApprovalBusy(true); api.approveAgent(approval.id, allowed).catch(report); }}>{label}</button>)}</div>
    </Modal>}
    {dialog?.kind === 'settings' && <Modal title="Настройки" onClose={() => { setDialog(null); setRecording(null); setShortcutError(''); }}>
      <nav className="settings-nav" aria-label="Разделы настроек">
        {Object.entries({ appearance: 'Оформление', shortcuts: 'Клавиши', updates: 'Обновления', agent: 'AI агент' }).map(([id, label]) =>
          <button key={id} className={settingsPage === id ? 'active' : ''} aria-current={settingsPage === id ? 'page' : undefined}
            onClick={() => { setSettingsPage(id); setRecording(null); setShortcutError(''); }}>{label}</button>)}
      </nav>
      {settingsPage === 'agent' && (agent ? <AgentSettings settings={agent} onSave={state => {
        setAgent(state);
        if (!state.enabled || state.permissionMode === 'read') setProposals([]);
      }} /> : <p role="status">Загрузка настроек AI…</p>)}
      {settingsPage === 'appearance' && <div className="profile-form">
        <label>Тема оформления<div className="theme-control"><ThemeIcon size={16} />
          <select aria-label="Тема оформления" value={theme} onChange={event => setTheme(event.target.value)}>
            {Object.entries(themeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select><ChevronDown size={13} /></div></label>
      </div>}
      {settingsPage === 'shortcuts' && <div className="profile-form">
        <p>Клавиши редактора. Нажмите на сочетание и введите новое; Escape отменяет ввод.</p>
        {Object.entries(shortcutLabels).map(([id, label]) => <div className="shortcut-row" key={id}>
          <span>{label}</span><button aria-label={`${label}: ${recording === id ? 'нажмите сочетание' : shortcuts[id]}`}
            aria-pressed={recording === id} onClick={() => { setRecording(id); setShortcutError(''); }}
            onKeyDown={event => { if (recording === id) recordShortcut(event, id); }}
            onBlur={() => setRecording(current => current === id ? null : current)}>{recording === id ? 'Нажмите клавиши…' : shortcuts[id]}</button>
        </div>)}
        {shortcutError && <p className="banner error" role="alert">{shortcutError}</p>}
        <div className="dialog-actions"><button onClick={() => { setShortcuts({ ...defaultShortcuts }); setRecording(null); setShortcutError(''); }}>Сбросить клавиши</button></div>
      </div>}
      {settingsPage === 'updates' && <div className="profile-form">
        <p>Версия приложения <strong>{version || '…'}</strong></p>
        <label className="check"><input type="checkbox" checked={autoUpdate} onChange={event => setAutoUpdate(event.target.checked)} />Автоматически проверять обновления</label>
        {updateError && <p className="banner error" role="alert">{updateError}</p>}
        {updateInfo && !updateError && <p role="status">{updateInfo.update ? 'Доступна версия ' + updateInfo.latest :
          updateInfo.latest ? 'Установлена актуальная версия.' : 'Опубликованных стабильных релизов пока нет.'}</p>}
        <div className="dialog-actions">
          <button disabled={checking} onClick={() => void checkUpdates()}><RefreshCw size={16} className={checking ? 'spin' : ''} />Проверить обновления</button>
          <button onClick={() => api.release(updateInfo?.latest).catch(report)}><Download size={16} />{updateInfo?.update ? 'Скачать с GitHub' : 'Релизы GitHub'}</button>
        </div>
      </div>}
    </Modal>}
  </div></ShortcutContext.Provider>;
}

createRoot(document.getElementById('root')).render(<App />);
