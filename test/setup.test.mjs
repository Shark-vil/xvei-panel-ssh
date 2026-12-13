import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import { runXvei } from '../app/xvei.mjs';

test('a fresh XVEI setup passes domain, email and firewall consent in the installation command', async () => {
  const commands = [];
  const session = { client: { exec(command, callback) {
    commands.push(command);
    let output = '';
    if (command.includes('exec "$bin" help')) output = 'xvei\nxvei init prepare\nxvei add-inbound <type>\n[--domain D --email E]';
    if (command.includes('python3 -c')) output = '{"configured":false,"domain":false}';
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter();
    channel.stderr.setEncoding = () => {};
    channel.end = () => { channel.emit('data', Buffer.from(output)); channel.emit('close', 0); };
    callback(null, channel);
  } } };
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

test('Markdown renders emphasis, lists and code without interpreting HTML', () => {
  const rendered = renderToStaticMarkup(React.createElement(Markdown, { skipHtml: true },
    '**Status**\n\n1. Ready\n\n```sh\nxvei apply\n```\n\n<script>alert(1)</script>'));
  assert.match(rendered, /<strong>Status<\/strong>/);
  assert.match(rendered, /<ol>/);
  assert.match(rendered, /<pre><code/);
  assert.doesNotMatch(rendered, /<script/);
});
