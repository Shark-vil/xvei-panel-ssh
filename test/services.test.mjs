import assert from 'node:assert/strict';
import test from 'node:test';
import { dockerService } from '../app/services.mjs';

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
