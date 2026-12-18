// Atelier Dessin (dessin industriel 2D, à la manière d'AutoCAD et de l'atelier Draft de FreeCAD).
// Géométrie pure (sans interface) : entités, accrochages, intersections, modifications, cotes, hachures, DXF, SVG.

const EPS = 1e-9;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ---------- Calques (conventions du dessin industriel) ----------
export const DEFAULT_LAYERS = () => [
  { name: '0', color: '#ffffff', lt: 'continuous', lw: 0.25, visible: true, locked: false },
  { name: 'Contours', color: '#ffffff', lt: 'continuous', lw: 0.5, visible: true, locked: false },
  { name: 'Cachés', color: '#ffd23c', lt: 'dashed', lw: 0.25, visible: true, locked: false },
  { name: 'Axes', color: '#ff5a5a', lt: 'center', lw: 0.18, visible: true, locked: false },
  { name: 'Cotes', color: '#4ade80', lt: 'continuous', lw: 0.18, visible: true, locked: false },
  { name: 'Textes', color: '#5fd3f3', lt: 'continuous', lw: 0.25, visible: true, locked: false },
  { name: 'Hachures', color: '#9ca3af', lt: 'continuous', lw: 0.18, visible: true, locked: false },
  { name: 'Cartouche', color: '#c8ccd2', lt: 'continuous', lw: 0.35, visible: true, locked: false },
];

export const LINETYPES = { continuous: 'Continu', dashed: 'Interrompu (caché)', center: 'Mixte (axe)', dotted: 'Pointillé' };
// Motifs en mm (tiret positif, espace négatif), comme les types de ligne d'AutoCAD.
export const LT_PATTERN = { continuous: null, dashed: [3, -1.5], center: [8, -1.5, 1, -1.5], dotted: [0.3, -1.2] };

export function newDrawingData() {
  return { layers: DEFAULT_LAYERS(), current: 'Contours', entities: [], nextId: 1, textHeight: 3.5, dim: { arrow: 2.5, text: 3, gap: 1, ext: 1.5, decimals: 2 } };
}

// ---------- Outils vectoriels ----------
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const len = (a) => Math.hypot(a[0], a[1]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const angOf = (v) => Math.atan2(v[1], v[0]);
export const polar = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
const normAng = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };
// L'angle a est-il sur l'arc CCW de a0 à a1 ?
export function onArc(a, a0, a1) { const sw = normAng(a1 - a0) || TAU; return normAng(a - a0) <= sw + 1e-9; }
const clone = (o) => JSON.parse(JSON.stringify(o));

export function fmtNum(v, d = 2) {
  const r = Math.round(v * 10 ** d) / 10 ** d;
  return (Object.is(r, -0) ? 0 : r).toLocaleString('fr-FR', { maximumFractionDigits: d, useGrouping: false });
}

// Arc d'un segment de polyligne à renflement (bulge = tan(angle/4), positif = sens trigonométrique).
export function bulgeArc(p1, p2, b) {
  const c = dist(p1, p2);
  const theta = 4 * Math.atan(Math.abs(b));
  const r = c / (2 * Math.sin(theta / 2));
  const d = norm(sub(p2, p1));
  const n = [-d[1], d[0]];
  // Centre à gauche de la corde pour un arc trigonométrique de moins d'un demi-tour (et inversement).
  const center = add(lerp(p1, p2, 0.5), mul(n, (c * (1 - b * b)) / (4 * b)));
  const a0 = angOf(sub(p1, center)), a1 = angOf(sub(p2, center));
  return b > 0 ? { c: center, r, a0, a1 } : { c: center, r, a0: a1, a1: a0, rev: true };
}

// ---------- Primitives : chaque entité se décompose en segments (L) et arcs (A, CCW, radians) ----------
export function prims(e) {
  switch (e.type) {
    case 'line': return [{ t: 'L', a: e.a, b: e.b }];
    case 'circle': return [{ t: 'A', c: e.c, r: e.r, a0: 0, a1: TAU, full: true }];
    case 'arc': return [{ t: 'A', c: e.c, r: e.r, a0: e.a0 * DEG, a1: e.a1 * DEG }];
    case 'poly': {
      const out = [];
      const n = e.pts.length;
      for (let i = 0; i < (e.closed ? n : n - 1); i++) {
        const p = e.pts[i], q = e.pts[(i + 1) % n];
        const b = p[2] || 0;
        if (Math.abs(b) > 1e-9) { const A = bulgeArc(p, q, b); out.push({ t: 'A', c: A.c, r: A.r, a0: A.a0, a1: A.a1, seg: i }); }
        else out.push({ t: 'L', a: [p[0], p[1]], b: [q[0], q[1]], seg: i });
      }
      return out;
    }
    default: return [];
  }
}

export function arcPts(c, r, a0, a1, step = 4 * DEG) {
  const sw = normAng(a1 - a0) || TAU;
  const n = Math.max(2, Math.ceil(sw / step));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(polar(c, r, a0 + (sw * i) / n));
  return pts;
}

// Polylignes d'affichage d'une entité de géométrie.
export function tessellate(e) {
  if (e.type === 'line') return [[e.a, e.b]];
  if (e.type === 'circle') return [arcPts(e.c, e.r, 0, TAU)];
  if (e.type === 'arc') return [arcPts(e.c, e.r, e.a0 * DEG, e.a1 * DEG)];
  if (e.type === 'poly') {
    const pts = [];
    for (const p of prims(e)) {
      const seg = p.t === 'L' ? [p.a, p.b] : arcPts(p.c, p.r, p.a0, p.a1);
      const rev = p.t === 'A' && dist(seg[0], [e.pts[p.seg][0], e.pts[p.seg][1]]) > 1e-6;
      const s2 = rev ? seg.slice().reverse() : seg;
      if (pts.length) s2.shift();
      pts.push(...s2);
    }
    return [pts];
  }
  if (e.type === 'point') return [];
  return [];
}

export function bbox(ents) {
  const mn = [Infinity, Infinity], mx = [-Infinity, -Infinity];
  const addP = (p) => { mn[0] = Math.min(mn[0], p[0]); mn[1] = Math.min(mn[1], p[1]); mx[0] = Math.max(mx[0], p[0]); mx[1] = Math.max(mx[1], p[1]); };
  for (const e of ents) {
    for (const pl of tessellate(e)) pl.forEach(addP);
    if (e.type === 'point' || e.type === 'text') addP(e.p);
    if (e.type === 'text') addP(add(e.p, [e.h * 0.6 * (e.text || '').length, e.h]));
    if (e.type === 'dim') for (const l of dimGeometry(e).lines) { addP(l[0]); addP(l[1]); }
    if (e.type === 'hatch') for (const l of e.loops) l.forEach(addP);
  }
  return mn[0] === Infinity ? null : { min: mn, max: mx };
}

// ---------- Distance pour la sélection ----------
export function segDist(p, a, b) {
  const ab = sub(b, a), l2 = dot(ab, ab);
  const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return dist(p, add(a, mul(ab, t)));
}
function primDist(p, q) {
  if (q.t === 'L') return segDist(p, q.a, q.b);
  const a = angOf(sub(p, q.c));
  if (q.full || onArc(a, q.a0, q.a1)) return Math.abs(dist(p, q.c) - q.r);
  return Math.min(dist(p, polar(q.c, q.r, q.a0)), dist(p, polar(q.c, q.r, q.a1)));
}
export function entityDist(e, p) {
  if (e.type === 'point') return dist(p, e.p);
  if (e.type === 'text') { const w = e.h * 0.6 * (e.text || '').length; const lp = rotPt(sub(p, e.p), -(e.rot || 0) * DEG); return (lp[0] >= -e.h * 0.2 && lp[0] <= w && lp[1] >= -e.h * 0.2 && lp[1] <= e.h * 1.2) ? 0 : Math.min(dist(p, e.p), dist(p, add(e.p, rotPt([w, 0], (e.rot || 0) * DEG)))); }
  if (e.type === 'dim') { let m = Infinity; const g = dimGeometry(e); for (const l of g.lines) m = Math.min(m, segDist(p, l[0], l[1])); m = Math.min(m, dist(p, g.textPos)); return m; }
  if (e.type === 'hatch') return pointInLoops(p, e.loops) ? 0 : Infinity;
  let m = Infinity;
  for (const q of prims(e)) m = Math.min(m, primDist(p, q));
  return m;
}
const rotPt = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];

