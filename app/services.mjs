import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { checked, execute } from './ssh.mjs';
import { inspectConfig } from './config.mjs';
import { vkTurnServiceAction } from './xvei.mjs';
import { vkTurnKinds } from './xvei-kinds.mjs';

const applyScript = (await readFile(new URL('./apply.sh', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const maxConfigSize = 1024 * 1024;
const serviceNames = {
  xray: 'Xray', xdns: 'XDNS', vaydns: 'DNSTT / VayDNS', hysteria: 'Hysteria 2', naive: 'NaïveProxy', turnable: 'Turnable',
  wireguard: 'WireGuard', amneziawg: 'AmneziaWG', 'wireguard-wss': 'WireGuard over WSS',
  'vk-turn-vless': 'vk-turn-proxy · VLESS', 'vk-turn-wireguard': 'vk-turn-proxy · WireGuard',
  warp: 'Cloudflare WARP', tor: 'Tor'
};
const candidates = {
  xray: ['xray.service'],
  xdns: ['xdns.service', 'xray-xdns.service'],
  vaydns: ['xvei-vaydns.service'],
  hysteria: ['hysteria-server.service', 'hysteria.service', 'hysteria2.service'],
  naive: ['naiveproxy.service', 'naive.service', 'caddy-naive.service', 'xvei-naive.service', 'caddy.service'],
  turnable: ['turnable.service'],
  'vk-turn-vless': ['vk-turn-vless.service'],
  'vk-turn-wireguard': ['vk-turn-wireguard.service'],
  tor: ['tor@default.service', 'tor.service']
};

const serviceProperties = 'Id,LoadState,ActiveState,SubState,ExecStart,User,Group,WorkingDirectory,FragmentPath,DynamicUser';
const fingerprint = text => createHash('sha256').update(text).digest('hex');
const isPath = value => typeof value === 'string' && /^\/[a-z0-9._+/@:-]+$/i.test(value) &&
  !value.split('/').some(part => part === '.' || part === '..');
const commandDetails = value => {
  const commands = [...value.matchAll(/\bpath=([^ ;}]+)\s*;\s*argv\[\]=(.*?)(?:\s+;\s|\s*})/g)];
  if (commands.length !== 1) return {};
  const [, bin, args] = commands[0];
  return { bin, args };
};

function configPath(args) {
  const paths = [...args.matchAll(/(?:^|\s)(?:-c|-config|--config)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/g)];
  if (paths.length !== 1 || /(?:^|\s)--?confdir(?:=|\s|$)/.test(args)) return '';
  const [, doubleQuoted, singleQuoted, plain] = paths[0];
  const path = doubleQuoted || singleQuoted || plain;
  return isPath(path) ? path : '';
}

function unitService(props, kind, external) {
  const { bin, args } = commandDetails(props.ExecStart || '');
  const target = props.Id;
  const vpn = ['wireguard', 'amneziawg'].includes(kind);
  const quickPath = vpn && /(?:^|\s)up\s+(\S+)$/.exec(args || '')?.[1];
  const file = vpn ? (isPath(quickPath) && quickPath.endsWith('.conf') ? quickPath :
    /^[a-z0-9_=+.-]{1,15}$/i.test(quickPath || '') ? (kind === 'wireguard' ? '/etc/wireguard/' : '/etc/amnezia/amneziawg/') + quickPath + '.conf' : '')
    : args ? configPath(args) : '';
  const workingDir = props.WorkingDirectory || '/';
  const format = vpn ? 'ini' : file.endsWith('.yaml') || file.endsWith('.yml') ? 'yaml'
    : kind === 'naive' && !file.endsWith('.json') ? 'caddyfile' : kind === 'xray' || kind === 'xdns' ? 'json5' : 'json';
  const caddyAdapter = /(?:^|\s)--adapter(?:=|\s+)(\S+)/.exec(args || '')?.[1];
  const stockNaive = kind === 'naive' && target === 'xvei-naive.service' &&
    bin === '/usr/local/bin/xvei-naive-caddy' && file === '/etc/xvei-naive/Caddyfile';
  let reason = '';
  if (external && kind === 'xray' && target === 'xray.service') reason = 'Обнаружена внешняя панель, которая обновляет Xray.';
  if (props.DynamicUser === 'yes' && !stockNaive) {
    reason ||= 'Редактирование недоступно: панель не поддерживает проверку конфига этой службы с DynamicUser.';
  }
  if (!file || !isPath(bin) || !isPath(workingDir === '/' ? '/root' : workingDir) ||
      (kind === 'naive' && caddyAdapter && caddyAdapter !== 'caddyfile')) {
    reason ||= 'Для управления конфигом нужен один абсолютный путь в ExecStart и поддерживаемый способ запуска.';
  }
  return { id: 'unit:' + target, kind, name: serviceNames[kind], target, file, bin, workingDir, user: props.User || 'root',
    group: props.Group || '', runtime: 'systemd', format, state: props.ActiveState, detail: props.SubState,
    readOnly: Boolean(reason), external, reason };
}

export function dockerService(metadata) {
  if (!metadata?.Id || !/^[a-f0-9]{64}$/.test(metadata.Id)) return;
  const container = metadata.Name.replace(/^\//, '');
  const vpn = ['amneziawg', 'wireguard', 'wireguard-wss'].includes(metadata.Vpn) && container === 'xvei-' + metadata.Vpn;
  const kind = vpn ? metadata.Vpn : container === 'warp-xray' ? 'warp' : '';
  if (kind) return {
    id: 'docker:' + metadata.Id, kind, name: serviceNames[kind], target: metadata.Id, container,
    runtime: 'docker', state: metadata.State.Paused ? 'paused' : metadata.State.Restarting ? 'restarting' : metadata.State.Running ? 'active' : metadata.State.Status,
    detail: metadata.State.Health?.Status || metadata.State.Status,
    ...(kind === 'warp' && { socksBindings: metadata.PortBindings?.['1080/tcp'] || [] }),
    readOnly: true, external: vpn, reason: vpn ? 'Управление клиентами и настройками доступно во вкладке XVEI.' : ''
  };
  if (!['xdns', 'xray-xdns', 'xvei-xdns'].includes(container)) return;
  const file = configPath(metadata.Path + ' ' + metadata.Args.join(' '));
  const bind = metadata.Mounts.find(mount => mount.Type === 'bind' && mount.Destination === file);
  const external = metadata.External === 'xdns' || bind?.Source.startsWith('/var/lib/xvei/');
  const simple = Boolean(bind && isPath(bind.Source) && isPath(metadata.Path) && metadata.Mounts.length === 1 &&
    /^sha256:[a-f0-9]{64}$/.test(metadata.Image));
  const reason = external ? 'Контейнер и конфигурацию обновляет внешний инструмент.'
    : !simple ? 'Для записи нужен отдельный примонтированный файл, доступный на хосте.' : '';
  return { id: 'docker:' + metadata.Id, kind: 'xdns', name: serviceNames.xdns, target: metadata.Id,
    container: metadata.Name.replace(/^\//, ''), file: bind && isPath(bind.Source) ? bind.Source : '',
    containerFile: file, bin: metadata.Path, image: metadata.Image, user: metadata.User,
    runtime: 'docker', format: 'json5', state: metadata.State.Paused ? 'paused' : metadata.State.Restarting ? 'restarting' : metadata.State.Running ? 'active' : metadata.State.Status,
    detail: metadata.State.Health?.Status || metadata.State.Status,
    readOnly: Boolean(reason), external, reason };
}

const unescapeSystemd = value => value.replace(/\\x([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

export async function discover(session) {
  const vpnUnits = await checked(session, 'export LC_ALL=C; systemctl list-units --all --type=service --plain --no-legend --no-pager "$@" 2>/dev/null; systemctl list-unit-files --no-legend --no-pager "$@" 2>/dev/null || true',
    ['wg-quick@*.service', 'awg-quick@*.service']);
  const vpnNames = [...new Set(vpnUnits.split(/\r?\n/).map(line => line.trim().split(/\s+/)[0])
    .filter(unit => /^(?:wg|awg)-quick@[\w=+.-]{1,15}\.service$/.test(unit)))];
  const systemd = await execute(session, 'props=$1; shift; LC_ALL=C systemctl show -p "$props" -- "$@"',
    [serviceProperties, ...Object.values(candidates).flat(), ...vpnNames, 'x-ui.service', '3x-ui.service']);
  const units = systemd.stdout.trim().split(/\r?\n\r?\n/).map(block => Object.fromEntries(block.split(/\r?\n/)
    .filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')), unescapeSystemd(line.slice(line.indexOf('=') + 1))])))
    .filter(unit => unit.LoadState === 'loaded');
  const externalXray = units.some(unit => ['x-ui.service', '3x-ui.service'].includes(unit.Id));
  const xveiState = await checked(session, 'for name in hysteria2 naive turnable vk-turn-vless vk-turn-wireguard; do [ ! -e "/var/lib/xvei/managed/$name" ] || printf "%s\n" "$name"; done; if [ -f /usr/local/etc/xray/xvei-state.json ] && command -v python3 >/dev/null; then python3 -c "$1"; fi',
    ['import json\ns=json.load(open("/usr/local/etc/xray/xvei-state.json"))\nprint("\\n".join(k for k in ("hysteria2", "naive", "turnable") if s.get(k)))'], { sudo: true });
  const generated = new Set(xveiState.trim().split(/\s+/));
  const result = [];
  for (const unit of units.filter(unit => vpnNames.includes(unit.Id))) {
    result.push(unitService(unit, unit.Id.startsWith('awg-') ? 'amneziawg' : 'wireguard', false));
  }
  for (const [kind, names] of Object.entries(candidates)) {
    for (const unit of names.map(name => units.find(unit => unit.Id === name)).filter(Boolean)) {
      if (unit.Id === 'caddy.service' && !/naive|forwardproxy/i.test(unit.ExecStart || '')) {
        const path = configPath(commandDetails(unit.ExecStart || '').args || '');
        if (!path) continue;
        const config = await execute(session, 'head -c 262144 -- "$1"', [path], { sudo: true });
        if (config.code !== 0 || !/\bforward_proxy\b|\bforwardproxy\b/i.test(config.stdout)) continue;
      }
      const service = unitService(unit, kind, (kind === 'xray' && externalXray) || unit.Id.startsWith('xvei-') ||
        generated.has(kind === 'hysteria' ? 'hysteria2' : kind));
      service.controllable = !(kind === 'xray' && externalXray);
      if (vkTurnKinds.includes(kind) && generated.has(kind)) {
        service.managedVkTurn = true;
        service.reason = 'Профиль и ссылка на звонок доступны во вкладке XVEI.';
      }
      result.push(kind === 'tor' ? { ...service, file: '', readOnly: true, reason: '' } : service);
      if (kind === 'tor') break;
    }
  }
  const dockerFormat = '{"Id":{{json .Id}},"Name":{{json .Name}},"Path":{{json .Path}},"Args":{{json .Args}},"Image":{{json .Image}},"User":{{json .Config.User}},"State":{{json .State}},"Mounts":{{json .Mounts}},"PortBindings":{{json .HostConfig.PortBindings}},"External":{{json (index .Config.Labels "org.xvei.service")}},"Vpn":{{json (index .Config.Labels "org.xvei.vpn")}}}';
  const docker = await execute(session, 'command -v docker >/dev/null && docker inspect --type container --format "$1" xdns xray-xdns xvei-xdns xvei-amneziawg xvei-wireguard xvei-wireguard-wss warp-xray',
    [dockerFormat], { sudo: true });
  for (const line of docker.stdout.trim().split(/\r?\n/).filter(Boolean)) {
    const service = dockerService(JSON.parse(line));
    if (service) result.push(service);
  }
  if (!result.length && systemd.code !== 0 && !systemd.stdout.includes('LoadState=')) {
    throw new Error('Проверьте доступ к systemd и Docker. ' + systemd.stderr);
  }
  return [...new Map(result.map(service => [service.id, service])).values()];
}

export async function remoteConfig(session, service, backup) {
  if (!service.file) throw new Error('Путь конфигурации не найден.');
  const args = ['read', ...transactionArgs(service), backup || ''];
  const text = await checked(session, applyScript, args, { sudo: true });
  if (Buffer.byteLength(text) > maxConfigSize || text.includes('\0')) throw new Error('Поддерживаются текстовые файлы до 1 МБ.');
  return { text, hash: fingerprint(text) };
}

function transactionArgs(service) {
  return [service.runtime, service.target, service.file ?? '', service.kind, service.format,
    service.bin ?? '', service.workingDir ?? '/', service.user || 'root', service.group ?? '',
    service.image ?? '', service.containerFile ?? ''];
}

export async function createBackup(session, service) {
  assertWritable(service);
  if (!service.file) throw new Error('Путь конфигурации не найден.');
  const id = (await checked(session, applyScript, ['backup', ...transactionArgs(service)], { sudo: true })).trim();
  if (!isBackup(id)) throw new Error('Не удалось подтвердить создание копии. Обновите список.');
  return id;
}

export async function backupList(session, service) {
  if (!service.file) return [];
  const text = await checked(session, applyScript, ['list', ...transactionArgs(service)], { sudo: true });
  return text.trim().split(/\r?\n/).filter(isBackup);
}

function isBackup(value) { return /^[0-9]{8}T[0-9]{6}Z-[a-zA-Z0-9]{8}$/.test(value); }
export function backupConfig(session, service, id) {
  if (!isBackup(id)) throw new Error('Резервная копия не найдена.');
  return remoteConfig(session, service, id);
}

function assertWritable(service) {
  if (service.readOnly) throw new Error(service.reason);
}

export async function applyConfig(session, service, text, baseHash, validateOnly) {
  assertWritable(service);
  if (typeof text !== 'string' || Buffer.byteLength(text) > maxConfigSize || text.includes('\0') ||
    !/^[a-f0-9]{64}$/.test(baseHash)) throw new Error('Проверьте размер конфигурации и обновите её с сервера.');
  inspectConfig(service.format, text);
  const message = await checked(session, applyScript,
    [validateOnly ? 'validate' : 'apply', ...transactionArgs(service), baseHash],
    { input: text, sudo: true, timeout: 95000 });
  return { hash: fingerprint(text), message: message.trim() };
}

export async function serviceState(session, service) {
  const output = await checked(session, service.runtime === 'systemd'
    ? 'systemctl show --property=ActiveState --value -- "$1"'
    : 'docker inspect --type container --format "{{if .State.Paused}}paused{{else if .State.Restarting}}restarting{{else if .State.Running}}active{{else}}{{.State.Status}}{{end}}" "$1"',
  [service.target], { sudo: true });
  return output.trim();
}

export async function serviceAction(session, service, action, expectedState) {
  if (service.controllable === false) throw new Error('Служба управляется внешней панелью.');
  if (!['start', 'stop', 'restart'].includes(action)) throw new Error('Действие не поддерживается.');
  const state = await serviceState(session, service);
  if (expectedState !== undefined && expectedState !== state) throw new Error('Состояние службы изменилось. Проверьте обновлённый статус и повторите действие.');
  const command = service.runtime === 'systemd' ? 'systemctl' : 'docker';
  if (service.managedVkTurn) {
    await vkTurnServiceAction(session, action, service.kind);
  } else {
    await checked(session, '"$1" "$2" -- "$3"', [command, action, service.target], { sudo: true, timeout: 90000 });
  }
  const after = await serviceState(session, service);
  if (action === 'stop' ? !['inactive', 'exited', 'dead', 'failed'].includes(after) : after !== 'active') {
    throw new Error('Действие завершилось, но состояние службы: ' + after + '. Проверьте журнал.');
  }
  return after;
}

export async function serviceLogs(session, service) {
  const command = service.runtime === 'systemd'
    ? 'journalctl -u "$1" -n 150 --no-pager -o short-iso'
    : 'docker logs --tail 150 --timestamps "$1" 2>&1';
  return checked(session, command, [service.target], { sudo: true });
}

export async function xdnsLookup(session, domain) {
  if (typeof domain !== 'string' || domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i.test(domain))
    throw new Error('Введите домен XDNS.');
  return checked(session, 'command -v dig >/dev/null || { echo "Для диагностики DNS нужен dig." >&2; exit 1; }; dig +time=3 +tries=1 "$1" NS +noall +comments +answer +authority', [domain]);
}
