import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, nativeTheme, shell } from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { connect } from './ssh.mjs';
import { deleteProfile, findProfile, openVault, pinFingerprint, saveProfile, vaultState } from './profiles.mjs';
import { applyConfig, createBackup, backupConfig, backupList, discover, remoteConfig, serviceAction, serviceState, serviceLogs, xdnsLookup } from './services.mjs';
import { checkLatest, updatePage } from './updates.mjs';
import { runXvei, xveiCapabilities } from './xvei.mjs';
import { firewall } from './ufw.mjs';
import { geoAssets } from './geo-assets.mjs';
import { regexpErrors } from './xray-regexp.mjs';
import { listSocksEndpoints, runSocksTest } from './socks.mjs';
import { existsSync } from 'node:fs';
import { auditLog } from './audit.mjs';
import { setupAgent } from './agent.mjs';

const indexPath = fileURLToPath(new URL('../dist/index.html', import.meta.url));
const indexUrl = pathToFileURL(indexPath).href;
const sessions = new Map();
const connecting = new Map();
let window;

function emit(event, data) {
  if (window && !window.isDestroyed()) window.webContents.send(event, data);
}

function requireSession(id) {
  const session = sessions.get(id);
  if (!session) throw new Error('Подключитесь к серверу.');
  return session;
}

function endSession(id) {
  trustRequests.delete(id);
  connecting.get(id)?.abort();
  connecting.delete(id);
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  session.terminal?.stream?.close();
  session.client.end();
  emit('session:event', { id, type: 'closed' });
}

function disconnectAll() {
  trustRequests.clear();
  for (const id of connecting.keys()) endSession(id);
  for (const id of sessions.keys()) endSession(id);
}

function withService(id, serviceId, operation, fresh = false) {
  const session = requireSession(id);
  const run = async () => {
    if (sessions.get(id) !== session) throw new Error('SSH-соединение закрыто.');
    const previous = session.services.find(service => service.id === serviceId);
    if (!previous) throw new Error('Обновите список служб.');
    if (fresh) {
      const current = (await discover(session)).find(service => service.id === serviceId);
      if (!current || ['file', 'bin', 'runtime', 'format', 'user', 'group', 'workingDir', 'containerFile', 'image'].some(key => current[key] !== previous[key])) {
        throw new Error('Параметры запуска службы изменились. Обновите список служб и откройте конфиг заново.');
      }
      return operation(session, current);
    }
    return operation(session, previous);
  };
  if (!fresh) return run();
  const next = session.operations.catch(() => {}).then(run);
  session.operations = next;
  return next;
}

function handle(channel, action) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== indexUrl) throw new Error('Недопустимый источник запроса.');
    try {
      return { result: await action(...args) };
    } catch (error) {
      return { error: error.message || 'Ошибка операции.' };
    }
  });
}

const auditFile = () => join(app.getPath('userData'), 'agent-actions.jsonl');
const audit = auditLog(auditFile, error => dialog.showErrorBox('Журнал AI', 'Не удалось записать результат операции. ' + error.message));
handle('agent:show-audit', () => {
  if (!existsSync(auditFile())) throw new Error('В журнале пока нет операций AI.');
  shell.showItemInFolder(auditFile());
});
const reviewed = (id, proposalId, details, run) => proposalId ? audit(id, { ...details, proposalId }, run) : run();

const openAgent = setupAgent({
  audit,
  handle, emit, getWindow: () => window, sessionFor: requireSession,
  servers: () => [...sessions.keys()].map(id => ({ id, label: findProfile(id).label })),
  canStore: () => vaultState().available
});

function pinProof(id, profile, fingerprint) {
  return createHash('sha256').update(JSON.stringify([id, profile.host, profile.port, fingerprint])).digest('hex');
}
const trustRequests = new Map();

handle('profiles:list', vaultState);
handle('profiles:save', async input => {
  if (input.id && (sessions.has(input.id) || connecting.has(input.id))) throw new Error('Сначала отключитесь от сервера.');
  trustRequests.delete(input.id);
  return saveProfile(input);
});
handle('profiles:delete', async id => {
  if (connecting.has(id) || sessions.has(id)) throw new Error('Сначала отключитесь от сервера.');
  trustRequests.delete(id);
  await deleteProfile(id);
});
handle('profiles:key', async () => {
  const choice = await dialog.showOpenDialog(window, { title: 'Выберите закрытый ключ SSH', properties: ['openFile'] });
  return choice.canceled ? '' : choice.filePaths[0];
});

