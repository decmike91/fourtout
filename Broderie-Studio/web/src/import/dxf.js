// Lecture DXF (ASCII) : lignes, arcs, cercles, ellipses, polylignes, splines, blocs et hachures.
import { dist, boite } from '../moteur/geo.js';
const ACI = { 1: '#e02020', 2: '#f2c400', 3: '#1f9d3a', 4: '#12a5b5', 5: '#1f45d0', 6: '#c81fa0', 7: '#15161a', 8: '#6d7278', 9: '#a9adb1', 10: '#e02020', 30: '#ee7a1a', 40: '#eda51a', 50: '#f2c400', 70: '#7fbf2a', 90: '#1f9d3a', 130: '#12a5b5', 150: '#1f7fd0', 170: '#1f45d0', 190: '#5a35b5', 200: '#7a2fb0', 210: '#c81fa0', 230: '#d63a72', 250: '#33363b', 251: '#50545a', 252: '#6d7278', 253: '#8b9095', 254: '#b5b9bc', 255: '#fbfbf8' };
const UNITES = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 8: 0.0000254, 9: 0.0254, 10: 914.4, 13: 0.001, 14: 100 };
const couleurACI = (n) => ACI[n] || ACI[Math.floor(n / 10) * 10] || '#15161a', N = 0.35;

