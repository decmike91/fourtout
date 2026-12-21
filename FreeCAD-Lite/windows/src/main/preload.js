'use strict';
// Pont entre l'interface (application web commune) et Windows : fichiers, raccourci, mise à jour, liaison CNC Studio.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('fcDesktop', {
  info: inv('app:info'), pret: inv('app:pret'), fermetureAck: inv('app:fermetureAck'), fermer: inv('app:fermer'), openDataDir: inv('app:openDataDir'), shortcut: inv('app:shortcut'),
  getConfig: inv('config:get'), setConfig: inv('config:set'),
  openFile: inv('file:open'), saveFile: inv('file:save'),
  cncRequete: inv('cnc:requete'), occWasm: inv('occ:wasm'),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f) || null; } catch (e) { return null; } },
  majEtat: inv('maj:etat'), majCheck: inv('maj:check'), majDossier: inv('maj:dossier'), majTelecharger: inv('maj:telecharger'),
  cncEtat: inv('cnc:etat'), cncDonnees: inv('cnc:donnees'), cncChoisirDossier: inv('cnc:choisirDossier'), cncLancer: inv('cnc:lancer'),
  majFichier: inv('maj:fichier'), majInstaller: inv('maj:installer'), majRetour: inv('maj:retour'),
  on: (ch, fn) => { if (!['maj-progress', 'maj-dispo', 'ouvrir', 'fermeture'].includes(ch)) return; ipcRenderer.on(ch, (e, p) => fn(p)); },
});
