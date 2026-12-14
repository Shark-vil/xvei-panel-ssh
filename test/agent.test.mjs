import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { get } from 'node:http';
import test from 'node:test';
import { agentModels, agentSettings, runAgent } from '../app/agent-api.mjs';
import { startMcp } from '../app/agent-mcp.mjs';
import { createToolRunner, editConfig } from '../app/agent-tools.mjs';
import { execute } from '../app/ssh.mjs';
import { quote } from '../app/ssh.mjs';

test('SSH explanations send only the command and cannot invoke tools', async () => {
  const command = 'systemctl status nginx';
  const explain = message => runAgent({ settings: agentSettings({}), request: { message: command, history: [] },
    context: { explain: true, check() {} }, run: () => assert.fail('unexpected execution'),
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.tools, undefined);
      assert.deepEqual(body.messages.slice(1), [{ role: 'user', content: command }]);
      return Response.json({ choices: [{ message }] });
    } });
  assert.equal(await explain({ content: 'Проверяет состояние nginx.' }), 'Проверяет состояние nginx.');
  await assert.rejects(explain({ tool_calls: [{}] }), /вместо объяснения/);
});

test('agent settings keep credentials scoped to an API endpoint', () => {
  const settings = agentSettings({ enabled: true, baseUrl: 'http://127.0.0.1:8000/v1/chat/completions/',
    model: 'test', apiKey: 'key', proxy: 'socks5://127.0.0.1:1080/' });
  assert.equal(settings.baseUrl, 'http://127.0.0.1:8000/v1');
  assert.equal(settings.proxy, 'socks5://127.0.0.1:1080');
  assert.equal(settings.permissionMode, 'changes');
  assert.equal(agentSettings({ ...settings, permissionMode: 'unknown' }).permissionMode, 'read');
  assert.equal(agentSettings({ ...settings, apiKey: '' }, settings).apiKey, 'key');
  assert.equal(agentSettings({ ...settings, apiKey: '', baseUrl: 'https://other.example/v1' }, settings).apiKey, '');
  assert.throws(() => agentSettings({ ...settings, baseUrl: 'file:///local/v1' }));
  assert.throws(() => agentSettings({ ...settings, proxy: 'socks5://user:pass@127.0.0.1:1080' }));
});

test('data consent persists and defaults to off for a different endpoint', () => {
  const settings = agentSettings({ baseUrl: 'https://other.example/v1', allowData: true });
  assert.equal(agentSettings(JSON.parse(JSON.stringify(settings))).allowData, true);
  assert.equal(agentSettings({}, settings).allowData, true);
  assert.equal(agentSettings({ baseUrl: 'https://new.example/v1' }, settings).allowData, false);
  assert.equal(agentSettings({ allowData: 'true' }).allowData, false);
});

test('a complete model SSH command reaches approval and SSH unchanged; a single letter is rejected', async () => {
  const command = "uptime; printf '%s\\n' 'a b'; free -h\ndf -h";
  const session = { client: { exec(actual, callback) {
    assert.equal(actual, ['sh', '-c', command, 'panel'].map(quote).join(' '));
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter(); channel.stderr.setEncoding = () => {};
    channel.end = () => { channel.emit('data', Buffer.from('load average: 0.1')); channel.emit('close', 0); };
    callback(null, channel);
  } } };
  const run = createToolRunner({ servers: () => [{ id: 'one', label: 'Server' }], sessionFor: () => session,
    approve: async (_context, _name, detail) => { assert.ok(detail.endsWith(command)); return true; } });
  await assert.rejects(run('run_ssh_command', { serverId: 'one', command: 'U' }), /неверные аргументы/);
  let requests = 0;
  await runAgent({ settings: agentSettings({}), request: { message: 'Проверь нагрузку', history: [] },
    context: { serverId: 'one', allowData: true, check() {} }, run,
    fetch: async (_url, options) => {
      if (requests++) {
        assert.match(JSON.parse(options.body).messages.at(-1).content, /load average/);
        return Response.json({ choices: [{ message: { content: 'Проверено' } }] });
      }
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', id: 'cmd', function: {
        name: 'run_ssh_command', arguments: JSON.stringify({ serverId: 'one', command })
      } }] } }] });
    } });
  assert.equal(requests, 2);
});

