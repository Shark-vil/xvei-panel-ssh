export const dnsKinds = ['vless-xdns', 'vaydns'];

export function inboundAvailable(capabilities, kind) {
  const support = { 'vless-xdns': 'xdns', vaydns: 'vaydns', 'socks-local': 'socksLocal', 'https-proxy': 'httpsProxy', masque: 'masque' };
  return !Object.hasOwn(support, kind) || Boolean(capabilities[support[kind]]);
}
