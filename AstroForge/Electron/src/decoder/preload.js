'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bridge', {
  on: (ch, fn) => { if (['dec:start', 'dec:samples', 'dec:end', 'dec:abort', 'gpu:port'].includes(ch)) ipcRenderer.on(ch, (e, m) => fn(m, e.ports)); },
  frame: (m) => ipcRenderer.send('dec:frame', m),
  state: (m) => ipcRenderer.send('dec:state', m)
});
