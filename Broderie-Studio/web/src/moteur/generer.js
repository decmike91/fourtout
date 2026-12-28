// Du projet aux points : applique le placement, choisit les points, brode chaque forme, assemble et calcule les statistiques.
import { boite, enRegions, unir, soustraire, decaler, epaissir, aireRegion, dist, longueur, simplifier, tourner, commencerPres } from './geo.js';
import { Aiguille, POINT, SAUT, COUPE, COULEUR, STOP } from './aiguille.js';
import { remplir, echos, croix } from './tatami.js';
import { largeurs, satinRegion, satinLigne, separer } from './satin.js';
import { ordreAuto } from './ordre.js';

/** Applique taille, miroir, rotation et position aux anneaux d'une forme. */
export function placer(geo, t) {
  const a = ((t.rotation || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), ex = t.ex * (t.miroir ? -1 : 1);
  return geo.map((l) => l.map(([x, y]) => { const X = (x - t.cx) * ex, Y = (y - t.cy) * t.ey; return [X * c - Y * s + t.x, X * s + Y * c + t.y]; }));
}

const cacheRegions = new Map(), empreinte = (geo) => { let n = 0, h = 0; for (const l of geo) for (const [x, y] of l) { n++; h = (h * 31 + x * 7.13 + y * 3.77) % 1e9; } return n + ':' + h.toFixed(4); };
/** Prépare une forme : géométrie en place, régions, largeur, type de point effectif. */
export function preparer(o, t, tissu) {
  const cle = JSON.stringify([o.id, empreinte(o.geo), o.genre, o.ferme, t.cx, t.cy, t.ex, t.ey, t.rotation, t.miroir, t.x, t.y, o.point, o.trait]); let p = cacheRegions.get(cle); if (p) return p;
  const geo = placer(o.geo, t), moy = Math.sqrt(Math.abs(t.ex * t.ey));
  if (o.genre === 'trait') {
    const e = Math.max(0.3, (o.trait || 0) * moy), regions = epaissir(geo.filter((l) => l.length > 1), e, { ferme: !!o.ferme, joint: 'round' }); let type = o.point;
    if (type === 'auto') type = e < 0.5 ? 'droit' : e < 1 ? 'triple' : e <= 7.5 ? 'satin' : 'tatami'; p = { geo, regions, larg: e, type };
  } else {
    const regions = enRegions(geo, o.regle).filter((r) => aireRegion(r) > 0.12).map((r) => ({ ext: simplifier(r.ext, 0.02, true), trous: r.trous.filter((q) => q.length > 2).map((q) => simplifier(q, 0.02, true)) }));
    const L = regions.map((r) => largeurs(r, null).maxi), maxi = Math.max(0, ...L); let type = o.point; if (type === 'auto') type = maxi > 7.5 ? 'tatami' : 'satin'; p = { geo, regions, larg: maxi, type };
  }
  p.boite = boite(p.regions.map((r) => r.ext)) || boite(geo); p.fin = o.genre === 'trait' ? p.larg : p.regions.length ? Math.min(...p.regions.map((r) => { const s = aireRegion(r), l = longueur(r.ext, true) + r.trous.reduce((q, u) => q + longueur(u, true), 0); return (2 * s) / l; })) * 1.05 : 0;
  if (cacheRegions.size > 3000) cacheRegions.clear(); cacheRegions.set(cle, p); return p;
}

export function reglages(o, tissu) {
  const r = o.reglages || {}, v = (k, d) => (r[k] === undefined || r[k] === null || r[k] === '' ? d : +r[k]);
  return { angle: v('angle', 45), ecartT: v('ecartT', tissu.ecartT), longueur: v('longueur', tissu.longueur), ecartS: v('ecartS', tissu.ecartS), comp: v('comp', tissu.comp), sous: r.sous || 'auto', bordure: r.bordure || 'aucune', largBordure: v('largBordure', 2.5) };
}

const cotes = (r) => [r.ext, ...r.trous];
function contour(A, regions, type, R) {
  const L = regions.flatMap(cotes); while (L.length) {
    let k = 0, m = Infinity; L.forEach((r, i) => { for (const p of r) { const d = A.pos ? dist(A.pos, p) : 0; if (d < m) { m = d; k = i; } } }); const l = commencerPres(L.splice(k, 1)[0], A.pos || [0, 0]); fil(A, [...l, l[0]], type, R);
  }
}
/** Ligne en point droit, triple ou zigzag. */
function fil(A, l, type, R) {
  A.aller(l[0], null);
  if (type === 'triple') { const e = new Aiguille({ depart: l[0] }); e.arrime = true; e.ligne(l, 2.4); let a = l[0]; for (let i = 0; i < e.v.length; i += 3) { const p = [e.v[i], e.v[i + 1]]; A.point(p); A.point(a); A.point(p); a = p; } } else A.ligne(l, 2.4);
}

/** Brode une forme préparée. */
export function broder(A, o, p, tissu) {
  const R = reglages(o, tissu), sansSous = R.sous === 'aucune', fort = R.sous === 'forte', S = { bord: !sansSous && tissu.bord, tatami: sansSous ? 0 : fort ? 2 : tissu.sousTatami, zigzag: fort || tissu.zigzag, satin: !sansSous };
  const oT = { angle: R.angle, ecart: R.ecartT, longueur: R.longueur, comp: R.comp, sous: S }, oS = { ecart: R.ecartS, comp: R.comp, sous: S, maxi: 7 };
  const type = p.type, triees = () => { const reste = [...p.regions], out = []; return { *[Symbol.iterator]() { while (reste.length) { let k = 0, m = Infinity; reste.forEach((r, i) => { let d = Infinity; if (A.pos) for (const q of r.ext) d = Math.min(d, dist(q, A.pos)); else d = i; if (d < m) { m = d; k = i; } }); yield reste.splice(k, 1)[0]; } } }; };
  if (o.genre === 'trait' && ['satin', 'zigzag', 'droit', 'triple', 'mousse'].includes(type)) {
    const lignes = p.geo.filter((l) => l.length > 1);
    while (lignes.length) {
      let k = 0, m = Infinity, inv = false; lignes.forEach((l, i) => { const d = A.pos ? dist(A.pos, l[0]) : i, e = A.pos && !o.ferme ? dist(A.pos, l[l.length - 1]) : Infinity; if (Math.min(d, e) < m) { m = Math.min(d, e); k = i; inv = e < d; } }); let l = lignes.splice(k, 1)[0]; if (inv) l = [...l].reverse();
      if (type === 'droit' || type === 'triple') fil(A, o.ferme ? [...l, l[0]] : l, type, R); else satinLigne(A, l, p.larg, type === 'zigzag' ? { ...oS, ecart: 2, finDroit: 0, sous: { satin: false } } : type === 'mousse' ? { ...oS, ecart: 0.24, sous: { satin: false } } : oS, !!o.ferme);
    }
    return;
  }
  if (type === 'droit' || type === 'triple') contour(A, p.regions, type, R);
  else if (type === 'zigzag') for (const r of p.regions) for (const l of cotes(r)) satinLigne(A, commencerPres(l, A.pos || l[0]), 2.5, { ...oS, ecart: 2, finDroit: 0, sous: { satin: false } }, true);
  else if (type === 'croix') croix(A, p.regions, { pas: 2 });
  else if (type === 'echo') for (const r of triees()) echos(A, r, { ecart: R.ecartT * 1.6, comp: R.comp });
  else if (type === 'applique') {
    for (const r of p.regions) fil(A, [...r.ext, r.ext[0]], 'droit', R); A.stop(); const s = { ...oS, sous: { satin: false } };
    for (const r of decaler(p.regions, -0.8)) for (const l of cotes(r)) satinLigne(A, l, 1.6, { ...s, ecart: 1.8, finDroit: 0, comp: 0 }, true); A.stop();
    for (const r of p.regions) for (const l of cotes(r)) satinLigne(A, l, Math.max(2.5, R.largBordure), oS, true);
  } else for (const r of triees()) {
    const L = largeurs(r); if (type === 'mousse') { if (r) satinRegion(A, r, { ...oS, ecart: 0.24, sous: { satin: false }, maxi: 12 }, L); continue; }
    if (type === 'satin') { satinRegion(A, r, oS, L); continue; }
    if (o.point === 'auto') { const { larges, fines } = separer(r, L, 4); for (const q of larges) { const m = largeurs(q); if (m.maxi < 2) satinRegion(A, q, oS, m); else remplir(A, q, oT); } for (const q of fines) satinRegion(A, q, oS); } else remplir(A, r, oT);
  }
  if (R.bordure !== 'aucune' && type !== 'applique') { if (R.bordure === 'satin') for (const r of p.regions) for (const l of cotes(r)) satinLigne(A, commencerPres(l, A.pos || l[0]), R.largBordure, oS, true); else contour(A, p.regions, R.bordure, R); }
}

/** Projet → points. Renvoie { v: Float32Array [x, y, commande…], blocs, ordre, stats, alertes }. */
export function generer(projet) {
  const { objets, place, tissu, cadre, machine, fils, options = {} } = projet, L = objets.filter((o) => o.visible !== false && o.point !== 'aucun' && o.geo.length), P = new Map();
  for (const [z, o] of L.entries()) { const p = preparer(o, place, tissu); if (p.regions.length) P.set(o.id, { ...p, o, z: o.z ?? z }); }
  // Enlève ce qui serait caché sous une autre surface pleine, en gardant un recouvrement.
  if (options.evider !== false) {
    const S = [...P.values()].sort((a, b) => a.z - b.z);
    for (const [i, a] of S.entries()) { if (a.o.genre === 'trait') continue; const dessus = S.slice(i + 1).filter((b) => b.o.genre !== 'trait' && b.type === 'tatami' && b.larg > 8 && b.boite && b.boite.x0 < a.boite.x1 && a.boite.x0 < b.boite.x1 && b.boite.y0 < a.boite.y1 && a.boite.y0 < b.boite.y1); if (dessus.length) { a.regions = soustraire(a.regions, decaler(unir(dessus.map((b) => b.regions)), -1)).filter((r) => aireRegion(r) > 1 && largeurs(r, 0.25).maxi > 0.6); } }
  }
  const actifs = [...P.values()].filter((p) => p.regions.length), casquette = cadre?.forme === 'casquette';
  let ordre = projet.ordre; if (!ordre) ordre = ordreAuto(actifs.map((p) => ({ id: p.o.id, z: p.z, couleur: p.o.fil, type: p.type, regions: p.regions, boite: p.boite })), { casquette });
  else { const s = new Set(ordre); ordre = [...ordre.filter((i) => P.has(i)), ...actifs.map((p) => p.o.id).filter((i) => !s.has(i))]; }
  ordre = ordre.filter((i) => P.get(i)?.regions.length);
  const A = new Aiguille({ depart: null, seuilCoupe: options.seuilCoupe ?? 3 }), blocs = []; let fil = null;
  A.pos = [place.x, place.y]; A.v.push(place.x, place.y, SAUT);
  for (const id of ordre) {
    const p = P.get(id); if (p.o.fil !== fil) { A.couper(); if (fil !== null) A.v.push(A.pos[0], A.pos[1], COULEUR); fil = p.o.fil; }
    if (p.type === 'mousse' && blocs.at(-1)?.type !== 'mousse') A.stop();
    const de = A.v.length / 3; try { broder(A, p.o, p, tissu); } catch (e) { blocs.push({ id, fil, erreur: e.message, de, a: A.v.length / 3, type: p.type }); continue; } blocs.push({ id, fil, de, a: A.v.length / 3, type: p.type });
  }
  A.couper(); const v = nettoyer(A.v, blocs), stats = statistiques(v, blocs, tissu, machine, options);
  return { v, blocs, ordre, stats, boite: stats.boite, infos: Object.fromEntries(actifs.map((p) => [p.o.id, { type: p.type, larg: p.larg, fin: p.fin }])) };
}

/** Limite la longueur des points et enlève les points minuscules. */
function nettoyer(v, blocs) {
  const out = [], carte = new Map(), bornes = new Set(blocs.flatMap((b) => [b.de, b.a])); let px = null, py = null;
  for (let i = 0; i < v.length; i += 3) {
    if (bornes.has(i / 3)) carte.set(i / 3, out.length / 3); const x = v[i], y = v[i + 1], c = v[i + 2];
    if (c === POINT && px !== null) { const d = Math.hypot(x - px, y - py); if (d < 0.2) continue; const n = Math.ceil(d / 11.8); for (let k = 1; k < n; k++) out.push(px + ((x - px) * k) / n, py + ((y - py) * k) / n, POINT); }
    out.push(x, y, c); if (c <= SAUT) { px = x; py = y; }
  }
  carte.set(v.length / 3, out.length / 3); for (const b of blocs) { b.de = carte.get(b.de); b.a = carte.get(b.a); } return Float32Array.from(out);
}

export function statistiques(v, blocs, tissu, machine, options = {}) {
  let points = 0, coupes = 0, stops = 0, changements = 0, fil = 0, sauts = 0, px = 0, py = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, sec = 0; const vit = Math.min(options.vitesse || tissu.vitesse, machine?.vmax || 1200);
  const parFil = {}; let b = 0; const cur = (i) => { while (b < blocs.length - 1 && i >= blocs[b].a) b++; return blocs[b]?.fil; };
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], c = v[i + 2], d = Math.hypot(x - px, y - py);
    if (c === POINT) { points++; const m = d + 0.9; fil += m; const f = (parFil[cur(i / 3)] ||= { points: 0, fil: 0 }); f.points++; f.fil += m / 1000; sec += (60 / vit) * (d > 4 ? 1 + (d - 4) * 0.09 : 1); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } else if (c === SAUT) { sauts += d; sec += d / 150; } else if (c === COUPE) coupes++; else if (c === COULEUR) changements++; else if (c === STOP) stops++;
    if (c <= SAUT) { px = x; py = y; }
  }
  sec += coupes * 5 + changements * 7 + stops * 45;
  return { points, coupes, stops, changements, fil: fil / 1000, canette: (fil / 1000) * 0.35, sauts, vitesse: vit, secondes: sec, parFil, boite: points ? { x0, y0, x1, y1, l: x1 - x0, h: y1 - y0 } : null };
}
export { tourner };
