import { isIPv4 } from 'node:net';
import { checked, execute } from './ssh.mjs';
import { realityTarget } from './reality.mjs';
import { dnsKinds, inboundAvailable, vkTurnKinds } from './xvei-kinds.mjs';

const modes = ['amneziawg', 'wireguard', 'wireguard-wss'];
const tunnelKinds = ['anytls', 'trusttunnel', 'shadowtls', 'tuic'];
const realityKinds = ['vless-tcp-reality', 'vless-xhttp-reality'];
export const inboundKinds = ['vless-tls', 'vless-ws', ...realityKinds, 'vless-xhttp-tls', 'trojan-tcp', 'trojan-ws',
  'vmess-ws', 'shadowsocks', 'hysteria2', 'naive', 'turnable', ...vkTurnKinds, ...dnsKinds, 'socks-local', 'https-proxy', 'masque'];
const optionalPorts = ['socks-local', 'https-proxy', 'masque', ...vkTurnKinds];
const portKinds = [...realityKinds, 'shadowsocks', 'hysteria2', 'naive', 'turnable'];
const managedModes = ['hysteria2', 'naive', 'turnable'];
export const domainKinds = ['vless-tls', 'vless-ws', 'vless-xhttp-tls', 'trojan-tcp', 'trojan-ws', 'vmess-ws', 'naive', 'https-proxy', 'masque', 'vk-turn-vless'];
const launcher = 'for bin in /usr/local/bin/xvei /usr/bin/xvei; do [ ! -x "$bin" ] || break; done; [ -x "$bin" ] || exit 127; real=$(readlink -f -- "$bin") && [ -f "$(dirname -- "$real")/lib/common.sh" ] || { echo "Не найден lib/common.sh. Проверьте установку XVEI." >&2; exit 1; }; ';

function command(session, args, mutation = false, timeout = mutation ? 1000000 : 25000, openFirewall = false) {
  const script = launcher + (mutation
    ? 'umask 077; exec 9>/run/xvei-panel-xvei.lock; flock -n 9 || { echo "На сервере уже выполняется операция XVEI." >&2; exit 1; }; ' +
      (openFirewall ? 'export XVEI_OPEN_FIREWALL=1; ' : '') + 'exec "$bin" "$@"'
    : 'exec "$bin" "$@"');
  return checked(session, script, args, { sudo: true, timeout });
}