export function pointInLoops(p, loops) {
  let inside = false;
  for (const l of loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [xi, yi] = l[i], [xj, yj] = l[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- Intersections ----------
export function intersectPrims(p, q) {
  if (p.t === 'L' && q.t === 'L') {
    const r = sub(p.b, p.a), s = sub(q.b, q.a), d = cross(r, s);
    if (Math.abs(d) < EPS) return [];
    const t = cross(sub(q.a, p.a), s) / d, u = cross(sub(q.a, p.a), r) / d;
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return [];
    return [add(p.a, mul(r, t))];
  }
  if (p.t === 'A' && q.t === 'L') return intersectPrims(q, p);
  if (p.t === 'L' && q.t === 'A') {
    const d = sub(p.b, p.a), f = sub(p.a, q.c);
    const A = dot(d, d), B = 2 * dot(f, d), C = dot(f, f) - q.r * q.r;
    const disc = B * B - 4 * A * C;
    if (disc < 0 || A < EPS) return [];
    const sq = Math.sqrt(disc), out = [];
    for (const t of disc < 1e-12 ? [-B / (2 * A)] : [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) {
      if (t < -1e-9 || t > 1 + 1e-9) continue;
      const pt = add(p.a, mul(d, t));
      if (q.full || onArc(angOf(sub(pt, q.c)), q.a0, q.a1)) out.push(pt);
    }
    return out;
  }
  // arc / arc
  const d = dist(p.c, q.c);
  if (d < EPS || d > p.r + q.r + 1e-9 || d < Math.abs(p.r - q.r) - 1e-9) return [];
  const a = (p.r * p.r - q.r * q.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, p.r * p.r - a * a));
  const m = add(p.c, mul(sub(q.c, p.c), a / d));
  const n = mul([-(q.c[1] - p.c[1]) / d, (q.c[0] - p.c[0]) / d], h);
  const pts = h < 1e-9 ? [m] : [add(m, n), sub(m, n)];
  return pts.filter((pt) => (p.full || onArc(angOf(sub(pt, p.c)), p.a0, p.a1)) && (q.full || onArc(angOf(sub(pt, q.c)), q.a0, q.a1)));
}

export function intersectEntities(e1, e2) {
  const out = [];
  for (const p of prims(e1)) for (const q of prims(e2)) out.push(...intersectPrims(p, q));
  return out;
}

// ---------- Points d'accrochage ----------
export function snapPoints(e) {
  const out = [];
  if (e.type === 'point') out.push({ p: e.p, kind: 'node' });
  if (e.type === 'text') out.push({ p: e.p, kind: 'insert' });
  for (const q of prims(e)) {
    if (q.t === 'L') { out.push({ p: q.a, kind: 'end' }, { p: q.b, kind: 'end' }, { p: lerp(q.a, q.b, 0.5), kind: 'mid' }); }
    else {
      out.push({ p: q.c, kind: 'center' });
      for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2; if (q.full || onArc(a, q.a0, q.a1)) out.push({ p: polar(q.c, q.r, a), kind: 'quad' }); }
      if (!q.full) { out.push({ p: polar(q.c, q.r, q.a0), kind: 'end' }, { p: polar(q.c, q.r, q.a1), kind: 'end' }, { p: polar(q.c, q.r, q.a0 + normAng(q.a1 - q.a0) / 2), kind: 'mid' }); }
    }
  }
  return out;
}

// Pied de la perpendiculaire depuis « from » sur l'entité (la plus proche de p).
export function perpendicularFoot(e, from, p) {
  let best = null, bd = Infinity;
  for (const q of prims(e)) {
    let f;
    if (q.t === 'L') { const ab = sub(q.b, q.a), l2 = dot(ab, ab); if (!l2) continue; const t = dot(sub(from, q.a), ab) / l2; if (t < 0 || t > 1) continue; f = add(q.a, mul(ab, t)); }
    else { const v = sub(from, q.c); if (len(v) < EPS) continue; f = add(q.c, mul(norm(v), q.r)); if (!q.full && !onArc(angOf(v), q.a0, q.a1)) continue; }
    const d = dist(f, p);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

export function nearestOn(e, p) {
  let best = null, bd = Infinity;
  for (const q of prims(e)) {
    let f;
    if (q.t === 'L') { const ab = sub(q.b, q.a), l2 = dot(ab, ab); const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, q.a), ab) / l2)) : 0; f = add(q.a, mul(ab, t)); }
    else { const v = sub(p, q.c); const a = angOf(v); if (!q.full && !onArc(a, q.a0, q.a1)) continue; f = polar(q.c, q.r, a); }
    const d = dist(f, p);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

// ---------- Transformations ----------
export function transformEntity(e, fp, { rotate = 0, scale = 1, mirror = false } = {}) {
  const o = clone(e);
  const P = (pt) => { const q = fp(pt); return pt.length > 2 ? [q[0], q[1], mirror ? -pt[2] : pt[2]] : q; };
  const A = (a) => { let r = a + rotate / DEG; return r; };
  switch (o.type) {
    case 'line': o.a = P(o.a); o.b = P(o.b); break;
    case 'circle': o.c = P(o.c); o.r *= Math.abs(scale); break;
    case 'arc': {
      if (mirror) { const s = fp(polar(e.c, e.r, e.a1 * DEG)), t = fp(polar(e.c, e.r, e.a0 * DEG)); o.c = P(o.c); o.a0 = angOf(sub(s, o.c)) / DEG; o.a1 = angOf(sub(t, o.c)) / DEG; }
      else { o.c = P(o.c); o.a0 = A(o.a0); o.a1 = A(o.a1); }
      o.r *= Math.abs(scale);
      break;
    }
    case 'poly': o.pts = o.pts.map(P); break;
    case 'point': o.p = P(o.p); break;
    case 'text': o.p = P(o.p); o.h *= Math.abs(scale); o.rot = (o.rot || 0) + rotate / DEG; if (mirror) o.rot = -(o.rot || 0); break;
    case 'dim': for (const k of ['a', 'b', 'o', 'c']) if (o[k]) o[k] = P(o[k]); if (o.r) o.r *= Math.abs(scale); break;
    case 'hatch': o.loops = o.loops.map((l) => l.map(P)); o.spacing *= Math.abs(scale); o.angle = (o.angle || 0) + rotate / DEG; break;
    default: break;
  }
  return o;
}
export const moveFn = (d) => (p) => [p[0] + d[0], p[1] + d[1]];
export const rotateFn = (c, a) => (p) => add(c, rotPt(sub(p, c), a));
export const scaleFn = (c, k) => (p) => add(c, mul(sub(p, c), k));
export function mirrorFn(a, b) {
  const d = norm(sub(b, a));
  return (p) => { const v = sub(p, a); const proj = mul(d, dot(v, d)); return add(a, sub(mul(proj, 2), v)); };
}

// ---------- Décaler (offset) ----------
export function offsetEntity(e, d, side) {
  if (e.type === 'line') {
    const n = norm([-(e.b[1] - e.a[1]), e.b[0] - e.a[0]]);
    const s = Math.sign(dot(sub(side, e.a), n)) || 1;
    const v = mul(n, d * s);
    return { ...clone(e), a: add(e.a, v), b: add(e.b, v) };
  }
  if (e.type === 'circle' || e.type === 'arc') {
    const out = dist(side, e.c) > e.r;
    const r = e.r + (out ? d : -d);
    if (r <= EPS) return null;
    return { ...clone(e), r };
  }
  if (e.type === 'poly' && !e.pts.some((p) => Math.abs(p[2] || 0) > 1e-9)) {
    // Polyligne droite : décalage de chaque segment puis raccord en onglet.
    const P = e.pts.map((p) => [p[0], p[1]]);
    const n = P.length;
    const segs = [];
    for (let i = 0; i < (e.closed ? n : n - 1); i++) segs.push([P[i], P[(i + 1) % n]]);
    // Côté : signe par rapport au segment le plus proche du point indiqué.
    let bi = 0, bd = Infinity;
    segs.forEach(([a, b], i) => { const dd = segDist(side, a, b); if (dd < bd) { bd = dd; bi = i; } });
    const nn = (a, b) => norm([-(b[1] - a[1]), b[0] - a[0]]);
    const s = Math.sign(dot(sub(side, segs[bi][0]), nn(...segs[bi]))) || 1;
    const off = segs.map(([a, b]) => { const v = mul(nn(a, b), d * s); return [add(a, v), add(b, v)]; });
    const lineX = (l1, l2) => { const r = sub(l1[1], l1[0]), q = sub(l2[1], l2[0]), dd = cross(r, q); if (Math.abs(dd) < EPS) return l1[1]; const t = cross(sub(l2[0], l1[0]), q) / dd; return add(l1[0], mul(r, t)); };
    const pts = [];
    if (e.closed) for (let i = 0; i < off.length; i++) pts.push(lineX(off[(i - 1 + off.length) % off.length], off[i]));
    else { pts.push(off[0][0]); for (let i = 1; i < off.length; i++) pts.push(lineX(off[i - 1], off[i])); pts.push(off[off.length - 1][1]); }
    return { ...clone(e), pts };
  }
  return null;
}

// ---------- Décomposer / joindre ----------
export function explode(e) {
  if (e.type !== 'poly') return [e];
  return prims(e).map((q) => (q.t === 'L'
    ? { type: 'line', a: q.a, b: q.b, layer: e.layer, color: e.color, lt: e.lt }
    : { type: 'arc', c: q.c, r: q.r, a0: q.a0 / DEG, a1: q.a1 / DEG, layer: e.layer, color: e.color, lt: e.lt }));
}

// Réunit lignes et polylignes droites bout à bout en polylignes.
export function joinEntities(ents, tol = 1e-6) {
  const segs = [];
  const rest = [];
  for (const e of ents) {
    if (e.type === 'line') segs.push([e.a, e.b]);
    else if (e.type === 'poly' && !e.pts.some((p) => Math.abs(p[2] || 0) > 1e-9) && !e.closed) { for (let i = 0; i + 1 < e.pts.length; i++) segs.push([e.pts[i].slice(0, 2), e.pts[i + 1].slice(0, 2)]); }
    else rest.push(e);
  }
  const used = new Array(segs.length).fill(false);
  const chains = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const ch = [segs[i][0], segs[i][1]];
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue;
        const [a, b] = segs[j];
        const head = ch[0], tail = ch[ch.length - 1];
        if (dist(tail, a) < tol) ch.push(b); else if (dist(tail, b) < tol) ch.push(a);
        else if (dist(head, b) < tol) ch.unshift(a); else if (dist(head, a) < tol) ch.unshift(b);
        else continue;
        used[j] = true; grew = true;
      }
    }
    const closed = ch.length > 3 && dist(ch[0], ch[ch.length - 1]) < tol;
    if (closed) ch.pop();
    chains.push({ type: 'poly', pts: ch.map((p) => [p[0], p[1]]), closed });
  }
  return { chains, rest };
}

