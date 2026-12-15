// Noyau géométrique : enveloppe de Manifold (solides maillés robustes).
import Module from 'manifold-3d/manifold.js';

let W = null; // module wasm
export const SEG = 64; // segments par cercle complet

export async function initGeom(wasmBinary) {
  if (W) return W;
  const opts = {};
  if (wasmBinary) opts.wasmBinary = wasmBinary;
  W = await Module(opts);
  W.setup();
  return W;
}

export function api() {
  if (!W) throw new Error('Noyau géométrique non initialisé');
  return W;
}

// Suivi des objets wasm créés pendant un recalcul, pour libérer la mémoire.
let live = [];
export function track(m) { if (m) live.push(m); return m; }
export function beginRecompute() { const old = live; live = []; return old; }
export function freeAll(list) {
  for (const m of list) { try { m.delete(); } catch (e) { /* déjà libéré */ } }
}

const segFor = (r) => Math.max(24, Math.min(128, Math.round(SEG * Math.max(0.6, Math.min(2, Math.sqrt(r / 5))))));

export function box(l, w, h) { return track(api().Manifold.cube([l, w, h], false)); }
export function cylinder(r, h) { return track(api().Manifold.cylinder(h, r, r, segFor(r), false)); }
export function cone(r1, r2, h) { return track(api().Manifold.cylinder(h, r1, r2, segFor(Math.max(r1, r2)), false)); }
export function sphere(r) { return track(api().Manifold.sphere(r, segFor(r))); }
export function torus(R, r) {
  const cs = api().CrossSection.circle(r, segFor(r)).translate([R, 0]);
  const m = track(cs.revolve(segFor(R) * 2, 360));
  cs.delete();
  return m;
}

export function transform(m, mat4) { return track(m.transform(Array.from(mat4))); }
export function union(a, b) { return track(api().Manifold.union(a, b)); }
export function difference(a, b) { return track(api().Manifold.difference(a, b)); }
export function intersection(a, b) { return track(api().Manifold.intersection(a, b)); }
export function unionAll(list) { return list.length === 1 ? list[0] : track(api().Manifold.union(list)); }
export function mirror(m, normal) { return track(m.mirror(normal)); }

// Section transversale à partir de contours (trous gérés par la règle pair-impair).
export function crossSection(loops) {
  return api().CrossSection.ofPolygons(loops, 'EvenOdd');
}

export function extrude(loops, h) {
  const cs = crossSection(loops);
  if (cs.isEmpty()) { cs.delete(); throw new Error('Profil vide'); }
  const m = track(cs.extrude(h));
  cs.delete();
  return m;
}

// Révolution autour de l'axe Y local du profil ; le résultat a l'axe Y du profil sur Z.
export function revolve(loops, deg) {
  const cs = crossSection(loops);
  if (cs.isEmpty()) { cs.delete(); throw new Error('Profil vide'); }
  const b = cs.bounds();
  if (b.min[0] < -1e-6 && b.max[0] > 1e-6) {
    cs.delete();
    throw new Error("Le profil traverse l'axe de révolution");
  }
  let src = cs;
  let mirrored = false;
  if (b.max[0] <= 1e-6) { src = cs.mirror([1, 0]); mirrored = true; }
  const segs = Math.max(8, Math.round(96 * Math.min(360, Math.abs(deg)) / 360));
  const m = track(src.revolve(segs, Math.min(360, Math.abs(deg))));
  if (src !== cs) src.delete();
  cs.delete();
  return { shape: m, mirrored };
}

export function isEmpty(m) { return !m || m.isEmpty(); }
export function volume(m) { return m ? m.volume() : 0; }
export function bbox(m) { return m.boundingBox(); }

// Coupe d'un solide par le plan z = h (repère du solide).
export function slice(m, h) {
  const cs = m.slice(h);
  const polys = cs.toPolygons();
  cs.delete();
  return polys;
}

// Maillage pour l'affichage / export.
export function meshOf(m) {
  const mesh = m.getMesh();
  return { pos: mesh.vertProperties, numProp: mesh.numProp, tri: mesh.triVerts };
}

export function stlBinary(meshes) {
  let ntri = 0;
  for (const me of meshes) ntri += me.tri.length / 3;
  const buf = new ArrayBuffer(84 + ntri * 50);
  const dv = new DataView(buf);
  const head = 'FreeCAD Lite - export STL';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, ntri, true);
  let o = 84;
  for (const me of meshes) {
    const P = me.pos, np = me.numProp, T = me.tri;
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t] * np, b = T[t + 1] * np, c = T[t + 2] * np;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (const v of [nx, ny, nz]) { dv.setFloat32(o, v, true); o += 4; }
      for (const i of [a, b, c]) {
        dv.setFloat32(o, P[i], true); dv.setFloat32(o + 4, P[i + 1], true); dv.setFloat32(o + 8, P[i + 2], true);
        o += 12;
      }
      dv.setUint16(o, 0, true); o += 2;
    }
  }
  return new Uint8Array(buf);
}

export function objText(meshes, names) {
  let s = '# FreeCAD Lite - export OBJ\n';
  let base = 1;
  meshes.forEach((me, k) => {
    s += `o ${(names && names[k]) || 'Objet' + (k + 1)}\n`;
    const P = me.pos, np = me.numProp, n = P.length / np;
    for (let i = 0; i < n; i++) s += `v ${+P[i * np].toFixed(5)} ${+P[i * np + 1].toFixed(5)} ${+P[i * np + 2].toFixed(5)}\n`;
    const T = me.tri;
    for (let t = 0; t < T.length; t += 3) s += `f ${T[t] + base} ${T[t + 1] + base} ${T[t + 2] + base}\n`;
    base += n;
  });
  return s;
}