export async function xveiCapabilities(session) {
  const result = await execute(session, launcher + 'exec "$bin" help', [], { sudo: true });
  if (result.code === 127 && !result.stderr) return null;
  if (result.code !== 0 || !/^xvei\b/m.test(result.stdout)) {
    throw new Error(result.stderr || 'Не удалось прочитать xvei help. Проверьте установку XVEI и права sudo.');
  }
  const help = result.stdout;
  const metadata = await checked(session, launcher + 'command -v python3 >/dev/null || { echo "Для чтения настроек XVEI установите python3." >&2; exit 1; }; python3 -c "$1" "$(dirname -- "$real")/pyengine"',
    [`import json, os, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
try:
    import json5lite
except ImportError:
    json5lite = json
p = Path(os.getenv("XVEI_STATE", "/usr/local/etc/xray/xvei-state.json"))
s = json.loads(p.read_text()) if p.is_file() else {}
config = Path(os.getenv("XVEI_XRAY_CONFIG", "/usr/local/etc/xray/config.json"))
try:
    text = config.read_text() if config.is_file() else ""
    cfg = json5lite.loads(text) if text.strip() else {}
    if not isinstance(cfg, dict) or not isinstance(cfg.get("inbounds", []), list):
        cfg = None
except (ValueError, OSError):
    cfg = None
edited = []
if cfg is not None:
    for kind, file in (("naive", "/etc/xvei-naive/Caddyfile"), ("hysteria2", "/etc/hysteria/config.yaml")):
        if s.get(kind) and Path(file).is_file():
            try:
                renderer = __import__("naiveconf" if kind == "naive" else "hy2conf")
                if renderer.build(s, cfg) != Path(file).read_text():
                    edited.append(kind)
            except (ImportError, OSError, ValueError, KeyError, TypeError, SystemExit):
                edited.append(kind)
rows = []
for ib in (cfg or {}).get("inbounds") or []:
    if isinstance(ib, dict) and isinstance(ib.get("tag"), str):
        stream = ib.get("streamSettings") if isinstance(ib.get("streamSettings"), dict) else {}
        rows.append([ib["tag"], ib.get("protocol"), stream.get("method") or stream.get("network") or "tcp", stream.get("security")])
print(json.dumps({"domain": bool(s.get("domain")), "domainName": s.get("domain"),
    "owned": (s.get("owned") or {}).get("inbounds", {}), "rows": rows, "configError": cfg is None,
    "existing": {k: {"tag": s[k].get("tag"), "mode": s[k].get("mode", "xray")}
                 for k in ("hysteria2", "turnable", "naive") if isinstance(s.get(k), dict) and s[k].get("tag")},
    "edited": edited, "configured": p.is_file()}))`], { sudo: true });
  const { rows = [], ...state } = JSON.parse(metadata);
  // A renamed inbound must not inherit ownership from the old tag.
  const clientKind = kind => kind !== 'vless-xdns' && /^(vless|vmess|trojan)-/.test(kind);
  const clients = new Map();
  const seen = new Set();
  for (const [name, protocol, network, security] of rows) {
    if (seen.has(name)) { clients.delete(name); continue; }
    seen.add(name);
    if (!/^[\w.][\w.-]{0,47}$/.test(name) || !['vless', 'vmess', 'trojan'].includes(protocol)) continue;
    if (Object.hasOwn(state.owned || {}, name) && !clientKind(state.owned[name])) continue;
    clients.set(name, { protocol, network, reality: protocol === 'vless' && security === 'reality' });
  }
  state.clientInbounds = Object.fromEntries(clients);
  state.owned = Object.fromEntries(Object.entries(state.owned || {}).filter(([name, kind]) =>
    !clientKind(kind) || clients.has(name) && kind.startsWith(clients.get(name).protocol + '-')));
  return { ...state, inbound: /\bxvei add-inbound\b/.test(help), vpn: /\bxvei vpn enable\b/.test(help),
    setup: /\bxvei init\s/.test(help), domainInput: /\[--domain D --email E\]/.test(help),
    installedEndpoints: help.includes('using installed service endpoints'),
    tcpReality: help.includes('vless-tcp-reality'), clientLink: help.includes('xvei client link '),
    xdns: help.includes('vless-xdns'), clients: /\bxvei client list/.test(help), monitor: /\bxvei monitor\s/.test(help),
    vaydns: /\bxvei vaydns \[status \| profile\]/.test(help),
    tunnelParameters: help.includes("xvei tunnel config trusttunnel <name> --parameters"),
    vaydnsRoute: help.includes("xvei vaydns route "), tunnelRoute: /xvei tunnel enable .*--socks-port/.test(help),
    socksLocal: help.includes('socks-local'), httpsProxy: help.includes('https-proxy'),
    masque: /\bhttps-proxy masque vaydns\b/.test(help),
    wireguard: help.includes('<amneziawg|wireguard|wireguard-wss>'),
    vkTurn: help.includes('xvei vk-turn-proxy update'),
    checkUpdates: /\bxvei check-updates\s/.test(help), proxyUpdates: /\bxvei update-proxy\s/.test(help),
    vpnRouting: /\bxvei vpn route\s/.test(help), tunnels: /^  xvei tunnel list$/m.test(help) };
}