// ---------- Ajuster (trim) et prolonger (extend) ----------
// Coupe l'entité e aux intersections avec les autres, en retirant la partie qui contient p.
export function trimEntity(e, others, p) {
  if (e.type === 'poly') return null; // à décomposer d'abord
  const xs = [];
  for (const o of others) if (o !== e) xs.push(...intersectEntities(e, o));
  if (e.type === 'line') {
    const ab = sub(e.b, e.a), l2 = dot(ab, ab);
    const ts = [...new Set(xs.map((x) => dot(sub(x, e.a), ab) / l2).filter((t) => t > 1e-9 && t < 1 - 1e-9).map((t) => +t.toFixed(12)))].sort((a, b) => a - b);
    const tp = dot(sub(p, e.a), ab) / l2;
    const lo = ts.filter((t) => t < tp).pop(), hi = ts.find((t) => t > tp);
    if (lo === undefined && hi === undefined) return [];
    const out = [];
    if (lo !== undefined) out.push({ ...clone(e), b: add(e.a, mul(ab, lo)) });
    if (hi !== undefined) out.push({ ...clone(e), a: add(e.a, mul(ab, hi)) });
    return out;
  }
  const c = e.c, ap = angOf(sub(p, c));
  const angs = [...new Set(xs.map((x) => +normAng(angOf(sub(x, c))).toFixed(12)))];
  if (e.type === 'circle') {
    if (angs.length < 2) return angs.length ? null : [];
    const sorted = angs.sort((a, b) => a - b);
    // L'arc retiré est celui (entre deux intersections consécutives) qui contient p ; on garde le reste.
    for (let i = 0; i < sorted.length; i++) {
      const a0 = sorted[i], a1 = sorted[(i + 1) % sorted.length];
      if (onArc(ap, a0, a1)) return [{ ...clone(e), type: 'arc', a0: a1 / DEG, a1: a0 / DEG }];
    }
    return null;
  }
  // arc : paramètre angulaire depuis a0
  const A0 = e.a0 * DEG, sw = normAng(e.a1 * DEG - A0) || TAU;
  const ts = angs.map((a) => normAng(a - A0)).filter((t) => t > 1e-9 && t < sw - 1e-9).sort((a, b) => a - b);
  const tp = normAng(ap - A0);
  const lo = ts.filter((t) => t < tp).pop(), hi = ts.find((t) => t > tp);
  if (lo === undefined && hi === undefined) return [];
  const out = [];
  if (lo !== undefined) out.push({ ...clone(e), a1: (A0 + lo) / DEG });
  if (hi !== undefined) out.push({ ...clone(e), a0: (A0 + hi) / DEG });
  return out;
}

export function extendLine(e, boundaries, p) {
  if (e.type !== 'line') return null;
  const endB = dist(p, e.b) < dist(p, e.a);
  const from = endB ? e.a : e.b, to = endB ? e.b : e.a;
  const dir = norm(sub(to, from));
  const far = { t: 'L', a: to, b: add(to, mul(dir, 1e6)) };
  let best = null, bd = Infinity;
  for (const o of boundaries) {
    if (o === e) continue;
    for (const q of prims(o)) for (const x of intersectPrims(far, q)) { const d = dist(x, to); if (d > 1e-9 && d < bd) { bd = d; best = x; } }
  }
  if (!best) return null;
  return endB ? { ...clone(e), b: best } : { ...clone(e), a: best };
}

// ---------- Raccord (congé) et chanfrein entre deux lignes ----------
export function filletLines(l1, p1, l2, p2, r, chamfer = false) {
  const X = (() => { const a = l1.a, rr = sub(l1.b, l1.a), q = sub(l2.b, l2.a), d = cross(rr, q); if (Math.abs(d) < EPS) return null; const t = cross(sub(l2.a, a), q) / d; return add(a, mul(rr, t)); })();
  if (!X) throw new Error('Lignes parallèles');
  // Extrémité gardée : du côté du point cliqué.
  const keep = (l, p) => { const da = dist(l.a, X), db = dist(l.b, X); const pa = dot(sub(p, X), sub(l.a, X)) > 0, pb = dot(sub(p, X), sub(l.b, X)) > 0; if (pa && !pb) return l.a; if (pb && !pa) return l.b; return da > db ? l.a : l.b; };
  const k1 = keep(l1, p1), k2 = keep(l2, p2);
  const u1 = norm(sub(k1, X)), u2 = norm(sub(k2, X));
  if (r <= 0) return { l1: { ...clone(l1), a: k1, b: X }, l2: { ...clone(l2), a: k2, b: X }, extra: null };
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2))));
  let t1, t2;
  if (chamfer) { t1 = r; t2 = r; }
  else { const d = r / Math.tan(theta / 2); t1 = d; t2 = d; }
  if (t1 > dist(k1, X) + 1e-9 || t2 > dist(k2, X) + 1e-9) throw new Error('Rayon trop grand pour ces lignes');
  const T1 = add(X, mul(u1, t1)), T2 = add(X, mul(u2, t2));
  const n1 = { ...clone(l1), a: k1, b: T1 }, n2 = { ...clone(l2), a: k2, b: T2 };
  if (chamfer) return { l1: n1, l2: n2, extra: { type: 'line', a: T1, b: T2, layer: l1.layer } };
  const bis = norm(add(u1, u2));
  const C = add(X, mul(bis, r / Math.sin(theta / 2)));
  let a0 = angOf(sub(T1, C)), a1 = angOf(sub(T2, C));
  if (normAng(a1 - a0) > Math.PI) [a0, a1] = [a1, a0];
  return { l1: n1, l2: n2, extra: { type: 'arc', c: C, r, a0: a0 / DEG, a1: a1 / DEG, layer: l1.layer } };
}

