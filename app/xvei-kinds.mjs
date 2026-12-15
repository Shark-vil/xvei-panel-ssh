export const dnsKinds = ['vless-xdns', 'vaydns'];
export const vkTurnKinds = ['vk-turn-vless', 'vk-turn-wireguard'];

export function inboundAvailable(capabilities, kind) {
  const support = { 'vless-xdns': 'xdns', vaydns: 'vaydns', 'socks-local': 'socksLocal', 'https-proxy': 'httpsProxy', masque: 'masque',
    'vk-turn-vless': 'vkTurn', 'vk-turn-wireguard': 'vkTurn' };
  return !Object.hasOwn(support, kind) || Boolean(capabilities[support[kind]]);
}