function value(input, max = 253) {
  if (typeof input !== 'string' || !input.trim() || input.length > max || /[\u0000-\u001f]/.test(input) ||
      input.trim().startsWith('-')) throw new Error('Заполните обязательные поля.');
  return input.trim();
}
function tag(input) {
  if (!/^[\w.-]{1,48}$/.test(input || '') || input.startsWith('-')) throw new Error('Неверный тег или имя клиента.');
  return input;
}
function port(input) {
  if (!/^\d{1,5}$/.test(input ?? '') || Number(input) < 1 || Number(input) > 65535) throw new Error('Введите порт 1–65535.');
  return String(Number(input));
}
function callLink(input) {
  const link = value(input, 1024);
  if (!/^https:\/\/(?:vk\.com|vk\.ru)\/call\/join\/[a-zA-Z0-9_-]{4,256}\/?(?:\?[^\s#]*)?(?:#[^\s]*)?$/.test(link)) {
    throw new Error('Вставьте ссылку на звонок вида https://vk.com/call/join/…');
  }
  return link;
}

export function vkTurnArgs(action, kind, link) {
  if (!['profile', 'call', 'start', 'stop', 'restart'].includes(action) || !vkTurnKinds.includes(kind))
    throw new Error('Неизвестный режим vk-turn-proxy.');
  const args = ['vk-turn-proxy', action, kind.slice('vk-turn-'.length)];
  if (action === 'call') args.push(callLink(link));
  if (action === 'profile' || action === 'call') args.push('--json');
  return args;
}

async function vkTurnProfile(session, args, mutation = false) {
  const output = await command(session, args, mutation);
  let profile;
  try { profile = JSON.parse(output); }
  catch { throw new Error('Сервер вернул некорректный профиль vk-turn-proxy.'); }
  if (typeof profile?.['command.txt'] !== 'string' || typeof profile?.['config.json'] !== 'string')
    throw new Error('Сервер вернул неполный профиль vk-turn-proxy.');
  return output;
}

export function vkTurnServiceAction(session, action, kind) {
  return command(session, vkTurnArgs(action, kind), true, 90000);
}
function ipv4(input) {
  const address = value(input);
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address) || address.split('.').some(part => Number(part) > 255))
    throw new Error('Введите IPv4.');
  return address;
}

export function inboundArgs(form) {
  const kind = form.kind;
  if (!inboundKinds.includes(kind)) throw new Error('Тип подключения не поддерживается.');
  const args = ['add-inbound', kind];
  if (form.tag) args.push('--tag', tag(form.tag));
  if (portKinds.includes(kind)) args.push('--port', port(form.port));
  if (optionalPorts.includes(kind) && form.port) args.push('--port', port(form.port));
  if (realityKinds.includes(kind)) args.push('--dest', realityTarget(form.dest).target);
  if (kind === 'turnable') args.push('--dest', value(form.dest, 1024));
  if (vkTurnKinds.includes(kind)) args.push('--dest', callLink(form.dest));
  if (kind === 'shadowsocks') args.push('--method', value(form.method, 64));
  if (managedModes.includes(kind)) {
    if (!['xray', 'native'].includes(form.mode)) throw new Error('Выберите режим маршрутизации.');
    args.push('--mode', form.mode);
  }
  if (domainKinds.includes(kind) && form.domain) {
    const domain = value(form.domain);
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(domain)) throw new Error('Введите публичное DNS-имя.');
    args.push('--domain', domain);
    if (form.email) args.push('--email', value(form.email, 254));
  }
  if (dnsKinds.includes(kind)) {
    args.push('--tunnel-domain', value(form.domain));
    if (kind === 'vless-xdns' || form.nameserver) args.push('--nameserver', value(form.nameserver));
    args.push('--public-ip', ipv4(form.publicIp));
    if (form.listen) args.push('--listen', ipv4(form.listen));
  }
  if (kind === 'vaydns') {
    if (!['dnstt', 'vaydns'].includes(form.dnsMode || 'dnstt')) throw new Error('Выберите режим DNS-туннеля.');
    args.push('--dns-mode', form.dnsMode || 'dnstt');
    if (form.sshPort) args.push('--ssh-port', port(form.sshPort));
  }
  return args;
}

