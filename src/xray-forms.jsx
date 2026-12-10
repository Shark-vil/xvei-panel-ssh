import React, { useMemo, useState } from 'react';
import { Copy, Globe2, Plus, Route, Trash2, Users } from 'lucide-react';
import { applyEdits, modify, parse as parseJsonc } from 'jsonc-parser';
import { inspectConfig } from '../app/config.mjs';
import { Modal } from './dialogs.jsx';

const incoming = ['vless', 'vmess', 'trojan'];
const outgoing = ['freedom', 'blackhole', 'socks', 'http', 'vless'];
const list = value => Array.isArray(value) ? value : [];
const defaultTag = (item, index) => item?.tag || '#' + (index + 1);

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

export function XrayForms({ text, update, disabled, report }) {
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
  const set = name => event => setForm(previous => ({ ...previous, [name]: event.target.value }));
  const deleteNode = (path, label) => open('remove', { path, label });
  const clickAdd = (kind, defaults) => <button disabled={disabled} onClick={() => open(kind, {}, defaults)}><Plus size={16} />Добавить</button>;

  async function submit(event) {
    event.preventDefault();
    try {
      if (dialog.kind === 'link') {
        await window.panel.copy(await clientLink(inbounds[dialog.index], dialog.client, form.host, form.port));
        report('Ссылка скопирована', 'success');
      } else {
        let next;
        if (dialog.kind === 'remove') next = changeNode(text, dialog.path, undefined);
        if (dialog.kind === 'inbound') {
          const tag = requireTag(form.tag, inbounds);
          const port = Number(form.port);
          if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Введите порт 1–65535.');
          const protocol = form.protocol;
          const settings = protocol === 'vless' ? { clients: [], decryption: 'none' } : { clients: [] };
          next = appendNode(text, ['inbounds'], data.inbounds, { tag, listen: '127.0.0.1', port, protocol, settings });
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
          const values = form.value.split(/[\s,]+/).filter(Boolean);
          if (!values.length) throw new Error('Введите хотя бы одно условие.');
          next = appendNode(text, ['routing', 'rules'], data.routing?.rules,
            { type: 'field', [form.condition]: values, outboundTag: form.target });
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
  return <div className="forms">
    <section className="data-card">
      <div className="section-toolbar"><h3><Users size={17} />Входящие подключения</h3>{clickAdd('inbound', { protocol: 'vless', port: '8443' })}</div>
      {inbounds.map((inbound, index) => <details key={index} className="row-detail">
        <summary><strong>{defaultTag(inbound, index)}</strong><small>{inbound.protocol} · {inbound.port || '—'}</small></summary>
        <div className="detail-body">
          {list(inbound.settings?.clients).map((client, clientIndex) => <div key={clientIndex} className="data-row"><Users size={15} /><span>{client.email || 'Пользователь ' + (clientIndex + 1)}</span>
            <button type="button" className="icon-button" title="Копировать ссылку" aria-label="Копировать ссылку"
              onClick={() => open('link', { index, client }, { port: Number.isInteger(inbound.port) ? inbound.port : 443 })}><Copy size={15} /></button>
            <button type="button" className="icon-button danger-text" disabled={disabled} title="Удалить пользователя" aria-label="Удалить пользователя" onClick={() => deleteNode(['inbounds', index, 'settings', 'clients', clientIndex], client.email || 'Пользователь')}><Trash2 size={15} /></button></div>)}
          <div className="inline">
            {incoming.includes(inbound.protocol) && <button disabled={disabled} onClick={() => open('client', { index })}><Plus size={15} />Пользователь</button>}
            <button disabled={disabled} className="danger-text" onClick={() => deleteNode(['inbounds', index], defaultTag(inbound, index))}><Trash2 size={15} />Удалить вход</button>
          </div>
        </div>
      </details>)}
      {!inbounds.length && <p className="muted">Входящие подключения отсутствуют.</p>}
    </section>
    <section className="data-card">
      <div className="section-toolbar"><h3><Globe2 size={17} />Исходящие подключения</h3>{clickAdd('outbound', { protocol: 'freedom', port: '1080' })}</div>
      {outbounds.map((outbound, index) => <div className="data-row" key={index}><span><strong>{defaultTag(outbound, index)}</strong> <small>{outbound.protocol}</small></span>
        <button className="icon-button danger-text" disabled={disabled} title="Удалить выход" aria-label="Удалить выход" onClick={() => deleteNode(['outbounds', index], defaultTag(outbound, index))}><Trash2 size={15} /></button></div>)}
      {!outbounds.length && <p className="muted">Исходящие подключения отсутствуют.</p>}
    </section>
    <section className="data-card">
      <div className="section-toolbar"><h3><Route size={17} />Маршрутизация</h3><button disabled={disabled || !outbounds.some(outbound => outbound.tag)} onClick={() => open('rule', {}, { condition: 'domain', target: outbounds.find(outbound => outbound.tag).tag })}><Plus size={16} />Добавить</button></div>
      {rules.map((rule, index) => <div className="data-row" key={index}><span><strong>{index + 1}. {rule.outboundTag || rule.balancerTag || 'Правило'}</strong>
        <small>{[...list(rule.domain), ...list(rule.ip), ...list(rule.inboundTag)].join(', ').slice(0, 100)}</small></span>
        <button className="icon-button danger-text" disabled={disabled} title="Удалить правило" aria-label="Удалить правило" onClick={() => deleteNode(['routing', 'rules', index], 'Правило ' + (index + 1))}><Trash2 size={15} /></button></div>)}
      {!rules.length && <p className="muted">Правила отсутствуют.</p>}
    </section>
    {dialog && <Modal title={{ inbound: 'Новый вход', outbound: 'Новый выход', rule: 'Новое правило', client: 'Новый пользователь', link: 'Клиентская ссылка', remove: 'Удалить из черновика' }[dialog.kind]} onClose={() => setDialog(null)}>
      <form className="profile-form" onSubmit={submit}>
        {['inbound', 'outbound'].includes(dialog.kind) && <>
          <label>Тег<input value={form.tag || ''} onChange={set('tag')} required /></label>
          <label>Протокол<select value={form.protocol} onChange={set('protocol')}>{(dialog.kind === 'inbound' ? incoming : outgoing).map(value => <option key={value}>{value}</option>)}</select></label>
        </>}
        {dialog.kind === 'inbound' && <><label>Порт<input type="number" min="1" max="65535" value={form.port} onChange={set('port')} required /></label>
          <p>Вход создаётся на 127.0.0.1. Адрес, транспорт и TLS можно настроить в редакторе.</p></>}
        {dialog.kind === 'outbound' && ['socks', 'http'].includes(form.protocol) && <>
          <label>Адрес<input value={form.host || ''} onChange={set('host')} required /></label><label>Порт<input type="number" min="1" max="65535" value={form.port} onChange={set('port')} required /></label>
        </>}
        {dialog.kind === 'outbound' && form.protocol === 'vless' && <label>Ссылка VLESS<input value={form.link || ''} onChange={set('link')} required placeholder="vless://" /></label>}
        {dialog.kind === 'rule' && <>
          <label>Назначение<select value={form.target} onChange={set('target')}>{outbounds.filter(outbound => outbound.tag).map(outbound => <option key={outbound.tag}>{outbound.tag}</option>)}</select></label>
          <label>Условие<select value={form.condition} onChange={set('condition')}><option value="domain">Домены</option><option value="ip">IP и сети</option><option value="inboundTag">Входящие подключения</option></select></label>
          <label>Значения<textarea required value={form.value || ''} onChange={set('value')} placeholder="Через пробел, запятую или с новой строки" /></label>
        </>}
        {dialog.kind === 'client' && <label>Идентификатор пользователя<input required value={form.email || ''} onChange={set('email')} placeholder="Например, phone@example.com" /></label>}
        {dialog.kind === 'link' && <>
          <label>Публичный домен или IP сервера<input required value={form.host || ''} onChange={set('host')} /></label>
          <label>Публичный порт<input type="number" min="1" max="65535" required value={form.port} onChange={set('port')} /></label>
        </>}
        {dialog.kind === 'remove' && <p>Удалить «{dialog.label}» из конфигурации в редакторе?</p>}
        {error && <p className="banner error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={() => setDialog(null)}>Отмена</button><button className="primary">{dialog.kind === 'link' ? 'Копировать' : 'Подтвердить'}</button></div>
      </form>
    </Modal>}
  </div>;
}
