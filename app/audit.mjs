import { appendFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';

export function auditLog(file, warn) {
  return async (serverId, details, operation) => {
    const { action, proposalId, service, path, command, before, content } = details;
    const digest = value => value === undefined ? undefined : createHash('sha256').update(value).digest('hex');
    const entry = { id: randomUUID(), serverId, action, proposalId, service, path, before,
      submittedHash: digest(content), commandHash: digest(command) };
    const record = (status, code) => appendFileSync(file(), JSON.stringify({
      time: new Date().toISOString(), ...entry, status, code
    }) + '\n', { mode: 0o600 });
    record('started');
    let result;
    let status = 'error';
    try {
      result = await operation();
      status = command === undefined || (result.code === 0 && !result.signal) ? 'completed' : 'error';
      return result;
    } finally {
      try { record(status, result?.code); }
      catch (error) { warn(error); }
    }
  };
}
