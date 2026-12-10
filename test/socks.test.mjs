import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configSocksEndpoints, parseSocksResult } from '../app/socks.mjs';

test('discovers SOCKS config endpoints without copying proxy credentials', () => {
  const endpoints = configSocksEndpoints({
    inbounds: [
      { protocol: 'mixed', listen: '::', port: 1080, tag: 'mixed', settings: { auth: 'password' } },
      { protocol: 'http', port: 8888 },
      { protocol: 'socks', listen: '/var/run/socks.sock', port: 1081 }
    ],
    outbounds: [{ protocol: 'socks', tag: 'upstream', settings: {
      servers: [{ address: 'proxy.example', port: 9050, users: [{ user: 'user', pass: 'secret' }] }]
    } }]
  }, 'Xray');
  assert.deepEqual(endpoints.map(({ host, port, auth }) => [host, port, auth]), [
    ['::1', 1080, true], ['proxy.example', 9050, true]
  ]);
  assert.doesNotMatch(JSON.stringify(endpoints), /secret/);
});

test('reports IP, location and timing independently', () => {
  const result = parseSocksResult('trace', 'ip=2001:db8::1\r\nloc=DE\r\ncolo=AMS\r\n' +
    '\n__panel_metrics__ 200 0.125 0.2 50 0 250 0\n');
  assert.deepEqual(result, { status: 200, ttfbMs: 125, durationMs: 200, ip: '2001:db8::1', loc: 'DE', colo: 'AMS' });
});

test('validates HTML, DNS and transfer sizes before reporting success', () => {
  assert.throws(() => parseSocksResult('http', 'plain text\n__panel_metrics__ 200 0.1 0.2 10 0 50 0'), /HTML/);
  assert.deepEqual(parseSocksResult('dns', '{"Status":0,"Answer":[{"data":"192.0.2.1"}]}\n__panel_metrics__ 200 0.1 0.2 45 0 225 0').addresses, ['192.0.2.1']);
  assert.throws(() => parseSocksResult('download', '\n__panel_metrics__ 200 0.1 0.2 1024 0 5120 0'), /1024/);
  assert.equal(parseSocksResult('upload', '\n__panel_metrics__ 200 0.1 1 0 5000000 0 5000000').mbps, 40);
  assert.throws(() => parseSocksResult('upload', '\n__panel_metrics__ 403 0.1 1 0 0 0 0'), /403/);
});
