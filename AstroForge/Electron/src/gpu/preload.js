'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// le port de communication direct avec le moteur de calcul est transmis à la page par window.postMessage
ipcRenderer.on('gpu:port', (e, opts) => { window.postMessage({ type: 'gpu-port', opts }, '*', e.ports); });
contextBridge.exposeInMainWorld('gpuBridge', { status: (s) => ipcRenderer.send('gpu:status', s) });
