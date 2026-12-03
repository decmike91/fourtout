'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('api', {
  info: inv('app:info'), lancer: inv('app:lancer'), masquer: inv('app:masquer'), quitter: inv('app:quitter'),
  donnees: inv('app:donnees'), journal: inv('app:journal'), raccourci: inv('app:raccourci'), setConfig: inv('config:set'),
  majEtat: inv('maj:etat'), majCheck: inv('maj:check'), majDossier: inv('maj:dossier'), majTelecharger: inv('maj:telecharger'),
  majFichier: inv('maj:fichier'), majInstaller: inv('maj:installer'), majRetour: inv('maj:retour'), majAnnuler: inv('maj:annuler'),
  on: (ch, fn) => { if (!['etat', 'panneau', 'maj-progress', 'maj-dispo'].includes(ch)) return; ipcRenderer.on(ch, (e, p) => fn(p)); }
});
