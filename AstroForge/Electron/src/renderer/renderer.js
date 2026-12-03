'use strict';
/* global api */
const $ = (id) => document.getElementById(id);
const Mo = (n) => (n / 1048576).toFixed(1) + ' Mo';
let INFO = null;

function onglet(p) {
  document.querySelectorAll('.onglet').forEach(b => b.classList.toggle('actif', b.dataset.p === p));
  document.querySelectorAll('.panneau').forEach(s => s.classList.toggle('actif', s.id === 'p-' + p));
  if (p === 'maj') majRafraichir();
}
document.querySelectorAll('.onglet').forEach(b => b.addEventListener('click', () => onglet(b.dataset.p)));

function afficherEtat(e) {
  const spin = $('spin');
  spin.className = 'spin';
  $('etat-details').hidden = true;
  $('etat-actions').hidden = true;
  if (e.phase === 'ouvert') {
    spin.classList.add('ok');
    $('etat-titre').textContent = 'AstroForge est ouvert';
    $('etat-texte').textContent = 'Vous pouvez masquer cette fenêtre : elle revient avec Aide › Mise à jour d\'AstroForge…';
  } else if (e.phase === 'ferme') {
    spin.classList.add('ok');
    $('etat-titre').textContent = 'AstroForge est fermé';
    $('etat-texte').textContent = '';
    $('etat-actions').hidden = false;
  } else if (e.phase === 'erreur') {
    spin.classList.add('err');
    $('etat-titre').textContent = 'AstroForge n\'a pas pu démarrer';
    $('etat-texte').textContent = e.message || '';
    if (e.details) { $('etat-details').textContent = e.details; $('etat-details').hidden = false; }
    $('etat-actions').hidden = false;
  } else {
    $('etat-titre').textContent = 'Démarrage d\'AstroForge…';
    $('etat-texte').textContent = 'La première ouverture d\'une nouvelle version prépare le code Python : cela peut prendre jusqu\'à une minute.';
  }
}

async function init() {
  INFO = await api.info();
  $('version').textContent = `Version ${INFO.version} · Electron ${INFO.electron}${INFO.runtime ? ' · ' + INFO.runtime : ''}`;
  $('pied').textContent = 'Données : ' + INFO.donnees;
  $('m-auto').checked = !!INFO.config.majAuto;
  document.querySelector(`input[name=src][value=${INFO.config.majSource === 'dossier' ? 'dossier' : 'github'}]`).checked = true;
  sourceUI();
  afficherEtat(INFO.etat || { phase: 'demarrage' });
  if (INFO.panneau === 'maj') onglet('maj');
}

const msgAccueil = (t) => { $('msg-accueil').textContent = t || ''; };
$('b-relancer').onclick = async () => { try { await api.lancer(); } catch (e) { msgAccueil(e.message); } };
$('b-nouvelle').onclick = async () => { try { await api.lancer(); msgAccueil('Nouvelle fenêtre AstroForge en cours d\'ouverture…'); } catch (e) { msgAccueil(e.message); } };
$('b-raccourci').onclick = async () => { const r = await api.raccourci(); msgAccueil(r.msg); };
$('b-donnees').onclick = () => api.donnees();
$('b-journal').onclick = () => api.journal();
$('b-journal2').onclick = () => api.journal();
$('b-masquer').onclick = () => api.masquer();

/* ---------- Mise à jour ---------- */
function sourceUI() {
  const dossier = document.querySelector('input[name=src]:checked').value === 'dossier';
  $('m-choisir').hidden = !dossier;
  $('m-dossier').textContent = dossier ? (INFO.config.majDossier || 'Aucun dossier choisi') : 'Releases « astroforge-v… » du dépôt GitHub decmike91/fourtout';
}
document.querySelectorAll('input[name=src]').forEach(r => r.addEventListener('change', async () => {
  INFO.config = await api.setConfig({ majSource: r.value }); sourceUI();
}));
$('m-choisir').onclick = async () => { const d = await api.majDossier(); if (d) { INFO.config = await api.setConfig({ majDossier: d }); sourceUI(); } };
$('m-auto').onchange = async () => { INFO.config = await api.setConfig({ majAuto: $('m-auto').checked }); };

const res = (t, cls) => { const p = $('m-resultat'); p.textContent = t || ''; p.className = 'note ' + (cls || ''); };
async function majRafraichir() {
  const e = await api.majEtat();
  $('m-actuelle').textContent = e.actuelle;
  $('m-moteur').textContent = `Electron ${e.electron}${e.runtime ? ' · Python ' + e.runtime : ''}`;
  $('m-precedente').textContent = e.precedente || '—';
  $('m-retour').hidden = !e.precedente;
  $('m-installer').hidden = !e.prete;
  $('m-annuler').hidden = !e.attente;
  $('m-forcer').hidden = !(e.attente && e.ouverts);
  $('m-limite').hidden = e.installable;
  $('m-limite').textContent = 'Installation possible uniquement avec AstroForge.exe sous Windows (ici : vérification seulement).';
  return e;
}
$('m-check').onclick = async () => {
  res('Recherche…'); $('m-telecharger').hidden = true;
  const r = await api.majCheck();
  if (r.erreur) return res('Impossible de vérifier : ' + r.erreur, 'rouge');
  if (!r.dispo) return res('Aucune mise à jour publiée.');
  if (!r.nouvelle) return res(`AstroForge est à jour (dernière version : ${r.dispo.version}).`, 'vert');
  res(`Version ${r.dispo.version} disponible${r.dispo.taille ? ' (' + Mo(r.dispo.taille) + ')' : ''}.`, 'vert');
  $('m-telecharger').hidden = false;
};
api.on('maj-progress', ({ d, t }) => { const p = $('m-prog'); p.hidden = false; p.max = t || 1; p.value = d; });
api.on('maj-dispo', (r) => {
  // recherche automatique : signalée sans effacer un message en cours
  if (!$('m-resultat').textContent) res(`Version ${r.dispo.version} disponible.`, 'vert');
  $('m-telecharger').hidden = false; $('o-maj').textContent = 'Mise à jour •';
});
async function prete(r) {
  if (!r) return;
  res(`Version ${r.version} prête${r.sha ? ' (empreinte SHA-256 vérifiée)' : ''}${r.plusRecente ? '' : ' — attention : pas plus récente que la version installée'}.`, 'vert');
  await majRafraichir();
}
$('m-telecharger').onclick = async () => {
  try { res('Téléchargement…'); await prete(await api.majTelecharger()); } catch (e) { res(e.message, 'rouge'); }
  $('m-prog').hidden = true;
};
$('m-fichier').onclick = async () => { try { await prete(await api.majFichier()); } catch (e) { res(e.message, 'rouge'); } };
async function installer(fn, forcer) {
  const r = await fn(forcer);
  res(r.msg || (r.ok ? 'Installation : AstroForge va redémarrer…' : ''), r.ok ? 'vert' : 'rouge');
  await majRafraichir();
}
$('m-installer').onclick = () => installer(api.majInstaller, false);
$('m-forcer').onclick = () => { if (confirm('Fermer AstroForge maintenant ? Le travail non enregistré sera perdu.')) installer(api.majInstaller, true); };
$('m-retour').onclick = () => { if (confirm('Revenir à la version précédente ?')) installer(api.majRetour, false); };
$('m-annuler').onclick = async () => { await api.majAnnuler(); res('Installation annulée.'); majRafraichir(); };

api.on('etat', afficherEtat);
api.on('panneau', (p) => onglet(p));
init();
