import React, { lazy, Suspense, useMemo, useState } from 'react';
import { Copy, Globe2, Pencil, Plus, Route, Trash2, Users } from 'lucide-react';
import JSON5 from 'json5';
import { applyEdits, modify, parse as parseJsonc } from 'jsonc-parser';
import { inspectConfig } from '../app/config.mjs';
import { Modal } from './dialogs.jsx';
import { QrCode } from './qr-code.jsx';
import { RealityTarget, XrayInput } from './xray-input.jsx';
import { addressInput, clientEndpoint, clientLink, clientListKey, incoming, newClient, newInbound, outboundFromLink, supportsVision } from './xray-links.mjs';
import { readRawNode, replaceRawNode } from './xray-form-json.mjs';
import { xrayValues } from './xray-assist.mjs';

const Editor = lazy(() => import('./editor.jsx').then(module => ({ default: module.Editor })));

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
const rowLists = new Set(['domain', 'ip', 'inboundTag', 'sourceIP', 'user',
  'streamSettings.realitySettings.serverNames', 'streamSettings.realitySettings.shortIds', 'streamSettings.tlsSettings.alpn']);

function streamFields(stream, inbound) {
  if (!stream) return {};
  const fields = {};
  const reality = stream.realitySettings;
  if (reality && inbound) {
    fields['streamSettings.realitySettings.' + ('target' in reality ? 'target' : 'dest')] = 'Сайт REALITY и порт';
    fields['streamSettings.realitySettings.serverNames'] = 'SNI по одному на строку';
    fields['streamSettings.realitySettings.shortIds'] = 'Short ID по одному на строку';
    fields['streamSettings.realitySettings.privateKey'] = 'Закрытый ключ X25519';
  } else if (reality) {
    fields['streamSettings.realitySettings.serverName'] = 'SNI';
    fields['streamSettings.realitySettings.fingerprint'] = 'Отпечаток TLS';
    fields['streamSettings.realitySettings.' + ('password' in reality ? 'password' : 'publicKey')] = 'Публичный ключ REALITY';
    fields['streamSettings.realitySettings.shortId'] = 'Short ID';
  }
  if (stream.tlsSettings) {
    fields['streamSettings.tlsSettings.alpn'] = 'ALPN по одному на строку';
    if (!inbound) fields['streamSettings.tlsSettings.serverName'] = 'SNI';
    if (inbound && stream.tlsSettings.certificates?.length === 1) {
      fields['streamSettings.tlsSettings.certificates.0.certificateFile'] = 'Путь к сертификату';
      fields['streamSettings.tlsSettings.certificates.0.keyFile'] = 'Путь к ключу';
    }
  }
  for (const type of ['xhttp', 'splithttp', 'ws', 'httpupgrade']) {
    const key = type + 'Settings';
    if (!stream[key]) continue;
    fields['streamSettings.' + key + '.path'] = 'Путь ' + type;
    fields['streamSettings.' + key + (stream[key].headers?.Host ? '.headers.Host' : '.host')] = 'Host ' + type;
    if (type.endsWith('http')) fields['streamSettings.' + key + '.mode'] = 'Режим XHTTP';
  }
  if (stream.grpcSettings) fields['streamSettings.grpcSettings.serviceName'] = 'Имя службы gRPC';
  return fields;
}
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

function changeNode(text, path, value) {
  const errors = [];
  parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length) throw new Error('Этот синтаксис JSON5 редактируется во вкладке «Конфигурация». Формы поддерживают JSON с комментариями и завершающими запятыми.');
  return applyEdits(text, modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
}

function appendNode(text, path, values, value) {
  return values === undefined ? changeNode(text, path, [value]) : changeNode(text, [...path, -1], value);
}

function requireTag(tag, existing) {
  const value = tag.trim();
  if (!/^[\w.-]{1,48}$/.test(value) || existing.some(item => item?.tag === value)) {
    throw new Error('Введите уникальный тег из букв латиницы, цифр, точки, дефиса или подчёркивания.');
  }
  return value;
}

