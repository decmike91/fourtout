// État de l'application : projet, réglages gardés d'une fois sur l'autre, historique, calcul en arrière-plan.
import { MACHINES, CADRES, TISSUS, nomCouleur, ecartCouleur } from './moteur/profils.js';
import { PRIX_DEFAUT } from './moteur/prix.js';
import { boite, longueur } from './moteur/geo.js';
import { appel } from './hote.js';
import { COULEUR, STOP } from './moteur/aiguille.js';

export const R = { machine: 'mb15', tissusPerso: [], cadresPerso: [], cadresModif: {}, bobines: [], prix: { ...PRIX_DEFAUT }, options: { evider: true, seuilCoupe: 3, retour: true, retourner: false }, theme: 'sombre', entreprise: '', format: 'dst', dernierTissu: 'polo', dernierCadre: 'r120' };
export const E = { p: null, r: null, sel: new Set(), etape: 'dessin', calcul: false, chemin: null, modifie: false, avis: [], ouverts: new Set() };
let minuteur; export function garderReglages() { clearTimeout(minuteur); minuteur = setTimeout(() => appel('garderReglages', JSON.parse(JSON.stringify(R))).catch(() => {}), 400); }
export async function chargerReglages() { const v = await appel('lireReglages').catch(() => null); if (v) { Object.assign(R, v, { prix: { ...PRIX_DEFAUT, ...v.prix }, options: { ...R.options, ...v.options } }); } }

export const machines = () => MACHINES; export const machine = () => MACHINES.find((m) => m.id === R.machine) || MACHINES[1];
export const cadres = () => [...CADRES.map((c) => ({ ...c, ...R.cadresModif[c.id] })), ...R.cadresPerso];
export const tissus = () => [...TISSUS, ...R.tissusPerso];
export const cadre = () => cadres().find((c) => c.id === (E.p?.cadre || R.dernierCadre)) || cadres()[1];
export const tissu = () => { const t = tissus().find((c) => c.id === (E.p?.tissu || R.dernierTissu)) || TISSUS[0]; return E.p?.fond ? { ...t, fond: E.p.fond } : t; };
export const objet = (id) => E.p.objets.find((o) => o.id === id);
export const fil = (id) => E.p.fils.find((f) => f.id === id);
export const couleurFil = (id) => fil(id)?.hex || '#808080';

let compteur = 0; const nouvelId = (p) => p + Date.now().toString(36) + (compteur++).toString(36);
/** Crée un projet à partir des formes lues dans un fichier. */
export function nouveauProjet(nom, formes, source) {
  const p = { v: 1, nom, objets: [], fils: [], ordre: null, tissu: R.dernierTissu, cadre: R.dernierCadre, fond: null, notes: '', source, place: null, options: { ...R.options }, vitesse: null };
  remplacerFormes(p, formes); return p;
}
export function remplacerFormes(p, formes) {
  const vieux = new Map(p.fils.map((f) => [f.hex, f])); p.fils = []; p.objets = []; const parHex = new Map();
  for (const f of formes) {
    let q = parHex.get(f.couleur) || p.fils.find((x) => ecartCouleur(x.hex, f.couleur) < 3); if (!q) { q = vieux.get(f.couleur) || { id: nouvelId('f'), hex: f.couleur, nom: nomCouleur(f.couleur), ref: '', aiguille: null }; const b = R.bobines.find((x) => ecartCouleur(x.hex, f.couleur) < 6); if (b) Object.assign(q, { ref: [b.marque, b.ref].filter(Boolean).join(' '), nom: b.nom || q.nom }); p.fils.push(q); } parHex.set(f.couleur, q);
    if (f.nom && p.objets.filter((o) => o.nom === f.nom).length) f.nom = `${f.nom} ${p.objets.filter((o) => o.nom.startsWith(f.nom)).length + 1}`;
    p.objets.push({ id: nouvelId('o'), nom: f.nom || '', fil: q.id, genre: f.genre, regle: f.regle || 'evenodd', trait: f.trait || 0, ferme: !!f.ferme, geo: f.geo, point: 'auto', reglages: {}, visible: true, z: p.objets.length });
  }
  const b = boite(p.objets.flatMap((o) => o.geo)) || { x0: 0, y0: 0, x1: 1, y1: 1, l: 1, h: 1 }; p.base = { l: b.l || 1, h: b.h || 1 }; p.ordre = null; p.place = { ex: p.place?.ex || 1, ey: p.place?.ey || 1, rotation: p.place?.rotation || 0, miroir: p.place?.miroir || false, x: p.place?.x || 0, y: p.place?.y || 0, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2 };
}
export const dimensions = () => ({ l: E.p.base.l * E.p.place.ex, h: E.p.base.h * E.p.place.ey });
/** Dimensions maximales utiles dans le cadre pour ce dessin. */
export function tailleMax(p = E.p, c = cadre()) { const m = 2 * (c.marge || 0) + 1, L = (c.conseilL ? c.conseilL - 2 : c.l - m), H = (c.conseilH ? c.conseilH - 2 : c.h - m), a = ((p.place.rotation || 0) * Math.PI) / 180, w = Math.abs(p.base.l * Math.cos(a)) + Math.abs(p.base.h * Math.sin(a)), h = Math.abs(p.base.l * Math.sin(a)) + Math.abs(p.base.h * Math.cos(a)); return c.forme === 'rond' ? (c.l - m) / Math.hypot(w, h) : Math.min(L / w, H / h); }

