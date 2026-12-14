import assert from 'node:assert/strict';
import test from 'node:test';
import { discover, dockerService, serviceAction } from '../app/services.mjs';
import { EventEmitter } from 'node:events';

test('discovery enables editing the stock NaïveProxy Caddyfile with DynamicUser', async () => {
  const bin = '/usr/local/bin/xvei-naive-caddy';
  const file = '/etc/xvei-naive/Caddyfile';
  const unit = id => `Id=${id}\nLoadState=loaded\nActiveState=active\nDynamicUser=yes\nExecStart={ path=${bin} ; argv[]=${bin} run --config ${file} --adapter caddyfile ; }\n`;
  const session = { client: { exec(command, callback) {
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter(); channel.stderr.setEncoding = () => {};
    channel.end = () => {
      if (command.includes('systemctl show')) {
        channel.emit('data', Buffer.from(unit('xvei-naive.service') + '\n' + unit('naive.service')));
      }
      channel.emit('close', 0);
    };
    callback(null, channel);
  } } };
  const services = await discover(session);
  const stock = services.find(service => service.target === 'xvei-naive.service');
  assert.equal(stock.file, file);
  assert.equal(stock.readOnly, false);
  assert.equal(services.find(service => service.target === 'naive.service').readOnly, true);
});

test('XVEI VPN containers appear with their Docker state and require the VPN label', () => {
  for (const kind of ['amneziawg', 'wireguard-wss']) {
    const info = { Id: 'a'.repeat(64), Name: '/xvei-' + kind, Vpn: kind, State: { Running: false, Status: 'exited' } };
    const service = dockerService(info);
    assert.equal(service.kind, kind);
    assert.equal(service.state, 'exited');
    assert.equal(service.external, true);
    assert.equal(dockerService({ ...info, Vpn: '' }), undefined);
  }
  assert.equal(dockerService({
    Id: 'b'.repeat(64), Name: '/warp-xray', State: { Running: true, Status: 'running' }
  }).kind, 'warp');
});

test('service actions reject stale state and verify the resulting state, including XVEI services', async () => {
  let state = 'inactive';
  let actions = 0;
  const session = { client: { exec(command, callback) {
    const channel = new EventEmitter();
    channel.stderr = new EventEmitter(); channel.stderr.setEncoding = () => {};
    channel.end = () => {
      if (command.includes('systemctl show')) channel.emit('data', Buffer.from(state + '\n'));
      else { actions++; state = 'active'; }
      channel.emit('close', 0);
    };
    callback(null, channel);
  } } };
  const service = { target: 'xvei-naive.service', runtime: 'systemd', external: true, readOnly: true };
  await assert.rejects(serviceAction(session, service, 'stop', 'active'), /Состояние службы изменилось/);
  assert.equal(actions, 0);
  assert.equal(await serviceAction(session, service, 'start', 'inactive'), 'active');
  await assert.rejects(serviceAction(session, service, 'stop', 'active'), /состояние службы: active/);
  await assert.rejects(serviceAction(session, { ...service, controllable: false }, 'stop'), /внешней панелью/);
});

test('paused and restarting containers are not reported as running', () => {
  const info = { Id: 'b'.repeat(64), Name: '/warp-xray', State: { Running: true, Status: 'running' } };
  assert.equal(dockerService({ ...info, State: { ...info.State, Paused: true } }).state, 'paused');
  assert.equal(dockerService({ ...info, State: { ...info.State, Restarting: true } }).state, 'restarting');
});