// ---------- Contours fermés (pour extruder, faire tourner, usiner) ----------
export function profileLoops(ents, layers) {
  const lay = new Map((layers || []).map((l) => [l.name, l]));
  const usable = ents.filter((e) => {
    const L = lay.get(e.layer);
    const lt = e.lt && e.lt !== 'bylayer' ? e.lt : L?.lt || 'continuous';
    return ['line', 'arc', 'circle', 'poly'].includes(e.type) && lt === 'continuous' && L?.visible !== false && !['Cotes', 'Textes', 'Hachures', 'Cartouche'].includes(e.layer);
  });
  const loops = [];
  const pieces = [];
  for (const e of usable) {
    if (e.type === 'circle') loops.push(arcPts(e.c, e.r, 0, TAU).slice(0, -1));
    else if (e.type === 'poly' && e.closed) { const t = tessellate(e)[0]; if (dist(t[0], t[t.length - 1]) < 1e-9) t.pop(); loops.push(t); }
    else pieces.push(tessellate(e)[0]);
  }
  // Chaînage des morceaux ouverts bout à bout.
  const tol = 1e-6;
  const used = new Array(pieces.length).fill(false);
  let open = 0;
  for (let i = 0; i < pieces.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const ch = pieces[i].slice();
    let grew = true;
    while (grew && dist(ch[0], ch[ch.length - 1]) > tol) {
      grew = false;
      for (let j = 0; j < pieces.length; j++) {
        if (used[j]) continue;
        const s = pieces[j], tail = ch[ch.length - 1];
        if (dist(tail, s[0]) < tol) ch.push(...s.slice(1));
        else if (dist(tail, s[s.length - 1]) < tol) ch.push(...s.slice(0, -1).reverse());
        else continue;
        used[j] = true; grew = true;
        break;
      }
    }
    if (ch.length > 3 && dist(ch[0], ch[ch.length - 1]) < tol) { ch.pop(); loops.push(ch); } else open++;
  }
  return { loops, open };
}