export function lireDXF(texte) {
  if (/^AutoCAD Binary DXF/.test(texte)) throw new Error('DXF binaire : enregistrez le dessin en DXF ASCII (R12 ou 2000)');
  const l = texte.split(/\r\n|\r|\n/), P = []; for (let i = 0; i + 1 < l.length; i += 2) { const c = parseInt(l[i], 10); if (!Number.isNaN(c)) P.push([c, l[i + 1].trim()]); } if (!P.some(([c, v]) => c === 0 && v === 'SECTION')) throw new Error('ce fichier n’est pas un DXF lisible');
  let unite = 1, connue = false; const calques = {}, blocs = {}, ents = []; const avis = new Set(); let section = null, i = 0;
  const lireEnts = (fin, dans) => {
    let e = null; for (; i < P.length; i++) { const [c, v] = P[i]; if (c === 0) { if (fin.includes(v)) return; if (v === 'VERTEX' && e?.t === 'POLYLINE') { e.v.push({}); e.enV = true; continue; } if (v === 'SEQEND') { if (e) e.enV = false; continue; } e = { t: v, g: [], v: [] }; dans.push(e); } else if (e?.enV) e.v[e.v.length - 1][c] = v; else if (e) e.g.push([c, v]); }
  };
  while (i < P.length) {
    const [c, v] = P[i]; if (c === 0 && v === 'SECTION') { section = P[i + 1]?.[1]; i += 2; if (section === 'ENTITIES') lireEnts(['ENDSEC'], ents); continue; }
    if (section === 'HEADER' && c === 9 && v === '$INSUNITS') { const u = +P[i + 1]?.[1]; if (UNITES[u]) { unite = UNITES[u]; connue = true; } }
    if (section === 'TABLES' && c === 0 && v === 'LAYER') { let nom = '', cl = 7; for (i++; i < P.length && P[i][0] !== 0; i++) { if (P[i][0] === 2) nom = P[i][1]; if (P[i][0] === 62) cl = +P[i][1]; if (P[i][0] === 420) calques['#' + nom] = +P[i][1]; } calques[nom] = cl; continue; }
    if (section === 'BLOCKS' && c === 0 && v === 'BLOCK') { const b = { x: 0, y: 0, e: [] }; let nom = ''; for (i++; i < P.length && P[i][0] !== 0; i++) { if (P[i][0] === 2) nom = P[i][1]; if (P[i][0] === 10) b.x = +P[i][1]; if (P[i][0] === 20) b.y = +P[i][1]; } lireEnts(['ENDBLK', 'ENDSEC'], b.e); blocs[nom] = b; if (P[i]?.[1] === 'ENDSEC') section = null; i++; continue; }
    i++;
  }
  const out = [];
  const arc = (cx, cy, r, a, b) => { while (b <= a) b += 2 * Math.PI; const n = Math.max(6, Math.ceil(((b - a) * r * unite) / N), Math.ceil((b - a) / 0.2)), k = Math.min(n, 400); return Array.from({ length: k + 1 }, (_, i) => { const t = a + ((b - a) * i) / k; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; }); };
  const bombe = (p, q, b) => { if (!b) return [q]; const t = 4 * Math.atan(b), d = dist(p, q); if (!d) return [q]; const r = d / 2 / Math.sin(t / 2), m = Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2 - t / 2, c = [p[0] + r * Math.cos(m), p[1] + r * Math.sin(m)], a = Math.atan2(p[1] - c[1], p[0] - c[0]), n = Math.max(3, Math.ceil(Math.abs(t) / 0.15)); return Array.from({ length: n }, (_, i) => (i === n - 1 ? q : [c[0] + Math.abs(r) * Math.cos(a + (t * (i + 1)) / n), c[1] + Math.abs(r) * Math.sin(a + (t * (i + 1)) / n)])); };
  const poly = (S, ferme) => { const r = S.length ? [S[0].p] : []; for (let i = 1; i < S.length; i++) r.push(...bombe(S[i - 1].p, S[i].p, S[i - 1].b)); if (ferme && S.length > 1) { r.push(...bombe(S[S.length - 1].p, S[0].p, S[S.length - 1].b)); r.pop(); } return r; };
  const spline = (deg, K, C, W) => { const n = C.length - 1, f = (t) => { let k = deg; while (k < n && t >= K[k + 1]) k++; const d = []; for (let j = 0; j <= deg; j++) { const w = W[j + k - deg] ?? 1, c = C[j + k - deg]; d.push([c[0] * w, c[1] * w, w]); } for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) { const a = K[j + k - deg], q = K[j + 1 + k - r] - a, m = q ? (t - a) / q : 0; d[j] = d[j].map((v, z) => (1 - m) * d[j - 1][z] + m * v); } return [d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]; }; const a = K[deg], b = K[n + 1], m = Math.max(24, C.length * 8); return Array.from({ length: m + 1 }, (_, i) => f(i === m ? b - (b - a) * 1e-9 : a + ((b - a) * i) / m)); };
  const voir = (liste, M, coulBloc, niv) => {
    for (const e of liste) {
      const G = (c, d = 0) => { const x = e.g.find((q) => q[0] === c); return x ? +x[1] : d; }, T = (c) => e.g.find((q) => q[0] === c)?.[1], cal = T(8) || '0'; if (G(60) === 1 || (calques[cal] < 0)) continue;
      const vrai = e.g.find((q) => q[0] === 420), n = G(62, 256); const couleur = vrai ? '#' + (+vrai[1]).toString(16).padStart(6, '0') : n === 0 ? coulBloc : n === 256 ? (calques['#' + cal] !== undefined ? '#' + calques['#' + cal].toString(16).padStart(6, '0') : cal === '0' && coulBloc ? coulBloc : couleurACI(Math.abs(calques[cal] ?? 7))) : couleurACI(n);
      const mettre = (pts, ferme, plein) => { if (pts.length > 1) out.push({ pts: pts.map(([x, y]) => [(M[0] * x + M[2] * y + M[4]) * unite, -(M[1] * x + M[3] * y + M[5]) * unite]), ferme, couleur, calque: cal, plein }); }, sg = G(230, 1) < 0 ? -1 : 1, ocs = (l) => (sg < 0 ? l.map(([x, y]) => [-x, y]) : l);
      switch (e.t) {
        case 'LINE': mettre([[G(10), G(20)], [G(11), G(21)]]); break;
        case 'CIRCLE': mettre(ocs(arc(G(10), G(20), G(40), 0, 2 * Math.PI).slice(0, -1)), true); break;
        case 'ARC': mettre(ocs(arc(G(10), G(20), G(40), (G(50) * Math.PI) / 180, (G(51) * Math.PI) / 180))); break;
        case 'ELLIPSE': { const r = Math.hypot(G(11), G(21)), a = Math.atan2(G(21), G(11)), k = G(40, 1), t0 = G(41, 0), t1 = G(42, 2 * Math.PI), full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-4, p = arc(0, 0, 1, t0, t1).map(([x, y]) => [G(10) + x * r * Math.cos(a) - y * r * k * Math.sin(a), G(20) + x * r * Math.sin(a) + y * r * k * Math.cos(a)]); mettre(full ? p.slice(0, -1) : p, full); break; }
        case 'LWPOLYLINE': { const S = []; for (const [c, v] of e.g) { if (c === 10) S.push({ p: [+v, 0], b: 0 }); else if (c === 20 && S.length) S[S.length - 1].p[1] = +v; else if (c === 42 && S.length) S[S.length - 1].b = +v; } const f = !!(G(70) & 1); mettre(ocs(poly(S, f)), f); break; }
        case 'POLYLINE': { if (G(70) & 80) { avis.add('Les maillages 3D du DXF sont ignorés.'); break; } const S = e.v.filter((v) => !(+v[70] & 16)).map((v) => ({ p: [+v[10] || 0, +v[20] || 0], b: +v[42] || 0 })), f = !!(G(70) & 1); mettre(ocs(poly(S, f)), f); break; }
        case 'SPLINE': { const K = [], C = [], W = [], F = []; for (const [c, v] of e.g) { if (c === 40) K.push(+v); else if (c === 41) W.push(+v); else if (c === 10) C.push([+v, 0]); else if (c === 20 && C.length) C[C.length - 1][1] = +v; else if (c === 11) F.push([+v, 0]); else if (c === 21 && F.length) F[F.length - 1][1] = +v; } const d = G(71, 3), f = !!(G(70) & 1); let p = C.length > d && K.length >= C.length + d + 1 ? spline(d, K, C, W) : F.length ? F : C; if (dist(p[0], p[p.length - 1]) * unite < 0.01 && p.length > 3) { p = p.slice(0, -1); mettre(p, true); } else mettre(p, f); break; }
        case 'SOLID': case 'TRACE': mettre(ocs([[G(10), G(20)], [G(11), G(21)], [G(13), G(23)], [G(12), G(22)]]), true, true); break;
        case 'HATCH': { const g = e.g; let k = g.findIndex((q) => q[0] === 91); if (k < 0) break; let nb = +g[k][1]; k++; const anneaux = []; while (nb-- > 0) { while (k < g.length && g[k][0] !== 92) k++; if (k >= g.length) break; const ty = +g[k++][1]; if (ty & 2) { let b = 0, n = 0; while (k < g.length && g[k][0] !== 10) { if (g[k][0] === 72) b = +g[k][1]; if (g[k][0] === 93) n = +g[k][1]; k++; } const S = []; while (S.length < n && k < g.length) { const p = [+g[k][1], +g[k + 1][1]]; k += 2; let q = 0; if (b && g[k]?.[0] === 42) q = +g[k++][1]; S.push({ p, b: q }); } anneaux.push(poly(S, true)); } else { while (g[k]?.[0] !== 93) k++; let n = +g[k++][1]; const pts = []; while (n-- > 0 && g[k]) { const tt = +g[k++][1], pr = (c) => { while (k < g.length && g[k][0] !== c) k++; return +g[k++]?.[1]; }; if (tt === 1) { pts.push([pr(10), pr(20)]); pts.push([pr(11), pr(21)]); } else if (tt === 2) { const c = [pr(10), pr(20)], r = pr(40), a = (pr(50) * Math.PI) / 180, b = (pr(51) * Math.PI) / 180, ccw = pr(73); let p = arc(c[0], c[1], r, a, b); if (!ccw) p = p.map(([x, y]) => [x, 2 * c[1] - y]); pts.push(...p); } else { avis.add('Une hachure à bord courbe complexe a été ignorée.'); break; } } if (pts.length > 2) anneaux.push(pts); } } if (anneaux.length) out.push({ anneaux: anneaux.map((r) => ocs(r).map(([x, y]) => [(M[0] * x + M[2] * y + M[4]) * unite, -(M[1] * x + M[3] * y + M[5]) * unite])), couleur, calque: cal, plein: true }); break; }
        case 'INSERT': { const b = blocs[T(2)]; if (!b || niv > 8) break; const a = (G(50) * Math.PI) / 180, sx = G(41, 1), sy = G(42, 1), c = Math.cos(a), s = Math.sin(a), nc = Math.max(1, G(70, 1)), nr = Math.max(1, G(71, 1)); for (let u = 0; u < Math.min(nc, 50); u++) for (let w = 0; w < Math.min(nr, 50); w++) { const ox = G(10) + u * G(44) * c - w * G(45) * s, oy = G(20) + u * G(44) * s + w * G(45) * c, Q = [c * sx, s * sx, -s * sy, c * sy, ox - c * sx * b.x + s * sy * b.y, oy - s * sx * b.x - c * sy * b.y]; voir(b.e, [M[0] * Q[0] + M[2] * Q[1], M[1] * Q[0] + M[3] * Q[1], M[0] * Q[2] + M[2] * Q[3], M[1] * Q[2] + M[3] * Q[3], M[0] * Q[4] + M[2] * Q[5] + M[4], M[1] * Q[4] + M[3] * Q[5] + M[5]], couleur, niv + 1); } break; }
        case 'TEXT': case 'MTEXT': case 'ATTRIB': avis.add('Les textes du DXF sont ignorés : dans votre logiciel de dessin, convertissez-les en contours.'); break;
        default: if (!['POINT', 'VIEWPORT', 'DIMENSION', 'ATTDEF', 'LEADER', 'XLINE', 'RAY'].includes(e.t)) avis.add(`Élément ${e.t} non pris en charge, ignoré.`);
      }
    }
  };
  voir(ents, [1, 0, 0, 1, 0, 0], null, 0); if (!connue && out.length) avis.add('Unité du DXF non précisée : le dessin est lu en millimètres.'); return { traits: chainer(out), avis: [...avis] };
}

