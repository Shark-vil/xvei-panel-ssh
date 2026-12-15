import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import { realityLinks } from '../src/xray-links.mjs';
import { inboundArgs, runXvei, vkTurnArgs, xveiCapabilities } from '../app/xvei.mjs';
import { inboundAvailable } from '../app/xvei-kinds.mjs';

test('vk-turn-proxy actions use the selected CLI mode and validate call links', () => {
  const dest = 'https://vk.com/call/join/test-call';
  for (const mode of ['vless', 'wireguard']) {
    const kind = 'vk-turn-' + mode;
    assert.equal(inboundAvailable({}, kind), false);
    assert.equal(inboundAvailable({ vkTurn: true }, kind), true);
    assert.deepEqual(inboundArgs({ kind, dest }), ['add-inbound', kind, '--dest', dest]);
    assert.deepEqual(vkTurnArgs('call', kind, dest), ['vk-turn-proxy', 'call', mode, dest, '--json']);
    assert.deepEqual(vkTurnArgs('profile', kind), ['vk-turn-proxy', 'profile', mode, '--json']);
    assert.throws(() => vkTurnArgs('call', kind, 'https://vk.com.example.org/call/join/test'));
  }
});

function xveiSession(commands, response) {
  return { client: { exec(command, callback) {
    commands.push(command);
    const output = response(command);
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter();
    channel.stderr.setEncoding = () => {};
    channel.end = () => { channel.emit('data', Buffer.from(output)); channel.emit('close', 0); };
    callback(null, channel);
  } } };
}

test('client reads use current Xray tags without transferring installer ownership', async () => {
  const commands = [];
  const tag = 'vless-xhttp';
  const state = { owned: { vless_reality: 'vless-xhttp-reality' }, rows: [
    ['socks-amnezia-wg', 'socks'], ['socks-in', 'socks'], [tag, 'vless', 'xhttp', 'reality']
  ] };
  const session = xveiSession(commands, command => {
    if (command.includes('exec "$bin" help')) return 'xvei add-inbound <type>\nxvei client list\nxvei client link <tag>';
    if (command.includes('python3 -c')) return JSON.stringify(state);
    if (command.endsWith("'client' 'list' 'vless-xhttp'")) return '[{"name":"sharkvil"}]';
    if (command.endsWith("'links' 'vless-xhttp'") || command.endsWith("'client' 'link' 'vless-xhttp' 'sharkvil'"))
      return 'vless://11111111-1111-4111-8111-111111111111@192.0.2.1:443?security=reality&sni=site.example.org&pbk=' +
        'a'.repeat(43) + '&sid=abcd&type=xhttp&path=%2Fdemo&mode=auto';
    throw Error('Unexpected XVEI operation');
  });
  const result = await xveiCapabilities(session);
  assert.deepEqual(result.owned, {});
  assert.deepEqual(result.clientInbounds, { [tag]: { protocol: 'vless', network: 'xhttp', reality: true } });
  assert.deepEqual(await runXvei(session, 'clients-list', { tag }), [{ name: 'sharkvil' }]);
  for (const action of ['inbound-links', 'client-link']) {
    const link = realityLinks(await runXvei(session, action, { tag, client: 'sharkvil' }), tag);
    assert.equal(new URL(link).searchParams.get('path'), '/demo');
  }
  for (const action of ['client-add', 'client-remove', 'remove-inbound'])
    await assert.rejects(runXvei(session, action, { tag, client: 'sharkvil' }), /только для чтения|не принадлежит/);
  state.owned[tag] = 'vless-xhttp-reality';
  assert.deepEqual((await xveiCapabilities(session)).owned, { [tag]: 'vless-xhttp-reality' });
  state.rows.push([tag, 'socks']);
  await assert.rejects(runXvei(session, 'clients-list', { tag }), /не найден/);
});

test('invalid XVEI help never triggers a fresh installation', async () => {
  const commands = [];
  await assert.rejects(runXvei(xveiSession(commands, () => 'unexpected output'), 'install'), /xvei help/);
  assert.equal(commands.length, 1);
});