handle('session:connect', async (id, credentials = {}, confirmed) => {
  if (sessions.has(id)) return { connected: true };
  if (connecting.has(id)) throw new Error('Подключение уже выполняется.');
  const profile = findProfile(id);
  if (!profile) throw new Error('Профиль не найден.');
  const trusted = confirmed && trustRequests.get(id) === pinProof(id, profile, confirmed) ? confirmed : undefined;
  trustRequests.delete(id);
  const secrets = Object.fromEntries(['secret', 'sudoSecret'].map(key =>
    [key, typeof credentials[key] === 'string' ? credentials[key] : '']));
  if (secrets.secret.length > 4096 || secrets.sudoSecret.length > 4096) throw new Error('Пароль длиннее 4096 символов.');
  if (profile.auth === 'password' && !secrets.secret && !profile.secret) throw new Error('Введите пароль SSH.');
  const controller = new AbortController();
  connecting.set(id, controller);
  let session;
  try {
    session = await connect(profile, secrets, trusted, client => {
      if (sessions.get(id)?.client === client) {
        sessions.delete(id);
        emit('session:event', { id, type: 'closed' });
      }
    }, controller.signal);
    controller.signal.throwIfAborted();
    if (session.trust) {
      trustRequests.set(id, pinProof(id, profile, session.trust));
      return { trust: session.trust };
    }
    await pinFingerprint(profile, session.observed);
    controller.signal.throwIfAborted();
    if (session.closed) throw new Error('Сервер закрыл SSH-соединение.');
    session.services = [];
    session.operations = Promise.resolve();
    sessions.set(id, session);
    return { connected: true };
  } catch (error) {
    session?.client?.end();
    throw error;
  } finally {
    if (connecting.get(id) === controller) connecting.delete(id);
  }
});
handle('session:disconnect', endSession);
handle('socks:list', id => listSocksEndpoints(requireSession(id)));
handle('socks:test', (id, endpoint, kind) => runSocksTest(requireSession(id), endpoint, kind));
handle('app:version', () => app.getVersion());
let updateRequest;
handle('app:update', () => {
  updateRequest ??= checkLatest(app.getVersion()).finally(() => { updateRequest = undefined; });
  return updateRequest;
});
handle('app:release', version => shell.openExternal(updatePage(version)));
handle('xvei:capabilities', id => xveiCapabilities(requireSession(id)));
handle('firewall:request', (id, action, request) =>
  reviewed(id, request?.proposalId, { action: 'ufw:' + action }, () =>
    firewall(requireSession(id), action, request?.proposalId ? { ...request, agent: true } : request)));
handle('xvei:action', (id, action, form, proposalId) => {
  const session = requireSession(id);
  const next = session.operations.catch(() => {}).then(() => {
    if (sessions.get(id) !== session) throw new Error('SSH-соединение закрыто.');
    return reviewed(id, proposalId, { action: 'xvei:' + action, service: form?.tag || form?.kind }, () => runXvei(session, action, form));
  });
  session.operations = next;
  return next;
});
handle('session:inventory', async id => {
  const session = requireSession(id);
  session.services = await discover(session);
  return session.services.map(service => ({ ...service, label: service.container || service.target }));
});
handle('service:config', (id, service) => withService(id, service, remoteConfig));
handle('service:geo-assets', (id, service, file) =>
  withService(id, service, (session, info) => geoAssets(session, info, join(app.getPath('userData'), 'geo-tags'), id, file)));
handle('config:regexps', regexpErrors);
handle('service:apply', (id, service, text, baseHash, validation, proposalId) =>
  withService(id, service, (session, info) =>
    reviewed(id, proposalId, { action: 'config:apply', service, path: info.file, before: baseHash, content: text },
      () => applyConfig(session, info, text, baseHash, validation === true)), true));