/** Relie bout à bout les segments isolés de même couleur et de même calque. */
export function chainer(L, tol = 0.05) {
  const finis = L.filter((e) => e.plein || e.ferme), ouverts = L.filter((e) => !e.plein && !e.ferme), groupes = new Map(); for (const e of ouverts) { const k = e.calque + '|' + e.couleur; groupes.has(k) ? groupes.get(k).push(e) : groupes.set(k, [e]); }
  for (const g of groupes.values()) {
    const grille = new Map(), c = (p) => Math.round(p[0] / tol) + ',' + Math.round(p[1] / tol), mettre = (p, e) => { const k = c(p); grille.has(k) ? grille.get(k).add(e) : grille.set(k, new Set([e])); }, pris = new Set(); for (const e of g) { mettre(e.pts[0], e); mettre(e.pts[e.pts.length - 1], e); }
    const pres = (p, sauf) => { const [x, y] = c(p).split(',').map(Number); let r = null; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const e of grille.get(x + i + ',' + (y + j)) || []) if (!pris.has(e) && e !== sauf && (dist(e.pts[0], p) <= tol || dist(e.pts[e.pts.length - 1], p) <= tol)) r = r || e; return r; };
    for (const e of g) { if (pris.has(e)) continue; pris.add(e); let pts = [...e.pts]; for (let s = 0; s < 2; s++) { for (;;) { const f = pts[pts.length - 1], n = pres(f); if (!n) break; pris.add(n); const q = dist(n.pts[0], f) <= tol ? n.pts : [...n.pts].reverse(); pts.push(...q.slice(1)); } pts.reverse(); } const ferme = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) <= tol; if (ferme) pts.pop(); finis.push({ ...e, pts, ferme }); }
  }
  return finis;
}

/** Traits DXF → formes. mode : 'surfaces' (contours fermés remplis) ou 'traits'. */
export function formesDXF({ traits }, mode = 'surfaces', epaisseur = 1) {
  const formes = [], fermes = new Map(); for (const t of traits) { if (t.plein) formes.push({ couleur: t.couleur, nom: t.calque, genre: 'surface', geo: t.anneaux || [t.pts] }); else if (t.ferme && mode === 'surfaces') { const k = t.calque + '|' + t.couleur; fermes.has(k) ? fermes.get(k).geo.push(t.pts) : fermes.set(k, { couleur: t.couleur, nom: t.calque, genre: 'surface', geo: [t.pts] }); } else formes.push({ couleur: t.couleur, nom: t.calque, genre: 'trait', trait: epaisseur, ferme: !!t.ferme, geo: [t.pts] }); }
  const etendue = (f) => { const b = boite(f.geo); return b.l * b.h; }; return [...[...fermes.values(), ...formes.filter((f) => f.genre === 'surface')].sort((a, b) => etendue(b) - etendue(a)), ...formes.filter((f) => f.genre === 'trait')];
}
