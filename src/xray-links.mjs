import { realityTarget } from '../app/reality.mjs';

export function addressInput(value) {
  const address = value.trim();
  const netloc = address.includes(':') && !address.startsWith('[') ? '[' + address + ']' : address;
  if (!/^(?:[a-z0-9._-]+|\[[a-f0-9:.]+\])$/i.test(netloc) || !URL.canParse('https://' + netloc))
    throw new Error('Введите доменное имя или IP-адрес без порта.');
  return netloc;
}

function transport(stream) {
  const network = stream.method || stream.network || 'tcp';
  return ({ raw: 'tcp', websocket: 'ws', splithttp: 'xhttp' })[network] || network;
}

export function supportsVision(protocol, stream = {}) {
  return protocol === 'vless' && transport(stream) === 'tcp' && ['tls', 'reality'].includes(stream.security);
}

export function clientListKey(inbound) {
  return Array.isArray(inbound.settings?.users) ? 'users' : 'clients';
}

export function realityLinks(output, tag, address) {
  let count = 0;
  const result = output.replace(/^vless:\/\/\S+/gm, link => {
    const url = new URL(link);
    if (url.searchParams.get('security') !== 'reality') throw new Error('В ссылке XVEI отсутствует REALITY.');
    if (address?.trim()) url.hostname = addressInput(address);
    if (url.hostname === 'SERVER_IP' || url.hostname.toLowerCase() === url.searchParams.get('sni')?.toLowerCase())
      throw new Error('Укажите публичный адрес сервера отдельно от SNI.');
    outboundFromLink(url.href, tag);
    url.hash = ++count === 1 ? tag : tag + '-' + count;
    return url.href;
  });
  if (!count && output.includes('missing server IP for REALITY'))
    throw new Error('В XVEI нет IP сервера. Задайте его через xvei set-meta --server-ip <IP> или создайте ссылку в редакторе Xray.');
  if (!count && output.includes('no clients')) throw new Error('В этом входе нет пользователей. Добавьте пользователя в настройках Xray.');
  if (!count && output.includes('invalid REALITY key')) throw new Error('Проверьте privateKey, serverNames и shortIds в настройках REALITY.');
  if (!count) throw new Error('XVEI не вернул ссылку REALITY. Проверьте адрес сервера, пользователей и ключи.');
  return result;
}

