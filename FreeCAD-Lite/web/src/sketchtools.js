// Outils d'esquisse : Ajuster (T), Décaler (O), Projeter (P), congé et chanfrein de coin.
// Ils travaillent sur l'éditeur d'esquisse (ed) : points { id, x, y }, géométries line / circle / arc / point.
import { arcSweep } from './profile.js';
import { fitCircle } from './draft.js';

const TAU = Math.PI * 2;
const EPS = 1e-9;
const normA = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };

// Paramétrage d'une géométrie : point(t) et t(point), t de 0 à 1 (cercle : 0 à 1 = tour complet depuis l'angle 0).
function curve(ed, g) {
  const P = (id) => ed.pt(id);
  if (g.type === 'line') {
    const a = P(g.p1), b = P(g.p2);
    return { g, kind: 'line', a: [a.x, a.y], b: [b.x, b.y], at: (t) => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t] };
  }
  if (g.type === 'circle') {
    const c = P(g.c);
    return { g, kind: 'circle', c: [c.x, c.y], r: g.r, a0: 0, sweep: TAU, at: (t) => [c.x + g.r * Math.cos(t * TAU), c.y + g.r * Math.sin(t * TAU)] };
  }
  if (g.type === 'arc') {
    const { c, r, a0, sweep } = arcSweep(ed.sk, g);
    return { g, kind: 'arc', c: [c.x, c.y], r, a0, sweep, at: (t) => [c.x + r * Math.cos(a0 + sweep * t), c.y + r * Math.sin(a0 + sweep * t)] };
  }
  return null;
}
// Paramètre t d'un point (supposé sur la courbe), ou null hors des bornes.
function paramOf(cv, p) {
  if (cv.kind === 'line') {
    const d = [cv.b[0] - cv.a[0], cv.b[1] - cv.a[1]];
    const L2 = d[0] * d[0] + d[1] * d[1] || 1;
    return ((p[0] - cv.a[0]) * d[0] + (p[1] - cv.a[1]) * d[1]) / L2;
  }
  const a = normA(Math.atan2(p[1] - cv.c[1], p[0] - cv.c[0]) - cv.a0);
  if (cv.kind === 'circle') return a / TAU;
  return a <= cv.sweep + 1e-9 ? a / cv.sweep : (a > (TAU + cv.sweep) / 2 ? 0 : null);
}
const inRange = (cv, t) => t != null && t >= -1e-9 && t <= 1 + 1e-9;

// Intersections de deux courbes (points du plan).
function intersect(c1, c2) {
  const out = [];
  if (c1.kind === 'line' && c2.kind === 'line') {
    const d1 = [c1.b[0] - c1.a[0], c1.b[1] - c1.a[1]], d2 = [c2.b[0] - c2.a[0], c2.b[1] - c2.a[1]];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < EPS) return out;
    const t = ((c2.a[0] - c1.a[0]) * d2[1] - (c2.a[1] - c1.a[1]) * d2[0]) / den;
    out.push([c1.a[0] + d1[0] * t, c1.a[1] + d1[1] * t]);
  } else if (c1.kind === 'line' || c2.kind === 'line') {
    const L = c1.kind === 'line' ? c1 : c2, C = c1.kind === 'line' ? c2 : c1;
    const d = [L.b[0] - L.a[0], L.b[1] - L.a[1]], f = [L.a[0] - C.c[0], L.a[1] - C.c[1]];
    const A = d[0] * d[0] + d[1] * d[1], B = 2 * (f[0] * d[0] + f[1] * d[1]), Cc = f[0] * f[0] + f[1] * f[1] - C.r * C.r;
    const disc = B * B - 4 * A * Cc;
    if (disc < -EPS || A < EPS) return out;
    const s = Math.sqrt(Math.max(0, disc));
    for (const t of disc < EPS ? [-B / (2 * A)] : [(-B - s) / (2 * A), (-B + s) / (2 * A)]) out.push([L.a[0] + d[0] * t, L.a[1] + d[1] * t]);
  } else {
    const dx = c2.c[0] - c1.c[0], dy = c2.c[1] - c1.c[1], D = Math.hypot(dx, dy);
    if (D < EPS || D > c1.r + c2.r + 1e-9 || D < Math.abs(c1.r - c2.r) - 1e-9) return out;
    const a = (c1.r * c1.r - c2.r * c2.r + D * D) / (2 * D), h = Math.sqrt(Math.max(0, c1.r * c1.r - a * a));
    const m = [c1.c[0] + a * dx / D, c1.c[1] + a * dy / D];
    out.push([m[0] + h * dy / D, m[1] - h * dx / D]);
    if (h > 1e-9) out.push([m[0] - h * dy / D, m[1] + h * dx / D]);
  }
  return out.filter((p) => inRange(c1, paramOf(c1, p)) && inRange(c2, paramOf(c2, p)));
}