test('a fresh XVEI setup passes domain, email and firewall consent in the installation command', async () => {
  const commands = [];
  const session = xveiSession(commands, command => {
    if (command.includes('exec "$bin" help')) return 'xvei\nxvei init prepare\nxvei add-inbound <type>\n[--domain D --email E]';
    if (command.includes('python3 -c')) return '{"configured":false,"domain":false}';
    return '';
  });
  await runXvei(session, 'add-inbound', { kind: 'naive', mode: 'native', port: '8443', domain: 'vpn.example.org', email: 'admin@example.org', openFirewall: true });
  const init = commands.findIndex(text => text.endsWith("'init'"));
  const add = commands.findIndex(text => text.includes("'add-inbound'"));
  assert.ok(init > 0 && add > init);
  assert.match(commands[add], /XVEI_OPEN_FIREWALL=1/);
  assert.match(commands[add], /--domain/);
  assert.match(commands[add], /vpn\.example\.org/);
  assert.match(commands[add], /--email/);
  await runXvei(session, 'apply', { openFirewall: true });
  assert.match(commands.at(-1), /XVEI_OPEN_FIREWALL=1/);
  assert.ok(commands.at(-1).endsWith("'apply'"));
  await runXvei(session, 'update-xvei');
  assert.ok(commands.at(-1).endsWith("'self-update'"));
});

test('XDNS selects a local listen address and requires an override when ambiguous', async () => {
  const commands = [];
  const form = { kind: 'vless-xdns', domain: 'dns.example.org', nameserver: 'ns1.example.org', publicIp: '203.0.113.25' };
  let addresses = '10.130.0.31\n';
  const session = xveiSession(commands, command => {
    if (command.includes('exec "$bin" help')) return 'xvei\nxvei add-inbound vless-xdns';
    if (command.includes('python3 -c')) return '{"configured":true}';
    if (command.includes('ip -4 -o addr')) return addresses;
    return '';
  });
  await runXvei(session, 'add-inbound', form);
  assert.match(commands.at(-1), /'--public-ip' '203\.0\.113\.25' '--listen' '10\.130\.0\.31'$/);
  addresses += '203.0.113.25\n';
  await runXvei(session, 'add-inbound', form);
  assert.match(commands.at(-1), /'--listen' '203\.0\.113\.25'$/);
  addresses = '10.130.0.31\n10.130.0.32\n';
  await assert.rejects(runXvei(session, 'add-inbound', form), /укажите.*вручную/i);
  assert.match(commands.at(-1), /ip -4 -o addr/);
  await runXvei(session, 'add-inbound', { ...form, listen: '10.130.0.32' });
  assert.match(commands.at(-1), /'--listen' '10\.130\.0\.32'$/);
  assert.doesNotMatch(commands.at(-2), /ip -4 -o addr/);
});

test('new inbound forms invoke the supported server CLI and export compatible client settings', async () => {
  const commands = [];
  const session = xveiSession(commands, command => {
    if (command.includes('exec "$bin" help')) return 'xvei\nxvei add-inbound <type> [--domain D --email E]\n  socks-local https-proxy masque vaydns\nxvei vaydns [status | profile]\nxvei vpn list [<amneziawg|wireguard|wireguard-wss>]\nxvei vpn enable <mode>';
    if (command.includes('python3 -c')) return '{"configured":true,"owned":{"m":"masque"}}';
    if (command.endsWith("'vaydns' 'profile'")) return 'Mode: dnstt';
    return '';
  });
  const profile = await runXvei(session, 'add-inbound', {
    kind: 'vaydns', domain: 'dns.example.org', publicIp: '158.160.153.25', dnsMode: 'dnstt',
  });
  assert.equal(profile, 'Mode: dnstt');
  assert.match(commands.at(-2), /'vaydns' '--tunnel-domain' 'dns\.example\.org' '--public-ip' '158\.160\.153\.25' '--dns-mode' 'dnstt'$/);
  await runXvei(session, 'add-inbound', { kind: 'socks-local' });
  assert.ok(commands.at(-1).endsWith("'add-inbound' 'socks-local'"));
  await runXvei(session, 'inbound-links', { tag: 'm' });
  assert.ok(commands.at(-1).endsWith("'client-config' 'm'"));
  await runXvei(session, 'enable', { kind: 'wireguard', host: 'vpn.example.org' });
  assert.ok(commands.at(-1).endsWith("'vpn' 'enable' 'wireguard' '--host' 'vpn.example.org'"));
});

test('Markdown renders emphasis, lists and code without interpreting HTML', () => {
  const rendered = renderToStaticMarkup(React.createElement(Markdown, { skipHtml: true },
    '**Status**\n\n1. Ready\n\n```sh\nxvei apply\n```\n\n<script>alert(1)</script>'));
  assert.match(rendered, /<strong>Status<\/strong>/);
  assert.match(rendered, /<ol>/);
  assert.match(rendered, /<pre><code/);
  assert.doesNotMatch(rendered, /<script/);
});
