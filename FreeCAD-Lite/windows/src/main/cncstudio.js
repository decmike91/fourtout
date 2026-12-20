'use strict';
/*
 * Liaison avec CNC Studio (même PC) : lecture des machines, outils et matériaux de CNC Studio dans son dossier de données
 *    (CNC_Studio_donnees : machines.json, outils.json, materiaux.json, profils.json, config.json).
 * Aucun fichier de CNC Studio n'est jamais modifié.
 */
const fs = require('fs');
const path = require('path');

const FICHIERS = ['machines', 'outils', 'materiaux', 'profils', 'config'];
const MAX = 5 * 1048576;

function estDossierCnc(d) {
  try {
    if (!d || !fs.statSync(d).isDirectory()) return false;
    if (fs.existsSync(path.join(d, 'machines.json')) || fs.existsSync(path.join(d, 'outils.json'))) return true;
    const c = path.join(d, 'config.json');
    if (fs.existsSync(c)) { const j = JSON.parse(fs.readFileSync(c, 'utf8')); return 'supPort' in j || 'nomPoste' in j; }
  } catch (e) { /* illisible */ }
  return false;
}

// Dossier choisi par l'utilisateur : le dossier de CNC Studio, son dossier de données ou le dossier parent.
function normaliser(d) {
  if (!d) return null;
  for (const c of [d, path.join(d, 'CNC_Studio_donnees'), path.join(d, 'CNC_Studio', 'CNC_Studio_donnees')]) if (estDossierCnc(c)) return c;
  return null;
}

// Emplacements habituels : à côté de FreeCAD Lite (C:\Outils\CNC_Studio…), C:\Outils, profil utilisateur.
function candidats({ configure, dossierProgramme, appData, extra = [] } = {}) {
  const out = [];
  if (configure) out.push(configure);
  const bases = new Set();
  if (dossierProgramme) { bases.add(path.dirname(dossierProgramme)); bases.add(path.dirname(path.dirname(dossierProgramme))); }
  for (const b of ['C:\\Outils', 'D:\\Outils', 'C:\\CNC']) bases.add(b);
  for (const b of bases) {
    out.push(path.join(b, 'CNC_Studio', 'CNC_Studio_donnees'), path.join(b, 'CNC_Studio_donnees'));
    try { for (const n of fs.readdirSync(b)) if (/cnc/i.test(n)) out.push(path.join(b, n, 'CNC_Studio_donnees'), path.join(b, n, 'CNC_Studio', 'CNC_Studio_donnees')); } catch (e) { /* absent */ }
  }
  if (appData) out.push(path.join(appData, 'CNC Studio', 'donnees'), path.join(appData, 'cnc-studio', 'donnees'));
  out.push(...extra);
  return [...new Set(out)];
}

function trouverDossier(opts) {
  for (const c of candidats(opts)) { const n = normaliser(c); if (n) return n; }
  return null;
}

function lireJson(f) {
  try { const st = fs.statSync(f); if (st.size > MAX) return null; return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
}

// Données de CNC Studio. Le code PIN n'est jamais renvoyé : seulement le port et l'état de la réception.
function lireDonnees(dossier) {
  const d = normaliser(dossier);
  if (!d) throw new Error('dossier de données de CNC Studio introuvable');
  const r = { dossier: d };
  for (const k of FICHIERS) r[k] = lireJson(path.join(d, k + '.json'));
  const cfg = r.config || {};
  r.config = { port: +cfg.supPort || 8686, reception: cfg.recepActif !== false, supervision: !!cfg.supActif, nomPoste: cfg.nomPoste || '' };
  // CNC Studio 2.1.1 note son chemin dans config.json (utile quand ses données sont dans le profil Windows)
  const noté = typeof cfg.programme === 'string' && /^cnc_studio\.exe$/i.test(path.basename(cfg.programme)) ? cfg.programme : null;
  const exe = [noté, path.join(path.dirname(d), 'CNC_Studio.exe')].filter(Boolean).find((f) => fs.existsSync(f));
  r.programme = exe || null;
  return r;
}

module.exports = { candidats, trouverDossier, normaliser, estDossierCnc, lireDonnees };
