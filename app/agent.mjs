import { app, safeStorage, session as electronSession } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { agentModels, agentSettings, defaultAgentSettings, runAgent } from './agent-api.mjs';
import { startMcp } from './agent-mcp.mjs';
import { createToolRunner } from './agent-tools.mjs';

export function setupAgent({ audit, handle, emit, getWindow, servers, sessionFor, canStore }) {
  let settings = defaultAgentSettings;
  let mcp;
  let error = '';
  let approval;
  let active;
  let saves = Promise.resolve();
  let modelLoads = Promise.resolve();
  async function configureProxy(network, proxy) {
    await network.setProxy(proxy ? {
      mode: 'fixed_servers', proxyRules: proxy, proxyBypassRules: '<-loopback>'
    } : { mode: 'direct' });
    await network.closeAllConnections();
  }
  let proxyChanges = Promise.resolve();
  handle('agent:approve', (id, allowed) => {
    if (approval?.id === id) approval.resolve(allowed === true);
  });
  const file = () => join(app.getPath('userData'), 'agent.enc');
  handle('agent:explain', async id => {
    const pending = approval;
    if (!pending?.command || pending.id !== id) throw new Error('Запрос уже закрыт.');
    const snapshot = settings;
    if (!snapshot.model) throw new Error('Выберите модель в настройках AI агента.');
    const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(60000)]);
    const network = electronSession.fromPartition('xvei-explain', { cache: false });
    await configureProxy(network, snapshot.proxy);
    return runAgent({ settings: snapshot, fetch: network.fetch.bind(network), signal,
      request: { message: pending.command, history: [] },
      context: { explain: true, check() {
        if (signal.aborted) throw new Error('Запрос отменён или истекло время ожидания.');
      } }
    });
  });
  async function ask(context, message, detail, command) {
    const window = getWindow();
    if (!window || approval || context.signal?.aborted) return false;
    const pending = new AbortController();
    pending.id = randomUUID();
    pending.command = command;
    approval = pending;
    context.progress?.({ phase: 'approval' });
    try {
      const signal = context.signal ? AbortSignal.any([pending.signal, context.signal]) : pending.signal;
      const response = await new Promise(resolve => {
        const abort = () => resolve(false);
        pending.resolve = value => { signal.removeEventListener('abort', abort); resolve(value); };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) return pending.resolve(false);
        emit('agent:approval', { id: pending.id, message, detail, canExplain: !!command });
      });
      const allowed = response === true && !pending.signal.aborted && !context.signal?.aborted;
      if (!allowed && context.serverId !== undefined) context.declined = true;
      return allowed;
    } finally { pending.abort(); emit('agent:approval', null); approval = undefined; context.progress?.({ phase: 'resume' }); }
  }
  const run = createToolRunner({
    audit,
    servers, sessionFor,
    getMode: () => settings.permissionMode,
    approve: (context, name, detail, command) => ask(context, 'Разрешить вызов ' + name + '?',
      [context.serverId === undefined ? 'Внешний MCP-клиент' : 'Встроенный чат', detail].filter(Boolean).join('\n'), command),
    propose(serverId, proposal) {
      if (!getWindow()) throw new Error('Откройте окно панели.');
      const id = randomUUID();
      emit('agent:proposal', { ...proposal, id, serverId });
      return { proposalId: id, message: 'Предложение ожидает проверки во вкладке выбранного сервера.' };
    },
    allowRead(context, serverId, description, mode) {
      const external = context.serverId === undefined;
      if (!external && (!context.allowData || mode !== 'ask')) return context.allowData;
      const label = servers().find(item => item.id === serverId)?.label;
      const recipient = external ? 'подключённому MCP-клиенту' : 'на ' + new URL(settings.baseUrl).host;
      return ask(context, 'Передать данные ' + recipient + '?',
        label + ' · ' + description + '\nДанные могут содержать ключи и пароли.');
    }
  });
  const state = () => {
    const { apiKey, ...publicSettings } = settings;
    return { ...publicSettings, hasKey: Boolean(apiKey), persistent: canStore(), mcpUrl: mcp?.url, error };
  };
  handle('agent:settings', state);
  handle('agent:models', input => {
    const snapshot = input ? agentSettings({ ...input, enabled: false }, settings) : settings;
    if (!snapshot.baseUrl) throw new Error('Укажите URL API.');
    const load = modelLoads.catch(() => {}).then(async () => {
      const network = electronSession.fromPartition('xvei-models', { cache: false });
      await configureProxy(network, snapshot.proxy);
      return agentModels(snapshot, network.fetch.bind(network), AbortSignal.timeout(15000));
    });
    modelLoads = load;
    return load;
  });
  handle('agent:save', input => {
    const save = saves.catch(() => {}).then(async () => {
      const next = agentSettings(input, settings);
      const started = next.enabled && !mcp ? await startMcp(run, app.getVersion()) : undefined;
      try {
        if (canStore()) {
          const json = JSON.stringify(next);
          const encrypted = await safeStorage.encryptStringAsync(json);
          const temporary = file() + '.' + randomUUID();
          await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
          try {
            await writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' });
            await rename(temporary, file());
          } finally { await rm(temporary, { force: true }); }
        }
      } catch (problem) {
        started?.close();
        throw problem;
      }
      active?.abort();
      approval?.abort();
      if (!next.enabled) {
        mcp?.close();
        mcp = undefined;
      } else if (started) mcp = started;
      settings = next;
      error = '';
      return state();
    });
    saves = save;
    return save;
  });
  handle('agent:mcp-token', () => mcp?.token);
  handle('agent:cancel', () => active?.abort());
  handle('agent:chat', async request => {
    if (!mcp) throw new Error('Включите AI агента в настройках.');
    if (active && !active.signal.aborted) throw new Error('Дождитесь ответа AI агента.');
    const { serverId } = request;
    const target = serverId === '' ? undefined : sessionFor(serverId);
    const controller = new AbortController();
    active = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
    const snapshot = settings;
    const context = { serverId, signal, allowData: snapshot.allowData === true,
      progress(update) { if (active === controller) emit('agent:progress', update); }, check() {
      if (signal.aborted) throw new Error('Запрос отменён или истекло время ожидания.');
      if (target && sessionFor(serverId) !== target) throw new Error('Подключение к серверу изменилось.');
    } };
    try {
      const network = electronSession.fromPartition('xvei-agent', { cache: false });
      const configure = proxyChanges.catch(() => {}).then(async () => {
        context.check();
        await configureProxy(network, snapshot.proxy);
      });
      proxyChanges = configure;
      await configure;
      context.check();
      return await runAgent({ settings: snapshot, fetch: network.fetch.bind(network), run, request, context, signal });
    } catch (problem) {
      context.check();
      throw problem;
    } finally { if (active === controller) active = undefined; }
  });
  app.on('will-quit', () => { active?.abort(); mcp?.close(); });
  return async () => {
    if (!canStore()) return;
    try {
      const buffer = await readFile(file());
      const { result: json } = await safeStorage.decryptStringAsync(buffer);
      settings = agentSettings(JSON.parse(json));
      if (settings.enabled) mcp = await startMcp(run, app.getVersion());
    } catch (problem) {
      if (problem.code !== 'ENOENT') error = 'Не удалось загрузить настройки AI или запустить MCP.';
    }
  };
}
