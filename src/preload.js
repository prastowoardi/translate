const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('translateApi', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  translate: (payload) => ipcRenderer.invoke('app:translate', payload),
  cancelTranslate: () => ipcRenderer.invoke('app:cancel-translate'),
  saveSettings: (partial) => ipcRenderer.invoke('app:save-settings', partial),
  clearHistory: () => ipcRenderer.invoke('app:clear-history'),
  recordHistory: (item) => ipcRenderer.invoke('app:record-history', item),
  copyText: (text, hideAfter = false) => ipcRenderer.invoke('app:copy-text', { text, hideAfter }),
  pasteText: (text, modInfo = null) => ipcRenderer.invoke('app:paste-text', { text, modInfo }),
  readClipboard: () => ipcRenderer.invoke('app:read-clipboard'),
  setPinned: (pinned) => ipcRenderer.invoke('app:set-pinned', pinned),
  hideWindow: () => ipcRenderer.invoke('app:hide-window'),
  resizeWindow: (width, height) => ipcRenderer.invoke('app:resize-window', { width, height }),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  restartApp: () => ipcRenderer.invoke('app:restart'),

  onPopupOpened: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('popup:opened', listener);
    return () => ipcRenderer.removeListener('popup:opened', listener);
  },
  onTranslateChunk: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('translate:chunk', listener);
    return () => ipcRenderer.removeListener('translate:chunk', listener);
  },
  onOpenSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('popup:open-settings', listener);
    return () => ipcRenderer.removeListener('popup:open-settings', listener);
  },
  onSettingsUpdated: (callback) => {
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('settings:updated', listener);
    return () => ipcRenderer.removeListener('settings:updated', listener);
  },
});
