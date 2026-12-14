import { readFile } from 'node:fs/promises';
import { inspectConfig } from './config.mjs';
import { discover, remoteConfig, serviceLogs } from './services.mjs';
import { domainKinds, inboundArgs, inboundKinds, runXvei, vpnArgs, xveiCapabilities } from './xvei.mjs';
import { inboundAvailable } from './xvei-kinds.mjs';
import { firewall } from './ufw.mjs';
import { execute } from './ssh.mjs';

export const skill = await readFile(new URL('./agent-skill.md', import.meta.url), 'utf8');
const maxConfigSize = 1024 * 1024;
const str = (maxLength = 256) => ({ type: 'string', maxLength });
const oneOf = (...values) => ({ type: 'string', enum: values });
const object = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const server = { serverId: str() };
const service = { ...server, serviceId: str() };
const vpnActions = {
  enable: ['kind', 'port', 'host', 'email', 'openFirewall'], port: ['kind', 'port'], route: ['kind', 'route', 'socksPort'],
  disable: ['kind'], 'add-client': ['kind', 'client'], 'revoke-client': ['kind', 'client']
};
const xveiFields = {
  install: [],
  apply: ['openFirewall'], 'update-xvei': [],
  'add-inbound': ['kind', 'tag', 'port', 'dest', 'method', 'mode', 'domain', 'email', 'nameserver', 'publicIp', 'listen', 'dnsMode', 'sshPort', 'openFirewall'],
  'inbound-mode': ['tag', 'mode'], 'remove-inbound': ['tag'], ...vpnActions
};
const xveiProperties = Object.fromEntries([...new Set(Object.values(xveiFields).flat())].map(key => [key, str(1024)]));
Object.assign(xveiProperties, {
  openFirewall: { type: 'boolean' },
  kind: oneOf(...inboundKinds, 'amneziawg', 'wireguard', 'wireguard-wss'),
  mode: oneOf('xray', 'native'), route: oneOf('direct', 'xray', 'warp', 'tor')
});
const definitions = [
  ['run_ssh_command', 'Выполнить SSH-команду с root/sudo после отдельного подтверждения точного текста оператором. Вывод возвращается агенту. В режиме просмотра недоступно.', object({
    ...server, command: { ...str(16000), minLength: 2, pattern: '\\S' }
  }), true],
  ['list_servers', 'Список подключённых профилей с названием и ID.', object({})],
  ['list_services', 'Обнаруженные службы, их статус, путь к конфигу, формат и ограничения.', object(server)],
  ['read_config', 'Прочитать обнаруженный конфиг и получить baseHash. Может потребоваться согласие оператора.', object(service)],
  ['read_logs', 'Последние строки журнала обнаруженной службы. Может потребоваться согласие оператора.', object(service)],
  ['propose_config_edit', 'Предложить черновик для редактора. Каждая строка find должна совпасть с одним фрагментом текущего текста, затем её заменит replace. Разрешено до 20 последовательных замен.', object({
    ...service, baseHash: { ...str(64), pattern: '^[a-f0-9]{64}$' },
    edits: { type: 'array', minItems: 1, maxItems: 20, items: object({ find: str(maxConfigSize), replace: str(maxConfigSize) }) }
  }), true],
  ['propose_service_action', 'Предложить запуск, остановку или перезапуск обычной службы для подтверждения в её вкладке.', object({
    ...service, action: oneOf('start', 'stop', 'restart')
  }), true],
  ['xvei_status', 'Возможности установленного XVEI, управляемые подключения и состояние VPN.', object(server)],
  ['propose_xvei_action', 'Заполнить штатную форму XVEI. Для add-inbound укажи kind и поля протокола. Для inbound-mode/remove-inbound укажи tag. Для VPN укажи kind. enable требует host и port, port требует port, route требует route и для xray также socksPort, операции с клиентом требуют client. Порты передаются строками.', object({
    ...server, action: oneOf(...Object.keys(xveiFields)), form: object(xveiProperties, [])
  }), true],
  ['firewall_status', 'Состояние UFW, правила, защищённые порты ssh и revision.', object(server)],
  ['propose_firewall_edit', 'Предложить изменения UFW по revision из firewall_status. add: target (443/tcp), action, source (IP, CIDR или any). remove: точный text правила managed. include/exclude: target для подсказок. Порты SSH запрещены.', object({
    ...server, revision: { ...str(64), pattern: '^[a-f0-9]{64}$' },
    changes: { type: 'array', minItems: 1, maxItems: 500, items: object({
      op: oneOf('add', 'remove', 'include', 'exclude'), target: { ...str(9), pattern: '^[0-9]{1,5}/(tcp|udp)$' },
      action: oneOf('allow', 'deny'), source: str(), text: str(1024)
    }, ['op']) }
  }), true]
];
export const agentTools = definitions.map(([name, description, inputSchema, proposal]) => ({
  name, description, inputSchema, annotations: { readOnlyHint: !proposal, openWorldHint: name === 'run_ssh_command' }
}));