// Point existant à cet endroit (garde les liaisons), sinon nouveau point.
function pointAt(ed, p) {
  for (const q of ed.sk.points) if (Math.hypot(q.x - p[0], q.y - p[1]) < 1e-7) return q.id;
  return ed.addPoint(p[0], p[1]);
}
const finish = (ed) => { ed.cleanup(); ed.sel.clear(); ed.resolve(); ed.host.changed(); ed.render(); };

// Géométrie la plus proche d'un point du plan (distance en unités de l'esquisse).
function nearestGeo(ed, x, y, tol) {
  let best = null, bd = tol;
  for (const g of ed.sk.geo) {
    const cv = curve(ed, g);
    if (!cv) continue;
    let d;
    if (cv.kind === 'line') { const t = Math.max(0, Math.min(1, paramOf(cv, [x, y]))); const q = cv.at(t); d = Math.hypot(q[0] - x, q[1] - y); }
    else { const t = paramOf(cv, [x, y]); d = t == null ? Infinity : Math.abs(Math.hypot(x - cv.c[0], y - cv.c[1]) - cv.r); }
    if (d < bd) { bd = d; best = g; }
  }
  return best;
}

// Ajuster : enlève le morceau de courbe cliqué entre les deux intersections les plus proches.
export function trimAt(ed, x, y) {
  const g = nearestGeo(ed, x, y, 14 / ed.view.scale);
  if (!g) { ed.host.message('Ajuster : cliquez le morceau de ligne, d\'arc ou de cercle à enlever.', true); return false; }
  const cv = curve(ed, g);
  const tc = paramOf(cv, [x, y]) ?? 0;
  const cuts = [];
  for (const o of ed.sk.geo) {
    if (o === g) continue;
    const co = curve(ed, o);
    if (!co) continue;
    for (const p of intersect(cv, co)) {
      let t = paramOf(cv, p);
      if (t == null) continue;
      if (cv.kind === 'circle') { if (t >= 1 - 1e-9) t = 0; if (!cuts.some((c) => Math.abs(c.t - t) < 1e-9)) cuts.push({ t, p }); }
      else if (t > 1e-6 && t < 1 - 1e-6) cuts.push({ t, p });
    }
  }
  cuts.sort((a, b) => a.t - b.t);
  ed.host.checkpoint();
  const sk = ed.sk;
  const remove = () => { sk.geo = sk.geo.filter((x2) => x2 !== g); };
  if (cv.kind === 'circle') {
    if (cuts.length < 2) remove();
    else {
      let i = cuts.findIndex((c) => c.t > tc);
      if (i < 0) i = 0;
      const next = cuts[i], prev = cuts[(i - 1 + cuts.length) % cuts.length];
      // Reste : de « next » à « prev » dans le sens trigonométrique.
      Object.assign(g, { type: 'arc', s: pointAt(ed, next.p), e: pointAt(ed, prev.p) });
      delete g.r;
    }
  } else {
    const before = cuts.filter((c) => c.t < tc).pop(), after = cuts.find((c) => c.t > tc);
    if (!before && !after) remove();
    else if (cv.kind === 'line') {
      if (before && after) { const e = g.p2; g.p2 = pointAt(ed, before.p); ed.addGeo({ type: 'line', p1: pointAt(ed, after.p), p2: e, construction: g.construction }); }
      else if (before) g.p2 = pointAt(ed, before.p);
      else g.p1 = pointAt(ed, after.p);
    } else {
      if (before && after) { const e = g.e; g.e = pointAt(ed, before.p); ed.addGeo({ type: 'arc', c: g.c, s: pointAt(ed, after.p), e, construction: g.construction }); }
      else if (before) g.e = pointAt(ed, before.p);
      else g.s = pointAt(ed, after.p);
    }
  }
  finish(ed);
  return true;
}

