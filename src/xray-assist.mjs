const words = text => text.split(' ');
const matches = (patterns, path) => patterns.some(pattern => typeof pattern === 'string' ? pattern === path : pattern.test(path));

export const configValue = (data, path) => path.reduce((value, key) =>
  value && Object.hasOwn(value, key) ? value[key] : undefined, data);

function field(path) {
  const keys = typeof path.at(-1) === 'number' ? path.slice(0, -1) : path;
  return keys.map(key => typeof key === 'number' ? '*' : key).join('.');
}

const domainFields = [
  /^routing\.rules\.\*\.domains?$/, 'dns.servers.*.domains', 'inbounds.*.sniffing.domainsExcluded',
  'outbounds.*.settings.rules.*.domain'
];
const ipFields = [
  /^routing\.rules\.\*\.(ip|source|sourceIP|localIP)$/, /^dns\.servers\.\*\.(expectIPs|expectedIPs|unexpectedIPs)$/,
  'inbounds.*.sniffing.ipsExcluded', 'outbounds.*.settings.finalRules.*.ip',
  /^(inbounds|outbounds)\.\*\.streamSettings\.finalmask\.(tcp|udp)\.\*\.settings\.(blockedSourceIPs|allowedSourceIPs)$/
];
const routingUser = 'routing.rules.*.user';
const transports = words('raw xhttp xdrive mkcp grpc websocket httpupgrade hysteria masque');
const methods = words('raw xhttp xdrive mkcp grpc ws httpupgrade hysteria masque');
const targetStrategy = words('AsIs UseIP UseIPv4 UseIPv6 UseIPv4v6 UseIPv6v4 ForceIP ForceIPv4 ForceIPv6 ForceIPv4v6 ForceIPv6v4');
const networks = words('tcp udp tcp,udp');
const tcpMasks = words('filter header-custom proxy-protocol fragment sudoku xmc');
const udpMasks = words('filter header-custom mkcp-legacy noise salamander sudoku xdns xicmp realm udphop');
const enums = {
  'log.loglevel': words('debug info warning error none'),
  'dns.queryStrategy': words('UseIP UseIPv4 UseIPv6'),
  'dns.servers.*.queryStrategy': words('UseIP UseIPv4 UseIPv6'),
  'routing.domainStrategy': words('AsIs IPIfNonMatch IPOnDemand'),
  'routing.rules.*.type': ['field'], // Accepted by older configs and still emitted by the rule form.
  'routing.rules.*.network': networks,
  'routing.rules.*.protocol': words('http tls quic bittorrent'),
  'routing.rules.*.localOS': words('linux windows darwin android ios freebsd openbsd'),
  'routing.balancers.*.strategy.type': words('random roundRobin leastPing leastLoad'),
  'inbounds.*.protocol': words('vless vmess trojan shadowsocks socks http tunnel dokodemo-door hysteria tun wireguard mixed masque'),
  'outbounds.*.protocol': words('freedom blackhole dns loopback vless vmess trojan shadowsocks socks http wireguard hysteria masque'),
  'inbounds.*.sniffing.destOverride': words('http tls quic fakedns fakedns+others'),
  'outbounds.*.targetStrategy': targetStrategy,
  'outbounds.*.settings.response.type': words('none http'),
  'outbounds.*.settings.finalRules.*.action': words('allow block'),
  'outbounds.*.settings.finalRules.*.network': networks,
  'inbounds.*.settings.auth': words('noauth password'),
  'inbounds.*.settings.clients.*.flow': ['xtls-rprx-vision'],
  'inbounds.*.settings.users.*.flow': ['xtls-rprx-vision'],
  'outbounds.*.settings.vnext.*.users.*.flow': ['xtls-rprx-vision'],
  'outbounds.*.settings.flow': ['xtls-rprx-vision']
};
const outboundReferences = words('routing.rules.*.outboundTag routing.balancers.*.fallbackTag routing.balancers.*.selector outbounds.*.proxySettings.tag outbounds.*.streamSettings.sockopt.dialerProxy inbounds.*.streamSettings.sockopt.dialerProxy observatory.subjectSelector burstObservatory.subjectSelector');
const inboundReferences = words('routing.rules.*.inboundTag outbounds.*.settings.inboundTag');
const balancerReferences = ['routing.rules.*.balancerTag'];
const tags = values => Array.isArray(values) ? [...new Set(values.map(value => value?.tag).filter(value => typeof value === 'string' && value))] : [];

export function geoField(path) {
  const name = field(path);
  if (matches(domainFields, name) || path.length === 3 && path[0] === 'dns' && path[1] === 'hosts' && typeof path[2] === 'string') return 'domain';
  return matches(ipFields, name) ? 'ip' : '';
}

export function externalAsset(typed) {
  return /^(?:!)?ext(?:-ip|-domain|-site)?:([^:]+\.dat):/i.exec(typed)?.[1];
}

export async function suggestXrayValues(path, data, geo, typed = '') {
  const kind = geoField(path);
  let index;
  if (kind && geo) {
    const file = externalAsset(typed) || (/^geosite:/.test(typed) ? 'geosite.dat' : /^!?geoip:/.test(typed) ? 'geoip.dat' : '');
    if (file) index = { tags: { [file]: await geo.load(file) } };
    else if (/^!?ext(?:-ip|-domain|-site)?:/.test(typed)) index = { files: await geo.load() };
  }
  const values = xrayValues(path, data, index, typed);
  const query = typed.toLowerCase();
  return values.filter(value => value.toLowerCase().startsWith(query)).slice(0, 100);
}

