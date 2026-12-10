import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { agentTools, skill } from './agent-tools.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const guide = { name: 'xvei-panel-operator', description: 'Работа с профилями, службами и конфигами XVEI Panel SSH' };
const resource = { ...guide, uri: 'xvei-panel://guide', mimeType: 'text/markdown' };
const content = text => ({ type: 'text', text });

export async function callAgentTool(run, params, context) {
  try {
    const result = await run(params?.name, params?.arguments ?? {}, context);
    return { content: [content(JSON.stringify(result))] };
  } catch (error) {
    return { content: [content(error.message)], isError: true };
  }
}

export async function startMcp(run, version) {
  const token = randomBytes(32).toString('base64url');
  const auth = Buffer.from('Bearer ' + token);
  let host;
  let toolInFlight = false;
  let closed = false;
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (request, response) => {
    const reply = (status, data) => {
      if (data !== undefined) response.setHeader('Content-Type', 'application/json');
      response.writeHead(status).end(data === undefined ? undefined : JSON.stringify(data));
    };
    const header = Buffer.from(request.headers.authorization || '');
    if (request.headers.host !== host || request.headers.origin !== undefined) return reply(403);
    if (header.length !== auth.length || !timingSafeEqual(header, auth)) {
      response.setHeader('WWW-Authenticate', 'Bearer');
      return reply(401);
    }
    if (request.url !== '/mcp') return reply(404);
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      return reply(405);
    }
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') return reply(415);
    const protocol = request.headers['mcp-protocol-version'];
    if (protocol && !versions.includes(protocol)) return reply(400);

    let message;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 3 * 1024 * 1024) {
          response.setHeader('Connection', 'close');
          return reply(413);
        }
        chunks.push(chunk);
      }
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const { jsonrpc, id, method, params } = message ?? {};
    const fail = (status, code, message) => reply(status, { jsonrpc: '2.0', id: id ?? null, error: { code, message } });
    if (jsonrpc !== '2.0' || (id !== undefined && typeof id !== 'string' && !Number.isInteger(id))) {
      return fail(400, -32600, 'Invalid request');
    }
    if (id === undefined) return typeof method === 'string' ? reply(202) : fail(400, -32600, 'Invalid request');
    const done = result => reply(200, { jsonrpc: '2.0', id, result });

    switch (method) {
      case 'initialize':
        return done({
          protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
          serverInfo: { name: 'xvei-panel-ssh', version },
          capabilities: { tools: {}, resources: {}, prompts: {} },
          instructions: 'Use xvei-panel://guide or the xvei-panel-operator prompt. Proposals are reviewed in XVEI Panel SSH.'
        });
      case 'ping': return done({});
      case 'tools/list': return done({ tools: agentTools });
      case 'resources/list': return done({ resources: [resource] });
      case 'resources/templates/list': return done({ resourceTemplates: [] });
      case 'resources/read':
        if (params?.uri === resource.uri) return done({ contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: skill }] });
        return fail(200, -32002, 'Resource not found');
      case 'prompts/list': return done({ prompts: [guide] });
      case 'prompts/get':
        if (params?.name === guide.name) return done({ messages: [{ role: 'user', content: content(skill) }] });
        return fail(200, -32602, 'Prompt not found');
      case 'tools/call':
        if (toolInFlight) return fail(200, -32000, 'Wait for the current tool call');
        toolInFlight = true;
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        try {
          const result = await callAgentTool(run, params, { signal: controller.signal, check() {
            if (closed || response.destroyed) throw new Error('Вызов инструмента отменён.');
          } });
          if (!response.destroyed) return done(result);
        } finally { toolInFlight = false; }
        return;
      default: return fail(200, -32601, 'Method not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  host = '127.0.0.1:' + server.address().port;
  return { url: 'http://' + host + '/mcp', token, close() {
    closed = true;
    server.close();
    server.closeAllConnections();
  } };
}