/* ---------- Historique ---------- */
const passe = [], futur = []; const photo = () => JSON.stringify({ ...E.p, source: undefined, reg: E.p.source && { options: E.p.source.options, mode: E.p.source.mode, epaisseur: E.p.source.epaisseur }, objets: E.p.objets.map((o) => ({ ...o, geo: undefined })) }), GEO = new Map();
function restaurer(s) { const q = JSON.parse(s), src = E.p.source; q.source = src && { ...src, ...q.reg }; delete q.reg; q.objets.forEach((o) => { o.geo = GEO.get(o.id); }); E.p = q; }
export function memoriser() { if (!E.p) return; for (const o of E.p.objets) GEO.set(o.id, o.geo); const s = photo(); if (passe[passe.length - 1] !== s) passe.push(s); if (passe.length > 80) passe.shift(); futur.length = 0; }
export function annuler() { if (passe.length < 2) return false; futur.push(passe.pop()); restaurer(passe[passe.length - 1]); return true; }
export function refaire() { const s = futur.pop(); if (!s) return false; passe.push(s); restaurer(s); return true; }
export const peutAnnuler = () => passe.length > 1, peutRefaire = () => futur.length > 0;
export function viderHistorique() { passe.length = 0; futur.length = 0; GEO.clear(); memoriser(); }

/* ---------- Calcul ---------- */
const ouvrier = new Worker('worker.js'); const attente = new Map(); let num = 0;
ouvrier.onmessage = ({ data }) => { const a = attente.get(data.id); attente.delete(data.id); if (data.erreur) { appel('journal', data.erreur).catch(() => {}); a?.[1](new Error(data.erreur.split('\n')[0])); } else a?.[0](data.r); };
export const calculer = (tache, args, transfert = []) => new Promise((ok, ko) => { const id = ++num; attente.set(id, [ok, ko]); ouvrier.postMessage({ id, tache, args }, transfert); });
export const projetMoteur = () => ({ objets: E.p.objets, place: E.p.place, tissu: tissu(), cadre: cadre(), machine: machine(), ordre: E.p.ordre, options: { ...E.p.options, vitesse: E.p.vitesse } });

/** Couleurs du fichier, dans l'ordre de broderie (un arrêt compte comme une étape). */
export function etapes(r = E.r) {
  if (!r) return []; const out = []; let i = 0; for (const b of r.blocs) { const f = out[out.length - 1]; if (f && f.fil === b.fil) { f.blocs.push(b); f.points += b.a - b.de; } else out.push({ fil: b.fil, blocs: [b], points: b.a - b.de, n: ++i }); } return out;
}
export function suiteCouleurs(r = E.r) { const b = r.blocs, out = [couleurFil(b[0]?.fil)]; for (let i = 0; i < r.v.length; i += 3) if (r.v[i + 2] === COULEUR || r.v[i + 2] === STOP) out.push(couleurFil((b.find((q) => q.a > i / 3) || b[b.length - 1]).fil)); return out; }
/** Aiguille de chaque fil : choix de l'utilisateur, sinon première libre dans l'ordre. */
export function aiguilles() { const u = new Map(), pris = new Set(E.p.fils.map((f) => f.aiguille).filter(Boolean)); let n = 1; for (const e of etapes()) { if (u.has(e.fil)) continue; const f = fil(e.fil); if (f.aiguille) u.set(e.fil, f.aiguille); else { while (pris.has(n)) n++; u.set(e.fil, n); pris.add(n); } } return u; }
export { longueur };
