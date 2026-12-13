import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientEndpoint, clientLink } from '../src/xray-links.mjs';

const ws = { tag: 'vless_ws', listen: '@vless-ws', protocol: 'vless',
  settings: { decryption: 'none' },
  streamSettings: { network: 'ws', security: 'none', wsSettings: { path: '/test' } } };
const tls = { port: 8443, protocol: 'vless',
  settings: { fallbacks: [{ path: '/test', dest: '@vless-ws' }, { dest: '8080' }] },
  streamSettings: { network: 'tcp', security: 'tls', tlsSettings: {
    certificates: [{ certificateFile: '/etc/letsencrypt/live/vpn.example.org/fullchain.pem' }]
  } } };
const client = { id: 'test-uuid', email: 'router@example.org' };

test('WS fallback uses the public TLS endpoint and keeps WS credentials and path', async () => {
  const original = structuredClone([tls, ws]);
  const endpoint = clientEndpoint(ws, [tls, ws]);
  assert.equal(endpoint.host, 'vpn.example.org');
  assert.equal(endpoint.port, 8443);
  const link = new URL(await clientLink(endpoint.inbound, client, endpoint.host, endpoint.port));
  assert.equal(link.hostname, endpoint.host);
  assert.equal(link.port, '8443');
  assert.equal(link.username, client.id);
  assert.equal(link.searchParams.get('security'), 'tls');
  assert.equal(link.searchParams.get('sni'), endpoint.host);
  assert.equal(link.searchParams.get('type'), 'ws');
  assert.equal(link.searchParams.get('path'), '/test');
  assert.deepEqual([tls, ws], original);
});

test('fallback matching supports local TCP ports and rejects unrelated and ambiguous parents', () => {
  const local = { ...ws, listen: '127.0.0.1', port: 10000 };
  for (const dest of [10000, '10000', '127.0.0.1:10000', 'localhost:10000', '[::1]:10000']) {
    const parent = { ...tls, settings: { fallbacks: [{ dest }] } };
    assert.equal(clientEndpoint(local, [parent, local]).port, 8443);
  }
  for (const fallback of [{ path: '/other', dest: '@vless-ws' }, { dest: '@other' }, { dest: 'remote:10000' }]) {
    const parent = { ...tls, settings: { fallbacks: [fallback] } };
    assert.equal(clientEndpoint(ws, [parent, ws]).inbound, ws);
  }
  assert.throws(() => clientEndpoint(ws, [tls, { ...tls, port: 443 }, ws]), /несколько TLS/);
});

test('direct connections and manual public address overrides still work', async () => {
  const direct = { ...ws, port: 80 };
  assert.equal(clientEndpoint(direct, [direct]).inbound, direct);
  const endpoint = clientEndpoint(ws, [tls, ws]);
  const link = new URL(await clientLink(endpoint.inbound, client, 'custom.example.org', 443));
  assert.equal(link.hostname, 'custom.example.org');
  assert.equal(link.searchParams.get('sni'), 'custom.example.org');
  await assert.rejects(clientLink(ws, client, '', 443), /доменное имя/);
  await assert.rejects(clientLink(ws, client, 'vpn.example.org', 65536), /публичный порт/);
});
