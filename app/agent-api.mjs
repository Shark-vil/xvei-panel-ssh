import { agentTools, skill } from './agent-tools.mjs';
import { callAgentTool } from './agent-mcp.mjs';

export const defaultAgentSettings = {
  enabled: false, baseUrl: 'https://api.openai.com/v1', proxy: '', apiKey: '', model: '', permissionMode: 'changes', allowData: false
};

export function agentSettings(input, previous = defaultAgentSettings) {
  const { enabled, clearKey } = input;
  const field = (name, max) => {
    const value = input[name] ?? previous[name];
    if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Проверьте поля AI агента.');
    return value.trim();
  };
  const baseUrl = field('baseUrl', 2048).replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  let proxy = field('proxy', 2048);
  const model = field('model', 256);
  const apiKey = clearKey === true ? '' : field('apiKey', 4096) || (baseUrl === previous.baseUrl ? previous.apiKey : '');
  function parse(value) {
    try { return new URL(value); } catch { throw new Error('Введите корректный URL.'); }
  }
  if (baseUrl) {
    const url = parse(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(baseUrl)) {
      throw new Error('Укажите URL API по HTTP или HTTPS без логина, пароля и параметров.');
    }
  }
  if (proxy) {
    const url = parse(proxy);
    if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || url.username || url.password ||
        !/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])$/i.test(url.hostname) ||
        (url.pathname && url.pathname !== '/') || /[?#]/.test(proxy)) {
      throw new Error('Прокси задаётся адресом HTTP, HTTPS или SOCKS5 без авторизации.');
    }
    proxy = url.protocol + '//' + url.host;
  }
  if (enabled === true && (!baseUrl || !model)) throw new Error('Укажите URL API и модель.');
  const mode = input.permissionMode ?? previous.permissionMode;
  const permissionMode = ['changes', 'ask', 'read'].includes(mode) ? mode : 'read';
  const allowData = (input.allowData ?? (baseUrl === previous.baseUrl ? previous.allowData : false)) === true;
  return { enabled: enabled === true, baseUrl, proxy, apiKey, model, permissionMode, allowData };
}

export async function runAgent({ settings, fetch, run, request, context, signal }) {
  const { message, history } = request;
  if (typeof message !== 'string' || !message.trim() || message.length > 16000 ||
      !Array.isArray(history) || history.length > 12 || history.some(entry =>
        !['user', 'assistant'].includes(entry?.role) || typeof entry.content !== 'string' || entry.content.length > 32000)) {
    throw new Error('Сообщение или история чата слишком длинные.');
  }
  const messages = [
    { role: 'system', content: skill + '\n' + (context.serverId ?
      'Этот чат ограничен выбранным сервером. Его ID: ' + context.serverId :
      'Для этого чата сервер не выбран. Можно отвечать на вопросы о панели.') },
    ...history.map(({ role, content }) => ({ role, content })), { role: 'user', content: message }
  ];
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers.Authorization = 'Bearer ' + settings.apiKey;
  const tools = agentTools.filter(tool => settings.permissionMode !== 'read' || tool.annotations.readOnlyHint)
    .map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema } }));
  for (let step = 0; step < 10; step++) {
    context.check();
    const body = JSON.stringify({ model: settings.model, messages, tools, stream: false });
    if (Buffer.byteLength(body) > 3 * 1024 * 1024) throw new Error('Слишком много данных для одного запроса к модели.');
    let response;
    context.progress?.({ phase: 'request', step: step + 1 });
    try {
      response = await fetch(settings.baseUrl + '/chat/completions',
        { method: 'POST', headers, body, redirect: 'error', credentials: 'omit', signal });
    } catch {
      context.check();
      throw new Error('Не удалось подключиться к AI API. Проверьте адрес и прокси.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('AI API вернул HTTP ' + response.status + '. Проверьте URL, ключ и модель.');
    }
    const reader = response.body?.getReader();
    context.progress?.({ phase: 'response', step: step + 1 });
    if (!reader) throw new Error('AI API вернул пустой ответ.');
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 3 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('Ответ AI API слишком большой.');
      }
      chunks.push(value);
    }
    context.check();
    let reply;
    try { reply = JSON.parse(Buffer.concat(chunks).toString('utf8')).choices[0].message; }
    catch { throw new Error('AI API вернул несовместимый ответ.'); }
    const calls = reply?.tool_calls;
    const answer = typeof reply?.content === 'string' ? reply.content.slice(0, 32000) : '';
    if (!calls?.length) {
      if (!answer.trim()) throw new Error('Модель вернула пустой ответ.');
      return answer;
    }
    if (!Array.isArray(calls) || calls.length > 8 || calls.some(call =>
      call?.type !== 'function' || typeof call.id !== 'string' || typeof call.function?.arguments !== 'string' ||
      typeof call.function.name !== 'string')) throw new Error('Модель вернула несовместимый вызов инструмента.');
    messages.push({ role: 'assistant', content: answer || null, tool_calls: calls });
    for (const call of calls) {
      context.check();
      let args;
      context.progress?.({ phase: 'tool', step: step + 1, tool: call.function.name });
      try { args = JSON.parse(call.function.arguments); } catch { args = false; }
      const result = await callAgentTool(run, { name: call.function.name, arguments: args ?? false }, context);
      context.progress?.({ phase: result.isError ? 'tool-error' : 'tool-done', step: step + 1, tool: call.function.name });
      context.check();
      if (context.declined) return 'Вызов инструмента отклонён. Агент остановил выполнение этой задачи.';
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content[0].text });
    }
  }
  throw new Error('Достигнут предел вызовов модели. Проверьте предложения в панели или уточните задачу.');
}
