import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ssh2 from 'ssh2';
import { inspectConfig } from '../app/config.mjs';
import { connect, checked } from '../app/ssh.mjs';
import { checkLatest, newerVersion, updatePage } from '../app/updates.mjs';
import { inboundArgs, tunnelArgs, vpnArgs } from '../app/xvei.mjs';

test('cancelling a pending SSH handshake closes the socket without waiting for readyTimeout', { timeout: 4000 }, async t => {
  const server = createServer();
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const controller = new AbortController();
  const pending = connect({ host: '127.0.0.1', port: server.address().port, username: 'test' },
    {}, undefined, assert.fail, controller.signal);
  const [socket] = await once(server, 'connection');
  t.after(() => socket.destroy());
  socket.resume();
  socket.on('error', error => assert.equal(error.code, 'ECONNRESET'));
  const closed = new Promise(resolve => socket.once('close', resolve));
  controller.abort();
  await assert.rejects(pending);
  await closed;
});

test('SSH disconnect ends the session even when TCP stays half open', { timeout: 5000 }, async t => {
  let peer;
  const key = ssh2.utils.generateKeyPairSync('ed25519');
  const trust = 'SHA256:' + createHash('sha256').update(ssh2.utils.parseKey(key.public).getPublicSSH()).digest('base64').replace(/=+$/, '');
  const server = new ssh2.Server({ hostKeys: [key.private] }, client => {
    peer = client;
    client.on('authentication', context => context.accept());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const relay = createServer({ allowHalfOpen: true }, socket => {
    const upstream = createConnection(server.address().port, '127.0.0.1');
    socket.pipe(upstream).pipe(socket, { end: false });
    t.after(() => { socket.destroy(); upstream.destroy(); });
  });
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  t.after(() => relay.close());
  const profile = { host: '127.0.0.1', port: relay.address().port, username: 'test' };
  const { promise, resolve } = Promise.withResolvers();
  const session = await connect(profile, {}, trust, resolve);
  peer.end();
  await promise;
  assert.equal(session.closed, true);
});

test('REALITY requires a site and a valid port, independent of the public listener', () => {
  for (const kind of ['vless-tcp-reality', 'vless-xhttp-reality']) {
    const form = { kind, port: '8443', dest: 'site.example.org' };
    assert.deepEqual(inboundArgs(form), ['add-inbound', kind, '--port', '8443', '--dest', 'site.example.org:443']);
    for (const dest of ['', 'https://site.example.org', 'site.example.org/path', '127.0.0.1', 'site.example.org:0', 'site.example.org:65536'])
      assert.throws(() => inboundArgs({ ...form, dest }), /HTTPS/);
  }
});

test('update check compares stable GitHub tags numerically and ignores drafts', async () => {
  assert.equal(newerVersion('v0.10.0', '0.2.0'), true);
  assert.equal(newerVersion('v0.2.0', '0.2.0'), false);
  assert.equal(newerVersion('v0.3.0-beta.1', '0.2.0'), false);
  const request = async () => new Response(JSON.stringify({ tag_name: 'v0.10.0', draft: false }));
  assert.deepEqual(await checkLatest('0.2.0', request), { current: '0.2.0', latest: '0.10.0', update: true });
  assert.equal((await checkLatest('0.2.0', async () => new Response(null, { status: 404 }))).latest, null);
  assert.equal((await checkLatest('0.2.0', async () => new Response('{"tag_name":"v9.0.0","draft":true}'))).update, false);
  assert.equal(updatePage('https://external.example'), 'https://github.com/Shark-vil/xvei-panel-ssh/releases');
});

test('XVEI VPN and tunnel arguments contain all parameters for noninteractive setup', () => {
  assert.deepEqual(vpnArgs('enable', { kind: 'wireguard-wss', port: '8443', host: 'vpn.example.com' }),
    ['vpn', 'enable', 'wireguard-wss', '--port', '8443', '--host', 'vpn.example.com']);
  assert.throws(() => vpnArgs('enable', { kind: 'amneziawg', port: '51820', host: '' }));
  assert.throws(() => vpnArgs('remove-all', { kind: 'amneziawg' }));
  assert.throws(() => vpnArgs('add-client', { kind: 'amneziawg', client: '--port' }));
  assert.deepEqual(vpnArgs('route', { kind: 'amneziawg', route: 'xray', socksPort: 10808 }),
    ['vpn', 'route', 'amneziawg', 'xray', '--socks-port', '10808']);
  assert.deepEqual(vpnArgs('route', { kind: 'wireguard-wss', route: 'tor' }), ['vpn', 'route', 'wireguard-wss', 'tor']);
  assert.throws(() => vpnArgs('route', { kind: 'amneziawg', route: 'xray', socksPort: 65536 }));
  assert.deepEqual(inboundArgs({ kind: 'hysteria2', port: '443', mode: 'native' }),
    ['add-inbound', 'hysteria2', '--port', '443', '--mode', 'native']);
  assert.deepEqual(inboundArgs({ kind: 'naive', port: '8443', mode: 'native', domain: 'vpn.example.org', email: 'admin@example.org' }),
    ['add-inbound', 'naive', '--port', '8443', '--mode', 'native', '--domain', 'vpn.example.org', '--email', 'admin@example.org']);
  assert.throws(() => inboundArgs({ kind: 'naive', port: '8443', mode: 'native', domain: 'bad;host' }));
  assert.throws(() => inboundArgs({ kind: 'vless-xdns', domain: 't.example.org', nameserver: 'ns.example.org' }));
  assert.doesNotThrow(() => inspectConfig('ini', '[Interface]\nPrivateKey = test\n[Peer]\nAllowedIPs=10.0.0.2/32'));
  assert.throws(() => inspectConfig('ini', '[Peer]\nAllowedIPs=10.0.0.2/32'));
});

test('standalone tunnel setup forwards only valid, supported inputs', () => {
  assert.deepEqual(tunnelArgs('list', {}), ['tunnel', 'list']);
  for (const kind of ['anytls', 'trusttunnel', 'shadowtls', 'tuic']) {
    assert.deepEqual(tunnelArgs('enable', { kind }), ['tunnel', 'enable', kind]);
    assert.deepEqual(tunnelArgs('config', { kind, client: 'phone-1' }), ['tunnel', 'config', kind, 'phone-1']);
  }
  assert.deepEqual(tunnelArgs('enable', { kind: 'shadowtls', host: 'vpn.example.com', port: 38443, handshake: 'web.example.com' }),
    ['tunnel', 'enable', 'shadowtls', '--host', 'vpn.example.com', '--handshake', 'web.example.com', '--port', '38443']);
  assert.throws(() => tunnelArgs('enable', { kind: 'tuic', port: 65536 }), /65535/);
  assert.throws(() => tunnelArgs('enable', { kind: 'anytls', host: 'vpn.example.com:443' }), /DNS/);
  assert.throws(() => tunnelArgs('revoke-client', { kind: 'trusttunnel', client: '../name' }), /имя клиента/);
});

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
    await assert.rejects(connect(profile, { secret: 'wrong' }, pending.trust, assert.fail), /отклонил вход/);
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