// ---------- Hachures ----------
export function hatchLines(loops, spacing = 3, angle = 45) {
  const a = angle * DEG;
  const R = (p) => rotPt(p, -a), Rb = (p) => rotPt(p, a);
  const L = loops.map((l) => l.map(R));
  let y0 = Infinity, y1 = -Infinity;
  for (const l of L) for (const p of l) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const out = [];
  if (!(spacing > 0) || (y1 - y0) / spacing > 5000) return out;
  for (let y = Math.ceil(y0 / spacing) * spacing; y <= y1; y += spacing) {
    const xs = [];
    for (const l of L) for (let i = 0; i < l.length; i++) {
      const p = l[i], q = l[(i + 1) % l.length];
      if ((p[1] > y) !== (q[1] > y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2) out.push([Rb([xs[i], y]), Rb([xs[i + 1], y])]);
  }
  return out;
}

export function hatchSegments(h) {
  if (h.pattern === 'solid') return [];
  const segs = hatchLines(h.loops, h.spacing || 3, h.angle ?? 45);
  if (h.pattern === 'cross') segs.push(...hatchLines(h.loops, h.spacing || 3, (h.angle ?? 45) + 90));
  return segs;
}

// Contour fermé contenant le point (pour hachurer en cliquant dans une zone).
export function loopsAround(ents, layers, p) {
  const { loops } = profileLoops(ents, layers);
  const containing = loops.filter((l) => pointInLoops(p, [l]));
  if (!containing.length) return null;
  const area = (l) => Math.abs(l.reduce((s, q, i) => { const r = l[(i + 1) % l.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0) / 2);
  containing.sort((x, y) => area(x) - area(y));
  const outer = containing[0];
  // Les contours contenus dans la zone choisie deviennent des îlots.
  const islands = loops.filter((l) => l !== outer && pointInLoops(l[0], [outer]) && !pointInLoops(p, [l]) && area(l) < area(outer));
  return [outer, ...islands.filter((il) => !islands.some((o) => o !== il && pointInLoops(il[0], [o])))];
}

// ---------- Cotations ----------
export function dimGeometry(e, st = {}) {
  const arrow = st.arrow || 2.5, ext = st.ext || 1.5, gap = st.gap || 1, th = st.text || 3, dec = st.decimals ?? 2;
  const lines = [], arrows = [];
  let textPos, rot = 0, value = 0, prefix = '';
  if (e.kind === 'radius' || e.kind === 'diameter') {
    const dir = norm(sub(e.o, e.c));
    const p1 = add(e.c, mul(dir, e.r));
    const p0 = e.kind === 'diameter' ? sub(e.c, mul(dir, e.r)) : e.c;
    lines.push([p0, e.o]);
    arrows.push({ p: p1, d: mul(dir, -1) });
    if (e.kind === 'diameter') arrows.push({ p: p0, d: dir });
    value = e.kind === 'diameter' ? 2 * e.r : e.r;
    prefix = e.kind === 'diameter' ? '⌀' : 'R';
    textPos = add(e.o, [0, gap]);
    rot = 0;
  } else {
    let a = e.a, b = e.b;
    let dir;
    if (e.kind === 'horizontal') dir = [1, 0];
    else if (e.kind === 'vertical') dir = [0, 1];
    else dir = norm(sub(b, a));
    const n = [-dir[1], dir[0]];
    // Position de la ligne de cote : passe par le point o.
    const off = dot(sub(e.o, a), n);
    const pa = add(a, mul(n, off)), pb0 = add(b, mul(n, dot(sub(e.o, b), n)));
    const pb = add(pa, mul(dir, dot(sub(pb0, pa), dir)));
    value = Math.abs(dot(sub(b, a), dir));
    const s = Math.sign(off) || 1;
    lines.push([add(a, mul(n, s * gap)), add(pa, mul(n, s * ext))], [add(b, mul(n, dot(sub(pb, b), n) > 0 ? gap : -gap)), add(pb, mul(n, s * ext))]);
    lines.push([pa, pb]);
    const u = norm(sub(pb, pa));
    arrows.push({ p: pa, d: u }, { p: pb, d: mul(u, -1) });
    rot = angOf(u);
    if (rot > Math.PI / 2 + 1e-9 || rot < -Math.PI / 2 - 1e-9) rot += Math.PI;
    textPos = add(lerp(pa, pb, 0.5), mul([-Math.sin(rot), Math.cos(rot)], gap));
  }
  value /= st.scale || 1;
  const text = e.text || prefix + fmtNum(value, dec);
  return { lines, arrows, textPos, rot, text, value, th, arrow };
}

// ---------- DXF (R12, ASCII) ----------
const ACI = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#ffffff', 8: '#808080', 9: '#c0c0c0', 30: '#ff7f00', 40: '#ffbf00', 50: '#bfff00', 140: '#00bfff', 250: '#333333', 252: '#808080', 254: '#bebebe' };
function hexToAci(hex) {
  const h = (hex || '#ffffff').toLowerCase();
  const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const [r, g, b] = rgb(h);
  let best = 7, bd = Infinity;
  for (const [k, v] of Object.entries(ACI)) { const [R, G, B] = rgb(v); const d = (R - r) ** 2 + (G - g) ** 2 + (B - b) ** 2; if (d < bd) { bd = d; best = +k; } }
  return best;
}
const DXF_LT = { continuous: 'CONTINUOUS', dashed: 'DASHED', center: 'CENTER', dotted: 'DOT' };
const LT_FROM_DXF = { CONTINUOUS: 'continuous', DASHED: 'dashed', HIDDEN: 'dashed', CACHE: 'dashed', CENTER: 'center', DASHDOT: 'center', AXES: 'center', DOT: 'dotted', DOTTED: 'dotted' };

export function toDXF(data) {
  const o = [];
  const g = (c, v) => { o.push(String(c), typeof v === 'number' ? (+v.toFixed(6)).toString() : String(v)); };
  const layerName = (n) => String(n || '0').replace(/[<>/\\":;?*|=,]/g, '_');
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 4);
  for (const [k, n] of Object.entries(DXF_LT)) {
    const pat = LT_PATTERN[k] || [];
    g(0, 'LTYPE'); g(2, n); g(70, 0); g(3, LINETYPES[k]); g(72, 65); g(73, pat.length); g(40, pat.reduce((s, v) => s + Math.abs(v), 0));
    for (const v of pat) g(49, v);
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, data.layers.length);
  for (const l of data.layers) { g(0, 'LAYER'); g(2, layerName(l.name)); g(70, l.locked ? 4 : 0); g(62, (l.visible === false ? -1 : 1) * hexToAci(l.color)); g(6, DXF_LT[l.lt] || 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const common = (e) => { g(8, layerName(e.layer)); if (e.color && e.color !== 'bylayer') g(62, hexToAci(e.color)); if (e.lt && e.lt !== 'bylayer') g(6, DXF_LT[e.lt] || 'CONTINUOUS'); };
  const line = (a, b, e) => { g(0, 'LINE'); common(e); g(10, a[0]); g(20, a[1]); g(30, 0); g(11, b[0]); g(21, b[1]); g(31, 0); };
  const text = (p, h, s, rot, e) => { g(0, 'TEXT'); common(e); g(10, p[0]); g(20, p[1]); g(30, 0); g(40, h); g(1, s); if (rot) g(50, rot); };
  for (const e of data.entities) {
    switch (e.type) {
      case 'line': line(e.a, e.b, e); break;
      case 'circle': g(0, 'CIRCLE'); common(e); g(10, e.c[0]); g(20, e.c[1]); g(30, 0); g(40, e.r); break;
      case 'arc': g(0, 'ARC'); common(e); g(10, e.c[0]); g(20, e.c[1]); g(30, 0); g(40, e.r); g(50, e.a0); g(51, e.a1); break;
      case 'poly':
        g(0, 'POLYLINE'); common(e); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, e.closed ? 1 : 0);
        for (const p of e.pts) { g(0, 'VERTEX'); g(8, layerName(e.layer)); g(10, p[0]); g(20, p[1]); g(30, 0); if (p[2]) g(42, p[2]); }
        g(0, 'SEQEND'); g(8, layerName(e.layer));
        break;
      case 'point': g(0, 'POINT'); common(e); g(10, e.p[0]); g(20, e.p[1]); g(30, 0); break;
      case 'text': text(e.p, e.h, e.text, e.rot || 0, e); break;
      case 'dim': {
        // Cote décomposée (lignes, flèches pleines, texte) : lisible par tous les logiciels.
        const G = dimGeometry(e, data.dim);
        for (const l of G.lines) line(l[0], l[1], e);
        for (const ar of G.arrows) {
          const n = [-ar.d[1], ar.d[0]], tip = ar.p, base = add(ar.p, mul(ar.d, G.arrow));
          const p1 = add(base, mul(n, G.arrow / 6)), p2 = sub(base, mul(n, G.arrow / 6));
          g(0, 'SOLID'); common(e); g(10, tip[0]); g(20, tip[1]); g(30, 0); g(11, p1[0]); g(21, p1[1]); g(31, 0); g(12, p2[0]); g(22, p2[1]); g(32, 0); g(13, p2[0]); g(23, p2[1]); g(33, 0);
        }
        const tw = G.th * 0.6 * G.text.length;
        const tp = sub(G.textPos, rotPt([tw / 2, 0], G.rot));
        text(tp, G.th, G.text, G.rot / DEG, e);
        break;
      }
      case 'hatch':
        for (const s of hatchSegments(e)) line(s[0], s[1], e);
        for (const l of e.loops) for (let i = 0; i < l.length; i++) line(l[i], l[(i + 1) % l.length], e);
        break;
      default: break;
    }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return o.join('\r\n') + '\r\n';
}

export function fromDXF(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i].trim(), 10), lines[i + 1].trim()]);
  const data = newDrawingData();
  data.layers = [];
  const layerMap = new Map();
  const ensureLayer = (n) => { if (!layerMap.has(n)) { const l = { name: n, color: '#ffffff', lt: 'continuous', lw: 0.25, visible: true, locked: false }; layerMap.set(n, l); data.layers.push(l); } return layerMap.get(n); };
  let i = 0, section = null;
  const ents = [];
  const unsupported = new Map();
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    if (c === 0 && v === 'SECTION') { section = pairs[i + 1][1]; i += 2; continue; }
    if (c === 0 && v === 'ENDSEC') { section = null; i++; continue; }
    if (c === 0 && section === 'TABLES' && v === 'LAYER') {
      const rec = {}; i++;
      while (i < pairs.length && pairs[i][0] !== 0) { rec[pairs[i][0]] = pairs[i][1]; i++; }
      if (rec[2] !== undefined) {
        const l = ensureLayer(rec[2]);
        const aci = parseInt(rec[62] || '7', 10);
        l.color = ACI[Math.abs(aci)] || '#ffffff'; l.visible = aci >= 0;
        l.lt = LT_FROM_DXF[(rec[6] || 'CONTINUOUS').toUpperCase()] || 'continuous';
        if (l.lt !== 'continuous') l.lw = 0.25;
      }
      continue;
    }
    if (c === 0 && section === 'ENTITIES' || c === 0 && section === 'BLOCKS' && false) {
      const type = v; i++;
      const rec = []; // liste de paires de l'entité
      while (i < pairs.length && pairs[i][0] !== 0) { rec.push(pairs[i]); i++; }
      const get = (k, d) => { const p = rec.find((q) => q[0] === k); return p ? p[1] : d; };
      const num = (k, d = 0) => parseFloat(get(k, d));
      const layer = get(8, '0');
      ensureLayer(layer);
      const base = { layer };
      const aci = get(62);
      if (aci !== undefined && +aci !== 256 && +aci !== 0) base.color = ACI[Math.abs(+aci)] || '#ffffff';
      const ltn = get(6);
      if (ltn && ltn.toUpperCase() !== 'BYLAYER') base.lt = LT_FROM_DXF[ltn.toUpperCase()] || 'continuous';
      if (type === 'LINE') ents.push({ ...base, type: 'line', a: [num(10), num(20)], b: [num(11), num(21)] });
      else if (type === 'CIRCLE') ents.push({ ...base, type: 'circle', c: [num(10), num(20)], r: num(40) });
      else if (type === 'ARC') ents.push({ ...base, type: 'arc', c: [num(10), num(20)], r: num(40), a0: num(50), a1: num(51) });
      else if (type === 'POINT') ents.push({ ...base, type: 'point', p: [num(10), num(20)] });
      else if (type === 'TEXT' || type === 'MTEXT') {
        let s = get(1, '');
        if (type === 'MTEXT') s = s.replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '');
        ents.push({ ...base, type: 'text', p: [num(10), num(20)], h: num(40, 2.5) || 2.5, text: s, rot: num(50, 0) });
      } else if (type === 'LWPOLYLINE') {
        const pts = [];
        for (const [k, val] of rec) { if (k === 10) pts.push([parseFloat(val), 0, 0]); else if (k === 20 && pts.length) pts[pts.length - 1][1] = parseFloat(val); else if (k === 42 && pts.length) pts[pts.length - 1][2] = parseFloat(val); }
        ents.push({ ...base, type: 'poly', pts: pts.map((p) => (p[2] ? p : [p[0], p[1]])), closed: (parseInt(get(70, '0'), 10) & 1) === 1 });
      } else if (type === 'POLYLINE') {
        const closed = (parseInt(get(70, '0'), 10) & 1) === 1;
        const pts = [];
        while (i < pairs.length && pairs[i][1] === 'VERTEX' && pairs[i][0] === 0) {
          i++;
          const vr = [];
          while (i < pairs.length && pairs[i][0] !== 0) { vr.push(pairs[i]); i++; }
          const gv = (k, d) => { const p = vr.find((q) => q[0] === k); return p ? parseFloat(p[1]) : d; };
          const b = gv(42, 0);
          pts.push(b ? [gv(10, 0), gv(20, 0), b] : [gv(10, 0), gv(20, 0)]);
        }
        if (i < pairs.length && pairs[i][1] === 'SEQEND') { i++; while (i < pairs.length && pairs[i][0] !== 0) i++; }
        ents.push({ ...base, type: 'poly', pts, closed });
      } else if (type === 'ELLIPSE') {
        const c = [num(10), num(20)], m = [num(11), num(21)], ratio = num(40, 1), t0 = num(41, 0), t1 = num(42, TAU);
        const ma = len(m), rot = angOf(m), pts = [];
        const n = 72, sw = normAng(t1 - t0) || TAU;
        for (let k = 0; k <= n; k++) { const t = t0 + (sw * k) / n; pts.push(add(c, rotPt([ma * Math.cos(t), ma * ratio * Math.sin(t)], rot))); }
        const closed = Math.abs(sw - TAU) < 1e-6;
        if (closed) pts.pop();
        ents.push({ ...base, type: 'poly', pts, closed });
      } else if (type === 'SPLINE') {
        const pts = [];
        const fit = rec.filter((p) => p[0] === 11).length ? [11, 21] : [10, 20];
        for (const [k, val] of rec) { if (k === fit[0]) pts.push([parseFloat(val), 0]); else if (k === fit[1] && pts.length) pts[pts.length - 1][1] = parseFloat(val); }
        if (pts.length >= 2) ents.push({ ...base, type: 'poly', pts, closed: (parseInt(get(70, '0'), 10) & 1) === 1 });
      } else if (!['SEQEND', 'VERTEX', 'ATTRIB', 'ATTDEF'].includes(type)) unsupported.set(type, (unsupported.get(type) || 0) + 1);
      continue;
    }
    i++;
  }
  if (!data.layers.length) ensureLayer('0');
  data.current = data.layers[0].name;
  let id = 1;
  for (const e of ents) e.id = id++;
  data.entities = ents;
  data.nextId = id;
  return { data, unsupported: [...unsupported.entries()] };
}

// ---------- SVG (impression, documents) ----------
export function toSVG(data, { margin = 5, black = true } = {}) {
  const bb = bbox(data.entities) || { min: [0, 0], max: [100, 100] };
  const w = bb.max[0] - bb.min[0] + 2 * margin, h = bb.max[1] - bb.min[1] + 2 * margin;
  const X = (p) => (p[0] - bb.min[0] + margin).toFixed(3), Y = (p) => (bb.max[1] - p[1] + margin).toFixed(3);
  const lay = new Map(data.layers.map((l) => [l.name, l]));
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}mm" height="${h.toFixed(2)}mm" viewBox="0 0 ${w.toFixed(3)} ${h.toFixed(3)}">`, `<rect width="100%" height="100%" fill="#fff"/>`];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  for (const e of data.entities) {
    const L = lay.get(e.layer) || {};
    if (L.visible === false) continue;
    let col = e.color && e.color !== 'bylayer' ? e.color : L.color || '#000';
    if (black && /^#f{6}$|^#ffffff$/i.test(col)) col = '#000';
    if (black) col = shade(col);
    const lt = e.lt && e.lt !== 'bylayer' ? e.lt : L.lt || 'continuous';
    const lw = e.lw || L.lw || 0.25;
    const dash = LT_PATTERN[lt] ? ` stroke-dasharray="${LT_PATTERN[lt].map(Math.abs).join(' ')}"` : '';
    const st = `fill="none" stroke="${col}" stroke-width="${lw}"${dash} stroke-linecap="round"`;
    const path = (pts, closed) => `<path d="M${pts.map((p) => X(p) + ' ' + Y(p)).join('L')}${closed ? 'Z' : ''}" ${st}/>`;
    if (['line', 'arc', 'circle', 'poly'].includes(e.type)) for (const pl of tessellate(e)) out.push(path(pl, e.type === 'circle' || (e.type === 'poly' && e.closed)));
    else if (e.type === 'point') out.push(`<circle cx="${X(e.p)}" cy="${Y(e.p)}" r="${lw}" fill="${col}"/>`);
    else if (e.type === 'text') out.push(`<text x="${X(e.p)}" y="${Y(e.p)}" font-family="Arial, sans-serif" font-size="${e.h}" fill="${col}" transform="rotate(${-(e.rot || 0)} ${X(e.p)} ${Y(e.p)})">${esc(e.text)}</text>`);
    else if (e.type === 'dim') {
      const G = dimGeometry(e, data.dim);
      for (const l of G.lines) out.push(path(l, false).replace(dash, ''));
      for (const a of G.arrows) { const n = [-a.d[1], a.d[0]], b = add(a.p, mul(a.d, G.arrow)); out.push(`<path d="M${X(a.p)} ${Y(a.p)}L${X(add(b, mul(n, G.arrow / 6)))} ${Y(add(b, mul(n, G.arrow / 6)))}L${X(sub(b, mul(n, G.arrow / 6)))} ${Y(sub(b, mul(n, G.arrow / 6)))}Z" fill="${col}"/>`); }
      out.push(`<text x="${X(G.textPos)}" y="${Y(G.textPos)}" font-family="Arial, sans-serif" font-size="${G.th}" fill="${col}" text-anchor="middle" transform="rotate(${-G.rot / DEG} ${X(G.textPos)} ${Y(G.textPos)})">${esc(G.text)}</text>`);
    } else if (e.type === 'hatch') {
      if (e.pattern === 'solid') out.push(`<path d="${e.loops.map((l) => 'M' + l.map((p) => X(p) + ' ' + Y(p)).join('L') + 'Z').join('')}" fill="${col}" fill-rule="evenodd"/>`);
      for (const s of hatchSegments(e)) out.push(path(s, false));
    }
  }
  out.push('</svg>');
  return out.join('\n');
}
function shade(hex) { // couleurs claires assombries pour l'impression sur fond blanc
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  if (l < 140) return hex;
  const k = 140 / l;
  return '#' + [r, g, b].map((v) => Math.round(v * k).toString(16).padStart(2, '0')).join('');
}