handle('service:state', (id, service) => withService(id, service, serviceState));
handle('service:action', (id, service, action, expectedState, proposalId) =>
  withService(id, service, (session, info) => reviewed(id, proposalId, { action: 'service:' + action, service },
    () => serviceAction(session, info, action, expectedState)), true));
handle('service:logs', (id, service) => withService(id, service, serviceLogs));
handle('service:create-backup', (id, service) => withService(id, service, createBackup, true));
handle('service:backups', (id, service) => withService(id, service, backupList));
handle('service:backup', (id, service, backup) =>
  withService(id, service, (session, info) => backupConfig(session, info, backup)));
handle('service:dns', (id, service, domain) =>
  withService(id, service, (session, info) => {
    if (info.kind !== 'xdns') throw new Error('Проверка доступна для XDNS.');
    return xdnsLookup(session, domain);
  }));

const dimension = value => Math.max(2, Math.min(600, Math.trunc(Number(value)) || 80));

handle('shell:start', async (id, token, cols, rows) => {
  const session = requireSession(id);
  if (typeof token !== 'string' || token.length !== 36) throw new Error('Недопустимый сеанс терминала.');
  session.terminal?.stream?.close();
  const next = { token };
  session.terminal = next;
  await new Promise((resolve, reject) => {
    session.client.shell({ term: 'xterm-256color', cols: dimension(cols), rows: dimension(rows) }, (error, stream) => {
      if (error) {
        if (session.terminal === next) session.terminal = undefined;
        return reject(error);
      }
      if (sessions.get(id) !== session || session.terminal !== next) {
        stream.close();
        return reject(new Error('SSH-терминал закрыт.'));
      }
      next.stream = stream;
      stream.setEncoding('utf8');
      stream.on('data', data => emit('shell:event', { id, token, data }));
      stream.on('error', () => stream.close());
      stream.once('close', () => {
        if (session.terminal === next) {
          session.terminal = undefined;
          emit('shell:event', { id, token, closed: true });
        }
      });
      resolve();
    });
  });
});
handle('shell:write', (id, token, data) => {
  const terminal = requireSession(id).terminal;
  if (terminal?.token === token && typeof data === 'string' && data.length <= 1024 * 1024) terminal.stream?.write(data);
});
handle('shell:resize', (id, token, cols, rows) => {
  const terminal = requireSession(id).terminal;
  if (terminal?.token === token) terminal.stream?.setWindow(dimension(rows), dimension(cols), 0, 0);
});
handle('shell:stop', (id, token) => {
  const session = sessions.get(id);
  if (!session?.terminal || session.terminal.token !== token) return;
  const { stream } = session.terminal;
  session.terminal = undefined;
  stream?.close();
});
handle('clipboard:copy', value => {
  if (typeof value !== 'string' || value.length > 1024 * 1024) throw new Error('Слишком большой блок для копирования.');
  clipboard.writeText(value);
});
handle('clipboard:paste', () => clipboard.readText().slice(0, 1024 * 1024));
handle('clipboard:image', value => {
  if (typeof value !== 'string' || value.length > 2 * 1024 * 1024 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value)) throw new Error('Некорректное изображение.');
  const image = nativeImage.createFromDataURL(value);
  if (image.isEmpty()) throw new Error('Не удалось прочитать изображение.');
  clipboard.writeImage(image);
});

function createWindow() {
  window = new BrowserWindow({
    title: 'XVEI Panel SSH', width: 1320, height: 860, minWidth: 820, minHeight: 600, autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111520' : '#f5f7fb',
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged
    }
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.on('render-process-gone', disconnectAll);
  contents.on('did-navigate', disconnectAll);
  contents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, { type: 'question', buttons: ['Отмена', 'Закрыть'], defaultId: 0,
      cancelId: 0, message: 'Закрыть приложение и сбросить неприменённые изменения?' });
    if (choice === 1) event.preventDefault();
  });
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  window.once('closed', () => {
    window = undefined;
    disconnectAll();
  });
  void window.loadFile(indexPath);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => window?.focus());
  app.whenReady().then(async () => {
    await openVault();
    await openAgent();
    createWindow();
    app.on('activate', () => { if (!window) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
