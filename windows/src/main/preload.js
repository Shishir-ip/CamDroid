const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('camdroid', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  onDevices: (cb) => {
    const listener = (_e, list) => cb(list);
    ipcRenderer.on('devices', listener);
    return () => ipcRenderer.removeListener('devices', listener);
  },
  refreshDevices: () => ipcRenderer.invoke('devices:refresh'),
  adbStatus: () => ipcRenderer.invoke('adb:status'),
  // reverse pairing (PC shows QR, phone scans)
  pairStart: () => ipcRenderer.invoke('pair:start'),
  pairStop: () => ipcRenderer.invoke('pair:stop'),
  onPairReceived: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('pair:received', listener);
    return () => ipcRenderer.removeListener('pair:received', listener);
  },
  vcamStatus: () => ipcRenderer.invoke('vcam:status'),
  vcamEnable: (opts) => ipcRenderer.invoke('vcam:enable', opts),
  vcamDisable: () => ipcRenderer.invoke('vcam:disable'),
  vcamFrame: (payload) => ipcRenderer.send('vcam:frame', payload),
  saveFile: (opts) => ipcRenderer.invoke('file:save', opts),
  setAlwaysOnTop: (on) => ipcRenderer.invoke('win:alwaysOnTop', on),
  minimize: () => ipcRenderer.invoke('win:minimize'),
  setAutoStart: (on) => ipcRenderer.invoke('app:autoStart', on),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  version: () => ipcRenderer.invoke('app:version'),
  // updates
  updateCheck: (force) => ipcRenderer.invoke('update:check', force),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateOpenPage: () => ipcRenderer.invoke('update:openPage'),
  onUpdateProgress: (cb) => {
    const listener = (_e, p) => cb(p);
    ipcRenderer.on('update:progress', listener);
    return () => ipcRenderer.removeListener('update:progress', listener);
  },
  // diagnostics & logs
  diagnose: (host, port) => ipcRenderer.invoke('diag:run', host, port),
  netInterfaces: () => ipcRenderer.invoke('net:interfaces'),
  exportLogs: () => ipcRenderer.invoke('log:export'),
  reportCrash: (payload) => ipcRenderer.invoke('log:crash', payload),
  logWrite: (level, msg) => ipcRenderer.invoke('log:write', level, msg),
  quit: () => ipcRenderer.invoke('app:quit')
});