test('permission mode blocks change tools and can require one-time consent for reads', async () => {
  let mode = 'read';
  let approvals = 0;
  const servers = [{ id: 'one', label: 'Test' }];
  const run = createToolRunner({
    servers: () => servers,
    sessionFor: () => assert.fail('disallowed changes must not reach SSH'),
    getMode: () => mode,
    approve: async () => ++approvals === 2
  });
  const propose = { serverId: 'one', serviceId: 'unit:xray.service', action: 'restart' };
  await assert.rejects(run('propose_service_action', propose), /Только просмотр/);
  const ufw = { serverId: 'one', revision: 'a'.repeat(64), changes: [{ op: 'add', action: 'allow', target: '443/tcp' }] };
  await assert.rejects(run('propose_firewall_edit', ufw), /Только просмотр/);
  await assert.rejects(run('propose_firewall_edit', { ...ufw, confirmSSH: true }), /аргументы/);
  assert.deepEqual(await run('list_servers', {}), servers);
  mode = 'ask';
  await assert.rejects(run('list_servers', {}), /отклонён/);
  assert.deepEqual(await run('list_servers', {}), servers);
  mode = 'changes';
  assert.deepEqual(await run('list_servers', {}), servers);
  assert.equal(approvals, 2);
  mode = 'ask';
  const pending = createToolRunner({
    servers: () => servers, getMode: () => mode,
    approve: async () => { mode = 'read'; return true; }
  });
  await assert.rejects(pending('list_servers', {}), /Режим разрешений изменился/);
});

test('agent edits use exact matches and preserve CRLF', () => {
  assert.equal(editConfig('foo\r\nbar\r\n', [{ find: 'foo\nbar', replace: 'foo\nbaz' }]), 'foo\r\nbaz\r\n');
  assert.throws(() => editConfig('aaa', [{ find: 'aa', replace: 'b' }]), /ровно один/);
  assert.throws(() => editConfig('foo', [{ find: 'foobar', replace: 'bar' }]), /ровно один/);
});

test('config tools use the connected and discovered service and emit a draft without writing SSH', async () => {
  const serviceId = 'unit:xray.service';
  const serverId = 'one';
  const base = '{"port": 80}';
  const file = '/etc/xray/config.json';
  let reads = 0;
  const session = { client: { exec(command, callback) {
    let output = '';
    if (command.includes("'panel' 'read' 'systemd' 'xray.service' '" + file + "'")) {
      reads++;
      output = base;
    } else if (command.includes('systemctl show')) {
      output = 'Id=xray.service\nLoadState=loaded\nActiveState=active\nExecStart={ path=/usr/bin/xray ; argv[]=/usr/bin/xray -config ' + file + ' ; }';
    } else {
      assert.match(command, /systemctl list-units|for name in hysteria2|docker inspect/);
    }
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter();
    channel.stderr.setEncoding = () => {};
    channel.end = () => {
      if (output) channel.emit('data', Buffer.from(output));
      channel.emit('close', 0);
    };
    callback(null, channel);
  } } };
  const proposals = [];
  const run = createToolRunner({
    servers: () => [{ id: serverId, label: 'Test' }, { id: 'two', label: 'Other' }],
    sessionFor: id => { assert.equal(id, serverId); return session; },
    allowRead: context => context.allowData,
    propose: (id, draft) => { proposals.push(draft); return { id }; }
  });
  const args = { serverId, serviceId };
  assert.deepEqual(await run('list_servers', {}, { serverId }), [{ id: serverId, label: 'Test' }]);
  await assert.rejects(run('read_config', args, { serverId: 'two', allowData: true }), /Сервер недоступен/);
  await assert.rejects(run('read_config', { ...args, file: '/etc/shadow' }, { serverId, allowData: true }), /неверные аргументы/);
  await assert.rejects(run('read_config', args, { serverId, allowData: false }), /не разрешено/);
  assert.equal(reads, 0);
  const { baseHash, text } = await run('read_config', args, { serverId, allowData: true });
  assert.equal(text, base);
  const edits = [{ find: '"port": 80', replace: '"port": 81' }];
  await assert.rejects(run('propose_config_edit', { ...args, baseHash: '0'.repeat(64), edits }), /Конфиг изменился/);
  assert.deepEqual(await run('propose_config_edit', { ...args, baseHash, edits }), { id: serverId });
  assert.deepEqual(proposals, [{ kind: 'config', serviceId, file, baseHash, text: '{"port": 81}' }]);
});

