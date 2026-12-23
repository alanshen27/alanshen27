const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const EVENTS = ['pause-toggle', 'finish-request', 'away', 'back'];

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  listSessions: call('sessions:list'),
  saveSession: call('sessions:save'),
  removeSession: call('sessions:remove'),
  writeFile: call('files:write'),
  readFile: call('files:read'),
  removeFiles: call('files:remove'),
  setRecording: call('recording:set'),
  allowCamera: call('camera:allow'),
  listScreens: call('screens:list'),
  screensBlocked: call('screens:blocked'),
  openScreenSettings: call('screens:settings'),
  notify: call('notify'),
  saveVideo: call('video:save'),
  on(event, fn) {
    if (EVENTS.includes(event)) ipcRenderer.on(event, () => fn());
  },
});