export function vpnArgs(action, form) {
  const kind = form.kind;
  if (!modes.includes(kind)) throw new Error('Режим VPN не поддерживается.');
  const args = ['vpn', action, kind];
  if (action === 'enable') {
    if (kind !== 'wireguard' || form.port) args.push('--port', port(form.port));
    args.push('--host', value(form.host));
    if (form.email) args.push('--email', value(form.email, 254));
  } else if (action === 'port') args.push(port(form.port));
  else if (action === 'route') {
    if (!['direct', 'xray', 'warp', 'tor'].includes(form.route)) throw new Error('Выберите исходящий маршрут VPN.');
    args.push(form.route);
    if (form.route === 'xray') args.push('--socks-port', port(form.socksPort));
  }
  else if (['add-client', 'revoke-client', 'config', 'link'].includes(action)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(form.client || '')) throw new Error('Имя клиента должно содержать до 32 букв латиницы, цифр, дефисов или подчёркиваний.');
    args.push(form.client);
  }
  else if (!['list', 'disable'].includes(action) && !(action === 'command' && kind === 'wireguard-wss')) {
    throw new Error('Действие VPN не поддерживается.');
  }
  return args;
}

export function tunnelArgs(action, form) {
  if (action === 'list') return ['tunnel', 'list'];
  const { kind } = form;
  if (!tunnelKinds.includes(kind)) throw new Error('Тип туннеля не поддерживается.');
  const args = ['tunnel', action, kind];
  if (action === 'enable') {
    for (const [field, flag] of [['host', '--host'], ['handshake', '--handshake']]) {
      if (!form[field] || (field === 'handshake' && kind !== 'shadowtls')) continue;
      const host = value(form[field]);
      if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i.test(host))
        throw new Error('Введите DNS-имя, например vpn.example.com.');
      args.push(flag, host);
    }
    if (form.port) args.push('--port', port(form.port));
    if (form.tunnelRoute) args.push('--socks-port', form.tunnelRoute === 'socks' ? port(form.socksPort) : '0');
  } else if (['add-client', 'revoke-client', 'config'].includes(action)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(form.client || ''))
      throw new Error('Укажите имя клиента из 1–32 букв латиницы, цифр, дефисов или подчёркиваний.');
    args.push(form.client);
  } else if (action !== 'disable') {
    throw new Error('Действие туннеля не поддерживается.');
  }
  return args;
}

