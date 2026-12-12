// Only the independent Home window uses this bridge.
const { contextBridge, ipcRenderer } = require('electron');
const on = channel => cb => {
  const receive = (_event, value) => cb(value);
  ipcRenderer.on(channel, receive);
  return () => ipcRenderer.removeListener(channel, receive);
};
contextBridge.exposeInMainWorld('canopy', {
  homeList: () => ipcRenderer.invoke('home:list'),
  onHomeStatus: on('home:status'),
  homeDay: () => ipcRenderer.invoke('home:day'),
  workflowAgents: (_cwd, sessionId, taskId) => ipcRenderer.invoke('home:workflow', sessionId, taskId),
});
contextBridge.exposeInMainWorld('detachedHome', {
  details: () => ipcRenderer.invoke('home:details'),
  onRecents: on('home:recents'),
  usage: () => ipcRenderer.invoke('home:usage'),
  onUsage: on('usage:changed'),
  select: id => ipcRenderer.invoke('home:select', id),
});
