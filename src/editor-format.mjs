export function normalizeLineBreaks(text, lineBreak) {
  return text.replace(/\r\n|\r|\n/g, lineBreak);
}

export async function formatDocument(text, format, lineBreak) {
  if (format === 'json') JSON.parse(text);
  const [prettier, babel, estree, yaml] = await Promise.all([
    import('prettier/standalone'), import('prettier/plugins/babel'),
    import('prettier/plugins/estree'), import('prettier/plugins/yaml')
  ]);
  return prettier.format(text, {
    parser: format === 'yaml' ? 'yaml' : format === 'json5' ? 'json5' : 'json-stringify',
    plugins: [babel, estree, yaml],
    endOfLine: lineBreak === '\r\n' ? 'crlf' : 'lf'
  });
}
