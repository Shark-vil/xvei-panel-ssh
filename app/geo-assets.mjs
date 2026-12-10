import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execute } from './ssh.mjs';

const script = (await readFile(new URL('./geo-assets.sh', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const maxBytes = 256 * 1024 * 1024;
const validName = name => typeof name === 'string' && name.length <= 180 &&
  /^(?:[\w.-]+\/)*[\w.-]+\.dat$/i.test(name) && !name.split('/').some(part => part === '.' || part === '..');
const validTag = tag => typeof tag === 'string' && /^[a-z0-9_.+-]{1,160}$/i.test(tag);
const digest = value => createHash('sha256').update(value).digest('hex');
const pending = new Map();

export function geoTags(buffer) {
  let cursor = 0;
  const tags = new Set();
  function number(end) {
    let value = 0;
    for (let shift = 0; cursor < end && shift < 70; shift += 7) {
      const byte = buffer[cursor++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error('Повреждён файл геоданных.');
  }
  function fields(end, visit) {
    while (cursor < end) {
      const key = number(end);
      if (key === 10) {
        const length = number(end);
        const stop = cursor + length;
        if (stop > end) throw new Error('Повреждён файл геоданных.');
        visit(stop);
        cursor = stop;
      } else {
        switch (key % 8) {
          case 0: number(end); break;
          case 1: cursor += 8; break;
          case 2: { const length = number(end); cursor += length; break; }
          case 5: cursor += 4; break;
          default: throw new Error('Некорректный формат геоданных.');
        }
        if (cursor > end) throw new Error('Повреждён файл геоданных.');
      }
    }
  }
  // Both lists use field 1 for entries and field 1 within each entry for its tag.
  fields(buffer.length, end => fields(end, stop => {
    if (stop - cursor > 160) return;
    const tag = buffer.toString('utf8', cursor, stop);
    if (validTag(tag)) tags.add(tag.toLowerCase());
  }));
  return [...tags].sort();
}

export async function geoAssets(session, service, directory, profileId, name) {
  if (service.kind !== 'xray' || service.runtime !== 'systemd' || !service.bin) return [];
  if (name !== undefined && !validName(name)) return [];
  const args = [service.target, service.bin, service.workingDir];
  if (name === undefined) {
    const result = await execute(session, script, [...args, 'list'], { sudo: true });
    if (result.code !== 0 || result.signal) throw new Error(result.stderr || 'Не удалось прочитать список файлов геоданных.');
    return result.stdout.split('\n').filter(validName);
  }
  const key = digest(JSON.stringify([profileId, session.observed, service.id, name]));
  if (pending.has(key)) return pending.get(key);
  const load = async () => {
    const path = join(directory, key + '.json');
    let cached;
    try { cached = JSON.parse(await readFile(path, 'utf8')); } catch {}
    const hash = await execute(session, script, [...args, 'hash', name, String(maxBytes)], { sudo: true });
    const fingerprint = hash.stdout.trim();
    if (hash.code !== 0 || hash.signal || !/^[a-f0-9]{64}$/.test(fingerprint)) {
      throw new Error(hash.stderr || 'Не удалось получить контрольную сумму ' + name + '.');
    }
    if (fingerprint === cached?.fingerprint && Array.isArray(cached.tags) && cached.tags.every(validTag)) return cached.tags;
    const result = await execute(session, script, [...args, 'read', name, String(maxBytes)],
      { sudo: true, binaryLimit: maxBytes + 1, timeout: 60000 });
    if (result.code !== 0 || result.signal) throw new Error(result.stderr || 'Не удалось скачать ' + name + '.');
    if (digest(result.stdout) !== fingerprint) throw new Error(name + ' изменился во время загрузки. Повторите ввод.');
    const tags = geoTags(result.stdout);
    const temp = path + '.' + randomUUID();
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(temp, JSON.stringify({ fingerprint, tags }), { mode: 0o600 });
      await rename(temp, path);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
    }
    return tags;
  };
  const request = load().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