function valid(schema, value) {
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'string') return typeof value === 'string' && !value.includes('\0') &&
    (schema.maxLength === undefined || value.length <= schema.maxLength) &&
    (schema.minLength === undefined || value.trim().length >= schema.minLength) &&
    (!schema.enum || schema.enum.includes(value)) && (!schema.pattern || new RegExp(schema.pattern).test(value));
  if (schema.type === 'array') return Array.isArray(value) && value.length >= schema.minItems &&
    value.length <= schema.maxItems && value.every(item => valid(schema.items, item));
  return value && typeof value === 'object' && !Array.isArray(value) &&
    schema.required.every(key => Object.hasOwn(value, key)) &&
    Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && valid(schema.properties[key], item));
}

export function editConfig(text, edits) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  for (const edit of edits) {
    const find = edit.find.replace(/\r?\n/g, newline);
    const replace = edit.replace.replace(/\r?\n/g, newline);
    const at = text.indexOf(find);
    if (at === -1 || (!find ? text.length : text.indexOf(find, at + 1) !== -1)) {
      throw new Error('Фрагмент поиска должен встречаться ровно один раз.');
    }
    text = text.slice(0, at) + replace + text.slice(at + find.length);
    if (Buffer.byteLength(text) > maxConfigSize) throw new Error('Размер конфига превышает 1 МБ.');
  }
  return text;
}

async function remote(promise, message) {
  try { return await promise; }
  catch { throw new Error(message); }
}

