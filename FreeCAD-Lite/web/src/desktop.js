// Intégration bureau (version Windows Electron) : boîtes de dialogue natives, raccourci, mise à jour par app.asar.
// Sans Electron (navigateur, Android), window.fcDesktop est absent et rien ne change.

export const D = typeof window !== 'undefined' ? window.fcDesktop || null : null;

const FILTERS = {
  fcl: [{ name: 'Document FreeCAD Lite', extensions: ['fcl'] }],
  stl: [{ name: 'STL (impression 3D)', extensions: ['stl'] }],
  obj: [{ name: 'OBJ', extensions: ['obj'] }],
  glb: [{ name: 'glTF binaire', extensions: ['glb'] }],
  open: [{ name: 'Documents, maillages, dessins et STEP', extensions: ['fcl', 'json', 'obj', 'glb', 'gltf', 'dxf', 'step', 'stp'] }, { name: 'Tous les fichiers', extensions: ['*'] }],
  step: [{ name: 'STEP (CAO)', extensions: ['step', 'stp'] }],
  stp: [{ name: 'STEP (CAO)', extensions: ['step', 'stp'] }],
  dxf: [{ name: 'Dessin DXF (AutoCAD)', extensions: ['dxf'] }],
  svg: [{ name: 'Image SVG', extensions: ['svg'] }],
  nc: [{ name: 'Programme G-code', extensions: ['nc', 'gcode', 'ngc', 'tap'] }],
  mesh: [{ name: 'Maillages', extensions: ['obj', 'glb', 'gltf'] }],
};

export function filtersFor(name) {
  const ext = (/\.([^.]+)$/.exec(name) || [])[1]?.toLowerCase();
  return FILTERS[ext] || [{ name: 'Fichier', extensions: [ext || '*'] }];
}

export async function desktopOpen(kind) {
  const r = await D.openFile({ filters: FILTERS[kind] || FILTERS.open });
  if (!r) return null;
  const u8 = r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data);
  return { name: r.name, path: r.path, buffer: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) };
}

export async function desktopSave(name, bytes, path) {
  return D.saveFile({ name, data: bytes, path: path || null, filters: filtersFor(name) });
}

// Fenêtre « Mise à jour » : même fonctionnement que Mes Tâches, SPRE Terrain et Vecto Plans.
export async function updateDialog({ el, openDialog, closeDialog, toast }) {
  const etat = await D.majEtat();
  const cfg = await D.getConfig();
  const info = el('div', { class: 'note' }, `Version installée : ${etat.actuelle} · moteur Electron ${etat.electron}` + (etat.precedente ? ` · version précédente conservée : ${etat.precedente}` : ''));
  const statut = el('div', { class: 'note' }, etat.prete ? `Version ${etat.prete} prête à installer.` : 'Aucune recherche effectuée.');
  const barre = el('progress', { max: 1, value: 0, hidden: true, style: 'width:100%' });
  let dispo = null;
  const src = el('select', {}, el('option', { value: 'github' }, 'GitHub (releases freecad-lite-win-v…)'), el('option', { value: 'dossier' }, 'Dossier (réseau ou local)'));
  src.value = cfg.majSource || 'github';
  const dossier = el('input', { type: 'text', value: cfg.majDossier || '', placeholder: 'Dossier contenant les zips de mise à jour' });
  const choisir = el('button', { class: 'act', onclick: async () => { const d = await D.majDossier(); if (d) { dossier.value = d; await D.setConfig({ majDossier: d }); } } }, 'Choisir…');
  const auto = el('input', { type: 'checkbox' }); auto.checked = cfg.majAuto !== false;
  src.addEventListener('change', () => D.setConfig({ majSource: src.value }));
  dossier.addEventListener('change', () => D.setConfig({ majDossier: dossier.value.trim() }));
  auto.addEventListener('change', () => D.setConfig({ majAuto: auto.checked }));
  const btnTel = el('button', { class: 'act', disabled: true, onclick: async () => {
    btnTel.disabled = true; barre.hidden = false;
    try { const r = await D.majTelecharger(); statut.textContent = `Version ${r.version} téléchargée et contrôlée${r.sha ? ' (empreinte SHA-256 vérifiée)' : ''} : « Installer et redémarrer ».`; btnInst.disabled = false; } catch (e) { statut.textContent = 'Téléchargement impossible : ' + cleanErr(e); btnTel.disabled = false; }
    barre.hidden = true;
  } }, 'Télécharger');
  const btnInst = el('button', { class: 'act primary', disabled: !etat.prete, onclick: async () => { const r = await D.majInstaller(); if (!r.ok) statut.textContent = r.msg; } }, 'Installer et redémarrer');
  const actions = el('div', { class: 'actions tight' },
    el('button', { class: 'act', onclick: async () => {
      statut.textContent = 'Recherche…';
      const r = await D.majCheck();
      if (r.erreur) { statut.textContent = 'Recherche impossible : ' + r.erreur; return; }
      dispo = r.dispo;
      if (!dispo) statut.textContent = 'Aucune mise à jour trouvée.';
      else if (r.nouvelle) { statut.textContent = `Version ${dispo.version} disponible.`; btnTel.disabled = false; }
      else statut.textContent = `Vous avez la dernière version (${dispo.version} disponible).`;
    } }, 'Rechercher une mise à jour'),
    btnTel,
    el('button', { class: 'act', onclick: async () => {
      try { const r = await D.majFichier(); if (!r) return; statut.textContent = `Version ${r.version} prête${r.sha ? ' (SHA-256 vérifié)' : ''}${r.plusRecente ? '' : ' — attention : pas plus récente que la version installée'}.`; btnInst.disabled = false; } catch (e) { statut.textContent = 'Fichier refusé : ' + cleanErr(e); }
    } }, 'Installer depuis un fichier .zip…'),
    btnInst,
    etat.precedente ? el('button', { class: 'act', onclick: async () => { const r = await D.majRetour(); if (!r.ok) statut.textContent = r.msg; } }, `Revenir à la ${etat.precedente}`) : null,
  );
  D.on('maj-progress', ({ d, t }) => { if (t) { barre.max = t; barre.value = d; } });
  const body = el('div', {}, info,
    el('p', { class: 'hint' }, 'La mise à jour remplace seulement resources\\app.asar : le programme FreeCAD_Lite.exe (Electron officiel, non modifié) ne change pas, donc l\'exclusion de l\'antivirus reste valable. L\'ancienne version est gardée et remise automatiquement si la nouvelle ne démarre pas.'),
    el('label', { class: 'field' }, el('span', {}, 'Source'), src),
    el('div', { class: 'field' }, el('span', {}, 'Dossier'), el('div', { class: 'inp' }, dossier), choisir),
    el('label', { class: 'field check' }, auto, el('span', {}, 'Rechercher automatiquement au démarrage')),
    statut, barre, actions);
  if (!etat.installable) body.append(el('p', { class: 'hint' }, 'Installation possible seulement depuis FreeCAD_Lite.exe (version Windows empaquetée).'));
  else if (!etat.ecriture) body.append(el('p', { class: 'hint' }, `Le dossier ${etat.dossierProgramme} n'est pas modifiable : copiez app.asar à la main.`));
  openDialog({ title: 'Mise à jour', body, wide: true, buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] });
  void toast;
}

const cleanErr = (e) => String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
