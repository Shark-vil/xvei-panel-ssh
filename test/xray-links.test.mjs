import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientEndpoint, clientLink, newInbound, outboundFromLink, realityLinks } from '../src/xray-links.mjs';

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
  assert.equal(link.searchParams.get('alpn'), 'http/1.1');
  assert.doesNotMatch(decodeURIComponent(link.hash), /@/);
  assert.deepEqual([tls, ws], original);
});

test('REALITY Vision creates matching server and client profiles without publishing private fields', async () => {
  const form = { protocol: 'vless', network: 'tcp', security: 'reality', dest: 'site.example.org',
    flow: 'xtls-rprx-vision', email: 'admin@private.example', listen: '0.0.0.0' };
  const inbound = await newInbound(form, 'vision', 443);
  const { realitySettings } = inbound.streamSettings;
  assert.equal(realitySettings.target, 'site.example.org:443');
  assert.match(realitySettings.shortIds[0], /^[a-f0-9]{16}$/);
  const link = await clientLink(inbound, inbound.settings.clients[0], '192.0.2.1', 443);
  assert.ok(!link.includes(realitySettings.privateKey) && !link.includes('private.example'));
  const url = new URL(link);
  assert.equal(url.searchParams.get('type'), 'tcp');
  assert.equal(url.searchParams.get('flow'), form.flow);
  assert.equal(url.searchParams.get('path'), null);
  const exported = new URL(realityLinks(link.split('#')[0] + '#admin%40private.example', 'vision', '2001:db8::2'));
  assert.equal(exported.hostname, '[2001:db8::2]');
  assert.equal(exported.hash, '#vision');
  assert.equal(exported.search, url.search);
  assert.throws(() => realityLinks(link, 'vision', form.dest), /SNI/);
  const outbound = outboundFromLink(link, 'out');
  assert.equal(outbound.settings.vnext[0].address, '192.0.2.1');
  assert.equal(outbound.settings.vnext[0].users[0].flow, form.flow);
  assert.equal(outbound.streamSettings.realitySettings.serverName, form.dest);
  assert.equal(outbound.streamSettings.realitySettings.shortId, realitySettings.shortIds[0]);
  assert.match(outbound.streamSettings.realitySettings.publicKey, /^[\w-]{43}$/);
  await assert.rejects(clientLink(inbound, inbound.settings.clients[0], form.dest, 443), /SNI/);
  assert.throws(() => outboundFromLink(link.replace('type=tcp', 'type=xhttp'), 'out'), /Vision/);
  const xhttp = await newInbound({ ...form, network: 'xhttp', path: '/test' }, 'xhttp', 8443);
  const second = new URL(await clientLink(xhttp, xhttp.settings.clients[0], '2001:db8::1', 8443));
  assert.equal(second.searchParams.get('flow'), null);
  assert.equal(second.searchParams.get('path'), '/test');
  assert.notEqual(second.searchParams.get('pbk'), url.searchParams.get('pbk'));
});

test('TLS fallbacks cover XHTTP and Trojan TCP sockets, including the method alias', async () => {
  for (const method of ['xhttp', 'raw']) {
    const inbound = { ...ws, protocol: method === 'raw' ? 'trojan' : 'vless',
      streamSettings: { method, xhttpSettings: { path: '/test' } } };
    const parent = { ...tls, settings: { fallbacks: [{ dest: ws.listen }] } };
    const endpoint = clientEndpoint(inbound, [inbound, parent]);
    const link = new URL(await clientLink(endpoint.inbound, { ...client, password: 'pass' }, endpoint.host, endpoint.port));
    assert.equal(link.searchParams.get('security'), 'tls');
    assert.equal(link.searchParams.get('type'), method === 'raw' ? 'tcp' : 'xhttp');
    assert.equal(link.searchParams.get('alpn'), 'http/1.1');
  }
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
