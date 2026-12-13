import React, { lazy, Suspense, useMemo, useState } from 'react';
import { Copy, Globe2, Pencil, Plus, Route, Trash2, Users } from 'lucide-react';
import JSON5 from 'json5';
import { applyEdits, findNodeAtLocation, modify, parse as parseJsonc, parseTree } from 'jsonc-parser';
import { inspectConfig } from '../app/config.mjs';
import { Modal } from './dialogs.jsx';
import { QrCode } from './qr-code.jsx';
import { XrayInput } from './xray-input.jsx';
import { xrayValues } from './xray-assist.mjs';

const Editor = lazy(() => import('./editor.jsx').then(module => ({ default: module.Editor })));

const incoming = ['vless', 'vmess', 'trojan'];
const list = value => Array.isArray(value) ? value : [];
const defaultTag = (item, index) => item?.tag || '#' + (index + 1);
const editFields = {
  inbounds: { tag: 'Тег', listen: 'Адрес или сокет', port: 'Порт', protocol: 'Протокол',
    'streamSettings.method': 'Метод транспорта', 'streamSettings.network': 'Транспорт (network)', 'streamSettings.security': 'Защита' },
  outbounds: { tag: 'Тег', protocol: 'Протокол', sendThrough: 'Исходящий IP', targetStrategy: 'Стратегия назначения',
    'streamSettings.method': 'Метод транспорта', 'streamSettings.network': 'Транспорт (network)',
    'streamSettings.security': 'Защита' },
  routing: { type: 'Тип', outboundTag: 'Исходящее подключение', balancerTag: 'Балансировщик', domain: 'Домены',
    ip: 'IP и сети', inboundTag: 'Входящие теги', user: 'Пользователи', sourceIP: 'IP источника',
    port: 'Порты назначения', network: 'Сеть', protocol: 'Протоколы' },
  routingConfig: { domainStrategy: 'Стратегия разрешения доменов' },
  clients: { email: 'Идентификатор', flow: 'Flow', id: 'UUID', password: 'Пароль' }
};
const rowLists = new Set(['domain', 'ip', 'inboundTag', 'sourceIP', 'user']);
const displayValue = value => Array.isArray(value) ? value.join('\n') : value ?? '';
const fieldPath = key => key.split('.').map(part => /^\d+$/.test(part) ? Number(part) : part);
const fieldValue = (object, key) => fieldPath(key).reduce((parent, part) => parent?.[part], object);
function fieldEdit(key, value, section) {
  if (!value) return undefined;
  if (key.split('.').at(-1) === 'port' && /^\d+$/.test(value)) return Number(value);
  return rowLists.has(key) || section === 'routing' && key === 'protocol'
    ? value.split(/[\r\n]+/).map(entry => entry.trim()).filter(Boolean) : value;
}

function editedObject(raw) {
  const object = JSON5.parse(raw);
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error('Вставьте объект конфигурации.');
  return object;
}

function newInbound(form, tag, port) {
  const protocol = form.protocol;
  const settings = protocol === 'vless' ? { clients: [], decryption: 'none' } : incoming.includes(protocol) ? { clients: [] } :
    protocol === 'shadowsocks' ? { method: 'aes-256-gcm', password: form.password } : protocol === 'socks' ? { udp: true } : {};
  const inbound = { tag, listen: form.listen?.trim() || '127.0.0.1', port, protocol, settings };
  if (!incoming.includes(protocol)) return inbound;
  const network = form.network || 'raw';
  const security = form.security || 'none';
  const stream = { network, security };
  if (['ws', 'websocket', 'xhttp', 'httpupgrade'].includes(network)) {
    stream[(network === 'websocket' ? 'ws' : network) + 'Settings'] = { path: form.path || '/' };
  }
  if (network === 'grpc') stream.grpcSettings = { serviceName: form.path };
  if (security === 'tls') stream.tlsSettings = { certificates: [{ certificateFile: form.cert, keyFile: form.key }] };
  if (security === 'reality') stream.realitySettings = { target: form.dest,
    serverNames: form.serverNames.split(/[\s,]+/).filter(Boolean), privateKey: form.privateKey,
    shortIds: [crypto.randomUUID().replaceAll('-', '').slice(0, 16)] };
  return { ...inbound, streamSettings: stream };
}

