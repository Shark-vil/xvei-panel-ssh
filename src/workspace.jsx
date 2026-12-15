import React, { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, LayoutGrid, BookOpen, Cable, Check, ChevronRight, CircleEllipsis, Clock3, FileCode2,
  GitCompareArrows, LoaderCircle, Lock, Network, Pencil, Play, Plus, RefreshCw, RotateCcw, Save, Server, Square, SquareTerminal, Waves } from 'lucide-react';
import { diffLines } from 'diff';
import { inspectConfig } from '../app/config.mjs';
import { Modal, address } from './dialogs.jsx';
import { keepDrafts } from './service-inventory.mjs';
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
  'vk-turn-vless': CircleEllipsis, 'vk-turn-wireguard': CircleEllipsis,
  wireguard: Cable, amneziawg: Cable, 'wireguard-wss': Cable, warp: Waves, tor: Network };
const statuses = { active: 'Работает', inactive: 'Остановлена', failed: 'Ошибка', activating: 'Запуск', deactivating: 'Остановка',
  missing: 'Недоступна', running: 'Работает', exited: 'Остановлена', created: 'Создана', restarting: 'Перезапуск', dead: 'Ошибка', paused: 'Приостановлена' };
const statusLabel = service => statuses[service.state] || service.state || 'Неизвестно';
const serviceActions = { start: 'Запустить службу', stop: 'Остановить службу', restart: 'Перезапустить службу' };

