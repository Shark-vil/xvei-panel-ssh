import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ssh2 from 'ssh2';
import { inspectConfig } from '../app/config.mjs';
import { connect, checked } from '../app/ssh.mjs';

test('configuration format validation preserves accepted JSON5 and rejects unsafe YAML aliases', () => {
  assert.deepEqual(inspectConfig('json5', '{ // Xray\n "inbounds": [], }'), { inbounds: [] });
  assert.deepEqual(inspectConfig('yaml', 'listen: ":443"\nauth:\n  type: password'), { listen: ':443', auth: { type: 'password' } });
  assert.throws(() => inspectConfig('yaml', 'listen: first\nlisten: second'));
  assert.throws(() => inspectConfig('json', '{ broken '));
  assert.throws(() => inspectConfig('json5', '["not an object"]'));
});

test('SSH verifies fingerprints before authentication and can use encrypted OpenSSH keys', async () => {
  const hostKey = ssh2.utils.generateKeyPairSync('ed25519');
  const loginKey = ssh2.utils.generateKeyPairSync('ed25519', { passphrase: 'fixture passphrase', cipher: 'aes256-ctr' });
  const allowedKey = ssh2.utils.parseKey(loginKey.public);
  const dir = await mkdtemp(join(tmpdir(), 'xvei-panel-'));
  const keyPath = join(dir, 'login');
  await writeFile(keyPath, loginKey.private);
  const clients = new Set();
  let authAttempts = 0;
  const server = new ssh2.Server({ hostKeys: [hostKey.private] }, client => {
    clients.add(client);
    client.on('error', () => {});
    client.on('close', () => clients.delete(client));
    client.on('authentication', context => {
      authAttempts++;
      if ((context.method === 'password' && context.password === 'fixture password') ||
          (context.method === 'publickey' && context.key.data.equals(allowedKey.getPublicSSH()) &&
            (!context.signature || allowedKey.verify(context.blob, context.signature, context.hashAlgo) === true))) {
        context.accept();
      } else {
        context.reject(['password', 'publickey']);
      }
    });
    client.on('ready', () => client.on('session', accept => {
      const session = accept();
      session.on('exec', acceptExec => {
        const stream = acceptExec();
        stream.write('SSH test command\n');
        stream.exit(0);
        stream.end();
      });
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const profile = { host: '127.0.0.1', port: server.address().port, username: 'test',
      auth: 'password', secret: 'fixture password', privilege: 'direct' };
    const pending = await connect(profile, {}, undefined, () => {});
    assert.match(pending.trust, /^SHA256:/);
    assert.equal(authAttempts, 0);
    await assert.rejects(() => connect({ ...profile, fingerprint: 'SHA256:different' }, {}, pending.trust, () => {}), /изменился/);
    assert.equal(authAttempts, 0);
    const authenticated = await connect({ ...profile, fingerprint: pending.trust }, {}, undefined, () => {});
    assert.equal(await checked(authenticated, 'true', [], {}), 'SSH test command\n');
    authenticated.client.end();

    const keySession = await connect({ ...profile, auth: 'key', keyPath, secret: 'fixture passphrase' }, {}, pending.trust, () => {});
    assert.equal(keySession.observed, pending.trust);
    keySession.client.end();
  } finally {
    for (const client of clients) client.end();
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
