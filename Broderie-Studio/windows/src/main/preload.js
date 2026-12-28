'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studio', {
  appel: (methode, args) => ipcRenderer.invoke('api', String(methode), Array.isArray(args) ? args : []),
  surEvenement: (fn) => ipcRenderer.on('evenement', (e, nom, val) => fn(nom, val)),
});