function geoValues(kind, typed, geo) {
  const defaultPrefix = kind === 'domain' ? 'geosite:' : 'geoip:';
  const asset = kind === 'domain' ? 'geosite.dat' : 'geoip.dat';
  const prefixes = kind === 'domain' ? ['domain:', 'full:', 'keyword:', 'regexp:', defaultPrefix, 'ext:'] : [defaultPrefix, 'ext:'];
  const negate = kind === 'ip' && typed.startsWith('!') ? '!' : '';
  const query = typed.slice(negate.length);
  const ext = /^(ext(?:-ip|-domain|-site)?):([^:]*)(?::(!?)(.*))?$/.exec(query);
  if (ext) {
    const [, prefix, file, reverse, tag] = ext;
    if (tag === undefined) return (geo?.files || []).map(name => negate + prefix + ':' + name + ':');
    return (geo?.tags?.[file] || []).map(name => negate + prefix + ':' + file + ':' + reverse + name);
  }
  if (query.startsWith(defaultPrefix)) {
    const reverse = kind === 'ip' && query.startsWith(defaultPrefix + '!') ? '!' : '';
    return (geo?.tags?.[asset] || []).map(name => negate + defaultPrefix + reverse + name);
  }
  return prefixes.map(prefix => negate + prefix);
}

export function xrayValues(path, data, geo, typed = '') {
  const name = field(path);
  const kind = geoField(path);
  if (kind) return geoValues(kind, typed, geo);
  if (outboundReferences.includes(name)) return tags(data?.outbounds);
  if (inboundReferences.includes(name)) return tags(data?.inbounds);
  if (balancerReferences.includes(name)) return tags(data?.routing?.balancers);
  if (name === routingUser) return ['regexp:'];
  const owner = configValue(data, path.slice(0, 2));
  if (/^(inbounds|outbounds)\.\*\.streamSettings\./.test(name)) {
    const key = name.split('.').slice(3).join('.');
    const transport = owner?.streamSettings?.method || owner?.streamSettings?.network;
    if (key === 'method') return transports;
    if (key === 'network') return methods;
    if (key === 'security') {
      if (['hysteria', 'masque'].includes(transport)) return ['tls'];
      return !transport || ['raw', 'tcp', 'xhttp', 'splithttp', 'grpc'].includes(transport)
        ? words('none tls reality') : words('none tls');
    }
    if (key === 'sockopt.domainStrategy') return targetStrategy;
    if (key === 'xhttpSettings.mode' || key === 'splithttpSettings.mode') return words('auto packet-up stream-up stream-one');
    if (key === 'tlsSettings.minVersion' || key === 'tlsSettings.maxVersion') return words('1.0 1.1 1.2 1.3');
    if (key === 'tlsSettings.alpn') return words('h2 http/1.1 h3');
    if (key === 'tlsSettings.certificates.*.usage') return words('encipherment verify issue');
    if (key === 'finalmask.tcp.*.type') return tcpMasks;
    if (key === 'finalmask.udp.*.type') return udpMasks;
    if (/^(raw|tcp)Settings\.header\.type$/.test(key)) return words('none http');
  }
  if (name === 'outbounds.*.settings.domainStrategy' && owner?.protocol === 'freedom') return targetStrategy;
  if (name === 'outbounds.*.settings.rules.*.action' && owner?.protocol === 'dns') return words('direct drop return hijack');
  return Object.hasOwn(enums, name) ? enums[name] : [];
}

export function xrayRegexps(data) {
  const result = [];
  function record(value, path, key = false) {
    const pattern = xrayPattern(path, value, data, key);
    if (pattern !== undefined) result.push({ path, key, pattern });
  }
  function walk(value, path) {
    if (typeof value === 'string') record(value, path);
    else if (Array.isArray(value)) value.forEach((entry, index) => walk(entry, [...path, index]));
    else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        const next = [...path, key];
        if (path.length === 2 && path[0] === 'dns' && path[1] === 'hosts') record(key, next, true);
        walk(entry, next);
      }
    }
  }
  for (const section of ['routing', 'dns', 'inbounds', 'outbounds']) walk(data?.[section], [section]);
  return result;
}

export function xrayPattern(path, value, data, key = false) {
  if (typeof value !== 'string') return;
  const name = field(path);
  const dnsHost = path.length === 3 && path[0] === 'dns' && path[1] === 'hosts';
  if ((!dnsHost || key) && (geoField(path) === 'domain' || name === routingUser)) {
    if (value.startsWith('regexp:')) return value.slice(7);
  } else if (name.startsWith('routing.rules.*.attrs.') ||
      name === 'routing.balancers.*.strategy.settings.costs.*.match' && configValue(data, path.slice(0, -1))?.regexp === true ||
      /^(inbounds|outbounds)\.\*\.streamSettings\.xdriveSettings\.template\.list\.namesRegex$/.test(name)) {
    return value;
  }
}