export function clientEndpoint(inbound, inbounds) {
  const stream = inbound.streamSettings || {};
  const network = transport(stream);
  const path = network === 'tcp' ? '' : (stream[network + 'Settings'] || stream.splithttpSettings)?.path || '/';
  const parents = ['ws', 'httpupgrade', 'xhttp', 'tcp'].includes(network) && (!stream.security || stream.security === 'none')
    ? inbounds.filter(parent => parent !== inbound && parent.streamSettings?.security === 'tls' &&
      transport(parent.streamSettings) === 'tcp' &&
      parent.settings?.fallbacks?.some(fallback => {
        if (fallback.path && fallback.path !== path) return false;
        const dest = String(fallback.dest ?? '');
        if (inbound.listen?.startsWith('@') || inbound.listen?.startsWith('/')) return dest === inbound.listen;
        if (!['127.0.0.1', '::1', '0.0.0.0', '::', undefined].includes(inbound.listen)) return false;
        return inbound.port != null && [String(inbound.port), '127.0.0.1:' + inbound.port,
          'localhost:' + inbound.port, '[::1]:' + inbound.port].includes(dest);
      })) : [];
  if (parents.length > 1) throw new Error('Найдено несколько TLS-входов с fallback. Нельзя определить публичное подключение.');
  const parent = parents[0] || inbound;
  const tls = parent.streamSettings?.security === 'tls' ? parent.streamSettings.tlsSettings : undefined;
  // shortcut: the certificate directory suggests the domain; read certificate SANs if custom directory names must be supported.
  const host = tls?.serverName || tls?.certificates?.map(cert =>
    /\/(?:live|archive)\/([^/]+)\//.exec(cert.certificateFile || '')?.[1]).find(Boolean) || '';
  return {
    inbound: parents.length ? { ...inbound, streamSettings: { ...stream, security: 'tls',
      tlsSettings: { ...tls, alpn: ['http/1.1'] } } } : inbound,
    host,
    port: parent.port ?? 443
  };
}

async function realityPublicKey(settings) {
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
  const network = transport(stream);
  const clients = inbound.settings?.[clientListKey(inbound)];
  const name = (inbound.tag || inbound.protocol) + (clients?.length > 1 ? '-' + (clients.indexOf(client) + 1) : '');
  const host = addressInput(hostname);
  const port = Number(publicPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Введите публичный порт от 1 до 65535.');
  const query = new URLSearchParams({ security, type: network });
  const flow = client.flow || inbound.settings?.flow;
  if (flow) {
    if (!supportsVision(inbound.protocol, stream) || flow !== 'xtls-rprx-vision') throw new Error('Vision требует VLESS TCP с TLS или REALITY.');
    query.set('flow', flow);
  }
  if (security === 'tls') {
    const sni = stream.tlsSettings?.serverName || (host.startsWith('[') ? '' : host);
    if (sni) query.set('sni', sni);
    if (stream.tlsSettings?.alpn?.length) query.set('alpn', stream.tlsSettings.alpn.join(','));
  }
  if (security === 'reality') {
    const reality = stream.realitySettings || {};
    const publicKey = await realityPublicKey(reality);
    query.set('pbk', publicKey);
    query.set('fp', 'chrome');
    const sni = reality.serverNames?.[0];
    const sid = reality.shortIds?.[0];
    if (!sni || !/^(?:[a-f0-9]{2}){0,8}$/i.test(sid)) throw new Error('Проверьте SNI и Short ID в настройках REALITY.');
    if (sni.toLowerCase() === host.toLowerCase()) throw new Error('Введите адрес вашего сервера, отдельный от сайта SNI.');
    query.set('sni', sni);
    query.set('sid', sid);
  }
  const settings = stream[network + 'Settings'] || (network === 'xhttp' && stream.splithttpSettings) || {};
  if (settings.path) query.set('path', settings.path);
  if (settings.host || settings.headers?.Host) query.set('host', settings.host || settings.headers.Host);
  if (settings.serviceName) query.set('serviceName', settings.serviceName);
  if (settings.mode) query.set('mode', settings.mode);
  if (network === 'grpc' && settings.multiMode) query.set('mode', 'multi');
  if (inbound.protocol === 'vmess') {
    const payload = { v: '2', ps: name, add: host.replace(/^\[|\]$/g, ''), port: String(port), id: client.id,
      aid: '0', scy: 'auto', net: query.get('type'), type: 'none', host: query.get('host') || '',
      path: query.get('path') || query.get('serviceName') || '', tls: security === 'tls' ? 'tls' : '', sni: query.get('sni') || '',
      alpn: query.get('alpn') || '' };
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

export const incoming = ['vless', 'vmess', 'trojan'];

export async function newInbound(form, tag, port) {
  const protocol = form.protocol;
  const settings = protocol === 'vless' ? { clients: [], decryption: 'none' } : incoming.includes(protocol) ? { clients: [] } :
    protocol === 'shadowsocks' ? { method: 'aes-256-gcm', password: form.password } : protocol === 'socks' ? { udp: true } : {};
  const inbound = { tag, listen: form.listen?.trim() || '127.0.0.1', port, protocol, settings };
  if (!incoming.includes(protocol)) return inbound;
  const network = form.network || 'raw';
  const security = form.security || 'none';
  const stream = { network, security };
  if (!form.email?.trim()) throw new Error('Укажите имя первого пользователя.');
  settings.clients.push(newClient(inbound, form.email.trim(), supportsVision(protocol, stream) && form.flow));
  if (['ws', 'websocket', 'xhttp', 'httpupgrade'].includes(network)) {
    stream[(network === 'websocket' ? 'ws' : network) + 'Settings'] = { path: form.path || '/' };
  }
  if (network === 'grpc') stream.grpcSettings = { serviceName: form.path };
  if (security === 'tls') stream.tlsSettings = { certificates: [{ certificateFile: form.cert, keyFile: form.key }] };
  if (security === 'reality') {
    const { host, target } = realityTarget(form.dest);
    const serverNames = (form.serverNames || '').split(/[\s,]+/).filter(Boolean).map(name => {
      if (name.includes(':')) throw new Error('В списке SNI нужны домены без порта.');
      return realityTarget(name).host;
    });
    let privateKey = form.privateKey?.trim();
    if (privateKey) {
      privateKey = privateKey.replace(/=$/, '');
      await realityPublicKey({ privateKey });
    }
    else {
      const pair = await crypto.subtle.generateKey('X25519', true, ['deriveBits']);
      privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
    }
    stream.realitySettings = { target, serverNames: serverNames.length ? serverNames : [host], privateKey,
      shortIds: [Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('')] };
  }
  return { ...inbound, streamSettings: stream };
}

export function newClient(inbound, email, flow) {
  return inbound.protocol === 'trojan' ? { email, password: crypto.randomUUID().replaceAll('-', '') }
    : { email, id: crypto.randomUUID(), ...(flow ? { flow } : {}) };
}

export function outboundFromLink(input, tag) {
  if (!URL.canParse(input)) throw new Error('Введите полную ссылку vless:// с адресом и портом.');
  const endpoint = new URL(input);
  if (endpoint.protocol !== 'vless:' || !endpoint.username) throw new Error('Введите ссылку vless://.');
  const port = Number(endpoint.port || 443);
  const credential = decodeURIComponent(endpoint.username);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(credential))
    throw new Error('В ссылке VLESS требуется UUID.');
  const get = name => endpoint.searchParams.get(name) || '';
  const network = get('type') || 'tcp';
  const security = get('security') || 'none';
  if (!['tcp', 'raw', 'ws', 'httpupgrade', 'grpc', 'xhttp'].includes(network) || !['none', 'tls', 'reality'].includes(security) ||
      (get('encryption') && get('encryption') !== 'none'))
    throw new Error('Для этого транспорта или шифрования используйте редактор конфигурации.');
  const streamSettings = { network, security };
  if (['extra', 'fm', 'pqv', 'pinSHA256'].some(key => get(key)) || get('headerType') && get('headerType') !== 'none')
    throw new Error('В ссылке есть дополнительные параметры. Для их сохранения используйте редактор JSON.');
  if (port < 1 || !endpoint.hostname || endpoint.password) throw new Error('Проверьте адрес и порт в ссылке VLESS.');
  addressInput(endpoint.hostname);
  if (get('flow') && (!supportsVision('vless', streamSettings) || !['xtls-rprx-vision', 'xtls-rprx-vision-udp443'].includes(get('flow'))))
    throw new Error('Vision требует TCP с TLS или REALITY.');
  if (security !== 'reality' && get('pbk')) throw new Error('Для ключа REALITY требуется security=reality.');
  if (security === 'tls') streamSettings.tlsSettings = { serverName: get('sni') || endpoint.hostname,
    ...(get('fp') && { fingerprint: get('fp') }), ...(get('alpn') && { alpn: get('alpn').split(',') }) };
  if (security === 'reality') {
    if (!/^[\w-]{43}$/.test(get('pbk')) || !get('sni') || !/^(?:[a-f0-9]{2}){0,8}$/i.test(get('sid')) ||
        !['raw', 'tcp', 'grpc', 'xhttp'].includes(network)) throw new Error('Проверьте транспорт, pbk, sni и sid в ссылке REALITY.');
    streamSettings.realitySettings = { fingerprint: get('fp') || 'chrome', publicKey: get('pbk'), serverName: get('sni'),
      shortId: get('sid'), spiderX: get('spx') || '/' };
  }
  if (['ws', 'httpupgrade'].includes(network)) streamSettings[network + 'Settings'] = { path: get('path') || '/', ...(get('host') && { host: get('host') }) };
  if (network === 'grpc') streamSettings.grpcSettings = { serviceName: get('serviceName'), ...(get('mode') === 'multi' && { multiMode: true }) };
  if (network === 'xhttp') streamSettings.xhttpSettings = { path: get('path') || '/', host: get('host'), mode: get('mode') || 'auto' };
  const user = { id: credential, encryption: 'none', ...(get('flow') ? { flow: get('flow') } : {}) };
  return { tag, protocol: 'vless', settings: { vnext: [{ address: endpoint.hostname.replace(/^\[|\]$/g, ''), port, users: [user] }] }, streamSettings };
}
