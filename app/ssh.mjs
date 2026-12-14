import { createHash, randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import ssh2 from 'ssh2';
import { privateKeyAt } from './keys.mjs';

export const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";

export async function connect(profile, credentials, trusted, onEnd, signal) {
  signal?.throwIfAborted();
  const client = new ssh2.Client();
  let observed;
  const secret = credentials.secret || profile.secret;
  const pinned = profile.fingerprint;
  const config = {
    host: profile.host, port: profile.port, username: profile.username,
    readyTimeout: 15000, keepaliveInterval: 10000, keepaliveCountMax: 3,
    hostVerifier: key => {
      observed = 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
      return observed === (pinned || trusted);
    }
  };
  if (profile.auth === 'key') Object.assign(config, await privateKeyAt(profile.keyPath, secret));
  else config.password = secret;
  signal?.throwIfAborted();
  const sock = createConnection({ host: profile.host, port: profile.port, signal });
  // ssh2 ends the writable side on SSH_DISCONNECT even if the peer never sends TCP EOF.
  sock.once('finish', () => sock.destroy());
  let session;
  return new Promise((resolve, reject) => {
    client.on('error', error => {
      sock.destroy();
      if (session) return;
      if (observed && !pinned && observed !== trusted) resolve({ trust: observed });
      else if (pinned && observed && pinned !== observed) reject(new Error('Ключ SSH-сервера изменился. Проверьте его вне приложения.'));
      else if (error.level === 'client-authentication') reject(new Error('Сервер отклонил вход. Проверьте логин, пароль или ключ SSH.'));
      else if (error.level === 'client-timeout' || error.code === 'ETIMEDOUT') reject(new Error('Сервер не ответил вовремя. Проверьте адрес, порт и доступность SSH.'));
      else if (error.code === 'ECONNREFUSED') reject(new Error('Сервер отклонил соединение. Проверьте порт и запуск службы SSH.'));
      else if (error.code === 'ENOTFOUND') reject(new Error('Не удалось найти сервер. Проверьте имя хоста и настройки DNS.'));
      else reject(error);
    });
    client.once('ready', () => {
      session = { client, observed, privileged: profile.privilege === 'sudo',
        sudoSecret: credentials.sudoSecret || profile.sudoSecret || '', closed: false };
      resolve(session);
    });
    client.once('close', () => {
      if (session) {
        session.closed = true;
        onEnd(client);
      } else {
        reject(new Error('Сервер закрыл SSH-соединение.'));
      }
    });
    try { client.connect({ ...config, sock }); } catch (error) { sock.destroy(); reject(error); }
  });
}

const maxOutput = 3 * 1024 * 1024;

export function execute(session, script, args = [], { sudo = false, input, timeout = 25000, binaryLimit = 0, signal } = {}) {
  const prompt = '__sudo_' + randomBytes(12).toString('hex') + '__';
  const readyMarker = '__input_' + randomBytes(12).toString('hex') + '__';
  const command = ['sh', '-c', input === undefined
    ? script : 'printf "%s\\n" ' + quote(readyMarker) + ' >&2\n' + script, 'panel', ...args].map(quote).join(' ');
  const prefix = sudo && session.privileged
    ? 'sudo ' + (session.sudoSecret ? '-S -k -p ' + quote(prompt) : '-n') + ' -- '
    : '';
  return new Promise((resolve, reject) => {
    let stream;
    let finished = false;
    const finish = (error, output) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(output);
    };
    const timer = setTimeout(() => {
      finish(new Error('Команда не завершилась вовремя. Обновите состояние сервиса перед повтором.'));
      stream?.signal('TERM');
      stream?.close();
    }, timeout);
    const abort = () => {
      finish(new Error('SSH-команда отменена. Обновите состояние сервера перед повтором.'));
      stream?.signal('TERM');
      stream?.close();
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    session.client.exec(prefix + command, (failure, channel) => {
      if (failure) return finish(failure);
      if (finished) return channel.close();
      stream = channel;
      const stdout = [];
      let stderr = '';
      let length = 0;
      let sentPassword = false;
      let sentInput = false;
      const count = bytes => {
        length += bytes.length;
        if (length <= (binaryLimit || maxOutput)) return true;
        finish(new Error('Ответ сервера превысил допустимый размер.'));
        channel.close();
        return false;
      };
      channel.on('data', bytes => { if (count(bytes)) stdout.push(bytes); });
      channel.stderr.setEncoding('utf8');
      channel.stderr.on('data', data => {
        if (!count(Buffer.from(data))) return;
        stderr += data;
        const promptPosition = prefix ? stderr.indexOf(prompt) : -1;
        if (promptPosition !== -1 && stderr.indexOf(prompt, promptPosition + prompt.length) !== -1) {
          finish(new Error('Пароль sudo отклонён. Переподключитесь с правильным паролем.'));
          return channel.close();
        }
        if (!sentPassword && promptPosition !== -1) {
          sentPassword = true;
          if (/[\r\n]/.test(session.sudoSecret)) {
            finish(new Error('Пароль sudo содержит перевод строки.'));
            return channel.close();
          }
          if (input === undefined) channel.end(session.sudoSecret + '\n');
          else channel.write(session.sudoSecret + '\n');
        }
        if (!sentInput && input !== undefined && stderr.includes(readyMarker)) {
          sentInput = true;
          channel.end(input);
        }
      });
      channel.once('error', finish);
      channel.once('close', (code, signal) => {
        const bytes = Buffer.concat(stdout);
        const output = { code, signal, stdout: binaryLimit ? bytes : bytes.toString('utf8'),
          stderr: stderr.replaceAll(prompt, '').replaceAll(readyMarker + '\n', '').trim() };
        finish(null, output);
      });
      if (input === undefined && (!prefix || !session.sudoSecret)) channel.end();
    });
  });
}

export async function checked(session, script, args, options) {
  const result = await execute(session, script, args, options);
  if (result.code !== 0 || result.signal) {
    throw new Error([result.stderr, result.stdout.trim()].filter(Boolean).join('\n').slice(-4000)
      || 'Команда SSH завершилась с ошибкой. Проверьте права root или sudo.');
  }
  return result.stdout;
}