export function XrayForms({ text, update, disabled, report, owned = {}, dark, geo, serverHost }) {
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const parsed = useMemo(() => {
    try { return { data: inspectConfig('json5', text) }; }
    catch (error) { return { error: error.message }; }
  }, [text]);
  if (parsed.error) return <p className="banner warning">Исправьте синтаксис в редакторе конфигурации. {parsed.error}</p>;
  const { data } = parsed;
  const inbounds = list(data.inbounds);
  const outbounds = list(data.outbounds);
  const rules = list(data.routing?.rules);
  const clientEdit = dialog?.path?.includes('clients') || dialog?.path?.includes('users');
  const selected = inbounds[dialog?.index ?? dialog?.path?.[1]];
  const flowInput = <label>Flow<select value={form.flow || ''} onChange={event => setForm({ ...form, flow: event.target.value })}>
    <option value="xtls-rprx-vision">xtls-rprx-vision</option><option value="">Без Vision</option>
  </select></label>;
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
    const raw = readRawNode(text, path) ?? JSON.stringify(original ?? {}, null, 2);
    open('edit', { path, label, original, raw }, { object: raw, changes: {} });
  };
  const editButton = (path, label, object) => <button type="button" className="icon-button" disabled={disabled}
    title="Редактировать" aria-label={'Редактировать ' + label} onClick={() => editNode(path, label, object)}><Pencil size={15} /></button>;
  const clickAdd = (kind, defaults) => <button disabled={disabled} onClick={() => open(kind, {}, defaults)}><Plus size={16} />Добавить</button>;

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (dialog.kind === 'link') {
        const link = await clientLink(dialog.endpoint.inbound, dialog.client, form.host, form.port);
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
          if (inbounds.some(item => Number(item.port) === port && (item.listen || '0.0.0.0') === form.listen.trim()))
            throw new Error('Этот адрес и порт уже используются. Выберите другой порт.');
          next = appendNode(text, ['inbounds'], data.inbounds, await newInbound(form, tag, port));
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
          const key = clientListKey(inbound);
          const clients = list(inbound.settings?.[key]);
          const email = form.email.trim();
          if (!email || clients.some(client => client.email === email)) throw new Error('Введите уникальный идентификатор пользователя.');
          const client = newClient(inbound, email, form.flow);
          next = appendNode(text, ['inbounds', dialog.index, 'settings', key], inbound.settings?.[key], client);
        }
        inspectConfig('json5', next);
        update(next);
      }
      setDialog(null);
    } catch (error) { setError(error.message); }
    finally { setSaving(false); }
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
        <button disabled={disabled} onClick={() => open('inbound', { vision: true }, { protocol: 'vless', port: inbounds.some(i => Number(i.port) === 443) ? '8443' : '443',
          tag: 'vless_vision', listen: '0.0.0.0', network: 'tcp', security: 'reality', email: 'client-1', flow: 'xtls-rprx-vision' })}>
          <Plus size={16} />REALITY + Vision</button>
        {clickAdd('inbound', { protocol: 'vless', port: '8443', listen: '127.0.0.1', network: 'raw', security: 'none' })}
      </div></div>
      {inbounds.map((inbound, index) => <details key={index} className="row-detail">
        <summary><strong>{defaultTag(inbound, index)}</strong><small>{[inbound.protocol, inbound.streamSettings?.method || inbound.streamSettings?.network,
          inbound.streamSettings?.security, inbound.port || inbound.listen].filter(Boolean).join(' · ')}</small></summary>
        <div className="detail-body">
          {list(inbound.settings?.[clientListKey(inbound)]).map((client, clientIndex) => <div key={clientIndex} className="data-row"><Users size={15} /><span>{client.email || 'Пользователь ' + (clientIndex + 1)}
            <small>{client.flow || inbound.settings.flow}</small></span>
            {editButton(['inbounds', index, 'settings', clientListKey(inbound), clientIndex], client.email || 'пользователя', client)}
            <button type="button" className="icon-button" title="Копировать ссылку" aria-label="Копировать ссылку"
              onClick={() => {
                try {
                  const endpoint = clientEndpoint(inbound, inbounds);
                  const ip = inbound.streamSettings?.security === 'reality' && (/^[0-9.]+$/.test(serverHost) || serverHost?.includes(':')) ? serverHost : '';
                  open('link', { client, endpoint }, { host: endpoint.host || ip, port: endpoint.port });
                } catch (error) { report(error.message, 'error'); }
              }}><Copy size={15} /></button>
            <button type="button" className="icon-button danger-text" disabled={disabled} title="Удалить пользователя" aria-label="Удалить пользователя" onClick={() => deleteNode(['inbounds', index, 'settings', clientListKey(inbound), clientIndex], client.email || 'Пользователь')}><Trash2 size={15} /></button></div>)}
          <div className="inline">
            <button disabled={disabled} onClick={() => editNode(['inbounds', index], defaultTag(inbound, index), inbound)}><Pencil size={15} />Редактировать вход</button>
            {incoming.includes(inbound.protocol) && <button disabled={disabled} onClick={() => open('client', { index }, {
              flow: supportsVision(inbound.protocol, inbound.streamSettings) ?
                inbound.settings?.flow || inbound.settings?.[clientListKey(inbound)]?.[0]?.flow || (inbound.streamSettings.security === 'reality' ? 'xtls-rprx-vision' : '') : ''
            })}><Plus size={15} />Пользователь</button>}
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
    {dialog && <Modal wide={['edit', 'custom'].includes(dialog.kind)} title={{ inbound: dialog.vision ? 'VLESS TCP + REALITY + Vision' : 'Новый вход', outbound: 'Новый выход', rule: 'Новое правило', client: 'Новый пользователь', link: 'Клиентская ссылка', remove: 'Удалить из черновика', edit: 'Редактировать · ' + dialog.label, custom: 'Добавить объект из JSON' }[dialog.kind]} onClose={() => { if (!saving) setDialog(null); }}>
      <form className="profile-form" onSubmit={submit}><fieldset disabled={saving}>
        {dialog.vision && <RealityTarget value={form.dest || ''} onChange={set('dest')} />}
        {['inbound', 'outbound'].includes(dialog.kind) && <div className="form-grid">
          <label>Тег<input value={form.tag || ''} onChange={set('tag')} required placeholder="Уникальное имя, например office-1" /></label>
          {dialog.vision ? <label>Первый пользователь<input required value={form.email} onChange={set('email')} placeholder="Например, phone" /></label> :
          <label>Протокол<select value={form.protocol} onChange={event => {
            const protocol = event.target.value;
            setForm({ ...form, protocol, ...(dialog.kind === 'inbound' && { security: 'none', flow: '', listen: '127.0.0.1' }) });
          }}>
            {(dialog.kind === 'inbound' ? [...incoming, 'shadowsocks', 'socks', 'http'] : ['freedom', 'blackhole', 'vless', 'socks', 'http'])
              .map(value => <option key={value}>{value}</option>)}
          </select><small>Другие протоколы доступны через «Из JSON».</small></label>}
        </div>}
        {dialog.kind === 'inbound' && <>
          <div className="form-grid"><label>Адрес прослушивания<input value={form.listen} onChange={set('listen')} required /></label>
            <label>Порт<input type="number" min="1" max="65535" value={form.port} onChange={set('port')} required /></label></div>
          <small>{form.listen === '127.0.0.1' ? 'Доступ только на сервере. Для внешних IPv4-подключений укажите 0.0.0.0.' :
            'Проверьте доступ к порту в файрволе. Адрес 0.0.0.0 открывает вход на всех интерфейсах IPv4.'}</small>
          {form.protocol === 'shadowsocks' && <label>Пароль AES-256-GCM<input type="password" required value={form.password || ''} onChange={set('password')} placeholder="Длинный уникальный пароль" /></label>}
          {incoming.includes(form.protocol) && <>
            {!dialog.vision && <div className="form-grid">
              <label>Транспорт<select value={form.network} onChange={event => {
                const network = event.target.value;
                if (form.security === 'reality' && !['tcp', 'raw', 'grpc', 'xhttp'].includes(network)) {
                  setError('Для REALITY выберите TCP, XHTTP или gRPC. Для WebSocket и HTTPUpgrade сначала смените защиту.');
                  return;
                }
                setError('');
                setForm({ ...form, network });
              }}>
                {['tcp', 'raw', 'ws', 'xhttp', 'grpc', 'httpupgrade'].map(value => <option key={value}>{value}</option>)}
              </select></label>
              <label>Защита<select value={form.security} onChange={event => {
                const security = event.target.value;
                setError('');
                setForm({ ...form, security, flow: security === 'reality' ? 'xtls-rprx-vision' : '' });
              }}>
                <option value="none">Нет</option><option value="tls">TLS</option>
                {form.protocol !== 'vmess' && ['tcp', 'raw', 'grpc', 'xhttp'].includes(form.network) && <option value="reality">REALITY</option>}
              </select></label>
            </div>}
            {!dialog.vision && <label>Первый пользователь<input value={form.email || ''} onChange={set('email')} placeholder="Например, phone. UUID или пароль создаётся автоматически" required /></label>}
            {!dialog.vision && supportsVision(form.protocol, form) && flowInput}
            {['ws', 'xhttp', 'grpc', 'httpupgrade'].includes(form.network) && <label>{form.network === 'grpc' ? 'Имя службы gRPC' : 'Путь'}<input value={form.path || ''} onChange={set('path')} required={form.network === 'grpc'} placeholder={form.network === 'grpc' ? 'Например, tunnel' : 'По умолчанию /'} /></label>}
            {form.security === 'tls' && <>
              <label>Сертификат на сервере<input value={form.cert || ''} required onChange={set('cert')} placeholder="/etc/letsencrypt/live/домен/fullchain.pem" /></label>
              <label>Ключ сертификата на сервере<input value={form.key || ''} required onChange={set('key')} placeholder="/etc/letsencrypt/live/домен/privkey.pem" /></label>
            </>}
            {form.security === 'reality' && <>
              {!dialog.vision && <RealityTarget value={form.dest || ''} onChange={set('dest')} />}
              <details><summary>Свой ключ и список SNI</summary>
                <label>Допустимые имена через запятую<input value={form.serverNames || ''} onChange={set('serverNames')} placeholder="По умолчанию домен сайта" /></label>
                <label>Закрытый ключ X25519<input type="password" value={form.privateKey || ''} onChange={set('privateKey')} placeholder="Оставьте пустым для генерации" /></label>
              </details>
            </>}
          </>}
        </>}
        {dialog.kind === 'edit' && <>
          <div className="form-grid">{Object.entries({
            ...editFields[clientEdit ? 'clients' :
              dialog.path.length === 1 && dialog.path[0] === 'routing' ? 'routingConfig' : dialog.path[0]],
            ...streamFields(dialog.original?.streamSettings, dialog.path[0] === 'inbounds'),
            ...(!dialog.path.includes('clients') && dialog.path[0] === 'outbounds' && dialog.original.settings?.servers?.length === 1 ?
              { 'settings.servers.0.address': 'Адрес прокси', 'settings.servers.0.port': 'Порт прокси' } : {}),
            ...(!dialog.path.includes('clients') && dialog.path[0] === 'outbounds' && dialog.original.settings?.vnext?.length === 1 ?
              { 'settings.vnext.0.address': 'Адрес сервера', 'settings.vnext.0.port': 'Порт сервера' } : {})
          }).map(([key, label]) => {
            if (['id', 'password'].includes(key) && !(key in dialog.original)) return null;
            if (key === 'flow' && !supportsVision(selected.protocol, selected.streamSettings) && !dialog.original.flow) return null;
            const value = String(form.changes[key] ?? displayValue(fieldValue(dialog.original, key)));
            return <XrayInput key={key} label={label} path={[...dialog.path, ...fieldPath(key)]} data={formData} geo={geo}
              value={value} multiline={rowLists.has(key) || dialog.path[0] === 'routing' && key === 'protocol'} password={key === 'password' || key.endsWith('.privateKey')}
              placeholder={key === 'flow' ? selected.settings.flow || 'Без Vision' : 'Не задано'}
              onChange={next => setForm(previous => ({ ...previous, changes: { ...previous.changes, [key]: next } }))} />;
          })}</div>
          <details key={JSON.stringify(dialog.path)}><summary>Расширенные параметры JSON (весь объект)</summary>{objectEditor(dialog.path)}</details>
        </>}
        {dialog.kind === 'custom' && objectEditor([dialog.section, list(data[dialog.section]).length])}
        {dialog.kind === 'outbound' && ['socks', 'http'].includes(form.protocol) && <>
          <label>Адрес прокси<input value={form.host || ''} onChange={set('host')} placeholder="Домен или IP без порта" required /></label><label>Порт<input type="number" min="1" max="65535" value={form.port} onChange={set('port')} required /></label>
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
        {dialog.kind === 'client' && <>
          <label>Идентификатор пользователя<input required value={form.email || ''} onChange={set('email')} placeholder="Например, phone" /></label>
          {supportsVision(selected.protocol, selected.streamSettings) && (selected.settings?.flow ? <small>Flow входа — {selected.settings.flow}</small> : flowInput)}
        </>}
        {dialog.kind === 'link' && <>
          <label>Публичный домен или IP сервера<input required value={form.host || ''} onChange={set('host')} placeholder="Адрес подключения без порта" /></label>
          {dialog.endpoint.inbound.streamSettings?.security === 'reality' && <small>Проверьте адрес сервера перед копированием. Он будет виден клиенту. SNI — {dialog.endpoint.inbound.streamSettings.realitySettings?.serverNames?.[0]}.</small>}
          <label>Публичный порт<input type="number" min="1" max="65535" required value={form.port} onChange={set('port')} /></label>
          {form.connectionLink && <><code className="connection-link">{form.connectionLink}</code><QrCode text={form.connectionLink} report={report} /></>}
        </>}
        {dialog.kind === 'remove' && <p>Удалить «{dialog.label}» из конфигурации в редакторе?</p>}
        {error && <p className="banner error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={() => setDialog(null)}>Отмена</button><button className="primary">{dialog.kind === 'link' ? 'Копировать' : 'Подтвердить'}</button></div>
      </fieldset></form>
    </Modal>}
  </div>;
}
