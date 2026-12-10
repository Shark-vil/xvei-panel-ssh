import JSON5 from 'json5';
import { parseDocument } from 'yaml';

export function inspectConfig(format, text) {
  let data;
  if (format === 'ini') {
    let section = '';
    let interfaces = 0;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.split('#', 1)[0].trim();
      if (!line) continue;
      if (line === '[Interface]' || line === '[Peer]') {
        section = line;
        if (section === '[Interface]') interfaces++;
      } else if (!section || !/^[a-z][a-z0-9]*\s*=\s*\S/i.test(line)) {
        throw new Error('В INI ожидаются секции [Interface], [Peer] и параметры вида ключ = значение.');
      }
    }
    if (interfaces !== 1) throw new Error('Конфигурация должна содержать одну секцию [Interface].');
    return;
  }
  if (format === 'caddyfile') {
    if (!text.trim()) throw new Error('Caddyfile пуст.');
    return;
  }
  if (format === 'yaml') {
    const document = parseDocument(text, { prettyErrors: true });
    if (document.errors.length) throw document.errors[0];
    data = document.toJS({ maxAliasCount: 30 });
  } else {
    data = format === 'json5' ? JSON5.parse(text) : JSON.parse(text);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('В корне конфигурации должен быть объект.');
  }
  return data;
}