// Décaler : copie décalée des courbes sélectionnées ; d > 0 vers l'extérieur (loin du centre de la sélection).
export function offsetSelection(ed, d) {
  const sk = ed.sk;
  const ids = ed.selected().geos.filter((id) => id >= 0);
  const geos = ids.map((id) => sk.geo.find((g) => g.id === id)).filter((g) => g && g.type !== 'point');
  if (!geos.length) { ed.host.message('Décaler : sélectionnez les lignes, arcs ou cercles à décaler.', true); return false; }
  const cvs = geos.map((g) => curve(ed, g));
  const pts = cvs.flatMap((cv) => (cv.kind === 'line' ? [cv.a, cv.b] : [cv.c]));
  const cen = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  ed.host.checkpoint();
  const made = new Map(); // `${geo}:${point}` -> nouveau point
  const lines = new Map();
  geos.forEach((g, k) => {
    const cv = cvs[k];
    if (cv.kind === 'line') {
      const dir = [cv.b[0] - cv.a[0], cv.b[1] - cv.a[1]], L = Math.hypot(...dir) || 1;
      let n = [-dir[1] / L, dir[0] / L];
      const mid = cv.at(0.5);
      if ((mid[0] + n[0] - cen[0]) ** 2 + (mid[1] + n[1] - cen[1]) ** 2 < (mid[0] - cen[0]) ** 2 + (mid[1] - cen[1]) ** 2) n = [-n[0], -n[1]];
      const p1 = ed.addPoint(cv.a[0] + n[0] * d, cv.a[1] + n[1] * d), p2 = ed.addPoint(cv.b[0] + n[0] * d, cv.b[1] + n[1] * d);
      const id = ed.addGeo({ type: 'line', p1, p2 });
      made.set(`${g.id}:${g.p1}`, p1); made.set(`${g.id}:${g.p2}`, p2);
      lines.set(g.id, { id, p1, p2 });
      ed.addCons({ type: 'parallel', g1: g.id, g2: id });
    } else {
      // Vers l'extérieur : rayon augmenté si le centre de l'arc est du côté du centre de la sélection.
      const mid = cv.at(0.5);
      const out = cv.kind === 'circle' || Math.hypot(cv.c[0] - cen[0], cv.c[1] - cen[1]) <= Math.hypot(mid[0] - cen[0], mid[1] - cen[1]);
      const r = cv.r + (out ? d : -d);
      if (r <= 1e-9) return;
      if (cv.kind === 'circle') ed.addGeo({ type: 'circle', c: g.c, r });
      else {
        const s = ed.addPoint(cv.c[0] + r * Math.cos(cv.a0), cv.c[1] + r * Math.sin(cv.a0));
        const e = ed.addPoint(cv.c[0] + r * Math.cos(cv.a0 + cv.sweep), cv.c[1] + r * Math.sin(cv.a0 + cv.sweep));
        ed.addGeo({ type: 'arc', c: g.c, s, e });
        made.set(`${g.id}:${g.s}`, s); made.set(`${g.id}:${g.e}`, e);
      }
    }
  });
  // Coins : les copies de deux éléments qui se touchaient se rejoignent.
  const byPoint = new Map();
  for (const g of geos) for (const k of ['p1', 'p2', 's', 'e']) if (g[k] !== undefined && made.has(`${g.id}:${g[k]}`)) { if (!byPoint.has(g[k])) byPoint.set(g[k], []); byPoint.get(g[k]).push(g); }
  for (const [pid, list] of byPoint) {
    if (list.length !== 2) continue;
    const [g1, g2] = list;
    const a = made.get(`${g1.id}:${pid}`), b = made.get(`${g2.id}:${pid}`);
    const A = ed.pt(a), B = ed.pt(b);
    if (g1.type === 'line' && g2.type === 'line') {
      const l1 = lines.get(g1.id), l2 = lines.get(g2.id);
      const P = (id) => ed.pt(id);
      const c1 = { kind: 'line', a: [P(l1.p1).x, P(l1.p1).y], b: [P(l1.p2).x, P(l1.p2).y] }, c2 = { kind: 'line', a: [P(l2.p1).x, P(l2.p1).y], b: [P(l2.p2).x, P(l2.p2).y] };
      const d1 = [c1.b[0] - c1.a[0], c1.b[1] - c1.a[1]], d2 = [c2.b[0] - c2.a[0], c2.b[1] - c2.a[1]];
      const den = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(den) > EPS) {
        const t = ((c2.a[0] - c1.a[0]) * d2[1] - (c2.a[1] - c1.a[1]) * d2[0]) / den;
        A.x = c1.a[0] + d1[0] * t; A.y = c1.a[1] + d1[1] * t;
      }
    } else if (Math.hypot(A.x - B.x, A.y - B.y) > 1e-6) { ed.addGeo({ type: 'line', p1: a, p2: b }); continue; }
    // Fusion du second point dans le premier.
    for (const g of sk.geo) for (const k of ['p1', 'p2', 's', 'e']) if (g[k] === b) g[k] = a;
  }
  finish(ed);
  return true;
}