test('MCP authenticates, publishes the guide and executes only catalog tools', async t => {
  const run = createToolRunner({ servers: () => [{ id: 'one', label: 'Test' }] });
  const mcp = await startMcp(run, '1.0.0');
  t.after(() => mcp.close());
  const authorization = 'Bearer ' + mcp.token;
  const request = (method, params, headers = { authorization }, id = 1) => fetch(mcp.url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: id === null ? undefined : id, method, params })
  });
  assert.equal((await request('tools/list', {}, {})).status, 401);
  assert.equal((await request('tools/list', {}, { authorization, origin: 'https://other.example' })).status, 403);
  const badHost = await new Promise((resolve, reject) => {
    get(mcp.url, { headers: { authorization, host: 'other.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(badHost, 403);
  const result = async (method, params) => (await (await request(method, params)).json()).result;
  assert.equal((await result('initialize', { protocolVersion: '2025-11-25' })).protocolVersion, '2025-11-25');
  assert.equal((await request('notifications/initialized', {}, { authorization }, null)).status, 202);
  assert.match((await result('resources/read', { uri: 'xvei-panel://guide' })).contents[0].text, /XVEI Panel SSH/);
  assert.match((await result('prompts/get', { name: 'xvei-panel-operator' })).messages[0].content.text, /propose_config_edit/);
  assert.ok((await result('tools/list')).tools.some(tool => tool.name === 'propose_config_edit'));
  assert.equal(JSON.parse((await result('tools/call', { name: 'list_servers' })).content[0].text)[0].id, 'one');
  assert.equal((await result('tools/call', { name: 'shell', arguments: {} })).isError, true);
});

test('Chat Completions sends tool outputs back to the model on the chosen server', async () => {
  const run = createToolRunner({ servers: () => [{ id: 'one' }, { id: 'two' }] });
  const requests = [];
  const fetch = async (url, options) => {
    assert.equal(url, 'http://localhost:8000/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test');
    requests.push(JSON.parse(options.body));
    const message = requests.length === 1 ? { tool_calls: [
      { type: 'function', id: 'call', function: { name: 'list_servers', arguments: '{}' } }
    ] } : { content: 'Готово' };
    return Response.json({ choices: [{ message }] });
  };
  const settings = agentSettings({ baseUrl: 'http://localhost:8000/v1', apiKey: 'test', model: 'test' });
  const progress = [];
  assert.equal(await runAgent({ settings, fetch, run, request: { message: 'Назови сервер', history: [] },
    context: { serverId: 'two', check() {}, progress: update => progress.push(update) } }), 'Готово');
  assert.deepEqual(progress.map(item => item.phase), ['request', 'response', 'tool', 'tool-done', 'request', 'response']);
  assert.deepEqual(requests[1].messages.at(-1), { role: 'tool', tool_call_id: 'call', content: '[{"id":"two"}]' });
  assert.ok(requests[0].tools.some(tool => tool.function.name === 'propose_config_edit'));
});

test('SSH commands require exact-text approval in all change modes and never run after rejection', async () => {
  let mode = 'changes';
  let allowed = false;
  let executions = 0;
  const session = { client: { exec(command, callback) {
    executions++;
    assert.match(command, /printf/);
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter();
    channel.stderr.setEncoding = () => {};
    channel.end = () => { channel.emit('data', Buffer.from('ok')); channel.emit('close', 0); };
    callback(null, channel);
  } } };
  const approvals = [];
  const run = createToolRunner({ servers: () => [{ id: 'one', label: 'Test' }], sessionFor: () => session,
    getMode: () => mode, approve: async (_context, name, detail) => { approvals.push(detail); return allowed; } });
  const args = { serverId: 'one', command: 'printf ok' };
  const context = { serverId: 'one', allowData: true };
  await assert.rejects(run('run_ssh_command', args, context), /отклонён/);
  assert.equal(executions, 0);
  allowed = true;
  for (mode of ['changes', 'ask']) {
    assert.equal((await run('run_ssh_command', args, context)).stdout, 'ok');
  }
  assert.equal(approvals.length, 3);
  assert.ok(approvals.every(text => text.includes('printf ok') && text.includes('Test')));
  mode = 'read';
  await assert.rejects(run('run_ssh_command', args, context), /Только просмотр/);
  mode = 'changes';
  await assert.rejects(run('run_ssh_command', args, { ...context, allowData: false }), /Разрешите передачу/);
  assert.equal(executions, 2);
});

test('SSH cancellation terminates the channel and pre-cancelled commands never start', async () => {
  const controller = new AbortController();
  let executed = 0;
  let terminated = false;
  const channel = new EventEmitter();
  channel.stderr = new EventEmitter();
  channel.stderr.setEncoding = () => {};
  channel.end = () => {};
  channel.signal = signal => { terminated = signal === 'TERM'; };
  channel.close = () => {};
  const session = { client: { exec(_command, callback) { executed++; callback(null, channel); } } };
  const pending = execute(session, 'sleep 20', [], { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /отменена/);
  assert.ok(terminated);
  await assert.rejects(execute(session, 'sleep 20', [], { signal: controller.signal }), /отменена/);
  assert.equal(executed, 1);
});
import { auditLog } from '../app/audit.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('AI audit records attempts and outcomes without command, content or error secrets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'panel-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'actions.jsonl');
  const log = auditLog(() => file, assert.fail);
  await log('server', { action: 'config:apply', content: 'secret' }, async () => ({ hash: 'ok' }));
  await log('server', { action: 'run_ssh_command', command: 'secret' }, async () => ({ code: 1, stderr: 'secret' }));
  await assert.rejects(log('server', { action: 'service:start' }, async () => { throw Error('secret'); }));
  const raw = readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /secret/);
  const rows = raw.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.status), ['started', 'completed', 'started', 'error', 'started', 'error']);
  assert.equal(rows[0].id, rows[1].id);
  assert.equal(rows[3].code, 1);
});