// ---------- Cadre et cartouche (format A4 / A3, paysage) ----------
export function titleBlock(format = 'A3', info = {}, origin = [0, 0]) {
  const S = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594] }[format] || [420, 297];
  const [W, H] = S;
  const o = origin;
  const P = (x, y) => [o[0] + x, o[1] + y];
  const ents = [];
  const rect = (x, y, w, h, layer = 'Cartouche') => ents.push({ type: 'poly', pts: [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)], closed: true, layer });
  const ln = (x1, y1, x2, y2) => ents.push({ type: 'line', a: P(x1, y1), b: P(x2, y2), layer: 'Cartouche' });
  const tx = (x, y, s, h = 2.5) => ents.push({ type: 'text', p: P(x, y), h, text: s, layer: 'Cartouche' });
  rect(0, 0, W, H);
  rect(20, 10, W - 30, H - 20);
  // Cartouche 180 × 40 en bas à droite.
  const cw = 180, ch = 40, cx = W - 10 - cw, cy = 10;
  rect(cx, cy, cw, ch);
  ln(cx, cy + 20, cx + cw, cy + 20); ln(cx + 110, cy, cx + 110, cy + 20); ln(cx + 145, cy, cx + 145, cy + 20); ln(cx, cy + 10, cx + 110, cy + 10);
  ln(cx + 110, cy + 10, cx + cw, cy + 10);
  tx(cx + 3, cy + 27, info.titre || 'Titre', 6);
  tx(cx + 3, cy + 13, 'Dessiné par : ' + (info.auteur || ''));
  tx(cx + 3, cy + 3, 'Matière : ' + (info.matiere || ''));
  tx(cx + 113, cy + 13, 'Échelle ' + (info.echelle || '1:1'));
  tx(cx + 113, cy + 3, 'Format ' + format);
  tx(cx + 148, cy + 13, info.date || new Date().toLocaleDateString('fr-FR'));
  tx(cx + 148, cy + 3, 'Folio ' + (info.folio || '1/1'));
  return ents;
}

// ---------- Vues projetées (projection européenne) avec arêtes cachées ----------
const VIEWS = {
  front: { f: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], label: 'Face' },
  top: { f: [0, 0, -1], u: [1, 0, 0], v: [0, 1, 0], label: 'Dessus' },
  left: { f: [1, 0, 0], u: [0, -1, 0], v: [0, 0, 1], label: 'Gauche' },
  right: { f: [-1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], label: 'Droite' },
  bottom: { f: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0], label: 'Dessous' },
  rear: { f: [0, -1, 0], u: [-1, 0, 0], v: [0, 0, 1], label: 'Arrière' },
  iso: { f: [-1 / Math.sqrt(3), 1 / Math.sqrt(3), -1 / Math.sqrt(3)], u: [1 / Math.SQRT2, 1 / Math.SQRT2, 0], v: [-1 / Math.sqrt(6), 1 / Math.sqrt(6), 2 / Math.sqrt(6)], label: 'Isométrique' },
};
export const VIEW_LABELS = Object.fromEntries(Object.entries(VIEWS).map(([k, v]) => [k, v.label]));