export function Workspace({ profile, dark, report, visible, connected, markDirty, proposals, dismissProposal }) {
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState('overview');
  const [visited, setVisited] = useState([]);
  const [filter, setFilter] = useState('all');
  const [withFirewall, setWithFirewall] = useState(false);
  const [pollError, setPollError] = useState('');
  const workspace = useRef(null);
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
  const scanning = useRef(null);
  const [firewallDirty, setFirewallDirty] = useState(false);
  const recordDraft = React.useCallback((id, service, dirty) => {
    if (service === 'ufw') setFirewallDirty(dirty);
    if (dirty) drafts.current.add(service);
    else drafts.current.delete(service);
    markDirty(id, service, dirty);
  }, [markDirty]);

  async function refresh() {
    if (scanning.current) return;
    const request = Symbol();
    scanning.current = request;
    setLoading(true);
    setPollError('');
    setError('');
    try {
      const [found, xvei] = await Promise.all([api.inventory(profile.id), api.xveiCapabilities(profile.id)
        .then(value => ({ value, error: '' }), error => ({ value: null, error: error.message }))]);
      if (scanning.current !== request) return;
      const next = keepDrafts(services, found, drafts.current);
      setServices(next);
      setCapabilities(xvei.value);
      setXveiError(xvei.error);
      setRevision(current => current + 1);
      setScreen(current => ['ssh', 'socks', 'xvei', 'ufw'].includes(current) || next.some(service => service.id === current) ? current : 'overview');
    } catch (error) {
      if (scanning.current === request) setError(error.message);
    } finally {
      if (scanning.current === request) { scanning.current = null; setLoading(false); }
    }
  }
  useEffect(() => {
    if (connected) void refresh();
    else { setCapabilities(null); setLoading(true); setXveiRequest(null); }
    return () => { scanning.current = null; };
  }, [profile.id, connected]);
  useEffect(() => { workspace.current.closest('.work-host').scrollTop = 0; }, [screen]);
  useEffect(() => {
    if (!connected || !visible || loading || error || screen !== 'overview' || !services.length) return;
    let current = true;
    let pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      const states = await Promise.all(services.filter(service => !service.stale).map(async service => {
        try { return { id: service.id, state: await api.serviceState(profile.id, service.id) }; }
        catch (error) { return { id: service.id, state: '', error: error.message }; }
      }));
      if (current) {
        setPollError(states.find(item => item.error)?.error || '');
        setServices(previous => previous.map(service => ({ ...service, state: states.find(item => item.id === service.id)?.state ?? service.state })));
      }
      pending = false;
    };
    void poll();
    const timer = setInterval(poll, 5000);
    window.addEventListener('focus', poll);
    return () => { current = false; clearInterval(timer); window.removeEventListener('focus', poll); };
  }, [profile.id, connected, visible, screen, loading, error, revision]);

  function open(service) {
    setVisited(previous => previous.includes(service.id) ? previous : [...previous, service.id]);
    setScreen(service.id);
  }

  function review(item) {
    if (item.kind === 'ufw') { setWithFirewall(true); setScreen('ufw'); }
    else if (item.kind === 'xvei') { setXveiRequest(null); setScreen('xvei'); }
    else {
      const service = services.find(service => service.id === item.serviceId);
      if (!service) { report('Служба не найдена. Обновите список служб.'); return; }
      open(service);
    }
    setReviewId(item.id);
  }

  const running = services.filter(service => service.state === 'active' || service.state === 'running');
  const other = services.filter(service => !running.includes(service));
  const shown = filter === 'all' ? services : filter === 'running' ? running : other;

  return <div className="workspace" ref={workspace}>
    <div className="workspace-heading">
      <div className="workspace-identity"><div className="workspace-icon"><Server size={25} /></div><div><h1>{profile.label}</h1><p>{address(profile)} <span>·</span> {profile.privilege === 'sudo' ? 'sudo' : 'SSH'}</p></div></div>
      <button onClick={() => void refresh()} disabled={loading || xveiBusy} title="Обновить список служб"><RefreshCw size={17} className={loading ? 'spin' : ''} /><span>Обновить</span></button>
    </div>
    <nav className="workspace-nav" aria-label="Управление сервером">
      <button aria-current={screen === 'overview' ? 'page' : undefined} className={services.some(service => service.id === screen) ? 'parent-section' : ''} disabled={xveiBusy} onClick={() => setScreen('overview')}><LayoutGrid size={17} />Обзор</button>
      <button disabled={xveiBusy} aria-current={screen === 'xvei' ? 'page' : undefined} onClick={() => { setXveiRequest(null); setScreen('xvei'); }}><Cable size={17} />Установка / XVEI</button>
      <button disabled={xveiBusy} aria-current={screen === 'ufw' ? 'page' : undefined} onClick={() => { setWithFirewall(true); setScreen('ufw'); }}><Lock size={16} />UFW{firewallDirty && <Pencil size={13} aria-label="Есть изменения" />}</button>
      <button disabled={xveiBusy} aria-current={screen === 'socks' ? 'page' : undefined} onClick={() => { setWithSocksTests(true); setScreen('socks'); }}><Activity size={16} />Тесты SOCKS</button>
      <button disabled={xveiBusy} aria-current={screen === 'ssh' ? 'page' : undefined} className="terminal-tab" onClick={() => { setWithTerminal(true); setScreen('ssh'); }}><SquareTerminal size={17} />Терминал</button>
    </nav>
    {error && <div role="alert" className="banner error scan-error">
      <span><strong>Не удалось обновить список служб.</strong> {error} {services.length > 0 && 'Показаны данные последней проверки.'}</span>
      <button onClick={() => void refresh()}>Повторить</button>
    </div>}
    {connected && proposals.length > 0 && <section className="data-card agent-proposals" aria-label="Предложения AI">
      <h3>Предложения AI</h3>
      {proposals.map(item => <div className="data-row" key={item.id}>
        <span>{item.kind === 'ufw' ? 'UFW · ' + item.changes.length : item.kind === 'config' ? item.file : item.kind === 'xvei' ? 'XVEI · ' + item.action :
          serviceActions[item.action] + ' · ' + (services.find(service => service.id === item.serviceId)?.label || item.serviceId)}</span>
        <button disabled={loading || xveiBusy} onClick={() => review(item)}>Открыть</button>
        <button onClick={() => dismissProposal(item.id)}>Отклонить</button>
      </div>)}
    </section>}
    <div hidden={screen !== 'overview'}>
      {pollError && <p role="alert" className="banner warning">Не удалось проверить состояние некоторых служб. {pollError}</p>}
      {services.length ? <>
        <div className="section-toolbar service-filters">
          <h2>Службы</h2>
          <div role="group" aria-label="Фильтр служб">
            {[['all', 'Все', services], ['running', 'Работают', running], ['other', 'Остальные', other]].map(([key, title, list]) =>
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{title} {list.length}</button>)}
          </div>
          <button disabled={loading || !!error} onClick={() => { setXveiRequest(null); setScreen('xvei'); }}><Plus size={16} />Добавить службу</button>
        </div>
        {shown.length ? <div className="service-list" aria-busy={loading}>
          {shown.map(service => {
            const Icon = icons[service.kind];
            return <button className="service-card" key={service.id} onClick={() => open(service)}>
              <span className="service-symbol"><Icon size={20} /></span>
              <span className="service-name"><strong>{service.name}</strong><small>{service.label}</small></span>
              <span className="service-runtime">{service.runtime === 'systemd' ? 'systemd' : 'Docker'}</span>
              <span className="service-mode">{drafts.current.has(service.id) ? <span className="draft-tag">Черновик</span> :
                !service.file ? <><BookOpen size={14} />Журнал</> : service.readOnly ? <><Lock size={14} />Просмотр</> : <><FileCode2 size={14} />Конфигурация</>}</span>
              <span className={'pill ' + service.state}><i className={'status-dot ' + (service.state === 'active' ? 'ready' : service.state)} />{statusLabel(service)}</span>
              <ChevronRight size={17} />
            </button>;
          })}
        </div> : <div className="blank"><p>Нет служб с таким состоянием.</p><button onClick={() => setFilter('all')}>Показать все</button></div>}
      </> : !error && <div className="blank compact" role="status">
        {loading ? <><LoaderCircle size={26} className="spin" /><h2>Поиск служб…</h2></> : <>
          <Server size={29} /><h2>Поддерживаемые службы не найдены</h2>
          <p>Проверьте установку вручную в терминале или добавьте службу через XVEI.</p>
          <button className="primary" onClick={() => { setXveiRequest(null); setScreen('xvei'); }}><Plus size={16} />Установить службу</button>
        </>}
      </div>}
    </div>
    {services.filter(service => visited.includes(service.id)).map(service =>
      <div key={JSON.stringify([service.id, service.file, service.format])} hidden={screen !== service.id}>
        <Service profileId={profile.id} serverHost={profile.host} service={service} dark={dark} report={report} refresh={refresh} markDirty={recordDraft} revision={revision}
          serverLabel={profile.label} proposal={proposal?.serviceId === service.id ? proposal : null} dismissProposal={dismissProposal}
          visible={connected && visible && screen === service.id} unavailable={loading || !!error || service.stale}
          discard={() => { drafts.current.delete(service.id); setScreen('overview'); void refresh(); }} owned={capabilities?.owned} openXvei={capabilities && ((action, form) => { setXveiRequest(action ? { action, form } : null); setScreen('xvei'); })} />
      </div>)}
    {screen === 'xvei' && loading && !xveiBusy && <p role="status">Проверка XVEI…</p>}
    {screen === 'xvei' && connected && (xveiBusy || (!loading && !error)) && <XveiManagement id={profile.id} capabilities={capabilities} problem={xveiError}
      services={services.filter(service => !service.stale)} request={xveiRequest} serverLabel={profile.label} proposal={proposal?.kind === 'xvei' ? proposal : null} dismissProposal={dismissProposal}
      hasDraft={() => Boolean(drafts.current.size)} onBusy={setXveiBusy}
      onMutation={refresh} report={report} />}
    {withFirewall && <div hidden={screen !== 'ufw'}><Firewall id={profile.id} connected={connected} markDirty={recordDraft}
      proposal={proposal?.kind === 'ufw' ? proposal : null} dismissProposal={dismissProposal} /></div>}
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
    if (count >= 2000) {
      truncated ||= parts.slice(index + 1).some(item => item.added || item.removed);
      break;
    }
  }
  return <><pre className="diff">{rows.length ? rows : 'Изменений нет'}</pre>{truncated && <p>Показаны первые 2000 изменённых строк.</p>}</>;
}

