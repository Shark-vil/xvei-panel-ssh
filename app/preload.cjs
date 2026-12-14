const { contextBridge, ipcRenderer } = require('electron');

const invoke = channel => async (...args) => {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (response.error) throw new Error(response.error);
  return response.result;
};
const listen = channel => callback => {
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('panel', {
  profiles: invoke('profiles:list'), saveProfile: invoke('profiles:save'), deleteProfile: invoke('profiles:delete'),
  keyFile: invoke('profiles:key'), connect: invoke('session:connect'), disconnect: invoke('session:disconnect'),
  inventory: invoke('session:inventory'), onSession: listen('session:event'),
  socksEndpoints: invoke('socks:list'), socksTest: invoke('socks:test'),
  version: invoke('app:version'), update: invoke('app:update'), release: invoke('app:release'),
  agentSettings: invoke('agent:settings'), saveAgent: invoke('agent:save'), agentMcpToken: invoke('agent:mcp-token'),
  agentModels: invoke('agent:models'), agentChat: invoke('agent:chat'), cancelAgent: invoke('agent:cancel'), onAgentProposal: listen('agent:proposal'),
  onAgentProgress: listen('agent:progress'), explainCommand: invoke('agent:explain'),
  onAgentApproval: listen('agent:approval'), approveAgent: invoke('agent:approve'),
  xveiCapabilities: invoke('xvei:capabilities'), xveiAction: invoke('xvei:action'),
  firewall: invoke('firewall:request'),
  config: invoke('service:config'), apply: invoke('service:apply'), action: invoke('service:action'),
  serviceState: invoke('service:state'),
  geoAssets: invoke('service:geo-assets'), regexpErrors: invoke('config:regexps'),
  createBackup: invoke('service:create-backup'), showAudit: invoke('agent:show-audit'),
  logs: invoke('service:logs'), backups: invoke('service:backups'), backup: invoke('service:backup'),
  dns: invoke('service:dns'), shellStart: invoke('shell:start'), shellWrite: invoke('shell:write'),
  shellResize: invoke('shell:resize'), shellStop: invoke('shell:stop'), onShell: listen('shell:event'),
  copy: invoke('clipboard:copy'), copyImage: invoke('clipboard:image'), paste: invoke('clipboard:paste')
});
