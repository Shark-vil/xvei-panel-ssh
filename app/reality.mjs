export function realityTarget(input) {
  const [host, port = '443', extra] = (input || '').trim().toLowerCase().split(':');
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)
      || extra !== undefined || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Укажите домен HTTPS-сайта без https:// и пути. Допустим порт от 1 до 65535.');
  }
  return { host, target: host + ':' + Number(port) };
}