test('OpenRouter restricts catalog and manual chat routes, including provider variants', async () => {
  const settings = agentSettings({ baseUrl: 'https://openrouter.ai/', zdr: true, model: 'a', apiKey: 'key' });
  assert.equal(settings.baseUrl, 'https://openrouter.ai/api/v1');
  const other = agentSettings({ baseUrl: 'https://openrouter.ai.example/api/v1' }, settings);
  assert.equal(other.zdr, false);
  assert.equal(other.apiKey, '');
  const models = [{ id: 'a', reasoning: { mandatory: true, supported_efforts: ['high', 'low'] } },
    { id: 'b', reasoning: {} }, { id: 'c' }];
  const routes = [{ model_id: 'a', tag: 'ok', safety_retention: false },
    { model_id: 'b', tag: 'mixed', safety_retention: false },
    { model_id: 'b', tag: 'mixed/fast', safety_retention: true }, { model_id: 'c', tag: 'unknown' }];
  const sent = [];
  const fetch = async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer key');
    if (!init.body) return Response.json({ data: url.endsWith('/models') ? models : routes });
    sent.push(JSON.parse(init.body));
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  };
  assert.deepEqual(await agentModels(settings, fetch), [{ id: 'a', options: ['low', 'high'] }]);
  assert.deepEqual((await agentModels({ ...settings, zdr: false }, fetch)).map(m => m.options),
    [['low', 'high'], ['off', 'on'], []]);
  const chat = (model, reasoning, files) => runAgent({ settings: { ...settings, model }, fetch,
    context: { check() {} }, request: { message: 'check', history: [], reasoning, files, baseUrl: settings.baseUrl, zdr: settings.zdr } });
  await assert.rejects(runAgent({ settings, fetch, request: { files: [{}], baseUrl: other.baseUrl } }), /изменились/);
  await assert.rejects(chat('b'), /ZDR/);
  await assert.rejects(chat('a', '', [{ name: 'large', bytes: new ArrayBuffer(1048577) }]), /1 МиБ/);
  assert.equal(sent.length, 0);
  const bytes = new TextEncoder().encode('hello').buffer;
  await chat('a', 'high', ['a.txt', 'b.png', 'c.pdf'].map(name => ({ name, bytes })));
  assert.deepEqual(sent[0].provider, { zdr: true, only: ['ok'] });
  assert.deepEqual(sent[0].reasoning, { effort: 'high' });
  const [text, image, pdf] = sent[0].messages.at(-1).content;
  assert.match(text.text, /hello/);
  assert.equal(image.image_url.url, 'data:image/png;base64,aGVsbG8=');
  assert.equal(pdf.file.filename, 'c.pdf');
  assert.equal(sent[0].plugins[0].pdf.engine, 'native');
});
