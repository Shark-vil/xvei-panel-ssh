import { isIP } from 'node:net';
import { inspectConfig } from './config.mjs';
import { remoteConfig } from './services.mjs';
import { checked } from './ssh.mjs';
import { runXvei } from './xvei.mjs';

const downloadBytes = 10_000_000;
const uploadBytes = 5_000_000;
const loopback = new Map([['0.0.0.0', '127.0.0.1'], ['::', '::1'], ['[::]', '::1']]);
const tests = {
  trace: ['https://speed.cloudflare.com/cdn-cgi/trace', 16_384],
  http: ['http://example.com/', 65_536],
  dns: ['https://dns.google/resolve?name=example.com&type=A', 16_384],
  download: [`https://speed.cloudflare.com/__down?bytes=${downloadBytes}`, downloadBytes],
  upload: [`https://speed.cloudflare.com/__up?bytes=${uploadBytes}`, 65_536]
};

function proxyAddress(host, port) {
  if (typeof host !== 'string') throw new Error('Укажите адрес SOCKS.');
  host = host.trim().replace(/^\[([^\]]+)\]$/, '$1');
  if (!isIP(host) && !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)) {
    throw new Error('Укажите IP-адрес или имя хоста SOCKS.');
  }
  if (!/^\d{1,5}$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Порт SOCKS должен быть от 1 до 65535.');
  }
  return `${isIP(host) === 6 ? '[' + host + ']' : host}:${Number(port)}`;
}

export function configSocksEndpoints(config, service) {
  const endpoints = [];
  function add(host, port, tag, direction, auth) {
    try { proxyAddress(host, port); } catch { return; }
    endpoints.push({ host, port: Number(port), label: [service, direction, tag].filter(Boolean).join(' · '), auth });
  }
  for (const inbound of Array.isArray(config.inbounds) ? config.inbounds : []) {
    if (!['socks', 'mixed'].includes(inbound?.protocol)) continue;
    const host = loopback.get(inbound.listen) || inbound.listen || '127.0.0.1';
    add(host, inbound.port, inbound.tag, 'вход', inbound.settings?.auth === 'password');
  }
  for (const outbound of Array.isArray(config.outbounds) ? config.outbounds : []) {
    if (outbound?.protocol !== 'socks' || !Array.isArray(outbound.settings?.servers)) continue;
    for (const server of outbound.settings.servers) {
      add(server?.address, server?.port, outbound.tag, 'SOCKS-сервер исходящего маршрута', Boolean(server?.users?.length));
    }
  }
  return endpoints;
}

export async function listSocksEndpoints(session) {
  const services = session.services.filter(service => service.file && ['xray', 'xdns'].includes(service.kind));
  const endpoints = [];
  const unreadable = [];
  for (const service of services) {
    const label = `${service.name} (${service.container || service.target})`;
    try {
      const { text } = await remoteConfig(session, service);
      endpoints.push(...configSocksEndpoints(inspectConfig(service.format, text), label));
    } catch { unreadable.push(label); }
  }
  if (session.services.some(service => service.kind === 'tor')) {
    endpoints.push({ host: '127.0.0.1', port: 9050, label: 'Tor · стандартный порт', auth: false });
  }
  for (const service of session.services.filter(service => service.kind === 'warp')) {
    for (const { HostIp, HostPort } of service.socksBindings) {
      const host = loopback.get(HostIp) || HostIp || '127.0.0.1';
      try { proxyAddress(host, HostPort); } catch { continue; }
      endpoints.push({ host, port: Number(HostPort), label: 'Cloudflare WARP', auth: false });
    }
  }
  if (session.services.some(service => service.runtime === 'docker' && ['amneziawg', 'wireguard', 'wireguard-wss'].includes(service.kind))) {
    const vpn = await runXvei(session, 'vpn-summary', {}).catch(() => []);
    for (const route of vpn.filter(route => route.enabled && route.route === 'xray')) {
      try { proxyAddress('127.0.0.1', route.socksPort); } catch { continue; }
      endpoints.push({ host: '127.0.0.1', port: route.socksPort, label: `XVEI · SOCKS5 маршрута ${route.kind}`, auth: false });
    }
  }
  return { endpoints, unreadable };
}