// meshes : [{ pos, tri, numProp }] en coordonnées monde. Renvoie { visible: [[a,b]…], hidden: [[a,b]…], bbox }.
export function projectMeshes(meshes, viewKey, { crease = 30, hidden = true } = {}) {
  const V = VIEWS[viewKey];
  if (!V) throw new Error('Vue inconnue');
  const { f, u, v } = V;
  // Soudure des sommets (les maillages peuvent dupliquer les sommets aux coutures de couleurs).
  const P = [], key = new Map();
  const T = [];
  let size = 0;
  {
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes) { const np = m.numProp || 3; for (let i = 0; i < m.pos.length; i += np) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], m.pos[i + k]); mx[k] = Math.max(mx[k], m.pos[i + k]); } }
    size = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
  }
  const q = size * 1e-6;
  for (const m of meshes) {
    const np = m.numProp || 3;
    const map = new Int32Array(m.pos.length / np);
    for (let i = 0; i < map.length; i++) {
      const x = m.pos[i * np], y = m.pos[i * np + 1], z = m.pos[i * np + 2];
      const k = Math.round(x / q) + ',' + Math.round(y / q) + ',' + Math.round(z / q);
      let id = key.get(k);
      if (id === undefined) { id = P.length; key.set(k, id); P.push([x, y, z]); }
      map[i] = id;
    }
    for (let i = 0; i < m.tri.length; i += 3) {
      const a = map[m.tri[i]], b = map[m.tri[i + 1]], c = map[m.tri[i + 2]];
      if (a !== b && b !== c && a !== c) T.push(a, b, c);
    }
  }
  const nt = T.length / 3;
  const D3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const X = new Float64Array(P.length), Y = new Float64Array(P.length), Z = new Float64Array(P.length);
  P.forEach((p, i) => { X[i] = D3(p, u); Y[i] = D3(p, v); Z[i] = D3(p, f); });
  const N = [];
  for (let t = 0; t < nt; t++) {
    const a = P[T[3 * t]], b = P[T[3 * t + 1]], c = P[T[3 * t + 2]];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1;
    N.push([n[0] / l, n[1] / l, n[2] / l]);
  }
  // Arêtes caractéristiques : bords libres, arêtes vives, contours apparents.
  const edges = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = T[3 * t + k], b = T[3 * t + (k + 1) % 3];
    const kk = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    const L = edges.get(kk);
    if (L) L.push(t); else edges.set(kk, [t]);
  }
  const cosC = Math.cos(crease * DEG);
  const feat = [];
  for (const [kk, ts] of edges) {
    const a = Math.floor(kk / 4294967296), b = kk % 4294967296;
    let keep = ts.length !== 2;
    if (!keep) {
      const n1 = N[ts[0]], n2 = N[ts[1]];
      if (D3(n1, n2) < cosC) keep = true;
      else { const s1 = D3(n1, f), s2 = D3(n2, f); if (s1 * s2 < -1e-12) keep = true; }
    }
    if (keep && Math.hypot(X[a] - X[b], Y[a] - Y[b]) > size * 1e-7) feat.push([a, b]);
  }
  // Grille d'accélération des triangles projetés.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < P.length; i++) { x0 = Math.min(x0, X[i]); y0 = Math.min(y0, Y[i]); x1 = Math.max(x1, X[i]); y1 = Math.max(y1, Y[i]); }
  const G = Math.max(8, Math.min(256, Math.round(Math.sqrt(nt) / 2)));
  const cw = (x1 - x0) / G || 1, ch = (y1 - y0) / G || 1;
  const cell = (x, y) => [Math.min(G - 1, Math.max(0, Math.floor((x - x0) / cw))), Math.min(G - 1, Math.max(0, Math.floor((y - y0) / ch)))];
  const count = new Int32Array(G * G + 1);
  const triBox = [];
  for (let t = 0; t < nt; t++) {
    const i = T[3 * t], j = T[3 * t + 1], k = T[3 * t + 2];
    const area = (X[j] - X[i]) * (Y[k] - Y[i]) - (X[k] - X[i]) * (Y[j] - Y[i]);
    if (Math.abs(area) < size * size * 1e-12) { triBox.push(null); continue; }
    const [cx0, cy0] = cell(Math.min(X[i], X[j], X[k]), Math.min(Y[i], Y[j], Y[k]));
    const [cx1, cy1] = cell(Math.max(X[i], X[j], X[k]), Math.max(Y[i], Y[j], Y[k]));
    triBox.push([cx0, cy0, cx1, cy1, area]);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) count[cy * G + cx + 1]++;
  }
  for (let i = 1; i <= G * G; i++) count[i] += count[i - 1];
  const fill = count.slice();
  const list = new Int32Array(count[G * G]);
  triBox.forEach((b, t) => { if (!b) return; for (let cy = b[1]; cy <= b[3]; cy++) for (let cx = b[0]; cx <= b[2]; cx++) list[fill[cy * G + cx]++] = t; });
  const eps = size * 2e-4;
  const occluded = (x, y, z) => {
    const [cx, cy] = cell(x, y);
    const c = cy * G + cx;
    for (let s = count[c]; s < count[c + 1]; s++) {
      const t = list[s];
      const i = T[3 * t], j = T[3 * t + 1], k = T[3 * t + 2];
      const A = triBox[t][4];
      const w0 = ((X[j] - x) * (Y[k] - y) - (X[k] - x) * (Y[j] - y)) / A;
      const w1 = ((X[k] - x) * (Y[i] - y) - (X[i] - x) * (Y[k] - y)) / A;
      const w2 = 1 - w0 - w1;
      const tol = 1e-7;
      if (w0 < tol || w1 < tol || w2 < tol) continue; // strictement à l'intérieur
      const d = w0 * Z[i] + w1 * Z[j] + w2 * Z[k];
      if (d < z - eps) return true;
    }
    return false;
  };
  const visible = [], hid = [];
  const step = size / 80;
  for (const [a, b] of feat) {
    const A = [X[a], Y[a]], B = [X[b], Y[b]];
    const L2 = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const n = Math.max(1, Math.min(32, Math.ceil(L2 / step)));
    let run = null, runVis = null;
    for (let s = 0; s < n; s++) {
      const tm = (s + 0.5) / n;
      const vis = !occluded(A[0] + (B[0] - A[0]) * tm, A[1] + (B[1] - A[1]) * tm, Z[a] + (Z[b] - Z[a]) * tm);
      if (run && runVis === vis) { run[1] = (s + 1) / n; continue; }
      if (run) (runVis ? visible : hid).push([lerp(A, B, run[0]), lerp(A, B, run[1])]);
      run = [s / n, (s + 1) / n]; runVis = vis;
    }
    if (run) (runVis ? visible : hid).push([lerp(A, B, run[0]), lerp(A, B, run[1])]);
  }
  // Les arêtes confondues en projection (dessus et dessous d'un trou, arête cachée derrière une arête vue) ne sont tracées qu'une fois.
  const tol = size * 1e-4, cs = size / 64;
  const g2 = new Map();
  const ck = (x, y) => Math.floor((x - x0) / cs) + ',' + Math.floor((y - y0) / cs);
  const addSeg = (sg) => {
    const n = Math.max(1, Math.ceil(dist(sg[0], sg[1]) / cs) * 2);
    const seen = new Set();
    for (let i = 0; i <= n; i++) {
      const p = lerp(sg[0], sg[1], i / n);
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
        const k = ck(p[0] + dx * tol * 2, p[1] + dy * tol * 2);
        if (seen.has(k)) continue; seen.add(k);
        (g2.get(k) || g2.set(k, []).get(k)).push(sg);
      }
    }
  };
  const covered = (p) => (g2.get(ck(p[0], p[1])) || []).some((sg) => segDist(p, sg[0], sg[1]) < tol);
  const keepUncovered = (list, out) => {
    list.sort((m, k) => dist(k[0], k[1]) - dist(m[0], m[1]));
    for (const sg of list) {
      const n = Math.max(1, Math.min(32, Math.ceil(dist(sg[0], sg[1]) / step)));
      const runs = [];
      let run = null;
      for (let i = 0; i < n; i++) {
        const c = covered(lerp(sg[0], sg[1], (i + 0.5) / n));
        if (!c) { if (run) run[1] = (i + 1) / n; else run = [i / n, (i + 1) / n]; }
        else if (run) { runs.push(run); run = null; }
      }
      if (run) runs.push(run);
      for (const r of runs) { const piece = [lerp(sg[0], sg[1], r[0]), lerp(sg[0], sg[1], r[1])]; out.push(piece); addSeg(piece); }
    }
  };
  const visibleOut = [], hiddenOut = [];
  keepUncovered(visible, visibleOut);
  if (hidden) keepUncovered(hid, hiddenOut);
  return { visible: visibleOut, hidden: hiddenOut, bbox: { min: [x0, y0], max: [x1, y1] } };
}

