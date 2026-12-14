import React, { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, LayoutGrid, ArrowRight, BookOpen, Cable, Check, ChevronRight, CircleEllipsis, Clock3, FileCode2,
  GitCompareArrows, LoaderCircle, Lock, Network, Play, Plus, RefreshCw, RotateCcw, Save, Server, Square, SquareTerminal, Waves } from 'lucide-react';
import { diffLines } from 'diff';
import { inspectConfig } from '../app/config.mjs';
import { Modal } from './dialogs.jsx';
import { XrayForms } from './xray-forms.jsx';
import { XveiManagement } from './xvei-management.jsx';
import { Firewall } from './firewall.jsx';
import { SocksTests } from './socks-tests.jsx';
import { ShortcutContext } from './shortcut-context.jsx';
import { shortcutFromEvent } from './shortcuts.mjs';

const api = window.panel;
const Editor = lazy(() => import('./editor.jsx').then(module => ({ default: module.Editor })));
const Terminal = lazy(() => import('./terminal.jsx').then(module => ({ default: module.Terminal })));
const icons = { xray: Network, xdns: Cable, vaydns: Cable, hysteria: Waves, naive: Network, turnable: CircleEllipsis,
  wireguard: Cable, amneziawg: Cable, 'wireguard-wss': Cable, warp: Waves, tor: Network };
const statuses = { active: 'Работает', inactive: 'Остановлена', failed: 'Ошибка', activating: 'Запуск', deactivating: 'Остановка',
  running: 'Работает', exited: 'Остановлена', created: 'Создана', restarting: 'Перезапуск', dead: 'Ошибка', paused: 'Приостановлена' };
const statusLabel = service => statuses[service.state] || service.state || 'Неизвестно';
const serviceActions = { start: 'Запустить службу', stop: 'Остановить службу', restart: 'Перезапустить службу' };