export async function runXvei(session, action, form = {}) {
  const capabilities = await xveiCapabilities(session);
  if (action === 'install') {
    if (capabilities && !capabilities.setup) throw new Error('Установленная версия XVEI не поддерживает настройку из панели. Обновите XVEI.');
    if (!capabilities) return checked(session,
      'umask 077; exec 9>/run/xvei-panel-xvei.lock; flock -n 9 || exit 1; ' +
      'if ! command -v curl >/dev/null; then ' +
      'if command -v apt-get >/dev/null; then apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates || exit 1; ' +
      'elif command -v dnf >/dev/null; then dnf install -y curl ca-certificates || exit 1; ' +
      'elif command -v yum >/dev/null; then yum install -y curl ca-certificates || exit 1; else exit 1; fi; fi; ' +
      'tmp=$(mktemp) || exit 1; trap \'rm -f -- "$tmp"\' EXIT; ' +
      'curl -fLSs --connect-timeout 15 --max-time 120 https://raw.githubusercontent.com/Shark-vil/xvei-xray-easy-install-script/master/xvei.sh -o "$tmp" && bash "$tmp" init',
      [], { sudo: true, timeout: 1000000 });
    return command(session, ['init'], true);
  }
  if (!capabilities) throw new Error('На сервере не найден совместимый XVEI.');
  const managed = Object.hasOwn(capabilities.owned, form.tag);
  const clientInbound = Object.hasOwn(capabilities.clientInbounds, form.tag);
  if (['clients-list', 'client-link', 'client-add', 'client-remove'].includes(action)) {
    if (!clientInbound) throw new Error('Вход не найден в config.json. Обновите список подключений XVEI.');
    if (!managed && ['client-add', 'client-remove'].includes(action)) throw new Error('Подключение доступно только для чтения.');
    if (!capabilities.clients) throw new Error('Обновите XVEI для управления пользователями.');
    if (action === 'client-link' && !capabilities.clientLink) throw new Error('Обновите XVEI для получения персональной ссылки.');
    const operation = { 'clients-list': 'list', 'client-link': 'link', 'client-add': 'add', 'client-remove': 'remove' }[action];
    const args = ['client', operation, tag(form.tag)];
    if (operation !== 'list') {
      if (!/^[A-Za-z0-9_.@+-]{1,64}$/.test(form.client || '') || form.client.startsWith('-')) throw new Error('Некорректное имя пользователя.');
      args.push(form.client);
    }
    const output = await command(session, args, operation === 'add' || operation === 'remove');
    return operation === 'list' ? JSON.parse(output) : output;
  }
  if (action === 'vaydns-route') {
    if (!capabilities.vaydnsRoute) throw new Error('Обновите XVEI для настройки маршрута DNSTT.');
    if (!['ssh', 'socks'].includes(form.backend)) throw new Error('Выберите SSH или SOCKS5.');
    return command(session, ['vaydns', 'route', form.backend, port(form.backendPort)], true);
  }
  if (action.startsWith('tunnel-')) {
    if (!capabilities.tunnels) throw new Error('Обновите XVEI для управления туннелями.');
    const operation = action.slice('tunnel-'.length);
    const mutation = !['list', 'config'].includes(operation);
    const output = await command(session, tunnelArgs(operation, form), mutation, undefined, form.openFirewall === true);
    if (operation === 'list') return JSON.parse(output);
    if (operation === 'config' && form.kind === 'trusttunnel' && capabilities.tunnelParameters) {
      const parameters = await command(session, [...tunnelArgs(operation, form), '--parameters']);
      return output.trim() + '\n\n' + parameters.trim();
    }
    if (!mutation) return output;
    return;
  }
  if (action === 'remove-proxy') {
    if (!['warp', 'tor'].includes(form.kind)) throw new Error('Неизвестная служба.');
    return command(session, ['remove-outbound', form.kind], true);
  }
  if (action === 'apply') return command(session, ['apply'], true, undefined, form.openFirewall === true);
  if (action === 'update-xvei') return command(session, ['self-update'], true);
  if (action === 'monitor' && capabilities.monitor) {
    // The monitor exits with code 1 when any health check fails.
    const result = await execute(session, launcher + 'exec "$bin" monitor', [], { sudo: true, timeout: 300000 });
    const output = [result.stdout.trim(), result.stderr].filter(Boolean).join('\n');
    if (result.signal || ![0, 1].includes(result.code) || !result.stdout.trim()) {
      throw new Error(output || 'Не удалось запустить мониторинг XVEI.');
    }
    return output;
  }
  if (action === 'monitor-init' && capabilities.monitor) return command(session, ['monitor', 'init'], true);
  if (action === 'check-updates' && capabilities.checkUpdates) return command(session, ['check-updates'], true);
  if (action === 'vk-turn-update' && capabilities.vkTurn) return command(session, ['vk-turn-proxy', 'update'], true);
  if (action === 'vk-turn-call' && capabilities.vkTurn && managed)
    return vkTurnProfile(session, vkTurnArgs('call', capabilities.owned[form.tag], form.dest), true);
  if (action === 'update-proxy' && capabilities.proxyUpdates && ['warp', 'tor'].includes(form.kind)) {
    return command(session, ['update-proxy', form.kind], true);
  }
  if (action === 'add-inbound') {
    if (form.kind === 'vless-tcp-reality' && !capabilities.tcpReality) throw new Error('Обновите XVEI для TCP REALITY с Vision.');
    if (!capabilities.inbound || !inboundAvailable(capabilities, form.kind)) throw new Error('Обновите XVEI на сервере.');
    if (domainKinds.includes(form.kind) && !capabilities.domain && !form.domain)
      throw new Error('Укажите домен в форме установки.');
    if (form.domain && domainKinds.includes(form.kind) && !capabilities.domainInput) throw new Error('Обновите XVEI для установки с доменом из панели.');
    const args = inboundArgs(form);
    if (form.kind === 'vless-xdns' && !form.listen) {
      const addresses = await execute(session,
        'interfaces=$(ip -4 -o addr show up scope global) || exit; printf "%s\\n" "$interfaces" | awk \'{split($4, address, "/"); print address[1]}\'');
      const local = [...new Set(addresses.stdout.split(/\s+/).filter(isIPv4))];
      const publicIp = form.publicIp.trim();
      // shortcut: infer only an exact match or a single address, require manual selection on ambiguous hosts.
      const listen = local.includes(publicIp) ? publicIp : local.length === 1 ? local[0] : '';
      if (addresses.code !== 0 || addresses.signal || !listen)
        throw new Error('Не удалось однозначно определить адрес для UDP 53. Укажите IPv4 сетевого интерфейса вручную.');
      args.push('--listen', listen);
    }
    if (!capabilities.configured && capabilities.setup) await command(session, ['init'], true);
    await command(session, args, true, undefined, form.openFirewall === true);
    if (form.kind === 'vaydns') return command(session, ['vaydns', 'profile']);
    return;
  }
  if (action === 'inbound-mode') {
    if (!capabilities.inbound || !['xray', 'native'].includes(form.mode) ||
        !Object.values(capabilities.existing || {}).some(service => service.tag === form.tag)) throw new Error('Режим не поддерживается.');
    await command(session, ['inbound-mode', tag(form.tag), form.mode], true);
    return;
  }
  if (action === 'remove-inbound' || action === 'inbound-links') {
    if (!capabilities.inbound || !(managed || action === 'inbound-links' && clientInbound)) throw new Error('Подключение не принадлежит XVEI.');
    if (action === 'inbound-links') {
      const kind = capabilities.owned[form.tag];
      if (vkTurnKinds.includes(kind)) return vkTurnProfile(session, vkTurnArgs('profile', kind));
      if (capabilities.edited?.includes(kind) && !capabilities.installedEndpoints) {
        throw new Error('Конфигурация изменена вручную. Обновите XVEI на сервере для получения актуальной ссылки.');
      }
      if (kind === 'vaydns') return command(session, ['vaydns', 'profile']);
      return command(session, [kind === 'masque' ? 'client-config' : 'links', tag(form.tag)]);
    }
    await command(session, ['remove-inbound', tag(form.tag)], true);
    return;
  }
  if (!capabilities.vpn) throw new Error('Установленная версия XVEI ещё не поддерживает VPN.');
  if (form.kind === 'wireguard' && !capabilities.wireguard) throw new Error('Обновите XVEI для WireGuard по UDP.');
  if (action === 'vpn-summary') {
    const output = await command(session, ['vpn', 'list']);
    return output.trim().split(/\r?\n/).flatMap(line => {
      const match = /^(amneziawg|wireguard|wireguard-wss)\s+(.*)$/.exec(line);
      if (!match) return [];
      const endpoint = /:(\d+)\/(?:tcp|udp),/.exec(match[2]);
      const [detail, routeLabel] = match[2].split('; route=');
      const [route, socksPort] = (routeLabel || 'direct').split(':');
      return [{ kind: match[1], enabled: Boolean(endpoint), detail, port: endpoint ? Number(endpoint[1]) : null,
        route, socksPort: route === 'xray' ? Number(socksPort) || 10808 : 10808 }];
    });
  }
  if (action === 'route' && !capabilities.vpnRouting) throw new Error('Обновите XVEI на сервере.');
  const mutation = ['enable', 'port', 'disable', 'add-client', 'revoke-client', 'route'].includes(action);
  const output = await command(session, vpnArgs(action, form), mutation, undefined, form.openFirewall === true);
  if (mutation) return;
  if (action === 'list') return output.trim().split(/\r?\n/).flatMap(line => {
    const match = /^([\w.-]+)\s+([0-9.]+)$/.exec(line);
    return match ? [{ name: match[1], ip: match[2] }] : [];
  });
  return output;
}