// Projeter : contours du solide (fond de l'esquisse) changés en géométrie de l'esquisse (cercles reconnus).
export function projectUnderlay(ed) {
  const loops = (ed.underlay || []).filter((l) => l.length >= 2);
  if (!loops.length) { ed.host.message('Projeter : rien sous l\'esquisse (posez l\'esquisse sur une face d\'un solide).', true); return false; }
  ed.host.checkpoint();
  let n = 0;
  for (const raw of loops) {
    const loop = raw.map((p) => [p[0], p[1]]);
    const circ = fitCircle(loop, true);
    if (circ && circ.r > 1e-6) { ed.addGeo({ type: 'circle', c: pointAt(ed, circ.c), r: circ.r }); n++; continue; }
    // Suppression des sommets alignés.
    const pts = loop.filter((p, i) => {
      const a = loop[(i - 1 + loop.length) % loop.length], b = loop[(i + 1) % loop.length];
      const cr = (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0]);
      return Math.abs(cr) > 1e-6 * Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2);
    });
    const ids = pts.map((p) => pointAt(ed, p));
    for (let i = 0; i < ids.length; i++) if (ids[i] !== ids[(i + 1) % ids.length]) { ed.addGeo({ type: 'line', p1: ids[i], p2: ids[(i + 1) % ids.length] }); n++; }
  }
  finish(ed);
  ed.host.message(`${n} élément(s) projeté(s) depuis le solide.`);
  return true;
}

// Congé (arc tangent) ou chanfrein (ligne) au coin de deux lignes qui partagent le point pid.
export function cornerAt(ed, pid, size, kind = 'fillet') {
  const sk = ed.sk;
  const ls = sk.geo.filter((g) => g.type === 'line' && (g.p1 === pid || g.p2 === pid));
  if (ls.length !== 2) { ed.host.message('Sélectionnez le point de coin entre deux lignes.', true); return false; }
  const P = ed.pt(pid);
  const far = (g) => ed.pt(g.p1 === pid ? g.p2 : g.p1);
  const u = ls.map((g) => { const q = far(g); const v = [q.x - P.x, q.y - P.y]; const L = Math.hypot(...v); return { v: [v[0] / L, v[1] / L], L }; });
  const cos = u[0].v[0] * u[1].v[0] + u[0].v[1] * u[1].v[1];
  const th = Math.acos(Math.max(-1, Math.min(1, cos)));
  if (th < 1e-3 || th > Math.PI - 1e-3) { ed.host.message('Lignes alignées : pas de coin.', true); return false; }
  const t = kind === 'fillet' ? size / Math.tan(th / 2) : size;
  if (t >= Math.min(u[0].L, u[1].L) - 1e-9) { ed.host.message('Valeur trop grande pour ces lignes.', true); return false; }
  ed.host.checkpoint();
  const T = u.map((x) => ed.addPoint(P.x + x.v[0] * t, P.y + x.v[1] * t));
  ls.forEach((g, i) => { if (g.p1 === pid) g.p1 = T[i]; else g.p2 = T[i]; });
  if (kind === 'fillet') {
    const bis = [u[0].v[0] + u[1].v[0], u[0].v[1] + u[1].v[1]], bl = Math.hypot(...bis);
    const dc = size / Math.sin(th / 2);
    const c = ed.addPoint(P.x + bis[0] / bl * dc, P.y + bis[1] / bl * dc);
    // Sens trigonométrique de s vers e (arc le plus court).
    const C = ed.pt(c), A = ed.pt(T[0]), B = ed.pt(T[1]);
    const cr = (A.x - C.x) * (B.y - C.y) - (A.y - C.y) * (B.x - C.x);
    const arc = ed.addGeo(cr > 0 ? { type: 'arc', c, s: T[0], e: T[1] } : { type: 'arc', c, s: T[1], e: T[0] });
    ed.addCons({ type: 'tangent', g1: ls[0].id, g2: arc });
    ed.addCons({ type: 'tangent', g1: ls[1].id, g2: arc });
  } else ed.addGeo({ type: 'line', p1: T[0], p2: T[1] });
  finish(ed);
  return true;
}
