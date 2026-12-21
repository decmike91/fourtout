'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const EVENTS = ['engine-event', 'menu', 'open-files', 'maj-progress', 'maj-dispo'];
contextBridge.exposeInMainWorld('af', {
  engine: (cmd, args) => ipcRenderer.invoke('engine', cmd, args),
  info: inv('app:info'), setConfig: inv('config:set'), ready: inv('app:ready'), pending: inv('app:pending'),
  open: inv('dlg:open'), saveAs: inv('dlg:save'),
  readText: inv('fs:readText'), writeText: inv('fs:writeText'), writeBytes: inv('fs:writeBytes'), exists: inv('fs:exists'),
  openPath: inv('shell:open'), shortcut: inv('app:shortcut'), helpChm: inv('aide:chm'), showItem: inv('shell:show'), openUrl: inv('shell:url'),
  gaia: inv('gaia:fetch'), gpuSet: inv('gpu:set'), gpuStatus: inv('gpu:status'),
  pathOf: (f) => { try { return webUtils.getPathForFile(f); } catch (e) { return null; } },
  majEtat: inv('maj:etat'), majCheck: inv('maj:check'), majTelecharger: inv('maj:telecharger'), majFichier: inv('maj:fichier'),
  majInstaller: inv('maj:installer'), majRetour: inv('maj:retour'),
  on: (ch, fn) => { if (EVENTS.includes(ch)) ipcRenderer.on(ch, (e, p) => fn(p)); }
});
