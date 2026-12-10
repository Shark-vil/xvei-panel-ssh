import { createDecipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { argon2d, argon2i, argon2id } from 'hash-wasm';
import ssh2 from 'ssh2';

const kdfs = new Map([['Argon2d', argon2d], ['Argon2i', argon2i], ['Argon2id', argon2id]]);
const macLabel = 'putty-private-key-file-mac-key';
const error = () => new Error('Неверная ключевая фраза или повреждённый ключ PuTTY.');

function sshString(value) {
  const data = Buffer.from(value);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([size, data]);
}

function reader(bytes) {
  let offset = 0;
  return () => {
    if (offset + 4 > bytes.length) throw error();
    const length = bytes.readUInt32BE(offset);
    offset += 4;
    if (length > bytes.length - offset) throw error();
    const result = bytes.subarray(offset, offset + length);
    offset += length;
    return result;
  };
}

function blob(lines, kind) {
  const pattern = new RegExp('^' + kind + '-Lines: (\\d+)$');
  const index = lines.findIndex(line => pattern.test(line));
  const size = Number(pattern.exec(lines[index])?.[1]);
  if (!Number.isInteger(size) || size < 1 || size > 4096) throw error();
  const encoded = lines.slice(index + 1, index + 1 + size).join('');
  if (!/^[\w+/]+={0,2}$/.test(encoded)) throw error();
  return Buffer.from(encoded, 'base64');
}

async function derive(version, encryption, field, passphrase) {
  if (encryption === 'none') {
    return { mac: version === '2' ? createHash('sha1').update(macLabel).digest() : Buffer.alloc(0) };
  }
  if (encryption !== 'aes256-cbc') throw new Error('Этот способ шифрования PPK не поддерживается.');
  if (!passphrase) throw new Error('Введите ключевую фразу PuTTY.');
  if (version === '2') {
    const hashes = [0, 1].map(n => createHash('sha1').update(Buffer.from([0, 0, 0, n])).update(passphrase).digest());
    return {
      key: Buffer.concat(hashes).subarray(0, 32),
      iv: Buffer.alloc(16),
      mac: createHash('sha1').update(macLabel).update(passphrase).digest()
    };
  }
  const kdf = kdfs.get(field('Key-Derivation'));
  const memorySize = Number(field('Argon2-Memory'));
  const iterations = Number(field('Argon2-Passes'));
  const parallelism = Number(field('Argon2-Parallelism'));
  const salt = field('Argon2-Salt');
  if (!kdf || !Number.isInteger(memorySize) || memorySize < 8 || memorySize > 262144 ||
      !Number.isInteger(iterations) || iterations < 1 || iterations > 256 ||
      memorySize * iterations > 8388608 ||
      !Number.isInteger(parallelism) || parallelism < 1 || parallelism > 16 ||
      !/^(?:[0-9a-f]{2}){8,128}$/i.test(salt)) throw new Error('Параметры Argon2 в ключе PPK вне поддерживаемого диапазона.');
  const result = Buffer.from(await kdf({ password: passphrase, salt: Buffer.from(salt, 'hex'),
    memorySize, iterations, parallelism, hashLength: 80, outputType: 'binary' }));
  return { key: result.subarray(0, 32), iv: result.subarray(32, 48), mac: result.subarray(48) };
}

function openSshKey(algorithm, publicBlob, privateBlob, comment) {
  const pub = reader(publicBlob);
  const priv = reader(privateBlob);
  if (pub().toString() !== algorithm) throw error();
  let fields;
  if (algorithm === 'ssh-rsa') {
    const [exponent, modulus, d, p, q, iqmp] = [pub(), pub(), priv(), priv(), priv(), priv()];
    fields = [modulus, exponent, d, iqmp, p, q];
  } else if (algorithm === 'ssh-dss') {
    fields = [pub(), pub(), pub(), pub(), priv()];
  } else if (/^ecdsa-sha2-nistp(256|384|521)$/.test(algorithm)) {
    fields = [pub(), pub(), priv()];
  } else if (algorithm === 'ssh-ed25519') {
    const point = pub();
    const exponent = priv();
    const scalar = exponent.length === 33 && exponent[0] === 0 ? exponent.subarray(1) : exponent;
    if (point.length !== 32 || scalar.length > 32) throw error();
    const seed = Buffer.alloc(32);
    scalar.copy(seed, 32 - scalar.length);
    fields = [point, Buffer.concat([seed, point])];
  } else {
    throw new Error('Алгоритм ключа PuTTY не поддерживается.');
  }
  const check = Buffer.from([92, 176, 199, 31]);
  const privateData = Buffer.concat([check, check, ...[algorithm, ...fields, comment].map(sshString)]);
  const padding = Buffer.from(Array.from({ length: (8 - privateData.length % 8) % 8 }, (_, index) => index + 1));
  const binary = Buffer.concat([
    Buffer.from('openssh-key-v1\0'), sshString('none'), sshString('none'), sshString(''),
    Buffer.from([0, 0, 0, 1]), sshString(publicBlob), sshString(Buffer.concat([privateData, padding]))
  ]);
  const body = binary.toString('base64').match(/.{1,70}/g).join('\n');
  return '-----BEGIN OPENSSH PRIVATE KEY-----\n' + body + '\n-----END OPENSSH PRIVATE KEY-----\n';
}

export async function convertPutty(text, passphrase = '') {
  const lines = text.split(/\r?\n/);
  const [, version, algorithm] = /^PuTTY-User-Key-File-([23]): (\S+)$/.exec(lines[0]) ?? [];
  if (!version) throw new Error('Поддерживаются ключи PuTTY PPK v2 и v3.');
  const field = name => lines.find(line => line.startsWith(name + ': '))?.slice(name.length + 2) ?? '';
  const encryption = field('Encryption');
  const comment = field('Comment');
  const publicBlob = blob(lines, 'Public');
  let privateBlob = blob(lines, 'Private');
  const keys = await derive(version, encryption, field, passphrase);
  if (keys.key) {
    const decipher = createDecipheriv('aes-256-cbc', keys.key, keys.iv);
    decipher.setAutoPadding(false);
    privateBlob = Buffer.concat([decipher.update(privateBlob), decipher.final()]);
  }
  const expected = createHmac(version === '2' ? 'sha1' : 'sha256', keys.mac)
    .update(Buffer.concat([algorithm, encryption, comment, publicBlob, privateBlob].map(sshString))).digest();
  const actual = Buffer.from(field('Private-MAC'), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw error();
  return openSshKey(algorithm, publicBlob, privateBlob, comment);
}

export async function privateKeyAt(path, passphrase) {
  const secret = await readFile(path);
  if (secret.length > 256 * 1024) throw new Error('Файл ключа слишком большой.');
  const putty = secret.subarray(0, 19).toString().startsWith('PuTTY-User-Key-File');
  const data = putty ? await convertPutty(secret.toString('utf8'), passphrase) : secret;
  const phrase = putty ? undefined : passphrase;
  const parsed = ssh2.utils.parseKey(data, phrase);
  if (parsed instanceof Error) {
    throw new Error('Не удалось открыть ключ. Проверьте формат и ключевую фразу.', { cause: parsed });
  }
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!key?.getPrivatePEM()) throw new Error('Выберите закрытый ключ SSH.');
  return { privateKey: data, passphrase: phrase };
}
