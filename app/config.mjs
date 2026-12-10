import JSON5 from 'json5';
import { parseDocument } from 'yaml';

export function inspectConfig(format, text) {
  let data;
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
