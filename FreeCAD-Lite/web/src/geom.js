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
