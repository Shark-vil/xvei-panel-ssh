import { app, safeStorage } from 'electron';
import { readFile, mkdir, rename, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isIP } from 'node:net';

const profiles = new Map();
let writeQueue = Promise.resolve();
let available = false;
let vaultError = '';

export function sanitizeProfile(input, previous) {
  const bounded = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
  const port = Number(input.port);
  const host = typeof input.host === 'string' ? input.host.trim() : '';
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const auth = input.auth === 'key' ? 'key' : 'password';
  const keyPath = auth === 'key' && typeof input.keyPath === 'string' ? input.keyPath : '';
  if (host.length > 253 || (!isIP(host) && (/^[0-9.]+$/.test(host) ||
      !host.replace(/\.$/, '').split('.').every(part => /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/i.test(part))))) {
    throw new Error('Введите IP-адрес или имя хоста без протокола и порта, например server.example.com.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Порт должен быть от 1 до 65535.');
  if (!username || username.length > 128 || /[\u0000-\u001f]/.test(username)) throw new Error('Укажите SSH-логин до 128 символов.');
  if (auth === 'key' && (!keyPath.trim() || keyPath.length > 4096 || keyPath.includes('\0'))) throw new Error('Выберите файл закрытого ключа.');
  if (input.secret?.length > 4096 || input.sudoSecret?.length > 4096) throw new Error('Пароль длиннее 4096 символов.');
  const sameHost = previous?.host === host && previous.port === port;
  const sameLogin = sameHost && previous.username === username;
  const sameAuth = sameLogin && previous.auth === auth && previous.keyPath === keyPath;
  return {
    id: previous?.id ?? randomUUID(),
    label: bounded(input.label, 120).trim() || host,
    host, port, username, auth, keyPath,
    privilege: input.privilege === 'sudo' ? 'sudo' : 'direct',
    persistent: Boolean(input.persistent),
    remember: Boolean(input.remember),
    fingerprint: sameHost ? previous.fingerprint : undefined,
    secret: bounded(input.secret, 4096) || (sameAuth && input.remember ? previous.secret : '') || '',
    sudoSecret: input.privilege === 'sudo' ? bounded(input.sudoSecret, 4096) ||
      (sameLogin && input.remember ? previous.sudoSecret : '') || '' : ''
  };
}

export function publicProfile(p) {
  const { secret, sudoSecret, ...profile } = p;
  return { ...profile, hasSecret: Boolean(secret), hasSudoSecret: Boolean(sudoSecret) };
}

export async function openVault() {
  const linux = process.platform === 'linux';
  try {
    // Electron 43 can initialize the async encryptor even without a usable Linux keyring.
    available = await safeStorage.isAsyncEncryptionAvailable() && (!linux || (safeStorage.isEncryptionAvailable() &&
      ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend())));
    if (!available) return;
    const ciphertext = await readFile(vaultPath());
    const { result: raw } = await safeStorage.decryptStringAsync(ciphertext);
    const records = JSON.parse(raw);
    if (!Array.isArray(records) || new Set(records.map(p => p.id)).size !== records.length ||
        records.some(p => !p.id || !['host', 'label', 'username'].every(key => typeof p[key] === 'string'))) {
      throw new Error('Invalid vault');
    }
    for (const profile of records) profiles.set(profile.id, profile);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    available = false;
    vaultError = 'Не удалось открыть хранилище профилей. Для новых серверов доступен режим на время сеанса.';
  }
}

function vaultPath() { return join(app.getPath('userData'), 'profiles.enc'); }

async function persist() {
  if (!available) return;
  const payload = JSON.stringify([...profiles.values()].filter(p => p.persistent));
  const save = writeQueue.catch(() => {}).then(async () => {
    const encrypted = await safeStorage.encryptStringAsync(payload);
    const path = vaultPath();
    const temporary = path + '.' + randomUUID();
    await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
    try {
      await writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' });
      await rename(temporary, path);
    } finally { await rm(temporary, { force: true }); }
  });
  writeQueue = save;
  await save;
}

export const vaultState = () => ({ available, vaultError, profiles: [...profiles.values()].map(publicProfile) });
export const findProfile = id => profiles.get(id);

let mutations = Promise.resolve();

function mutate(run) {
  const next = mutations.catch(() => {}).then(run);
  mutations = next;
  return next;
}

async function replace(id, profile) {
  const previous = profiles.get(id);
  if (profile) profiles.set(id, profile);
  else profiles.delete(id);
  try {
    if (profile?.persistent || previous?.persistent) await persist();
  } catch (error) {
    if (previous) profiles.set(id, previous);
    else profiles.delete(id);
    throw error;
  }
}

export function saveProfile(input) {
  return mutate(async () => {
    const previous = input.id ? findProfile(input.id) : undefined;
    if (input.id && !previous) throw new Error('Профиль не найден.');
    const profile = sanitizeProfile(input, previous);
    if (!available) profile.persistent = false;
    if (!profile.remember || !profile.persistent) {
      profile.secret = '';
      profile.sudoSecret = '';
    }
    await replace(profile.id, profile);
    return publicProfile(profile);
  });
}

export function deleteProfile(id) {
  return mutate(() => replace(id, undefined));
}

export function pinFingerprint(profile, fingerprint) {
  return mutate(async () => {
    const current = findProfile(profile.id);
    if (!current || current.host !== profile.host || current.port !== profile.port) throw new Error('Профиль изменён.');
    if (current.fingerprint && current.fingerprint !== fingerprint) throw new Error('Ключ сервера изменился.');
    if (!current.fingerprint) await replace(profile.id, { ...current, fingerprint });
  });
}
