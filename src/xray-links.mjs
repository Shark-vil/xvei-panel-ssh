export function addressInput(value) {
  const netloc = value.trim().includes(':') && !value.startsWith('[') ? '[' + value.trim() + ']' : value.trim();
  if (!netloc || !/^[a-z0-9._:\[\]-]+$/i.test(netloc)) throw new Error('Введите доменное имя или IP-адрес.');
  return netloc;
}

export function clientEndpoint(inbound, inbounds) {
  const stream = inbound.streamSettings || {};
  const path = stream.wsSettings?.path || '/';
  const parents = ['ws', 'websocket'].includes(stream.network) && (!stream.security || stream.security === 'none')
    ? inbounds.filter(parent => parent !== inbound && parent.streamSettings?.security === 'tls' &&
      ['tcp', 'raw'].includes(parent.streamSettings.network || 'tcp') &&
      parent.settings?.fallbacks?.some(fallback => {
        if (fallback.path && fallback.path !== path) return false;
        const dest = String(fallback.dest ?? '');
        if (inbound.listen?.startsWith('@') || inbound.listen?.startsWith('/')) return dest === inbound.listen;
        if (!['127.0.0.1', '::1', '0.0.0.0', '::', undefined].includes(inbound.listen)) return false;
        return inbound.port != null && [String(inbound.port), '127.0.0.1:' + inbound.port,
          'localhost:' + inbound.port, '[::1]:' + inbound.port].includes(dest);
      })) : [];
  if (parents.length > 1) throw new Error('Для WS найдено несколько TLS-входов с fallback. Нельзя однозначно определить публичное подключение.');
  const parent = parents[0] || inbound;
  const tls = parent.streamSettings?.tlsSettings;
  // shortcut: the certificate directory suggests the domain; read certificate SANs if custom directory names must be supported.
  const host = tls?.serverName || tls?.certificates?.map(cert =>
    /\/(?:live|archive)\/([^/]+)\//.exec(cert.certificateFile || '')?.[1]).find(Boolean) || '';
  return {
    inbound: parents.length ? { ...inbound, streamSettings: { ...stream, security: 'tls', tlsSettings: tls } } : inbound,
    host,
    port: parent.port ?? 443
  };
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