export function Workspace({ profile, dark, report, visible, connected, markDirty, proposals, dismissProposal }) {
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState('overview');
  const [visited, setVisited] = useState([]);
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState('');
  const [withTerminal, setWithTerminal] = useState(false);
  const [withSocksTests, setWithSocksTests] = useState(false);
  const [capabilities, setCapabilities] = useState(null);
  const [xveiError, setXveiError] = useState('');
  const [xveiBusy, setXveiBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [reviewId, setReviewId] = useState('');
  const [xveiRequest, setXveiRequest] = useState(null);
  const proposal = proposals.find(item => item.id === reviewId);
  const drafts = useRef(new Set());
  const scanning = useRef(false);
  const recordDraft = React.useCallback((id, service, dirty) => {
    if (dirty) drafts.current.add(service);
    else drafts.current.delete(service);
    markDirty(id, service, dirty);
  }, [markDirty]);

  async function refresh() {
    if (scanning.current) return;
    scanning.current = true;
    setLoading(true);
    setError('');
    try {
      const [found, xvei] = await Promise.all([api.inventory(profile.id), api.xveiCapabilities(profile.id)
        .then(value => ({ value, error: '' }), error => ({ value: null, error: error.message }))]);
      setServices(found);
      setCapabilities(xvei.value);
      setXveiError(xvei.error);
      setScanned(true);
      setRevision(current => current + 1);
      setScreen(current => ['ssh', 'socks', 'xvei', 'ufw'].includes(current) || found.some(service => service.id === current) ? current : 'overview');
    } catch (error) { setError(error.message); }
    finally { scanning.current = false; setLoading(false); }
  }
  useEffect(() => { if (connected) void refresh(); }, [profile.id, connected]);
  useEffect(() => {
    if (!connected || !visible || screen !== 'overview' || !services.length) return;
    let current = true;
    let pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      const states = await Promise.all(services.map(async service => [service.id,
        await api.serviceState(profile.id, service.id).catch(() => '')]));
      if (current) setServices(previous => previous.map(service => ({ ...service, state: states.find(([id]) => id === service.id)?.[1] ?? service.state })));
      pending = false;
    };
    void poll();
    const timer = setInterval(poll, 5000);
    window.addEventListener('focus', poll);
    return () => { current = false; clearInterval(timer); window.removeEventListener('focus', poll); };
  }, [profile.id, connected, visible, screen, services.map(service => service.id).join('\n')]);

  function open(service) {
    setVisited(previous => previous.includes(service.id) ? previous : [...previous, service.id]);
    setScreen(service.id);
  }

  function review(item) {
    if (item.kind === 'xvei') setScreen('xvei');
    else {
      const service = services.find(service => service.id === item.serviceId);
      if (!service) { report('Служба не найдена. Обновите список служб.'); return; }
      open(service);
    }
    setReviewId(item.id);
  }

  return <div className="workspace">
    <div className="workspace-heading">
      <div className="workspace-identity"><div className="workspace-icon"><Server size={25} /></div><div><h1>{profile.label}</h1><p>{profile.username}@{profile.host}:{profile.port} <span>·</span> SSH</p></div></div>
      <button onClick={() => void refresh()} disabled={loading || xveiBusy} title="Обновить список служб"><RefreshCw size={17} className={loading ? 'spin' : ''} /><span>Обновить</span></button>
    </div>
    <nav className="workspace-nav" aria-label="Управление сервером">
      <button aria-current={screen === 'overview' ? 'page' : undefined} disabled={xveiBusy} onClick={() => setScreen('overview')}><LayoutGrid size={17} />Обзор</button>
      <button disabled={xveiBusy} aria-current={screen === 'xvei' ? 'page' : undefined} onClick={() => setScreen('xvei')}><Cable size={17} />Установка / XVEI</button>
      <button disabled={xveiBusy} aria-current={screen === 'ufw' ? 'page' : undefined} onClick={() => setScreen('ufw')}><Lock size={16} />UFW</button>
      <button disabled={xveiBusy} aria-current={screen === 'socks' ? 'page' : undefined} onClick={() => { setWithSocksTests(true); setScreen('socks'); }}><Activity size={16} />Тесты SOCKS</button>
      <button disabled={xveiBusy} aria-current={screen === 'ssh' ? 'page' : undefined} className="terminal-tab" onClick={() => { setWithTerminal(true); setScreen('ssh'); }}><SquareTerminal size={17} />SSH</button>
    </nav>
    {error && <p role="alert" className="banner error">{error}</p>}
    {connected && proposals.length > 0 && <section className="data-card agent-proposals" aria-label="Предложения AI">
      <h3>Предложения AI</h3>
      {proposals.map(item => <div className="data-row" key={item.id}>
        <span>{item.kind === 'config' ? item.file : item.kind === 'xvei' ? 'XVEI · ' + item.action :
          serviceActions[item.action] + ' · ' + (services.find(service => service.id === item.serviceId)?.label || item.serviceId)}</span>
        <button disabled={loading || xveiBusy} onClick={() => review(item)}>Открыть</button>
        <button onClick={() => dismissProposal(item.id)}>Отклонить</button>
      </div>)}
    </section>}
    <div hidden={screen !== 'overview'}>
      <div className="section-toolbar"><div className="section-title"><h2>Службы</h2><span className="count">{services.length}</span></div>
        {!!services.length && <button className="primary" onClick={() => setScreen('xvei')}><Plus size={16} />Добавить службу</button>}
      </div>
      {services.length ? <div className="service-grid">
        {services.map(service => {
          const Icon = icons[service.kind];
          return <button className="service-card" key={service.id} onClick={() => open(service)}>
            <div className="service-card-top"><span className="service-symbol"><Icon size={22} /></span><span className={'pill ' + service.state}><i className={'status-dot ' + (service.state === 'active' ? 'ready' : service.state)} />{statusLabel(service)}</span></div>
            <strong>{service.name}</strong><small>{service.label}</small>
            <span className="card-bottom"><span>{service.runtime === 'systemd' ? 'systemd' : 'Docker'}{service.readOnly && <Lock size={13} aria-label="Только чтение" />}</span><ArrowRight size={17} /></span>
          </button>;
        })}
      </div> : <div className="blank compact"><Server size={29} /><h2>{loading ? 'Поиск служб…' : 'Поддерживаемые службы не найдены'}</h2><p>{scanned ? 'Выберите службу: панель установит компоненты и применит настройки через XVEI.' : 'Панель проверяет службы на сервере.'}</p>
        {!loading && <button className="primary" onClick={() => setScreen('xvei')}><Plus size={16} />Установить службу</button>}</div>}
    </div>
    {services.filter(service => visited.includes(service.id)).map(service =>
      <div key={service.id} hidden={screen !== service.id}>
        <Service profileId={profile.id} serverHost={profile.host} service={service} dark={dark} report={report} refresh={refresh} markDirty={recordDraft} revision={revision}
          serverLabel={profile.label} proposal={proposal?.serviceId === service.id ? proposal : null} dismissProposal={dismissProposal}
          visible={visible && screen === service.id} owned={capabilities?.owned} openXvei={capabilities && ((action, form) => { setXveiRequest(action ? { action, form } : null); setScreen('xvei'); })} />
      </div>)}
    {screen === 'xvei' && <XveiManagement id={profile.id} capabilities={capabilities} problem={xveiError}
      services={services} request={xveiRequest} serverLabel={profile.label} proposal={proposal?.kind === 'xvei' ? proposal : null} dismissProposal={dismissProposal}
      hasDraft={() => Boolean(drafts.current.size)} onBusy={setXveiBusy}
      onMutation={refresh} report={report} />}
    {screen === 'ufw' && connected && <Firewall id={profile.id} />}
    {withSocksTests && connected && <div hidden={screen !== 'socks'}><SocksTests id={profile.id} revision={revision} /></div>}
    {withTerminal && connected && <div hidden={screen !== 'ssh'}><Suspense fallback={<p className="muted">Загрузка терминала…</p>}>
      <Terminal id={profile.id} visible={visible && screen === 'ssh'} report={report} />
    </Suspense></div>}
  </div>;
}