function Service({ profileId, serverHost, serverLabel, service, dark, report, refresh, markDirty, revision, visible, unavailable, discard, owned, openXvei, proposal, dismissProposal }) {
  const { save: saveShortcut } = useContext(ShortcutContext);
  const managedVpn = service.runtime === 'docker' && ['amneziawg', 'wireguard', 'wireguard-wss'].includes(service.kind);
  const operationsOnly = managedVpn || !service.file;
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
    if (!visible || unavailable) { setLiveState(''); setConfirm(null); return; }
    if (busy) return;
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
  }, [profileId, service.id, visible, busy, unavailable]);
  const Icon = icons[service.kind];
  const dirty = Boolean(base && draft !== base.text);
  const readOnly = service.readOnly || unavailable;
  const canApply = !busy && dirty && !readOnly;
  const configTab = tab === 'editor' || tab === 'forms';
  const isXray = service.kind === 'xray';
  const ownedTag = Object.entries(owned || {}).find(([, kind]) => kind === (service.kind === 'hysteria' ? 'hysteria2' : service.kind === 'xdns' ? 'vless-xdns' : service.kind))?.[0];
  const removeAction = managedVpn ? 'disable' :
    ['warp', 'tor'].includes(service.kind) ? 'remove-proxy' : ownedTag ? 'remove-inbound' : '';
  const geo = useMemo(() => {
    if (!isXray || !base || unavailable) return undefined;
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
  }, [profileId, service.id, isXray, base, revision, unavailable]);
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
  useEffect(() => {
    if (unavailable || busy) return;
    if (service.file && !dirty) void load();
    else if (operationsOnly) { setTab('log'); void loadLogs(); }
  }, [service.id, service.file, revision]);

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
      const result = await api.apply(profileId, service.id, content, hash, false, proposalId);
      setBase({ text: content, hash: result.hash });
      setDraft(content);
      if (proposalId) dismissProposal(proposalId);
      report('Конфигурация применена', 'success');
      await refresh();
    });
  }

  function reviewProposal() {
    if (proposal.kind === 'service') {
      if (!liveState) { setError('Дождитесь проверки состояния службы.'); return; }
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
      <div className="workspace-identity"><span className="service-symbol"><Icon size={19} /></span><div><h2>{service.name}</h2><p>{service.label} <span>·</span> {service.stale ? statuses.missing : statusLabel({ state: liveState })}</p></div></div>
      <div className="inline service-actions">
        {openXvei && !unavailable && <button disabled={busy} onClick={() => openXvei()}><Cable size={15} />Настройки / клиенты</button>}
        {openXvei && !unavailable && removeAction && <button className="danger-text" disabled={busy} onClick={() => openXvei(removeAction, { kind: service.kind, tag: ownedTag, name: service.name })}>Удалить</button>}
        {!service.stale && <>{liveState === 'active' ?
          <button disabled={busy || service.controllable === false} onClick={() => setConfirm({ kind: 'action', state: liveState, action: 'stop', label: 'Остановить службу' })}><Square size={14} />Остановить</button> :
          <button disabled={busy || service.controllable === false || !['inactive', 'exited', 'failed', 'created', 'dead'].includes(liveState)} onClick={() => setConfirm({ kind: 'action', state: liveState, action: 'start', label: 'Запустить службу' })}><Play size={15} />Запустить</button>}
        <button disabled={busy || service.controllable === false || liveState !== 'active'} onClick={() => setConfirm({ kind: 'action', state: liveState, action: 'restart', label: 'Перезапустить службу' })}><RotateCcw size={15} />Перезапустить</button></>}
      </div>
    </div>
    {service.stale && dirty && <button className="danger-text" onClick={() => setConfirm({ kind: 'discard' })}>Сбросить черновик</button>}
    {readOnly && service.reason && <p className="banner warning"><Lock size={16} />{service.reason}</p>}
    {error && <p className="banner error" role="alert">{error}</p>}
    {stateError && <p className="banner error" role="alert">{stateError}</p>}
    {busy && <p role="status"><LoaderCircle size={16} className="spin" /> Выполняется…</p>}
    {geoError && ['editor', 'forms'].includes(tab) && <p className="banner warning" role="status">{geoError}</p>}
    {proposal && !unavailable && <div className="section-toolbar">
      <button disabled={busy} onClick={reviewProposal}><GitCompareArrows size={16} />
        {proposal.kind === 'config' ? 'Проверить правку AI' : 'Проверить действие AI'}</button>
    </div>}
    <nav className="segments" aria-label={'Разделы ' + service.name}>
      {!operationsOnly && <button className={tab === 'editor' ? 'active' : ''} onClick={() => setTab('editor')}><FileCode2 size={16} />Конфигурация</button>}
      {isXray && service.file && service.format !== 'yaml' && <button className={tab === 'forms' ? 'active' : ''} onClick={() => setTab('forms')}><Network size={16} />Пользователи и правила</button>}
      <button className={tab === 'log' ? 'active' : ''} disabled={busy || unavailable} onClick={() => { setTab('log'); void loadLogs(); }}><BookOpen size={16} />Журнал</button>
      {service.file && <button className={tab === 'backups' ? 'active' : ''} disabled={busy || unavailable} onClick={() => { setTab('backups'); void listBackups(); }}><Clock3 size={16} />Копии</button>}
      {service.kind === 'xdns' && <button className={tab === 'dns' ? 'active' : ''} onClick={() => setTab('dns')}><Cable size={16} />DNS</button>}
    </nav>
    {configTab && <div className="section-toolbar config-toolbar">
      <code className="file-path" title={service.file}>{service.file || 'Путь к конфигу не определён'}</code>
      <div className="inline">
        {dirty && <span className="draft-tag">Черновик</span>}
        {service.file && <button className="icon-button" disabled={busy || unavailable} title="Перечитать файл" aria-label="Перечитать файл" onClick={() => dirty ? setConfirm({ kind: 'reload' }) : void load()}>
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
      <div className="section-toolbar"><h3>Последние записи</h3><button disabled={busy || unavailable} onClick={() => void loadLogs()}><RefreshCw size={15} />Обновить</button></div>
      <pre className="output">{logs || (busy ? 'Загрузка…' : 'Журнал пуст')}</pre>
    </>}
    {tab === 'backups' && <>
      <div className="section-toolbar"><h3>Резервные копии</h3>
        <button className="primary" disabled={busy || readOnly} onClick={() => void run(async () => {
          const id = await api.createBackup(profileId, service.id);
          setBackups(previous => [id, ...previous.filter(item => item !== id)]);
          report('Копия создана · ' + id, 'success');
        })}>Создать копию</button>
        <button disabled={busy || unavailable} onClick={() => void listBackups()}><RefreshCw size={15} />Обновить</button></div>
      <p className="muted">Копируется файл на сервере. Несохранённые изменения редактора в копию не входят.</p>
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
      <button className="primary" disabled={busy || unavailable}><Activity size={16} />Проверить NS</button>{dns && <pre className="output">{dns}</pre>}</form>}
    {confirm && (!confirm.proposalId || proposal?.id === confirm.proposalId) && <Modal wide={confirm.kind === 'apply' || confirm.kind === 'result'} title={{
      apply: confirm.proposalId ? 'Подтвердить правку AI' : 'Применить изменения', reload: 'Перечитать конфигурацию', action: confirm.label,
      discard: 'Сбросить черновик', result: 'Результат проверки', backup: 'Открыть резервную копию'
    }[confirm.kind]} onClose={() => setConfirm(null)}>
      <p className="muted">{serverLabel} · {service.name}</p>
      {confirm.kind === 'discard' && <p>Удалить локальные изменения {service.file}? Восстановить их будет нельзя.</p>}
      {confirm.kind === 'apply' && <><p className="diff-heading"><GitCompareArrows size={17} /><code>{service.file}</code></p>
        {['inactive', 'exited', 'failed', 'created'].includes(liveState) && <p className="banner warning">Служба остановлена. Панель сохранит конфигурацию без запуска службы.</p>}
        <DiffView original={confirm.current?.text ?? base.text} draft={confirm.proposalId ? proposal.text : draft} prepared={confirm.parts} /></>}
      {confirm.kind === 'action' && <p>{service.name} · {service.label}</p>}
      {confirm.kind === 'result' && <pre className="output">{confirm.message}</pre>}
      {confirm.kind === 'reload' && <p>Перечитать файл с сервера и сбросить изменения в редакторе?</p>}
      {confirm.kind === 'backup' && <p>Заменить текущий черновик содержимым копии «{confirm.backup}»?</p>}
      <div className="dialog-actions">
        {confirm.proposalId && <button className="push" onClick={() => { dismissProposal(confirm.proposalId); setConfirm(null); }}>Отклонить предложение</button>}
        <button onClick={() => setConfirm(null)}>{confirm.kind === 'result' ? 'Закрыть' : 'Отмена'}</button>
        {confirm.kind !== 'result' && <button className={['discard', 'reload'].includes(confirm.kind) || confirm.action === 'stop' ? 'danger' : 'primary'} disabled={unavailable && confirm.kind !== 'discard'} onClick={() => {
          const current = confirm;
          if (current.kind === 'apply') return current.proposalId ?
            performApply(proposal.text, current.current.hash, current.proposalId) : performApply();
          setConfirm(null);
          if (current.kind === 'discard') { setDraft(base.text); discard(); }
          if (current.kind === 'reload') void load();
          if (current.kind === 'backup') void openBackup(current.backup);
          if (current.kind === 'action') void run(async () => {
            try {
              setLiveState(await api.action(profileId, service.id, current.action, current.state, current.proposalId));
              if (current.proposalId) dismissProposal(current.proposalId);
              report('Действие службы выполнено: ' + current.label, 'success');
            } finally { await refresh(); }
          });
        }}>{confirm.label || ({ apply: 'Применить', discard: 'Сбросить', reload: 'Сбросить и перечитать', backup: 'Заменить черновик' })[confirm.kind]}</button>}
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
