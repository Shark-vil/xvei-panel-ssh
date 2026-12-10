import { readFile } from 'node:fs/promises';
import { checked, execute } from './ssh.mjs';

const engine = readFile(new URL('./ufw-engine.py', import.meta.url), 'utf8');

export async function firewall(session, action, request) {
  if (!['status', 'preview', 'apply'].includes(action)) throw new Error('Неизвестная операция UFW.');
  const peer = await checked(session, 'printf "%s" "$SSH_CONNECTION"');
  const result = await checked(session, 'exec python3 -c "$1" "$2" "$3"', [await engine, action, peer.trim()],
    { sudo: true, input: action === 'status' ? undefined : JSON.stringify(request), timeout: 60000 });
  const data = JSON.parse(result);
  if ((action === 'status' || action === 'apply') && data.active) {
    const suggestions = await execute(session, `for bin in /usr/local/bin/xvei /usr/bin/xvei; do
      [ -x "$bin" ] || continue
      real=$(readlink -f -- "$bin") && [ -f "$(dirname -- "$real")/lib/ufw-engine.py" ] || continue
      exec "$bin" firewall suggest
    done`,
      [], { sudo: true });
    data.suggestions = suggestions.code === 0 ? suggestions.stdout.split(/\r?\n/).filter(value => /^\d{1,5}\/(tcp|udp)$/.test(value)) : [];
  }
  return data;
}