function DiffView({ original, draft, prepared }) {
  const parts = useMemo(() => prepared ?? diffLines(original, draft, { timeout: 500, maxEditLength: 3000 }), [original, draft, prepared]);
  if (!parts) return <p className="banner warning">Изменения слишком объёмные для предпросмотра.</p>;
  let count = 0;
  let truncated = false;
  const rows = [];
  for (const [index, part] of parts.entries()) {
    if (!part.added && !part.removed) continue;
    const lines = part.value.replace(/\n$/, '').split('\n');
    if (count + lines.length > 2000) truncated = true;
    const visible = lines.slice(0, Math.max(0, 2000 - count));
    count += visible.length;
    rows.push(<div key={index} className={part.added ? 'added' : 'removed'}>
      {visible.map((line, i) => <div key={i}><b>{part.added ? '+' : '−'}</b>{line}</div>)}
    </div>);
    if (count >= 2000) break;
  }
  return <><pre className="diff">{rows.length ? rows : 'Изменений нет'}</pre>{truncated && <p>Показаны первые 2000 изменённых строк.</p>}</>;
}

function Service({ profileId, serverHost, serverLabel, service, dark, report, refresh, markDirty, revision, visible, owned, openXvei, proposal, dismissProposal }) {
  const { save: saveShortcut } = useContext(ShortcutContext);
  const managedVpn = service.runtime === 'docker' && ['amneziawg', 'wireguard', 'wireguard-wss'].includes(service.kind);
  const operationsOnly = managedVpn || ['vaydns', 'warp', 'tor'].includes(service.kind) && !service.file;
  const [tab, setTab] = useState(operationsOnly ? 'log' : 'editor');
  const [base, setBase] = useState(null);
  const [draft, setDraft] = useState('');
  const [logs, setLogs] = useState('');
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [domain, setDomain] = useState('');
  const [dns, setDns] = useState('');
  const [geoError, setGeoError] = useState('');
  const [liveState, setLiveState] = useState('');
  const [stateError, setStateError] = useState('');
  useEffect(() => {
    if (!visible || busy) return;
    let current = true;
    let pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      try { const state = await api.serviceState(profileId, service.id); if (current) { setLiveState(state); setStateError(''); } }
      catch (error) { if (current) { setLiveState(''); setStateError(error.message); } }
      finally { pending = false; }
    };
    void poll();
    const timer = setInterval(poll, 5000);
    window.addEventListener('focus', poll);
    return () => { current = false; clearInterval(timer); window.removeEventListener('focus', poll); };
  }, [profileId, service.id, visible, busy]);
  const Icon = icons[service.kind];
  const dirty = Boolean(base && draft !== base.text);
  const readOnly = service.readOnly;
  const canApply = !busy && dirty && !readOnly;
  const configTab = tab === 'editor' || tab === 'forms';
  const isXray = service.kind === 'xray';
  const ownedTag = Object.entries(owned || {}).find(([, kind]) => kind === (service.kind === 'hysteria' ? 'hysteria2' : service.kind === 'xdns' ? 'vless-xdns' : service.kind))?.[0];
  const removeAction = managedVpn ? 'disable' :
    ['warp', 'tor'].includes(service.kind) ? 'remove-proxy' : ownedTag ? 'remove-inbound' : '';
  const geo = useMemo(() => {
    if (!isXray || !base) return undefined;
    const requests = new Map();
    return {
      load(file) {
        const cached = requests.get(file);
        if (cached && Date.now() < cached.expires) return cached.result;
        const entry = {
          expires: Date.now() + 120000,
          result: api.geoAssets(profileId, service.id, file).then(values => {
            setGeoError('');
            return values;
          }).catch(error => {
            requests.delete(file);
            setGeoError(error.message);
            return [];
          })
        };
        requests.set(file, entry);
        return entry.result;
      }
    };
  }, [profileId, service.id, isXray, base, revision]);
  useEffect(() => {
    markDirty(profileId, service.id, dirty);
    return () => markDirty(profileId, service.id, false);
  }, [dirty, profileId, service.id, markDirty]);

  const run = async action => {
    setBusy(true);
    setError('');
    try { await action(); } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  };
  const load = () => run(async () => {
    setGeoError('');
    const config = await api.config(profileId, service.id);
    setBase(config);
    setDraft(config.text);
  });
  const listBackups = () => run(async () => setBackups(await api.backups(profileId, service.id)));
  const loadLogs = () => run(async () => setLogs(await api.logs(profileId, service.id)));
  useEffect(() => { if (service.file && !dirty) void load(); }, [service.id, service.file, revision]);
  useEffect(() => { if (operationsOnly) void loadLogs(); }, [service.id, operationsOnly]);

  function validDraft() {
    try {
      inspectConfig(service.format, draft);
      setError('');
      return true;
    } catch (error) {
      setError(error.message);
      return false;
    }
  }

  function requestApply() {
    if (canApply && validDraft()) setConfirm({ kind: 'apply' });
  }

  useEffect(() => {
    if (!visible || !configTab || confirm) return;
    function handleSave(event) {
      if (shortcutFromEvent(event) !== saveShortcut || document.querySelector('dialog:modal')) return;
      event.preventDefault();
      event.stopPropagation();
      requestApply();
    }
    window.addEventListener('keydown', handleSave, true);
    return () => window.removeEventListener('keydown', handleSave, true);
  });

  const check = () => {
    if (!validDraft()) return;
    void run(async () => {
      const result = await api.apply(profileId, service.id, draft, base.hash, true);
      setConfirm({ kind: 'result', message: result.message });
    });
  };

  function performApply(content = draft, hash = base.hash, proposalId) {
    setConfirm(null);
    void run(async () => {
      const result = await api.apply(profileId, service.id, content, hash, false);
      setBase({ text: content, hash: result.hash });
      setDraft(content);
      if (proposalId) dismissProposal(proposalId);
      report('Конфигурация применена', 'success');
      await refresh();
    });
  }

  function reviewProposal() {
    if (proposal.kind === 'service') {
      if (service.controllable === false) { setError('Служба управляется внешней панелью.'); return; }
      setConfirm({ kind: 'action', action: proposal.action, state: liveState, label: serviceActions[proposal.action], proposalId: proposal.id });
      return;
    }
    if (readOnly || dirty || service.file !== proposal.file) {
      setError(dirty ? 'Сначала примените или сбросьте текущий черновик.' : 'Файл недоступен для этой правки.');
      return;
    }
    void run(async () => {
      const current = await api.config(profileId, service.id);
      if (current.hash !== proposal.baseHash) throw new Error('Файл изменился. Попросите агента подготовить новую правку.');
      const parts = diffLines(current.text, proposal.text, { timeout: 500, maxEditLength: 3000 });
      if (!parts || parts.reduce((count, part) => count + (part.added || part.removed ? part.count : 0), 0) > 2000) {
        throw new Error('Для полной проверки разбейте правку на несколько предложений.');
      }
      setConfirm({ kind: 'apply', proposalId: proposal.id, current, parts });
    });
  }

  return <section className="service-view">
    <div className="service-header">
      <div className="workspace-identity"><span className="service-symbol"><Icon size={19} /></span><div><h2>{service.name}</h2><p>{service.label} <span>·</span> {statusLabel({ state: liveState })}</p></div></div>
      <div className="inline service-actions">
        {isXray && <button disabled={busy || readOnly} onClick={() => setTab('forms')}><Network size={15} />Пользователи / ссылки</button>}
        {openXvei && <button disabled={busy} onClick={() => openXvei()}><Cable size={15} />Настройки / клиенты</button>}
        {openXvei && removeAction && <button className="danger-text" disabled={busy} onClick={() => openXvei(removeAction, { kind: service.kind, tag: ownedTag, name: service.name })}>Удалить</button>}
        {liveState === 'active' ?
          <button disabled={busy || service.controllable === false} onClick={() => setConfirm({ kind: 'action', state: liveState, action: 'stop', label: 'Остановить службу' })}><Square size={14} />Остановить</button> :
          <button disabled={busy || service.controllable === false || !['inactive', 'exited', 'failed', 'created', 'dead'].includes(liveState)} onClick={() => setConfirm({ kind: 'action', state: liveState, action: 'start', label: 'Запустить службу' })}><Play size={15} />Запустить</button>}
        <button disabled={busy || service.controllable === false || liveState !== 'active'} onClick={() => setConfirm({ kind: 'action', state: liveState, action: 'restart', label: 'Перезапустить службу' })}><RotateCcw size={15} />Перезапустить</button>
      </div>
    </div>
    {readOnly && service.reason && <p className="banner warning"><Lock size={16} />{service.reason}</p>}
    {error && <p className="banner error" role="alert">{error}</p>}
    {stateError && <p className="banner error" role="alert">{stateError}</p>}
    {busy && <p role="status"><LoaderCircle size={16} className="spin" /> Выполняется…</p>}
    {geoError && ['editor', 'forms'].includes(tab) && <p className="banner warning" role="status">{geoError}</p>}
    {proposal && <div className="section-toolbar">
      <button disabled={busy} onClick={reviewProposal}><GitCompareArrows size={16} />
        {proposal.kind === 'config' ? 'Проверить правку AI' : 'Проверить действие AI'}</button>
    </div>}
    <nav className="segments" aria-label={'Разделы ' + service.name}>
      {!operationsOnly && <button className={tab === 'editor' ? 'active' : ''} onClick={() => setTab('editor')}><FileCode2 size={16} />Конфигурация</button>}
      {service.kind === 'xray' && service.format !== 'yaml' && <button className={tab === 'forms' ? 'active' : ''} onClick={() => setTab('forms')}><Network size={16} />Подключения и правила</button>}
      <button className={tab === 'log' ? 'active' : ''} disabled={busy} onClick={() => { setTab('log'); void loadLogs(); }}><BookOpen size={16} />Журнал</button>
      {service.file && <button className={tab === 'backups' ? 'active' : ''} disabled={busy} onClick={() => { setTab('backups'); void listBackups(); }}><Clock3 size={16} />Копии</button>}
      {service.kind === 'xdns' && <button className={tab === 'dns' ? 'active' : ''} onClick={() => setTab('dns')}><Cable size={16} />DNS</button>}
    </nav>
    {configTab && <div className="section-toolbar config-toolbar">
      <code className="file-path" title={service.file}>{service.file || 'Путь к конфигу не определён'}</code>
      <div className="inline">
        {dirty && <span className="draft-tag">Черновик</span>}
        {service.file && <button className="icon-button" disabled={busy} title="Перечитать файл" aria-label="Перечитать файл" onClick={() => dirty ? setConfirm({ kind: 'reload' }) : void load()}>
          {busy ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}</button>}
        <button disabled={busy || !base || readOnly} onClick={check}><Check size={16} />Проверить</button>
        <button className="primary" disabled={!canApply} title={saveShortcut} aria-keyshortcuts={saveShortcut} onClick={requestApply}><Save size={16} />Применить</button>
      </div>
    </div>}
    {tab === 'editor' && (base
      ? <Suspense fallback={<p className="muted">Загрузка редактора…</p>}>
        <Editor value={draft} format={service.format} dark={dark} readOnly={readOnly || busy} onChange={setDraft} report={report}
          xray={isXray ? { geo } : undefined} />
      </Suspense>
      : <div className="blank compact"><FileCode2 size={28} /><p>{busy ? 'Чтение файла…' : 'Конфигурация недоступна'}</p></div>)}
    {tab === 'forms' && base && <XrayForms text={draft} update={setDraft} disabled={readOnly || busy} report={report}
      owned={owned} dark={dark} geo={geo} serverHost={serverHost} />}
    {tab === 'log' && <>
      <div className="section-toolbar"><h3>Последние записи</h3><button disabled={busy} onClick={() => void loadLogs()}><RefreshCw size={15} />Обновить</button></div>
      <pre className="output">{logs || (busy ? 'Загрузка…' : 'Журнал пуст')}</pre>
    </>}
    {tab === 'backups' && <>
      <div className="section-toolbar"><h3>Снимки перед применением</h3><button disabled={busy} onClick={() => void listBackups()}><RefreshCw size={15} />Обновить</button></div>
      {backups.length ? <ul className="backup-list">{backups.map(backup => <li key={backup}>
        <Clock3 size={16} /><code>{backup}</code>
        <button disabled={busy || readOnly} onClick={() => {
          if (dirty) setConfirm({ kind: 'backup', backup });
          else void openBackup(backup);
        }}>Открыть в редакторе<ChevronRight size={15} /></button>
      </li>)}</ul> : <p className="muted">{busy ? 'Загрузка…' : 'Резервных копий пока нет.'}</p>}
    </>}
    {tab === 'dns' && <form className="dns-form" onSubmit={event => {
      event.preventDefault();
      void run(async () => setDns(await api.dns(profileId, service.id, domain)));
    }}><label>Домен делегирования<input value={domain} onChange={event => setDomain(event.target.value)} placeholder="t.example.com" required /></label>
      <button className="primary" disabled={busy}><Activity size={16} />Проверить NS</button>{dns && <pre className="output">{dns}</pre>}</form>}
    {confirm && (!confirm.proposalId || proposal?.id === confirm.proposalId) && <Modal wide={confirm.kind === 'apply' || confirm.kind === 'result'} title={{
      apply: confirm.proposalId ? 'Подтвердить правку AI' : 'Применить изменения', reload: 'Перечитать конфигурацию', action: confirm.label,
      result: 'Результат проверки', backup: 'Открыть резервную копию'
    }[confirm.kind]} onClose={() => setConfirm(null)}>
      {confirm.proposalId && <p className="muted">{serverLabel} · {service.name}</p>}
      {confirm.kind === 'apply' && <><p className="diff-heading"><GitCompareArrows size={17} /><code>{service.file}</code></p>
        {['inactive', 'exited', 'failed', 'created'].includes(service.state) && <p className="banner warning">Служба остановлена. Панель сохранит конфигурацию без запуска службы.</p>}
        <DiffView original={confirm.current?.text ?? base.text} draft={confirm.proposalId ? proposal.text : draft} prepared={confirm.parts} /></>}
      {confirm.kind === 'action' && <p>{service.name} · {service.label}</p>}
      {confirm.kind === 'result' && <pre className="output">{confirm.message}</pre>}
      {confirm.kind === 'reload' && <p>Перечитать файл с сервера и сбросить изменения в редакторе?</p>}
      {confirm.kind === 'backup' && <p>Заменить текущий черновик содержимым копии «{confirm.backup}»?</p>}
      <div className="dialog-actions">
        {confirm.proposalId && <button className="push" onClick={() => { dismissProposal(confirm.proposalId); setConfirm(null); }}>Отклонить предложение</button>}
        <button onClick={() => setConfirm(null)}>{confirm.kind === 'result' ? 'Закрыть' : 'Отмена'}</button>
        {confirm.kind !== 'result' && <button className="primary" onClick={() => {
          const current = confirm;
          if (current.kind === 'apply') return current.proposalId ?
            performApply(proposal.text, current.current.hash, current.proposalId) : performApply();
          setConfirm(null);
          if (current.kind === 'reload') void load();
          if (current.kind === 'backup') void openBackup(current.backup);
          if (current.kind === 'action') void run(async () => {
            try {
              setLiveState(await api.action(profileId, service.id, current.action, current.state));
              if (current.proposalId) dismissProposal(current.proposalId);
              report('Действие службы выполнено: ' + current.label, 'success');
            } finally { await refresh(); }
          });
        }}>{confirm.kind === 'apply' ? 'Применить' : 'Подтвердить'}</button>}
      </div>
    </Modal>}
  </section>;

  async function openBackup(backup) {
    await run(async () => {
      const saved = await api.backup(profileId, service.id, backup);
      const current = await api.config(profileId, service.id);
      setBase(current);
      setDraft(saved.text);
      setTab('editor');
    });
  }
}