function addressInput(value) {
  const netloc = value.trim().includes(':') && !value.startsWith('[') ? '[' + value.trim() + ']' : value.trim();
  if (!netloc || !/^[a-z0-9._:\[\]-]+$/i.test(netloc)) throw new Error('Введите доменное имя или IP-адрес.');
  return netloc;
}

async function realityPublicKey(settings) {
  if (settings.publicKey || settings.password) return settings.publicKey || settings.password;
  if (!/^[\w-]{43}=?$/.test(settings.privateKey || '')) throw new Error('В конфигурации REALITY отсутствует ключ.');
  const raw = Uint8Array.from(atob(settings.privateKey.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8',
    new Uint8Array([0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x6e, 4, 0x22, 4, 0x20, ...raw]),
    'X25519', true, ['deriveBits']);
  return (await crypto.subtle.exportKey('jwk', key)).x;
}

export async function clientLink(inbound, client, hostname, publicPort) {
  if (!['vless', 'trojan', 'vmess'].includes(inbound.protocol)) throw new Error('Для этого протокола ссылка здесь недоступна.');
  const stream = inbound.streamSettings || {};
  const security = stream.security || 'none';
  const network = stream.network || 'tcp';
  const name = client.email || inbound.tag || inbound.protocol;
  const host = addressInput(hostname);
  const port = Number(publicPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Введите публичный порт от 1 до 65535.');
  const query = new URLSearchParams({ security, type: network === 'raw' ? 'tcp' : network });
  if (client.flow) query.set('flow', client.flow);
  if (security === 'tls') {
    const sni = stream.tlsSettings?.serverName || (host.startsWith('[') ? '' : host);
    if (sni) query.set('sni', sni);
  }
  if (security === 'reality') {
    const reality = stream.realitySettings || {};
    const publicKey = await realityPublicKey(reality);
    query.set('pbk', publicKey);
    query.set('fp', 'chrome');
    if (reality.serverNames?.[0]) query.set('sni', reality.serverNames[0]);
    if (reality.shortIds?.[0]) query.set('sid', reality.shortIds[0]);
  }
  const settings = stream[network + 'Settings'] || {};
  if (settings.path) query.set('path', settings.path);
  if (settings.host || settings.headers?.Host) query.set('host', settings.host || settings.headers.Host);
  if (settings.serviceName) query.set('serviceName', settings.serviceName);
  if (settings.mode) query.set('mode', settings.mode);
  if (inbound.protocol === 'vmess') {
    const payload = { v: '2', ps: name, add: host.replace(/^\[|\]$/g, ''), port: String(port), id: client.id,
      aid: '0', scy: 'auto', net: query.get('type'), type: 'none', host: query.get('host') || '',
      path: query.get('path') || query.get('serviceName') || '', tls: security === 'tls' ? 'tls' : '', sni: query.get('sni') || '' };
    if (!client.id || security === 'reality') throw new Error('Ссылка для этого профиля VMess недоступна.');
    const encoded = Array.from(new TextEncoder().encode(JSON.stringify(payload)), byte => String.fromCharCode(byte)).join('');
    return 'vmess://' + btoa(encoded);
  }
  const credential = inbound.protocol === 'trojan' ? client.password : client.id;
  if (!credential) throw new Error('В конфигурации пользователя нет данных доступа.');
  if (inbound.protocol === 'vless') {
    if (inbound.settings?.decryption && inbound.settings.decryption !== 'none') {
      throw new Error('Для этого подключения VLESS заполните параметры шифрования в клиентском профиле вручную.');
    }
    query.set('encryption', 'none');
  }
  return inbound.protocol + '://' + encodeURIComponent(credential) + '@' + host + ':' + port +
    '?' + query + '#' + encodeURIComponent(name);
}

function changeNode(text, path, value) {
  const errors = [];
  parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length) throw new Error('Этот синтаксис JSON5 редактируется во вкладке «Конфигурация». Формы поддерживают JSON с комментариями и завершающими запятыми.');
  return applyEdits(text, modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
}

function appendNode(text, path, values, value) {
  return values === undefined ? changeNode(text, path, [value]) : changeNode(text, [...path, -1], value);
}

const rawNode = (text, path) => findNodeAtLocation(parseTree(text, [], { allowTrailingComma: true }), path);
function replaceRawNode(text, path, raw) {
  const node = rawNode(text, path);
  if (!node) throw new Error('Объект не найден в черновике.');
  return text.slice(0, node.offset) + raw.trim() + text.slice(node.offset + node.length);
}

function requireTag(tag, existing) {
  const value = tag.trim();
  if (!/^[\w.-]{1,48}$/.test(value) || existing.some(item => item?.tag === value)) {
    throw new Error('Введите уникальный тег из букв латиницы, цифр, точки, дефиса или подчёркивания.');
  }
  return value;
}

function outboundFromLink(input, tag) {
  const endpoint = new URL(input);
  if (endpoint.protocol !== 'vless:' || !endpoint.username) throw new Error('Введите ссылку vless://.');
  const port = Number(endpoint.port || 443);
  const credential = decodeURIComponent(endpoint.username);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(credential))
    throw new Error('В ссылке VLESS требуется UUID.');
  const get = name => endpoint.searchParams.get(name) || '';
  const network = get('type') || 'tcp';
  const security = get('security') || 'none';
  if (!['tcp', 'raw', 'ws', 'grpc', 'xhttp'].includes(network) || !['none', 'tls', 'reality'].includes(security) ||
      (get('encryption') && get('encryption') !== 'none'))
    throw new Error('Для этого транспорта или шифрования используйте редактор конфигурации.');
  const streamSettings = { network, security };
  if (security === 'tls') streamSettings.tlsSettings = { serverName: get('sni') || endpoint.hostname };
  if (security === 'reality') {
    if (!get('pbk') || !get('sni')) throw new Error('В ссылке REALITY нужны pbk и sni.');
    streamSettings.realitySettings = { fingerprint: get('fp') || 'chrome', publicKey: get('pbk'), serverName: get('sni'),
      shortId: get('sid'), spiderX: get('spx') || '/' };
  }
  if (network === 'ws') streamSettings.wsSettings = { path: get('path') || '/', ...(get('host') ? { headers: { Host: get('host') } } : {}) };
  if (network === 'grpc') streamSettings.grpcSettings = { serviceName: get('serviceName') };
  if (network === 'xhttp') streamSettings.xhttpSettings = { path: get('path') || '/', host: get('host'), mode: get('mode') || 'auto' };
  const user = { id: credential, encryption: 'none', ...(get('flow') ? { flow: get('flow') } : {}) };
  return { tag, protocol: 'vless', settings: { vnext: [{ address: endpoint.hostname.replace(/^\[|\]$/g, ''), port, users: [user] }] }, streamSettings };
}

export function XrayForms({ text, update, disabled, report, owned = {}, dark, geo }) {
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({});
  const parsed = useMemo(() => {
    try { return { data: inspectConfig('json5', text) }; }
    catch (error) { return { error: error.message }; }
  }, [text]);
  if (parsed.error) return <p className="banner warning">Исправьте синтаксис в редакторе конфигурации. {parsed.error}</p>;
  const { data } = parsed;
  const inbounds = list(data.inbounds);
  const outbounds = list(data.outbounds);
  const rules = list(data.routing?.rules);
  const open = (kind, fields = {}, defaults = {}) => {
    setError('');
    setForm(defaults);
    setDialog({ kind, ...fields });
  };
  const set = name => event => setForm(previous => ({ ...previous, [name]: event.target.value,
    ...(['host', 'port'].includes(name) ? { connectionLink: '' } : {}) }));
  const write = name => value => setForm(previous => ({ ...previous, [name]: value }));
  const deleteNode = (path, label) => open('remove', { path, label });
  const editNode = (path, label, original) => {
    const node = rawNode(text, path);
    const raw = node ? text.slice(node.offset, node.offset + node.length) : JSON.stringify(original ?? {}, null, 2);
    open('edit', { path, label, original, raw }, { object: raw, changes: {} });
  };
  const editButton = (path, label, object) => <button type="button" className="icon-button" disabled={disabled}
    title="Редактировать" aria-label={'Редактировать ' + label} onClick={() => editNode(path, label, object)}><Pencil size={15} /></button>;
  const clickAdd = (kind, defaults) => <button disabled={disabled} onClick={() => open(kind, {}, defaults)}><Plus size={16} />Добавить</button>;

  async function submit(event) {
    event.preventDefault();
    try {
      if (dialog.kind === 'link') {
        const link = await clientLink(inbounds[dialog.index], dialog.client, form.host, form.port);
        await window.panel.copy(link);
        setForm(previous => ({ ...previous, connectionLink: link }));
        report('Ссылка скопирована', 'success');
        return;
      } else {
        let next;
        if (dialog.kind === 'remove') next = changeNode(text, dialog.path, undefined);
        if (dialog.kind === 'edit') {
          let object = form.object;
          editedObject(object);
          const changes = Object.entries(form.changes).filter(([key, value]) => String(displayValue(fieldValue(dialog.original, key))) !== value);
          if (form.object !== dialog.raw) {
            for (const [key, value] of changes) object = changeNode(object, fieldPath(key), fieldEdit(key, value, dialog.path[0]));
            next = dialog.original ? replaceRawNode(text, dialog.path, object) :
              replaceRawNode(changeNode(text, dialog.path, {}), dialog.path, object);
          } else {
            next = text;
            for (const [key, value] of changes) next = changeNode(next, [...dialog.path, ...fieldPath(key)], fieldEdit(key, value, dialog.path[0]));
          }
          const edited = dialog.path.reduce((parent, key) => parent?.[key], inspectConfig('json5', next));
          if (edited?.outboundTag && edited?.balancerTag) throw new Error('Выберите исходящее подключение или балансировщик.');
        }
        if (dialog.kind === 'custom') {
          const value = editedObject(form.object);
          if (typeof value.protocol !== 'string' || !value.protocol.trim()) throw new Error('Укажите протокол в поле protocol.');
          next = replaceRawNode(appendNode(text, [dialog.section], data[dialog.section], {}),
            [dialog.section, list(data[dialog.section]).length], form.object);
        }
        if (dialog.kind === 'inbound') {
          const tag = requireTag(form.tag, inbounds);
          const port = Number(form.port);
          if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Введите порт 1–65535.');
          next = appendNode(text, ['inbounds'], data.inbounds, newInbound(form, tag, port));
        }
        if (dialog.kind === 'outbound') {
          const tag = requireTag(form.tag, outbounds);
          const protocol = form.protocol;
          let outbound = { tag, protocol, settings: {} };
          if (protocol === 'vless') outbound = outboundFromLink(form.link, tag);
          if (['socks', 'http'].includes(protocol)) {
            const address = addressInput(form.host).replace(/^\[|\]$/g, '');
            const port = Number(form.port);
            if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Введите порт 1–65535.');
            outbound.settings.servers = [{ address, port }];
          }
          next = appendNode(text, ['outbounds'], data.outbounds, outbound);
        }
        if (dialog.kind === 'rule') {
          const values = (form.value || '').split(/\r?\n/).flatMap(line => {
            const value = line.trim();
            return value.startsWith('regexp:') || form.condition === 'inboundTag' ? [value] : value.split(/[\s,]+/);
          }).filter(Boolean);
          if (!values.length) throw new Error('Введите хотя бы одно условие.');
          if (!form.target.trim()) throw new Error('Введите тег назначения.');
          next = appendNode(text, ['routing', 'rules'], data.routing?.rules,
            { type: form.type || 'field', [form.condition]: values, [form.targetKind || 'outboundTag']: form.target });
        }
        if (dialog.kind === 'client') {
          const inbound = inbounds[dialog.index];
          const clients = list(inbound.settings?.clients);
          const email = form.email.trim();
          if (!email || clients.some(client => client.email === email)) throw new Error('Введите уникальный идентификатор пользователя.');
          const client = inbound.protocol === 'trojan' ? { email, password: crypto.randomUUID().replaceAll('-', '') }
            : { email, id: crypto.randomUUID() };
          next = appendNode(text, ['inbounds', dialog.index, 'settings', 'clients'], inbound.settings?.clients, client);
        }
        inspectConfig('json5', next);
        update(next);
      }
      setDialog(null);
    } catch (error) { setError(error.message); }
  }
  const objectEditor = path => <Suspense fallback={<p className="muted">Загрузка редактора…</p>}>
    <Editor compact format="json5" value={form.object} onChange={write('object')} dark={dark} report={report}
      xray={{ rootPath: path, config: data, geo }} readOnly={disabled} />
  </Suspense>;
  let formData = data;
  if (dialog?.kind === 'edit' && dialog.path.length === 2 && ['inbounds', 'outbounds'].includes(dialog.path[0])) {
    const [section, index] = dialog.path;
    formData = { ...data, [section]: data[section].map((item, i) => i !== index ? item : {
      ...item, protocol: form.changes.protocol ?? item.protocol,
      streamSettings: { ...item.streamSettings,
        method: form.changes['streamSettings.method'] ?? item.streamSettings?.method,
        network: form.changes['streamSettings.network'] ?? item.streamSettings?.network }
    }) };
  }
  return <div className="forms">
    <section className="data-card">
      <div className="section-toolbar"><h3><Users size={17} />Входящие подключения</h3><div className="inline">
        <button disabled={disabled} onClick={() => open('custom', { section: 'inbounds' }, { object: '{}' })}>Из JSON</button>
        {clickAdd('inbound', { protocol: 'vless', port: '8443', listen: '127.0.0.1', network: 'raw', security: 'none' })}
      </div></div>
      {inbounds.map((inbound, index) => <details key={index} className="row-detail">
        <summary><strong>{defaultTag(inbound, index)}</strong><small>{inbound.protocol} · {inbound.port || '—'}</small></summary>
        <div className="detail-body">
          {list(inbound.settings?.clients).map((client, clientIndex) => <div key={clientIndex} className="data-row"><Users size={15} /><span>{client.email || 'Пользователь ' + (clientIndex + 1)}</span>
            {editButton(['inbounds', index, 'settings', 'clients', clientIndex], client.email || 'пользователя', client)}
            <button type="button" className="icon-button" title="Копировать ссылку" aria-label="Копировать ссылку"
              onClick={() => open('link', { index, client }, { port: Number.isInteger(inbound.port) ? inbound.port : 443 })}><Copy size={15} /></button>
            <button type="button" className="icon-button danger-text" disabled={disabled} title="Удалить пользователя" aria-label="Удалить пользователя" onClick={() => deleteNode(['inbounds', index, 'settings', 'clients', clientIndex], client.email || 'Пользователь')}><Trash2 size={15} /></button></div>)}
          <div className="inline">
            <button disabled={disabled} onClick={() => editNode(['inbounds', index], defaultTag(inbound, index), inbound)}><Pencil size={15} />Редактировать вход</button>
            {incoming.includes(inbound.protocol) && <button disabled={disabled} onClick={() => open('client', { index })}><Plus size={15} />Пользователь</button>}
            <button disabled={disabled || Object.hasOwn(owned, inbound.tag)} className="danger-text"
              title={Object.hasOwn(owned, inbound.tag) ? 'Удалите управляемое подключение во вкладке XVEI' : undefined}
              onClick={() => deleteNode(['inbounds', index], defaultTag(inbound, index))}><Trash2 size={15} />Удалить вход</button>
          </div>
        </div>
      </details>)}
      {!inbounds.length && <p className="muted">Входящие подключения отсутствуют.</p>}
    </section>
    <section className="data-card">
      <div className="section-toolbar"><h3><Globe2 size={17} />Исходящие подключения</h3><div className="inline">
        <button disabled={disabled} onClick={() => open('custom', { section: 'outbounds' }, { object: '{}' })}>Из JSON</button>
        {clickAdd('outbound', { protocol: 'freedom', port: '1080' })}
      </div></div>
      {outbounds.map((outbound, index) => <div className="data-row" key={index}><span><strong>{defaultTag(outbound, index)}</strong> <small>{outbound.protocol}</small></span>
        {editButton(['outbounds', index], defaultTag(outbound, index), outbound)}
        <button className="icon-button danger-text" disabled={disabled} title="Удалить выход" aria-label="Удалить выход" onClick={() => deleteNode(['outbounds', index], defaultTag(outbound, index))}><Trash2 size={15} /></button></div>)}
      {!outbounds.length && <p className="muted">Исходящие подключения отсутствуют.</p>}
    </section>
    <section className="data-card">
      <div className="section-toolbar"><h3><Route size={17} />Маршрутизация</h3><div className="inline">
        <button disabled={disabled} onClick={() => editNode(['routing'], 'маршрутизация', data.routing)}>Стратегия доменов</button>
        <button disabled={disabled} onClick={() => open('rule', {}, {
          condition: 'domain', target: outbounds.find(outbound => outbound.tag)?.tag || '', targetKind: 'outboundTag', type: 'field'
        })}><Plus size={16} />Добавить</button>
      </div></div>
      {rules.map((rule, index) => <div className="data-row" key={index}><span><strong>{index + 1}. {rule.outboundTag || rule.balancerTag || 'Правило'}</strong>
        <small>{[...list(rule.domain), ...list(rule.ip), ...list(rule.inboundTag)].join(', ').slice(0, 100)}</small></span>
        {editButton(['routing', 'rules', index], 'правило ' + (index + 1), rule)}
        <button className="icon-button danger-text" disabled={disabled} title="Удалить правило" aria-label="Удалить правило" onClick={() => deleteNode(['routing', 'rules', index], 'Правило ' + (index + 1))}><Trash2 size={15} /></button></div>)}
      {!rules.length && <p className="muted">Правила отсутствуют.</p>}
    </section>
    {dialog && <Modal wide={['edit', 'custom'].includes(dialog.kind)} title={{ inbound: 'Новый вход', outbound: 'Новый выход', rule: 'Новое правило', client: 'Новый пользователь', link: 'Клиентская ссылка', remove: 'Удалить из черновика', edit: 'Редактировать · ' + dialog.label, custom: 'Добавить объект из JSON' }[dialog.kind]} onClose={() => setDialog(null)}>
      <form className="profile-form" onSubmit={submit}>
        {['inbound', 'outbound'].includes(dialog.kind) && <>
          <label>Тег<input value={form.tag || ''} onChange={set('tag')} required /></label>
          <XrayInput label="Протокол" path={[dialog.kind + 's', 0, 'protocol']} data={data} value={form.protocol}
            onChange={write('protocol')} required />
        </>}
        {dialog.kind === 'inbound' && <>
          <div className="form-grid"><label>Адрес<input value={form.listen} onChange={set('listen')} required /></label>
            <label>Порт<input type="number" min="1" max="65535" value={form.port} onChange={set('port')} required /></label></div>
          {form.protocol === 'shadowsocks' && <label>Пароль<input type="password" required value={form.password || ''} onChange={set('password')} /></label>}
          {incoming.includes(form.protocol) && <>
            <div className="form-grid">
              <XrayInput label="Транспорт" path={['inbounds', 0, 'streamSettings', 'network']} data={data}
                value={form.network} onChange={write('network')} />
              <XrayInput label="Защита" path={['inbounds', 0, 'streamSettings', 'security']}
                data={{ inbounds: [{ streamSettings: { network: form.network } }] }} value={form.security} onChange={write('security')} />
            </div>
            {['ws', 'websocket', 'xhttp', 'grpc', 'httpupgrade'].includes(form.network) && <label>{form.network === 'grpc' ? 'Имя службы gRPC' : 'Путь'}<input value={form.path || ''} onChange={set('path')} required={form.network === 'grpc'} /></label>}
            {form.security === 'tls' && <>
              <label>Путь к сертификату на сервере<input value={form.cert || ''} required onChange={set('cert')} /></label>
              <label>Путь к ключу сертификата на сервере<input value={form.key || ''} required onChange={set('key')} /></label>
            </>}
            {form.security === 'reality' && <>
              <label>Назначение REALITY<input value={form.dest || ''} required onChange={set('dest')} placeholder="www.example.com:443" /></label>
              <label>Имена серверов<input value={form.serverNames || ''} required onChange={set('serverNames')} /></label>
              <label>Закрытый ключ REALITY<input type="password" value={form.privateKey || ''} required onChange={set('privateKey')} /></label>
            </>}
          </>}
        </>}
        {dialog.kind === 'edit' && <>
          <div className="form-grid">{Object.entries({
            ...editFields[dialog.path.includes('clients') ? 'clients' :
              dialog.path.length === 1 && dialog.path[0] === 'routing' ? 'routingConfig' : dialog.path[0]],
            ...(!dialog.path.includes('clients') && dialog.path[0] === 'outbounds' && dialog.original.settings?.servers?.length === 1 ?
              { 'settings.servers.0.address': 'Адрес прокси', 'settings.servers.0.port': 'Порт прокси' } : {}),
            ...(!dialog.path.includes('clients') && dialog.path[0] === 'outbounds' && dialog.original.settings?.vnext?.length === 1 ?
              { 'settings.vnext.0.address': 'Адрес сервера', 'settings.vnext.0.port': 'Порт сервера' } : {})
          }).map(([key, label]) => {
            if (['id', 'password', 'flow'].includes(key) && !(key in dialog.original)) return null;
            const value = String(form.changes[key] ?? displayValue(fieldValue(dialog.original, key)));
            return <XrayInput key={key} label={label} path={[...dialog.path, ...fieldPath(key)]} data={formData} geo={geo}
              value={value} multiline={rowLists.has(key) || dialog.path[0] === 'routing' && key === 'protocol'} password={key === 'password'}
              onChange={next => setForm(previous => ({ ...previous, changes: { ...previous.changes, [key]: next } }))} />;
          })}</div>
          <details><summary>Расширенные параметры JSON</summary>{objectEditor(dialog.path)}</details>
        </>}
        {dialog.kind === 'custom' && objectEditor([dialog.section, list(data[dialog.section]).length])}
        {dialog.kind === 'outbound' && ['socks', 'http'].includes(form.protocol) && <>
          <label>Адрес<input value={form.host || ''} onChange={set('host')} required /></label><label>Порт<input type="number" min="1" max="65535" value={form.port} onChange={set('port')} required /></label>
        </>}
        {dialog.kind === 'outbound' && form.protocol === 'vless' && <label>Ссылка VLESS<input value={form.link || ''} onChange={set('link')} required placeholder="vless://" /></label>}
        {dialog.kind === 'rule' && <>
          <XrayInput label="Тип правила" path={['routing', 'rules', 0, 'type']} data={data} value={form.type} onChange={write('type')} />
          <label>Вид назначения<select value={form.targetKind} onChange={event => {
            const targetKind = event.target.value;
            const target = xrayValues(['routing', 'rules', 0, targetKind], data)[0] || '';
            setForm(previous => ({ ...previous, targetKind, target }));
          }}><option value="outboundTag">Исходящее подключение</option><option value="balancerTag">Балансировщик</option></select></label>
          <XrayInput label="Тег назначения" path={['routing', 'rules', 0, form.targetKind]} data={data}
            value={form.target} onChange={write('target')} required />
          <label>Условие<select value={form.condition} onChange={set('condition')}><option value="domain">Домены</option><option value="ip">IP и сети</option><option value="inboundTag">Входящие подключения</option></select></label>
          <XrayInput label="Значения" path={['routing', 'rules', 0, form.condition]} data={data} geo={geo}
            value={form.value || ''} onChange={write('value')} multiline required placeholder="По одному значению на строку" />
        </>}
        {dialog.kind === 'client' && <label>Идентификатор пользователя<input required value={form.email || ''} onChange={set('email')} placeholder="Например, phone@example.com" /></label>}
        {dialog.kind === 'link' && <>
          <label>Публичный домен или IP сервера<input required value={form.host || ''} onChange={set('host')} /></label>
          <label>Публичный порт<input type="number" min="1" max="65535" required value={form.port} onChange={set('port')} /></label>
          {form.connectionLink && <><code className="connection-link">{form.connectionLink}</code><QrCode text={form.connectionLink} report={report} /></>}
        </>}
        {dialog.kind === 'remove' && <p>Удалить «{dialog.label}» из конфигурации в редакторе?</p>}
        {error && <p className="banner error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={() => setDialog(null)}>Отмена</button><button className="primary">{dialog.kind === 'link' ? 'Копировать' : 'Подтвердить'}</button></div>
      </form>
    </Modal>}
  </div>;
}