// Reconnaît les cercles et arcs dans une polyligne issue d'un maillage (facettes régulières).
export function fitCircle(pts, closed) {
  if (pts.length < (closed ? 8 : 5)) return null;
  const a = pts[0], b = pts[Math.floor(pts.length / 3)], c = pts[Math.floor((2 * pts.length) / 3)];
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const s = (p) => p[0] * p[0] + p[1] * p[1];
  const C = [(s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d, (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d];
  const r = dist(a, C);
  if (!(r > 1e-6)) return null;
  for (const p of pts) if (Math.abs(dist(p, C) - r) > r * 0.01 + 1e-6) return null;
  // Facettes régulières : l'angle entre deux sommets consécutifs reste petit.
  let sweep = 0;
  for (let i = 1; i < pts.length; i++) {
    const da = Math.atan2(cross(sub(pts[i - 1], C), sub(pts[i], C)), dot(sub(pts[i - 1], C), sub(pts[i], C)));
    if (Math.abs(da) > 40 * DEG) return null;
    sweep += da;
  }
  if (closed) return Math.abs(Math.abs(sweep) + Math.abs(Math.atan2(cross(sub(pts[pts.length - 1], C), sub(pts[0], C)), dot(sub(pts[pts.length - 1], C), sub(pts[0], C)))) - TAU) < 0.05 ? { c: C, r } : null;
  if (Math.abs(sweep) < 20 * DEG) return null;
  const a0 = angOf(sub(pts[0], C)), a1 = angOf(sub(pts[pts.length - 1], C));
  return sweep > 0 ? { c: C, r, a0: a0 / DEG, a1: a1 / DEG } : { c: C, r, a0: a1 / DEG, a1: a0 / DEG };
}

// Convertit des segments en entités de dessin (polylignes jointes, cercles et arcs reconnus).
export function segmentsToEntities(segs, layer) {
  const { chains } = joinEntities(segs.map(([a, b]) => ({ type: 'line', a, b })), 1e-6);
  const out = [];
  for (const ch of chains) {
    // Fusion des points alignés.
    const pts = [];
    for (const p of ch.pts) {
      if (pts.length >= 2) { const a = pts[pts.length - 2], b = pts[pts.length - 1]; if (Math.abs(cross(sub(b, a), sub(p, b))) < 1e-9 * (1 + dist(a, b) * dist(b, p)) && dot(sub(b, a), sub(p, b)) > 0) { pts[pts.length - 1] = p; continue; } }
      pts.push(p);
    }
    const fc = fitCircle(pts, ch.closed);
    if (fc && fc.a0 === undefined) out.push({ type: 'circle', c: fc.c, r: fc.r, layer });
    else if (fc) out.push({ type: 'arc', ...fc, layer });
    else if (pts.length === 2 && !ch.closed) out.push({ type: 'line', a: pts[0], b: pts[1], layer });
    else out.push({ type: 'poly', pts, closed: ch.closed, layer });
  }
  return out;
}

export const STD_SCALES = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000];
export const scaleLabel = (s) => (s >= 1 ? `${+s.toFixed(3)}:1` : `1:${+(1 / s).toFixed(3)}`);
export const SHEETS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594] };

// Mise en page de vues : la face au centre, le dessus en dessous, la gauche à droite, la droite à gauche (méthode européenne).
export function layoutViews(meshes, keys, { format = 'A3', scale = 'auto', hidden = true, info = {}, axes = true } = {}) {
  const views = {};
  for (const k of keys) views[k] = projectMeshes(meshes, k, { hidden });
  const ext = (k) => { const b = views[k].bbox; return [b.max[0] - b.min[0], b.max[1] - b.min[1]]; };
  const W = (k) => (views[k] ? ext(k)[0] : 0), H = (k) => (views[k] ? ext(k)[1] : 0);
  const gapP = 20; // mm sur le papier
  const totalW = (s) => (W('right') + W('front') + W('left')) * s + gapP * (['right', 'left'].filter((k) => views[k]).length) + (views.iso ? W('iso') * s + gapP : 0);
  const totalH = (s) => (H('front') + H('top')) * s + (views.top ? gapP : 0);
  const sheet = format && SHEETS[format];
  let s = typeof scale === 'number' ? scale : 1;
  if (scale === 'auto' && sheet) {
    const avW = sheet[0] - 30 - 2 * gapP, avH = sheet[1] - 20 - 45 - gapP;
    s = STD_SCALES.find((c) => totalW(c) <= avW && totalH(c) <= avH) || STD_SCALES[STD_SCALES.length - 1];
  }
  const ents = [];
  // Origine : coin inférieur gauche de la zone utile.
  const ox = sheet ? 20 + gapP : 0, oy = sheet ? 10 + 45 + gapP / 2 : 0;
  const colX = { right: ox };
  colX.front = ox + (views.right ? W('right') * s + gapP : 0);
  colX.left = colX.front + W('front') * s + gapP;
  const rowY = { top: oy };
  rowY.front = oy + (views.top ? H('top') * s + gapP : 0);
  const place = (k, x, y) => {
    const V = views[k], b = V.bbox;
    const T = (p) => [x + (p[0] - b.min[0]) * s, y + (p[1] - b.min[1]) * s];
    const vis = segmentsToEntities(V.visible.map(([a, c]) => [T(a), T(c)]), 'Contours');
    ents.push(...vis);
    if (hidden) ents.push(...segmentsToEntities(V.hidden.map(([a, c]) => [T(a), T(c)]), 'Cachés'));
    if (axes) for (const e of vis) if (e.type === 'circle' || e.type === 'arc') {
      const m = Math.min(e.r * 0.3 + 2, 6);
      ents.push({ type: 'line', a: [e.c[0] - e.r - m, e.c[1]], b: [e.c[0] + e.r + m, e.c[1]], layer: 'Axes' }, { type: 'line', a: [e.c[0], e.c[1] - e.r - m], b: [e.c[0], e.c[1] + e.r + m], layer: 'Axes' });
    }
    ents.push({ type: 'text', p: [x, y + (b.max[1] - b.min[1]) * s + 3], h: 3.5, text: VIEWS[k].label, layer: 'Textes' });
  };
  if (views.front) place('front', colX.front, rowY.front);
  if (views.top) place('top', colX.front, rowY.top);
  if (views.left) place('left', colX.left, rowY.front);
  if (views.right) place('right', colX.right, rowY.front);
  if (views.bottom) place('bottom', colX.front, rowY.front + H('front') * s + gapP);
  if (views.rear) place('rear', colX.left + (views.left ? W('left') * s + gapP : 0), rowY.front);
  if (views.iso) place('iso', (views.left ? colX.left + W('left') * s : colX.front + W('front') * s) + gapP, rowY.top);
  // Les cercles détectés gardent leurs axes en double : on supprime les axes en double.
  const seen = new Set();
  const out = ents.filter((e) => { if (e.layer !== 'Axes') return true; const k = e.a.concat(e.b).map((x) => x.toFixed(3)).join(); if (seen.has(k)) return false; seen.add(k); return true; });
  if (sheet) out.push(...titleBlock(format, { echelle: scaleLabel(s), ...info }));
  return { entities: out, scale: s };
}
