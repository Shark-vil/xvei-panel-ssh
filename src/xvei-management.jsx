import React, { useEffect, useState } from 'react';
import { Cable, Copy, Plus, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { Modal } from './dialogs.jsx';
import { QrCode } from './qr-code.jsx';
import { RealityTarget } from './xray-input.jsx';
import { realityLinks } from './xray-links.mjs';
import { dnsKinds, inboundAvailable, vkTurnKinds } from '../app/xvei-kinds.mjs';

const api = window.panel;
const inbounds = {
  'vless-tcp-reality': 'VLESS TCP + REALITY + Vision',
  'vless-tls': 'VLESS TCP + TLS + Vision', 'vless-ws': 'VLESS WebSocket', 'vless-xhttp-reality': 'VLESS XHTTP + REALITY (без Vision)',
  'vless-xhttp-tls': 'VLESS XHTTP TLS', 'trojan-tcp': 'Trojan TCP', 'trojan-ws': 'Trojan WebSocket',
  'vmess-ws': 'VMess WebSocket', shadowsocks: 'Shadowsocks', hysteria2: 'Hysteria 2', naive: 'NaïveProxy',
  turnable: 'Turnable', 'vless-xdns': 'XDNS', vaydns: 'DNSTT / VayDNS',
  'vk-turn-vless': 'vk-turn-proxy · VLESS', 'vk-turn-wireguard': 'vk-turn-proxy · WireGuard',
  'socks-local': 'SOCKS5 на сервере', 'https-proxy': 'HTTPS-прокси', masque: 'MASQUE (HTTP/2)'
};
const ports = { 'vless-tcp-reality': 443, 'vless-xhttp-reality': 8443, shadowsocks: 5465, hysteria2: 443, naive: 8443, turnable: 56000 };
const ciphers = ['2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305',
  'aes-128-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305'];
const vpnNames = { amneziawg: 'AmneziaWG', wireguard: 'WireGuard по UDP', 'wireguard-wss': 'WireGuard over WSS' };
const tunnelNames = { anytls: 'AnyTLS', trusttunnel: 'TrustTunnel', shadowtls: 'ShadowTLS v3', tuic: 'TUIC' };
const vpnPorts = { amneziawg: 51820, 'wireguard-wss': 8443 };
const vpnRoutes = { direct: 'Напрямую', xray: 'Xray (SOCKS5)', warp: 'Cloudflare WARP', tor: 'Tor' };
const titles = { 'vaydns-route': 'Служба за DNS-туннелем', install: 'Установить XVEI', apply: 'Применить / восстановить службы', 'update-xvei': 'Обновить XVEI', 'add-inbound': 'Установить подключение', 'inbound-mode': 'Маршрутизация службы', enable: 'Включить VPN',
  port: 'Изменить публичный порт', 'add-client': 'Добавить клиента', disable: 'Отключить VPN',
  'revoke-client': 'Отозвать клиента', config: 'Конфигурация клиента', link: 'Ссылка клиента', command: 'Команда wstunnel',
  'remove-inbound': 'Удалить подключение XVEI', 'inbound-links': 'Клиентские ссылки XVEI',
  monitor: 'Мониторинг XVEI', 'monitor-init': 'Создать настройки мониторинга',
  'check-updates': 'Проверка обновлений XVEI', 'update-proxy': 'Обновление службы', route: 'Исходящий маршрут VPN',
  'vk-turn-update': 'Обновить vk-turn-proxy', 'vk-turn-call': 'Сменить ссылку на звонок',
  'tunnel-enable': 'Настроить туннель', 'tunnel-disable': 'Остановить туннель',
  'tunnel-add-client': 'Добавить клиента', 'tunnel-revoke-client': 'Отозвать клиента', 'tunnel-config': 'Профиль клиента',
  'client-add': 'Добавить пользователя', 'client-remove': 'Удалить пользователя', 'remove-proxy': 'Удалить исходящее подключение' };
const reads = ['tunnel-config', 'config', 'link', 'command', 'inbound-links', 'client-link', 'check-updates'];
const withOutput = [...reads, 'monitor', 'monitor-init', 'update-proxy', 'install', 'apply', 'update-xvei', 'vk-turn-update', 'vk-turn-call'];

export function XveiManagement({ id, capabilities, problem, services, request, hasDraft, onMutation, onBusy, report, serverLabel, proposal, dismissProposal }) {
  const [dialog, setDialog] = useState(null);
  const [proposalId, setProposalId] = useState(null);
  const [output, setOutput] = useState('');
  const [form, setForm] = useState({});
  const [modes, setModes] = useState(null);
  const [tunnels, setTunnels] = useState(null);
  const [tunnelKind, setTunnelKind] = useState('');
  async function loadTunnels() {
    setTunnels(await api.xveiAction(id, 'tunnel-list'));
  }

  useEffect(() => {
    let current = true;
    setTunnels(null);
    setTunnelKind('');
    if (capabilities?.tunnels) api.xveiAction(id, 'tunnel-list').then(result => {
      if (current) setTunnels(result);
    }).catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [id, capabilities?.tunnels]);
  const [selected, setSelected] = useState('');
  const [clients, setClients] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [clientTag, setClientTag] = useState('');
  const [inboundClients, setInboundClients] = useState([]);
  async function loadClients(tag) {
    setBusy(true); setError('');
    try { setInboundClients(await api.xveiAction(id, 'clients-list', { tag })); setClientTag(tag); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  async function loadVpn(mode) {
    if (!capabilities?.vpn) return;
    const summary = await api.xveiAction(id, 'vpn-summary');
    setModes(summary);
    setClients(mode && summary.some(item => item.kind === mode && item.enabled) ?
      await api.xveiAction(id, 'list', { kind: mode }) : []);
  }

  useEffect(() => {
    let current = true;
    if (capabilities?.vpn) api.xveiAction(id, 'vpn-summary').then(result => {
      if (current) setModes(result);
    }).catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [id, capabilities?.vpn]);

  async function reload(load) {
    setBusy(true);
    setError('');
    try { await load(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  function open(action, fields = {}, id = null) {
    setError('');
    setOutput('');
    setForm({ ...fields, openFirewall: false });
    setProposalId(id);
    setDialog(action);
  }
  useEffect(() => { if (request) open(request.action, request.form); }, [request]);
  const field = key => event => setForm(previous => ({ ...previous, [key]: event.target.value }));
  const modeInput = <label>Маршрутизация<select value={form.mode || 'xray'} onChange={field('mode')}>
    <option value="xray">Через Xray</option><option value="native">Напрямую</option>
  </select></label>;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const readOnly = reads.includes(dialog);
    if (!readOnly && hasDraft()) { setError('Сначала примените или сбросьте черновики конфигурации сервера.'); return; }
    setBusy(true);
    setError('');
    if (!readOnly) onBusy(true);
    try {
      const result = await api.xveiAction(id, dialog, form, proposalId);
      if (proposalId) dismissProposal(proposalId);
      if (realityExport) setOutput(realityLinks(result.trim(), form.tag, form.host));
      else if (withOutput.includes(dialog) || dialog === 'add-inbound' && kind === 'vaydns')
        setOutput(result.trim() || 'Операция завершена.');
      else setDialog(null);
      if (!readOnly) {
        await onMutation();
        report('Операция XVEI завершена', 'success');
        if (dialog.startsWith('tunnel-')) {
          await loadTunnels();
          if (dialog === 'tunnel-enable') setTunnelKind(form.kind);
        }
        if (['client-add', 'client-remove'].includes(dialog)) await loadClients(form.tag);
        if (['enable', 'port', 'disable', 'add-client', 'revoke-client', 'route'].includes(dialog)) await loadVpn(selected);
      }
    } catch (error) {
      setError(error.message);
      if (!readOnly) await onMutation();
    } finally { setBusy(false); if (!readOnly) onBusy(false); }
  }

  const inbound = dialog === 'add-inbound';
  const destructive = /remove|revoke|disable/.test(dialog);
  const kind = form.kind;
  const clientInbounds = capabilities?.clientInbounds || {};
  const owned = capabilities?.owned || {};
  const connections = { ...owned, ...clientInbounds };
  const vkTurnProfile = output && ['inbound-links', 'vk-turn-call'].includes(dialog) &&
    vkTurnKinds.includes(owned[form.tag]) ? JSON.parse(output) : null;
  const realityExport = ['client-link', 'inbound-links'].includes(dialog) && clientInbounds[form.tag]?.reality;
  const profileOutput = output && !vkTurnProfile && (['link', 'config', 'inbound-links', 'client-link', 'tunnel-config'].includes(dialog) ||
    dialog === 'add-inbound' && kind === 'vaydns');
  const links = [];
  const parameters = [];
  if (profileOutput) {
    for (const line of output.split(/\r?\n/)) {
      if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(line.trim())) links.push(line.trim());
      else parameters.push(line);
    }
    if (dialog === 'tunnel-config' && ['anytls', 'tuic'].includes(kind)) {
      const node = JSON.parse(output).outbounds[0];
      const auth = node.uuid ? encodeURIComponent(node.uuid) + ':' : '';
      const query = new URLSearchParams({ sni: node.tls.server_name });
      if (node.tls.alpn) query.set('alpn', node.tls.alpn.join(','));
      links.push(kind + '://' + auth + encodeURIComponent(node.password) + '@' +
        node.server + ':' + node.server_port + '?' + query + '#' + encodeURIComponent(form.client));
    }
  }
  const uniqueLinks = [...new Set(links)];
  const configText = parameters.join('\n').trim();
  return <div className="forms">
    {proposal && <div className="inline">
      <button disabled={busy} onClick={() => {
        open(proposal.action, proposal.form, proposal.id);
      }}>Проверить предложение AI · {titles[proposal.action]}</button>
    </div>}
    {error && !dialog && <p className="banner error" role="alert">{error}</p>}
    {!capabilities && <section className="data-card"><h3>Установка служб</h3>
      {problem ? <p className="banner error" role="alert">{problem}</p> : <>
        <p>Чтобы добавить службы, установите XVEI. Для работы с уже установленными службами откройте «Обзор».</p>
        <button className="primary" disabled={busy} onClick={() => open('install')}>Установить XVEI</button>
      </>}
    </section>}
    {capabilities && <>
    <section className="data-card">
      <div className="section-toolbar"><h3><Cable size={17} />Подключения XVEI</h3>
        {capabilities.vkTurn && Object.values(owned).some(kind => vkTurnKinds.includes(kind)) &&
          <button disabled={busy} onClick={() => open('vk-turn-update')}><RefreshCw size={15} />Обновить vk-turn-proxy</button>}
        <button className="primary" disabled={busy || !capabilities.inbound} onClick={() => open('add-inbound', capabilities.tcpReality ?
          { kind: 'vless-tcp-reality', port: 443, mode: 'xray' } : { kind: 'vless-tls', mode: 'xray' })}><Plus size={16} />Добавить подключение</button>
      </div>
      {!capabilities.inbound && <p className="muted">Обновите XVEI для установки подключений из панели.</p>}
      {capabilities.configError ? <p role="alert">Не удалось прочитать config.json. Проверьте синтаксис и права доступа к файлу.</p> : capabilities.inbound && !Object.keys(connections).length && <p>Управляемых подключений пока нет.</p>}
      {Object.keys(connections).map(tag => {
        const managed = Object.hasOwn(owned, tag);
        const kind = managed ? owned[tag] : '';
        const client = Object.hasOwn(clientInbounds, tag) && clientInbounds[tag];
        const description = client ? [client.protocol.toUpperCase(), client.network, client.reality && 'REALITY'].filter(Boolean).join(' · ') : inbounds[kind] || kind;
        const service = capabilities.existing?.[kind];
        return <div className="data-row" key={tag}>
          <span><strong>{tag}</strong><small>{description}{!managed && ' · Из config.json, только чтение'}{service?.tag === tag ? ' · ' + service.mode : ''}</small>
            {capabilities.edited?.includes(kind) && <small>{capabilities.installedEndpoints ?
              'Конфигурация отличается от настроек XVEI. Проверьте сертификат и порт.' :
              'Перед получением ссылок и применением настроек обновите XVEI на сервере.'}</small>}</span>
          {service?.tag === tag && <button disabled={busy} onClick={() => open('inbound-mode', service)}>Изменить режим</button>}
          <button disabled={busy} onClick={() => open('inbound-links', { tag })}>{kind === 'vaydns' ? 'Ссылка и параметры' :
            kind === 'masque' || vkTurnKinds.includes(kind) ? 'Конфигурация клиента' : 'Все ссылки'}</button>
          {capabilities.vkTurn && vkTurnKinds.includes(kind) && <button disabled={busy}
            onClick={() => open('vk-turn-call', { tag })}>Сменить ссылку</button>}
          {kind === 'vaydns' && capabilities.vaydnsRoute && <button disabled={busy}
            onClick={() => open('vaydns-route', { backend: 'socks', backendPort: 10808 })}>Маршрут</button>}
          {capabilities.clients && client && <button disabled={busy} onClick={() => void loadClients(tag)}>Пользователи</button>}
          {managed && <button disabled={busy} className="icon-button danger-text" aria-label={'Удалить ' + tag} title="Удалить подключение"
            onClick={() => open('remove-inbound', { tag })}><Trash2 size={15} /></button>}
        </div>;
      })}
    </section>
    {capabilities.tunnels && <section className="data-card">
      <div className="section-toolbar"><h3><Cable size={17} />Туннели</h3>
        <button disabled={busy || (!tunnels && !error)} onClick={() => void reload(loadTunnels)}><RefreshCw size={15} />Обновить</button>
      </div>
      {!tunnels && !error && <p className="muted" role="status">Загрузка туннелей…</p>}
      {tunnels?.length === 0 && <p>Туннели не найдены.</p>}
      {tunnels?.map(tunnel => <div key={tunnel.kind}>
        <div className="data-row">
          <span><strong>{tunnelNames[tunnel.kind]}</strong>
            <small>{tunnel.active ? 'Запущен' : tunnel.host ? 'Остановлен' : 'Не настроен'}
              {tunnel.host && ' · ' + tunnel.host + ':' + tunnel.port + '/' + tunnel.protocol}</small></span>
          {tunnel.host && <button disabled={busy} aria-expanded={tunnelKind === tunnel.kind}
            onClick={() => setTunnelKind(tunnelKind === tunnel.kind ? '' : tunnel.kind)}>Клиенты</button>}
          <button disabled={busy} onClick={() => open('tunnel-enable', {
            ...tunnel, host: tunnel.host || capabilities.domainName || '', originalHost: tunnel.host,
            originalHandshake: tunnel.handshake, tunnelRoute: capabilities.tunnelRoute ? (tunnel.socksPort ? 'socks' : 'direct') : '',
            socksPort: tunnel.socksPort || 10808
          })}>{tunnel.active ? 'Настроить' : 'Запустить'}</button>
          {tunnel.active && <button disabled={busy} onClick={() => open('tunnel-disable', tunnel)}>Остановить</button>}
        </div>
        {tunnelKind === tunnel.kind && <div className="detail-body">
          <button disabled={busy} onClick={() => open('tunnel-add-client', tunnel)}><Plus size={15} />Клиент</button>
          {tunnel.clients.map(client => <div key={client} className="data-row">
            <span>{client}</span>
            <button disabled={busy} onClick={() => open('tunnel-config', { ...tunnel, client })}>
              {tunnel.kind === 'shadowtls' ? 'Конфигурация' : 'Ссылка и профиль'}
            </button>
            {tunnel.clients.length > 1 && <button disabled={busy} className="icon-button danger-text"
              aria-label={'Отозвать ' + client} title="Отозвать клиента"
              onClick={() => open('tunnel-revoke-client', { ...tunnel, client })}><Trash2 size={15} /></button>}
          </div>)}
        </div>}
      </div>)}
    </section>}
    {clientTag && Object.hasOwn(clientInbounds, clientTag) && <section className="data-card"><div className="section-toolbar"><h3>Пользователи · {clientTag}</h3>
      {Object.hasOwn(owned, clientTag) && <button disabled={busy} onClick={() => open('client-add', { tag: clientTag })}><Plus size={15} />Пользователь</button>}</div>
      {!capabilities.clientLink && <p className="muted">Для персональных ссылок и QR-кодов нужна версия XVEI с командой client link.</p>}
      {!inboundClients.length && <p>Пользователей пока нет.</p>}
      {inboundClients.map((client, index) => <div className="data-row" key={index}><span>{client.name || 'Без имени'}</span>
        {capabilities.clientLink && client.name && <button disabled={busy} onClick={() => open('client-link', { tag: clientTag, client: client.name })}>Ссылка / QR</button>}
        {Object.hasOwn(owned, clientTag) && <button disabled={busy || !client.name} className="danger-text" onClick={() => open('client-remove', { tag: clientTag, client: client.name })}>Удалить</button>}
      </div>)}
    </section>}
    <section className="data-card">
      <div className="section-toolbar"><h3><Shield size={17} />VPN</h3>
        {capabilities.vpn && <button disabled={busy || (!modes && !error)} onClick={() => void reload(() => loadVpn(selected))}><RefreshCw size={15} />Обновить</button>}
      </div>
      {!capabilities.vpn && <p className="muted">Для AmneziaWG и WireGuard over WSS нужна версия XVEI с командой vpn.</p>}
      {capabilities.vpn && !modes && !error && <p role="status">Загрузка VPN…</p>}
      {modes?.length === 0 && <p>Список VPN пуст. Проверьте вывод xvei vpn list.</p>}
      {modes?.map(mode => <div key={mode.kind}>
        <div className="data-row"><span><strong>{vpnNames[mode.kind]}</strong><small>{mode.enabled ? mode.detail : 'Отключён'}</small>
          {mode.enabled && capabilities.vpnRouting && <small>{vpnRoutes[mode.route]}</small>}</span>
          {mode.enabled ? <>
            <button disabled={busy} onClick={() => { setSelected(mode.kind); setClients([]); void reload(() => loadVpn(mode.kind)); }}>Клиенты</button>
            <button disabled={busy} onClick={() => open('port', mode)}>Порт</button>
            {capabilities.vpnRouting && <button disabled={busy} onClick={() => open('route', mode)}>Маршрут</button>}
            <button disabled={busy} className="danger-text" onClick={() => open('disable', mode)}>Отключить</button>
          </> : <button disabled={busy} onClick={() => open('enable', { kind: mode.kind, port: vpnPorts[mode.kind] })}>Включить</button>}
        </div>
        {mode.enabled && selected === mode.kind && <div className="detail-body">
          <div className="inline">
            <button disabled={busy} onClick={() => open('add-client', mode)}><Plus size={15} />Клиент</button>
            {mode.kind === 'wireguard-wss' && <button disabled={busy} onClick={() => open('command', mode)}>Команда wstunnel</button>}
          </div>
          {clients.map(client => <div key={client.name} className="data-row">
            <span>{client.name}<small>{client.ip}</small></span>
            <button disabled={busy} onClick={() => open('config', { ...mode, client: client.name })}>Конфиг</button>
            {mode.kind !== 'wireguard' && <button disabled={busy} onClick={() => open('link', { ...mode, client: client.name })}>Ссылка</button>}
            <button disabled={busy} className="icon-button danger-text" title="Отозвать клиента" aria-label="Отозвать клиента"
              onClick={() => open('revoke-client', { ...mode, client: client.name })}><Trash2 size={15} /></button>
          </div>)}
        </div>}
      </div>)}
    </section>
    <section className="data-card">
      <div className="section-toolbar"><h3>Обслуживание сервера</h3></div>
      <div className="inline">
        <button disabled={busy} onClick={() => open('apply')}>Применить / восстановить службы</button>
        <button disabled={busy} onClick={() => open('update-xvei')}>Обновить XVEI</button>
        {capabilities.monitor && <><button disabled={busy} onClick={() => open('monitor')}>Запустить мониторинг</button>
          <button disabled={busy} onClick={() => open('monitor-init')}>Создать настройки мониторинга</button></>}
        {capabilities.checkUpdates && <button disabled={busy} onClick={() => open('check-updates')}>Проверить обновления</button>}
        {capabilities.proxyUpdates && services.filter(service => ['warp', 'tor'].includes(service.kind)).map(service =>
          <React.Fragment key={service.id}><button disabled={busy} onClick={() => open('update-proxy', service)}>Обновить {service.name}</button>
            <button disabled={busy} className="danger-text" onClick={() => open('remove-proxy', service)}>Удалить {service.name}</button></React.Fragment>)}
      </div>
    </section>
    </>}
    {dialog && (!proposalId || proposal?.id === proposalId) && <Modal title={dialog === 'client-link' ? 'Ссылка · ' + form.client : titles[dialog]} wide={Boolean(output)}
      onClose={() => { if (!busy) { setDialog(null); setOutput(''); } }}>
      <form className="profile-form" onSubmit={event => {
        if (output) { event.preventDefault(); return; }
        void submit(event);
      }}>
        <fieldset disabled={busy}>
          <p className="muted">{serverLabel}{proposalId && ' · Предложение AI'}</p>
          {dialog === 'install' && !output && <p>Установить XVEI с GitHub и подготовить зависимости? После установки выберите службу и задайте её параметры здесь. Существующий Xray будет принят под управление без замены конфигурации.</p>}
          {dialog === 'apply' && !output && <p>Повторить применение сохранённых настроек, проверить конфигурации и запустить службы? Активные службы могут быть перезапущены.</p>}
          {dialog === 'update-xvei' && !output && <p>Загрузить текущую версию XVEI с GitHub? После обновления возможности сервера будут перечитаны.</p>}
          {dialog === 'vk-turn-update' && !output && <p>Установить актуальную версию vk-turn-proxy? Активные службы vk-turn-proxy будут перезапущены.</p>}
          {dialog === 'vk-turn-call' && !output && <label>Новая ссылка на звонок
            <input type="url" required value={form.dest || ''} onChange={field('dest')} placeholder="https://vk.com/call/join/…" />
            <small>Замените команду запуска на клиенте после сохранения.</small></label>}
          {inbound && <>
            <label>Тип подключения<select value={kind} onChange={event => {
              const next = event.target.value;
              setForm(previous => ({ ...previous, kind: next, port: ports[next] || '', domain: '', email: '',
                nameserver: '', listen: '',
                dest: next.endsWith('-reality') && kind.endsWith('-reality') ? previous.dest : '', method: ciphers[0], mode: previous.mode || 'xray' }));
            }}>{Object.entries(inbounds).filter(([id]) => inboundAvailable(capabilities, id))
              .map(([id, label]) => <option value={id} key={id} disabled={id === 'vless-tcp-reality' && !capabilities.tcpReality}>{label}</option>)}</select></label>
            <label>Тег<input value={form.tag || ''} onChange={field('tag')} placeholder="По умолчанию XVEI" /></label>
            {kind.endsWith('-reality') && <RealityTarget value={form.dest || ''} onChange={field('dest')} />}
            {kind === 'turnable' && <label>Ссылка или ID звонка VK
              <input value={form.dest || ''} onChange={field('dest')} required placeholder="https://vk.com/call/join/…" />
              <small>VK видит IP-адрес сервера.</small></label>}
            {vkTurnKinds.includes(kind) && <>
              <label>Ссылка на звонок<input type="url" required value={form.dest || ''} onChange={field('dest')}
                placeholder="https://vk.com/call/join/…" /></label>
              <label>Публичный UDP-порт<input type="number" min="1" max="65535" value={form.port || ''} onChange={field('port')}
                placeholder="Автоматически, начиная с 56000" /></label>
            </>}
            {kind === 'shadowsocks' && <label>Шифр<select value={form.method} onChange={field('method')}>
              {[...new Set([...ciphers, form.method].filter(Boolean))].map(cipher => <option key={cipher}>{cipher}</option>)}</select></label>}
            {['hysteria2', 'naive', 'turnable'].includes(kind) && modeInput}
            {['vless-tls', 'vless-ws', 'vless-xhttp-tls', 'trojan-tcp', 'trojan-ws', 'vmess-ws', 'naive', 'https-proxy', 'masque', 'vk-turn-vless'].includes(kind) && !capabilities.domain && <>
              <label>Домен сервера<input required value={form.domain || ''} onChange={field('domain')} placeholder="vpn.example.com" /></label>
              <label>Email для Let's Encrypt<input type="email" value={form.email || ''} onChange={field('email')} placeholder="admin@ваш-домен" /></label>
            </>}
            {['https-proxy', 'masque'].includes(kind) && <small>В Cloudflare выберите DNS only. Для сертификата Let’s Encrypt нужен доступ к TCP 80 и A-запись домена, указывающая на сервер.</small>}
            {['socks-local', 'https-proxy', 'masque'].includes(kind) && <>
              {kind === 'socks-local' && <small>Доступен на 127.0.0.1 сервера. Для доступа с компьютера используйте SSH-перенаправление порта. XVEI создаст пароль.</small>}
              <label>TCP-порт<input type="number" min="1" max="65535" value={form.port || ''} onChange={field('port')}
                placeholder={kind === 'socks-local' ? 'Автоматически, начиная с 1080' : 'Автоматически, начиная с 8443'} /></label>
            </>}
            {dnsKinds.includes(kind) && <>
              <label>Делегируемый поддомен<input value={form.domain || ''} onChange={field('domain')} required placeholder="t.example.org" /></label>
              <label>Имя DNS-сервера<input value={form.nameserver || ''} onChange={field('nameserver')} required={kind === 'vless-xdns'} placeholder="ns.example.org" /></label>
              {kind === 'vaydns' && <small>Если поле пустое, XVEI подставит ns1 в родительской зоне. Для dns.example.org это ns1.example.org.</small>}
              <label>Публичный IPv4<input value={form.publicIp || ''} onChange={field('publicIp')} required placeholder="IPv4 из A-записи DNS-сервера" /></label>
              <small>В DNS-зоне создайте NS от поддомена к имени DNS-сервера и A от имени DNS-сервера к публичному IPv4 (DNS only). Пример NS: t.example.org → ns.example.org.</small>
              <label>IPv4 интерфейса для UDP 53<input value={form.listen || ''} onChange={field('listen')} placeholder="Определить автоматически" />
                <small>Оставьте пустым, чтобы панель выбрала адрес на сервере. При нескольких адресах можно указать нужный вручную.</small></label>
            </>}
            {kind === 'vaydns' && <>
              <label>Режим клиента<select value={form.dnsMode || 'dnstt'} onChange={field('dnsMode')}>
                <option value="dnstt">Совместимый с DNSTT</option><option value="vaydns">VayDNS</option>
              </select></label>
              <small>В клиенте выберите SSH как сервер за туннелем и используйте свои SSH-учётные данные. XDNS и другие службы, которым нужен UDP 53, могут конфликтовать с этим подключением.</small>
              <details><summary>Нестандартный порт SSH</summary>
                <label>Локальный порт SSH на сервере<input type="number" min="1" max="65535" value={form.sshPort || ''} onChange={field('sshPort')} placeholder="22" /></label>
              </details>
            </>}
            <p className="muted">XVEI применит подключение сразу и при необходимости перезапустит службы.</p>
          </>}
          {dialog === 'inbound-mode' && <><p>{form.tag}</p>{modeInput}</>}
        {dialog === 'remove-inbound' && <p>Удалить «{form.tag}» на этом сервере? XVEI применит изменение сразу.</p>}
          {(dialog === 'enable' || dialog === 'port' || inbound && ports[kind]) &&
            <label>Публичный порт<input type="number" min="1" max="65535" value={form.port || ''} onChange={field('port')}
              required={dialog !== 'enable' || kind !== 'wireguard'}
              placeholder={dialog === 'enable' && kind === 'wireguard' ? 'Автоматически, начиная с 51821' : undefined} /></label>}
          {dialog === 'enable' && <>
            <label>{kind === 'wireguard-wss' ? 'DNS-имя для WSS' : 'DNS-имя или IPv4'}<input value={form.host || ''} onChange={field('host')} required placeholder="vpn.example.org" /></label>
            {kind === 'wireguard-wss' && <label>Email для сертификата<input type="email" placeholder="admin@example.org" value={form.email || ''} onChange={field('email')} /></label>}
            <p className="muted">XVEI настроит VPN на этом сервере.</p>
          </>}
          {dialog === 'add-client' && <label>Имя клиента<input required maxLength={32} placeholder="Например, phone-1" value={form.client || ''} onChange={field('client')} /></label>}
          {dialog === 'tunnel-enable' && <>
            <p>{tunnelNames[kind]}</p>
            <label>Домен сервера<input required value={form.host || ''} onChange={field('host')} placeholder="vpn.example.com" />
              <small>DNS-имя, которое указывает на этот сервер.
                {kind !== 'shadowtls' && ' Нужен действующий сертификат в /etc/letsencrypt/live/ для этого имени.'}</small></label>
            <label>{form.protocol.toUpperCase()}-порт<input type="number" min="1" max="65535" required
              value={form.port || ''} onChange={field('port')} /></label>
            {kind === 'shadowtls' && <details open={Boolean(form.originalHandshake)}>
              <summary>Сервер TLS-рукопожатия</summary>
              <label>DNS-имя HTTPS-сервера<input value={form.handshake || ''} onChange={field('handshake')}
                placeholder={form.host || 'https.example.com'} />
                <small>Имя вашего HTTPS-сервера с TLS 1.3 на TCP 443. По умолчанию используется домен туннеля.</small></label>
            </details>}
            {capabilities.tunnelRoute && <label>Исходящий маршрут<select value={form.tunnelRoute} onChange={field('tunnelRoute')}>
              <option value="direct">Напрямую</option><option value="socks">Через локальный SOCKS5</option>
            </select></label>}
            {form.tunnelRoute === 'socks' && <label>Порт SOCKS5 на 127.0.0.1
              <input required type="number" min="1" max="65535" value={form.socksPort} onChange={field('socksPort')} />
            </label>}
            {form.originalHost && <p className="muted">После изменения адреса или порта экспортируйте профили заново.</p>}
          </>}
          {dialog === 'tunnel-add-client' && <label>Имя клиента<input required maxLength={32}
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,31}" placeholder="phone-1" value={form.client || ''} onChange={field('client')} />
            <small>До 32 букв латиницы, цифр, дефисов или подчёркиваний. Первый символ — буква или цифра.</small></label>}
          {dialog === 'vaydns-route' && <>
            <label>Служба<select value={form.backend} onChange={event => {
              const backend = event.target.value;
              setForm(previous => ({ ...previous, backend, backendPort: backend === 'socks' ? 10808 : 22 }));
            }}><option value="socks">SOCKS5 с паролем</option><option value="ssh">SSH</option></select></label>
            <label>Порт службы на 127.0.0.1<input required type="number" min="1" max="65535"
              value={form.backendPort} onChange={field('backendPort')} />
              <small>Для SOCKS5 укажите порт входящего подключения Xray с аутентификацией. Логин и пароль вводятся в клиенте.</small></label>
          </>}
          {dialog === 'tunnel-disable' && <p>Остановить {tunnelNames[kind]}? Профили клиентов сохранятся.</p>}
          {dialog === 'tunnel-revoke-client' && <p>Отозвать доступ клиента «{form.client}»?</p>}
          {dialog === 'tunnel-config' && !output && <p>{tunnelNames[kind]} · {form.client}</p>}
          {dialog === 'client-add' && <label>Имя пользователя<input required maxLength={64} pattern="[A-Za-z0-9_.@+\-]+" value={form.client || ''} onChange={field('client')} placeholder="Например, phone-1" /></label>}
          {dialog === 'client-remove' && <p>Удалить пользователя «{form.client}» из «{form.tag}»? Его подключение перестанет работать.</p>}
          {dialog === 'remove-proxy' && <p>Удалить исходящее подключение {form.name} и отключить службу, если она принадлежит XVEI? Сначала удалите правила, использующие это подключение.</p>}
          {(inbound || dialog === 'enable' || dialog === 'apply' || dialog === 'tunnel-enable') && <label className="check"><input type="checkbox" checked={form.openFirewall === true}
            onChange={event => setForm(previous => ({ ...previous, openFirewall: event.target.checked }))} />Открыть необходимые порты в активном файрволе</label>}
          {dialog === 'disable' && <p>Отключить {vpnNames[kind]} и отозвать всех его клиентов?</p>}
          {dialog === 'revoke-client' && <p>Отозвать клиента «{form.client}»?</p>}
          {dialog === 'port' && <p className="muted">После изменения порта экспортируйте клиентские профили заново.</p>}
          {dialog === 'route' && <>
            <label>{vpnNames[kind]}<select value={form.route} onChange={field('route')}>
              {Object.entries(vpnRoutes).map(([route, name]) => <option key={route} value={route}>{name}</option>)}
            </select></label>
            {form.route === 'xray' && <label>Порт SOCKS5 на 127.0.0.1
              <input type="number" min="1" max="65535" value={form.socksPort} onChange={field('socksPort')} required /></label>}
            {form.route === 'tor' && <p className="muted">Tor передаёт TCP и DNS. Остальной UDP блокируется.</p>}
            {['xray', 'warp'].includes(form.route) && <p className="muted">Передача UDP зависит от поддержки на SOCKS5-сервере.</p>}
            {form.route !== 'direct' && <p className="muted">Нужен запущенный SOCKS5 на сервере. Первая сборка может занять несколько минут.</p>}
          </>}
          {dialog === 'monitor' && !output && <p>Проверить службы и подключения? XVEI применит настройки уведомлений и автоматического восстановления сервера.</p>}
          {dialog === 'monitor-init' && !output && <p>Создать файл /etc/xvei/monitor.json с настройками по умолчанию?</p>}
          {dialog === 'update-proxy' && !output && <p>Обновить {form.name} на этом сервере? Во время обновления возможен перерыв в работе службы.</p>}
          {output && !profileOutput && !vkTurnProfile && <pre className="output">{output}</pre>}
          {vkTurnProfile && <>
            <p>Запустите клиент vk-turn-proxy этой командой и откройте конфигурацию в Xray.</p>
            <pre className="output">{vkTurnProfile['command.txt']}</pre>
            <button type="button" onClick={() => api.copy(vkTurnProfile['command.txt']).then(() => report('Команда скопирована', 'success')).catch(report)}>
              <Copy size={15} />Копировать команду
            </button>
            <a href={'data:application/json;charset=utf-8,' + encodeURIComponent(vkTurnProfile['config.json'])}
              download={owned[form.tag] + '.json'}>Скачать конфигурацию Xray</a>
            {vkTurnProfile['wireguard.conf'] && <>
              <a href={'data:text/plain;charset=utf-8,' + encodeURIComponent(vkTurnProfile['wireguard.conf'])}
                download="wireguard.conf">Скачать профиль WireGuard</a>
              <small>При импорте .conf исключите клиент vk-turn-proxy из маршрутизации WireGuard.</small>
            </>}
          </>}
          {profileOutput && <>
            {uniqueLinks.map(link => <section key={link} className="data-card">
              <strong>{link.split(':')[0].toUpperCase()} · ссылка</strong>
              <pre className="output">{link}</pre>
              <button type="button" onClick={() => api.copy(link).then(() => report('Ссылка скопирована', 'success')).catch(report)}>
                <Copy size={15} />Копировать ссылку
              </button>
              <details><summary>QR-код</summary><QrCode text={link} report={report} copyText={false} /></details>
            </section>)}
            {configText && <details open={!uniqueLinks.length}>
              <summary>{dialog === 'tunnel-config' ? 'Конфигурация клиента' : 'Параметры и сведения'}</summary>
              <pre className="output">{configText}</pre>
              {dialog === 'config' && <details><summary>QR-код конфигурации</summary>
                <QrCode text={configText} report={report} copyText={false} />
              </details>}
              <button type="button" onClick={() => api.copy(configText).then(() => report('Параметры скопированы', 'success')).catch(report)}>
                <Copy size={15} />Копировать параметры
              </button>
            </details>}
          </>}
          {dialog === 'inbound-links' && !output && <p>{vkTurnKinds.includes(owned[form.tag]) ?
            'Профиль содержит данные доступа к подключению.' :
            `Будут показаны все данные доступа «${form.tag}». Передавайте каждому клиенту только его ссылку.`}</p>}
          {realityExport && !output && <label>Публичный адрес сервера для ссылки
            <input value={form.host || ''} onChange={field('host')} placeholder="Автоматически по IP из XVEI" />
            <small>При NAT или другом адресе входа укажите внешний IP или домен. Проверьте адрес в ссылке перед отправкой.</small>
          </label>}
          {output && dialog === 'tunnel-config' && kind !== 'trusttunnel' &&
            <small>Сохраните как JSON и импортируйте в sing-box. Локальный прокси слушает 127.0.0.1:1080.</small>}

          {error && <p className="banner error" role="alert">{error}</p>}
          <div className="dialog-actions">
            {proposalId && <button className="push" type="button" onClick={() => {
              dismissProposal(proposalId);
              setDialog(null);
            }}>Отклонить предложение</button>}
            <button type="button" onClick={() => { setDialog(null); setOutput(''); }}>{output ? 'Закрыть' : 'Отмена'}</button>
            {output && dialog === 'tunnel-config' && kind !== 'trusttunnel' &&
              <a href={'data:application/json;charset=utf-8,' + encodeURIComponent(output)} download={kind + '-' + form.client + '.json'}>Скачать JSON</a>}
            {output ? !profileOutput && !vkTurnProfile && <button type="button" onClick={() => api.copy(output).then(() => report('Скопировано', 'success')).catch(report)}><Copy size={15} />{dialog === 'inbound-links' ? 'Копировать весь вывод' : 'Копировать'}</button> :
              <button className={destructive ? 'danger' : 'primary'}>{busy ? 'Выполняется…' : reads.includes(dialog) ? 'Показать' : destructive ? titles[dialog] : 'Подтвердить'}</button>}
          </div>
        </fieldset>
      </form>
    </Modal>}
  </div>;
}