// Solide à partir d'un maillage triangulé (sommets fusionnés, faces réorientées si besoin).
// Renvoie { shape } (non suivi : à libérer par l'appelant) ou { error }.
export function fromMesh(pos, idx) {
  const { Mesh, Manifold } = api();
  const build = (tri) => {
    const mesh = new Mesh({ numProp: 3, vertProperties: pos, triVerts: tri });
    mesh.merge();
    return new Manifold(mesh);
  };
  try {
    let m = build(idx);
    if (m.volume() < 0) {
      m.delete();
      const flip = idx.slice();
      for (let i = 0; i < flip.length; i += 3) { const t = flip[i + 1]; flip[i + 1] = flip[i + 2]; flip[i + 2] = t; }
      m = build(flip);
    }
    if (m.isEmpty()) { m.delete(); return { error: 'Maillage vide' }; }
    return { shape: m };
  } catch (e) {
    return { error: 'Maillage non fermé (pas un solide étanche)' };
  }
}

export function simplify(m, tol) { return track(m.simplify(tol)); }

// Coque d'épaisseur t autour d'une « soupe » de triangles quelconque (même non manifold),
// par fonction de distance échantillonnée. Réservé aux petites pièces (coût en volume).
export function shellFromSoup(pos, idx, t, maxSamples = 2.5e6) {
  const nt = idx.length / 3;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
  const edge = t * 0.7;
  const pad = t * 1.5;
  const n = [0, 1, 2].map((k) => (mx[k] - mn[k] + 2 * pad) / edge);
  if (n[0] * n[1] * n[2] > maxSamples) return { error: 'Surface trop grande pour cette épaisseur : augmentez l\'épaisseur ou réparez la pièce' };
  // Grille de tri des triangles pour ne tester que les plus proches.
  const h = Math.max(t * 2, edge * 2);
  const cells = new Map();
  const ck = (x, y, z) => x + ',' + y + ',' + z;
  for (let f = 0; f < nt; f++) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let j = 0; j < 3; j++) { const v = idx[f * 3 + j] * 3; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[v + k]); hi[k] = Math.max(hi[k], pos[v + k]); } }
    const a = lo.map((v) => Math.floor((v - h) / h)), b = hi.map((v) => Math.floor((v + h) / h));
    if ((b[0] - a[0] + 1) * (b[1] - a[1] + 1) * (b[2] - a[2] + 1) > 20000) return { error: 'Triangles trop grands pour cette épaisseur' };
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) {
      const key = ck(x, y, z);
      let l = cells.get(key); if (!l) cells.set(key, (l = []));
      l.push(f);
    }
  }
  const P = (v, k) => pos[v * 3 + k];
  const dist = (p) => {
    const l = cells.get(ck(Math.floor(p[0] / h), Math.floor(p[1] / h), Math.floor(p[2] / h)));
    if (!l) return h;
    let best = h;
    for (const f of l) best = Math.min(best, pointTriDist(p, idx[f * 3], idx[f * 3 + 1], idx[f * 3 + 2], P));
    return best;
  };
  try {
    const m = api().Manifold.levelSet((p) => t / 2 - dist(p), { min: mn.map((v) => v - pad), max: mx.map((v) => v + pad) }, edge);
    if (m.isEmpty()) { m.delete(); return { error: 'Coque vide' }; }
    return { shape: m };
  } catch (e) { return { error: 'Coque impossible : ' + (e.message || e) }; }
}

function pointTriDist(p, ia, ib, ic, P) {
  // Point le plus proche sur le triangle (Ericson, Real-Time Collision Detection).
  const a = [P(ia, 0), P(ia, 1), P(ia, 2)], b = [P(ib, 0), P(ib, 1), P(ib, 2)], c = [P(ic, 0), P(ic, 1), P(ic, 2)];
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const len = (q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  if (d1 <= 0 && d2 <= 0) return len(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return len([a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return len([a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return len([b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]);
  }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return len([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

// Opérations booléennes 2D sur des contours (même plan).
export function profileBoolean(op, base, tools) {
  const CS = api().CrossSection;
  const mk = (loops) => CS.ofPolygons(loops, 'EvenOdd');
  const a = mk(base), bs = tools.map(mk);
  const b = bs.length === 1 ? bs[0] : CS.union(bs);
  let r;
  if (op === 'cut') r = CS.difference(a, b);
  else if (op === 'common') { r = a; for (const t of bs) { const n = CS.intersection(r, t); if (r !== a) r.delete(); r = n; } if (r === a) r = CS.intersection(a, a); }
  else if (op === 'xor') { const u = CS.union(a, b), i = CS.intersection(a, b); r = CS.difference(u, i); u.delete(); i.delete(); }
  else r = CS.union(a, b);
  const loops = r.toPolygons().map((poly) => poly.map((pt) => [pt[0], pt[1]]));
  const area = r.area();
  for (const x of [a, ...bs, r]) { try { x.delete(); } catch (e) { /* déjà libéré */ } }
  if (bs.length > 1) try { b.delete(); } catch (e) { /* */ }
  return { loops, area };
}

export function symDifference(a, b) {
  const u = union(a, b), i = intersection(a, b);
  return difference(u, i);
}
