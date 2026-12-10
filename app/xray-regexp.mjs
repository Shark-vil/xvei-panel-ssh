import re2 from 're2-wasm/build/wasm/re2.js';

export function regexpErrors(patterns) {
  if (!Array.isArray(patterns) || patterns.length > 1024 ||
      patterns.some(pattern => typeof pattern !== 'string') ||
      patterns.reduce((size, pattern) => size + pattern.length, 0) > 1024 * 1024) {
    throw new Error('Слишком много данных для проверки регулярных выражений.');
  }
  const cache = new Map();
  return patterns.map(pattern => {
    if (cache.has(pattern)) return cache.get(pattern);
    let unsupportedEscape = false;
    const source = pattern.replace(/\\Q[\s\S]*?(?:\\E|$)|\\[\s\S]|\(\?<([a-zA-Z0-9_]+)>/g, (token, name) => {
      if (token === '\\C') unsupportedEscape = true;
      return name ? '(?P<' + name + '>' : token;
    });
    const compiled = new re2.WrappedRE2(source, false, false, false);
    try {
      const error = unsupportedEscape ? 'Xray не поддерживает \\C.' : compiled.ok() ? '' : compiled.error();
      cache.set(pattern, error);
      return error;
    } finally { compiled.delete(); }
  });
}