const curlProbe = String.raw`
command -v curl >/dev/null || { echo 'На SSH-сервере нужен curl.' >&2; exit 127; }
limit=$1; url=$2; upload=$3; discard=$4
set -- --silent --show-error --noproxy '' --proto '=http,https' --connect-timeout 8 --max-time 25 --max-filesize "$limit"
set -- "$@" --write-out '\n__panel_metrics__ %{http_code} %{time_starttransfer} %{time_total} %{size_download} %{size_upload} %{speed_download} %{speed_upload}\n'
if [ "$discard" = yes ]; then set -- "$@" --output /dev/null; fi
if [ "$upload" -gt 0 ]; then
  exec 4<&0
  set -- "$@" --header 'Content-Type: application/octet-stream' --data-binary @/dev/fd/3
  head -c "$upload" /dev/zero | curl -q --config - "$@" -- "$url" 3<&0 <&4
else
  exec curl -q --config - "$@" -- "$url"
fi
`;

export async function runSocksTest(session, endpoint, kind) {
  if (!Object.hasOwn(tests, kind)) throw new Error('Неизвестный тест SOCKS.');
  const address = proxyAddress(endpoint?.host, endpoint?.port);
  const { version, username = '', password = '' } = endpoint;
  if (!['socks5h', 'socks4a'].includes(version) ||
      typeof username !== 'string' || typeof password !== 'string' ||
      /[:\x00-\x1f\x7f]/.test(username) || /[\x00-\x1f\x7f]/.test(password) ||
      Buffer.byteLength(username) > 255 || Buffer.byteLength(password) > 255 ||
      (password && !username) || (version === 'socks4a' && password)) {
    throw new Error('Проверьте версию SOCKS, логин и пароль.');
  }
  const input = `proxy = "${version}://${address}"\n` +
    (username ? `proxy-user = ${JSON.stringify(username + ':' + password)}\n` : '');
  const [url, limit] = tests[kind];
  const discard = kind === 'download' || kind === 'upload';
  const output = await checked(session, curlProbe, [limit, url, kind === 'upload' ? uploadBytes : 0, discard ? 'yes' : 'no'],
    { input, timeout: 31_000, binaryLimit: 80_000 });
  return parseSocksResult(kind, output.toString('utf8'));
}

export function parseSocksResult(kind, output) {
  const match = /\n__panel_metrics__ ([\d.]+(?: [\d.]+){6})\s*$/.exec(output);
  if (!match) throw new Error('curl не вернул результаты проверки.');
  const [status, ttfb, duration, received, sent, down, up] = match[1].split(' ').map(Number);
  if (status < 200 || status >= 300) throw new Error(`Тестовый сервис вернул HTTP ${status}.`);
  const result = { status, ttfbMs: Math.round(ttfb * 1000), durationMs: Math.round(duration * 1000) };
  const body = output.slice(0, match.index);
  if (kind === 'http' && !/<(?:!doctype\s+html|html\b)/i.test(body)) {
    throw new Error('Тестовый сервис не вернул HTML.');
  }
  if (kind === 'trace') {
    const fields = Object.fromEntries([...body.matchAll(/^(ip|loc|colo|http|tls|warp)=([^\r\n]*)/gm)]
      .map(([, key, value]) => [key, value]));
    if (!isIP(fields.ip || '')) throw new Error('Cloudflare не вернул исходящий IP.');
    return { ...result, ...fields };
  }
  if (kind === 'dns') {
    const dns = JSON.parse(body);
    const addresses = Array.isArray(dns.Answer) ? dns.Answer.map(answer => answer?.data).filter(value => typeof value === 'string' && isIP(value) === 4) : [];
    if (dns.Status !== 0 || !addresses.length) throw new Error('Google Public DNS не вернул A-записи для example.com.');
    return { ...result, addresses };
  }
  if (kind === 'download' || kind === 'upload') {
    const [bytes, expected, speed] = kind === 'download' ? [received, downloadBytes, down] : [sent, uploadBytes, up];
    if (bytes !== expected) throw new Error(`Передано ${bytes} из ${expected} байт.`);
    return { ...result, bytes, mbps: speed * 8 / 1_000_000 };
  }
  return result;
}