export function createToolRunner({ audit = (_id, _details, run) => run(), servers, sessionFor, propose, allowRead, getMode = () => 'changes', approve }) {
  return async (name, args, context = {}) => {
    const tool = agentTools.find(tool => tool.name === name);
    if (!tool || !valid(tool.inputSchema, args)) throw new Error('Неизвестный инструмент или неверные аргументы.');
    context.check?.();
    const mode = getMode();
    if (mode === 'read' && !tool.annotations.readOnlyHint) throw new Error('Включён режим «Только просмотр».');
    const visible = servers().filter(item => context.serverId === undefined || item.id === context.serverId);
    const target = visible.find(item => item.id === args.serverId);
    const list = name === 'list_servers';
    const sensitive = name === 'read_config' || name === 'read_logs';
    if (!list && !target) throw new Error('Сервер недоступен для этого запроса.');
    const session = list ? undefined : sessionFor(args.serverId);
    const check = () => {
      context.check?.();
      if (mode !== getMode()) throw new Error('Режим разрешений изменился. Повторите запрос.');
      if (!list && session !== sessionFor(args.serverId)) throw new Error('Подключение изменилось. Повторите запрос.');
    };
    if (mode === 'ask' && !sensitive && name !== 'run_ssh_command' && !await approve(context, name, [target?.label, args.serviceId, args.action].filter(Boolean).join(' · '))) {
      throw new Error('Вызов инструмента отклонён оператором.');
    }
    check();
    if (list) return visible;
    const result = await (async () => {
      if (name === 'run_ssh_command') {
        if (context.serverId !== undefined && !context.allowData) throw new Error('Разрешите передачу данных сервера для вывода SSH-команды.');
        if (!await approve?.(context, name, target.label + ' · root/sudo\nВывод будет передан агенту.\n\n' + args.command, args.command)) {
          throw new Error('Вызов инструмента отклонён оператором.');
        }
        check();
        context.progress?.({ phase: 'tool', tool: name, detail: args.command });
        const operation = (session.operations || Promise.resolve()).catch(() => {}).then(async () => {
          check();
          return audit(args.serverId, { action: name, command: args.command },
            () => execute(session, args.command, [], { sudo: true, timeout: 120000, signal: context.signal }));
        });
        session.operations = operation;
        const result = await operation;
        context.progress?.({ phase: 'tool-done', tool: name,
          detail: `Код: ${result.code}\n${result.stdout.slice(-4000)}\n${result.stderr.slice(-4000)}` });
        return { code: result.code, signal: result.signal, stdout: result.stdout.slice(-16000), stderr: result.stderr.slice(-16000),
          truncated: result.stdout.length > 16000 || result.stderr.length > 16000 };
      }
      if (name === 'firewall_status') {
        const { available, active, status, rules, excluded, suggestions, ssh, revision } = await remote(firewall(session, 'status'), 'Не удалось прочитать состояние UFW.');
        return { available, active, status: status.slice(0, 16000), rules: rules.slice(0, 100), excluded, suggestions, ssh, revision };
      }
      if (name === 'propose_firewall_edit') {
        const { revision, changes } = args;
        const preview = await firewall(session, 'preview', { revision, changes, agent: true }).catch(error => {
          if (error.message.includes('SSH port')) throw new Error('Порт SSH защищён или не определён. Проверьте firewall_status и исключите порты SSH.');
          throw new Error('Проверьте firewall_status, revision и формат правил. Удалять можно только простые правила XVEI.');
        });
        check();
        return propose(args.serverId, { kind: 'ufw', revision, changes, preview });
      }
      if (name === 'xvei_status' || name === 'propose_xvei_action') {
        const xvei = await remote(xveiCapabilities(session), 'Не удалось прочитать возможности XVEI.');
        if (name === 'xvei_status') {
          const vpn = xvei?.vpn ? await remote(runXvei(session, 'vpn-summary'), 'Не удалось прочитать состояние VPN.') : [];
          return { xvei, vpn };
        }
        const { action, form } = args;
        if (Object.keys(form).some(key => !xveiFields[action].includes(key))) throw new Error('В форме есть лишние поля.');
        if (action === 'install') return propose(args.serverId, { kind: 'xvei', action, form });
        if (!xvei) throw new Error('Совместимый XVEI не обнаружен. Предложите install через propose_xvei_action.');
        if (action === 'apply' || action === 'update-xvei') return propose(args.serverId, { kind: 'xvei', action, form });
        if (Object.hasOwn(vpnActions, action)) {
          if (!xvei.vpn || (action === 'route' && !xvei.vpnRouting)) throw new Error('Операция VPN недоступна.');
          if (form.kind === 'wireguard' && !xvei.wireguard) throw new Error('Обновите XVEI для WireGuard по UDP.');
          if (form.email && form.kind !== 'wireguard-wss') throw new Error('Email доступен для WireGuard over WSS.');
          vpnArgs(action, form);
        } else {
          if (!xvei.inbound || !inboundAvailable(xvei, form.kind)) throw new Error('Операция подключения недоступна.');
          if (action === 'add-inbound') {
            if (form.kind === 'vless-tcp-reality' && !xvei.tcpReality) throw new Error('Обновите XVEI для TCP REALITY с Vision.');
            if (domainKinds.includes(form.kind) && !xvei.domain && !form.domain) throw new Error('Укажите домен в форме установки.');
            inboundArgs(form);
          } else if (action === 'inbound-mode') {
            if (!form.mode || !Object.values(xvei.existing || {}).some(item => item.tag === form.tag)) throw new Error('Режим недоступен.');
          } else if (!form.tag || !Object.hasOwn(xvei.owned || {}, form.tag)) throw new Error('Подключение не принадлежит XVEI.');
        }
        check();
        return propose(args.serverId, { kind: 'xvei', action, form });
      }
      const found = await remote(discover(session), 'Не удалось получить список служб.');
      if (name === 'list_services') return found.map(({ id, name, kind, runtime, state, file, format, readOnly, external, reason }) =>
        ({ id, name, kind, runtime, state, file, format, readOnly, external, reason }));
      const info = found.find(item => item.id === args.serviceId);
      if (!info) throw new Error('Служба не найдена. Обновите список через list_services.');
      if (name === 'propose_service_action') {
        if (info.controllable === false) throw new Error('Служба управляется внешней панелью.');
        check();
        return propose(args.serverId, { kind: 'service', serviceId: info.id, action: args.action });
      }
      if (name === 'read_logs' || name === 'read_config') {
        if (name === 'read_config' && !info.file) throw new Error('У службы нет обнаруженного файла конфигурации.');
        check();
        if (!await allowRead(context, args.serverId, name === 'read_config' ? info.file : info.name + ' · журнал', mode)) {
          throw new Error('Чтение не разрешено оператором.');
        }
        check();
        if (name === 'read_logs') {
          const log = await remote(serviceLogs(session, info), 'Не удалось прочитать журнал.');
          return { text: log.slice(-16000), truncated: log.length > 16000 };
        }
        const { text, hash } = await remote(remoteConfig(session, info), 'Не удалось прочитать конфиг.');
        return { file: info.file, format: info.format, readOnly: info.readOnly, text, baseHash: hash };
      }
      if (info.readOnly || !info.file) throw new Error('Файл недоступен для редактирования через панель.');
      const current = await remote(remoteConfig(session, info), 'Не удалось прочитать конфиг.');
      if (current.hash !== args.baseHash) throw new Error('Конфиг изменился. Получите актуальную версию.');
      const text = editConfig(current.text, args.edits);
      if (text === current.text) throw new Error('Черновик совпадает с текущим файлом.');
      try { inspectConfig(info.format, text); }
      catch { throw new Error('Черновик не соответствует формату конфига. Проверьте синтаксис.'); }
      check();
      return propose(args.serverId, { kind: 'config', serviceId: info.id, file: info.file, text, baseHash: current.hash });
    })();
    check();
    return result;
  };
}
