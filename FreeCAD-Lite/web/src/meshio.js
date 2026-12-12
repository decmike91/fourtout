// Lecture et écriture de maillages : OBJ, glTF binaire (.glb) et glTF texte (.gltf).
import { Matrix4, Quaternion, Vector3 } from 'three';

// Une « pièce » = { name, pos: Float32Array (xyz), idx: Uint32Array (triangles) }.

const MAX_PARTS = 2000;

function mergeParts(parts, name) {
  let nv = 0, nt = 0;
  for (const p of parts) { nv += p.pos.length / 3; nt += p.idx.length; }
  const pos = new Float32Array(nv * 3), idx = new Uint32Array(nt);
  let ov = 0, oi = 0;
  for (const p of parts) {
    pos.set(p.pos, ov * 3);
    for (let i = 0; i < p.idx.length; i++) idx[oi + i] = p.idx[i] + ov;
    ov += p.pos.length / 3; oi += p.idx.length;
  }
  return { name, pos, idx };
}

function finish(parts, fileName) {
  parts = parts.filter((p) => p.idx.length >= 3);
  if (!parts.length) throw new Error('Aucun triangle trouvé dans le fichier');
  if (parts.length > MAX_PARTS) parts = [mergeParts(parts, fileName)];
  return parts;
}

// ---------- OBJ ----------
export function parseOBJ(text, fileName = 'Maillage') {
  const V = [];
  const parts = [];
  let cur = null;
  const start = (name, base = name) => { cur = { name, base, tris: [] }; parts.push(cur); };
  const lines = text.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    let line = lines[li];
    while (line.endsWith('\\') && li + 1 < lines.length) line = line.slice(0, -1) + ' ' + lines[++li];
    const t = line.trim();
    if (!t || t[0] === '#') continue;
    const sp = t.split(/\s+/);
    const k = sp[0];
    if (k === 'v') {
      V.push(+sp[1] || 0, +sp[2] || 0, +sp[3] || 0);
    } else if (k === 'usemtl') {
      const m = sp.slice(1).join(' ');
      const base = cur ? cur.base : fileName;
      if (!cur || cur.tris.length) start(base + '_' + m, base);
      else cur.name = base + '_' + m;
    } else if (k === 'o' || k === 'g') {
      const name = sp.slice(1).join(' ') || fileName;
      if (!cur || cur.tris.length) start(name); else { cur.name = name; cur.base = name; }
    } else if (k === 'f') {
      if (!cur) start(fileName);
      const nv = V.length / 3;
      const ids = [];
      for (let i = 1; i < sp.length; i++) {
        let v = parseInt(sp[i].split('/')[0], 10);
        if (Number.isNaN(v)) continue;
        v = v < 0 ? nv + v : v - 1;
        if (v < 0 || v >= nv) throw new Error(`Ligne ${li + 1} : sommet ${sp[i]} inexistant`);
        ids.push(v);
      }
      for (let i = 1; i + 1 < ids.length; i++) cur.tris.push(ids[0], ids[i], ids[i + 1]);
    }
  }
  if (!V.length) throw new Error('Aucun sommet (lignes « v ») dans le fichier OBJ');
  // Chaque pièce ne garde que ses propres sommets.
  const out = parts.map((p) => {
    const map = new Map();
    const pos = [];
    const idx = new Uint32Array(p.tris.length);
    p.tris.forEach((v, i) => {
      let n = map.get(v);
      if (n === undefined) { n = pos.length / 3; map.set(v, n); pos.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); }
      idx[i] = n;
    });
    return { name: p.name, pos: new Float32Array(pos), idx };
  });
  return finish(out, fileName);
}

export function writeOBJ(parts) {
  const out = ['# FreeCAD Lite - export OBJ (Y vers le haut, millimètres)'];
  let base = 1;
  for (const p of parts) {
    out.push(`o ${(p.name || 'Objet').replace(/\s+/g, '_')}`);
    const n = p.pos.length / 3;
    for (let i = 0; i < n; i++) out.push(`v ${+p.pos[i * 3].toFixed(5)} ${+p.pos[i * 3 + 1].toFixed(5)} ${+p.pos[i * 3 + 2].toFixed(5)}`);
    for (let t = 0; t < p.idx.length; t += 3) out.push(`f ${p.idx[t] + base} ${p.idx[t + 1] + base} ${p.idx[t + 2] + base}`);
    base += n;
  }
  return out.join('\n') + '\n';
}

// ---------- glTF ----------
const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NORM = { 5120: (v) => Math.max(v / 127, -1), 5121: (v) => v / 255, 5122: (v) => Math.max(v / 32767, -1), 5123: (v) => v / 65535 };

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function readAccessor(gltf, buffers, index) {
  const acc = gltf.accessors[index];
  if (!acc) throw new Error('Accesseur glTF absent : ' + index);
  if (acc.sparse) throw new Error('Accesseurs « sparse » non pris en charge');
  const [Arr, size] = COMP[acc.componentType] || [];
  if (!Arr) throw new Error('Type de composant glTF inconnu : ' + acc.componentType);
  const nc = NCOMP[acc.type];
  const out = new Float64Array(acc.count * nc);
  if (acc.bufferView === undefined) return out; // tout à zéro (spécification)
  const bv = gltf.bufferViews[acc.bufferView];
  const buf = buffers[bv.buffer];
  if (!buf) throw new Error('Tampon glTF manquant (fichier .bin externe non pris en charge : utilisez un .glb)');
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || size * nc;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const get = {
    5120: (o) => dv.getInt8(o), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true),
    5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5126: (o) => dv.getFloat32(o, true),
  }[acc.componentType];
  const norm = acc.normalized ? NORM[acc.componentType] : null;
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < nc; c++) {
      let v = get(base + i * stride + c * size);
      if (norm) v = norm(v);
      out[i * nc + c] = v;
    }
  }
  return out;
}

function nodeMatrix(n) {
  const m = new Matrix4();
  if (n.matrix) return m.fromArray(n.matrix);
  const t = n.translation || [0, 0, 0], r = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
  return m.compose(new Vector3(...t), new Quaternion(...r), new Vector3(...s));
}

function gltfParts(gltf, buffers, fileName) {
  const unsupported = (gltf.extensionsRequired || []).filter((e) => !['KHR_materials_unlit', 'KHR_texture_transform', 'KHR_mesh_quantization', 'KHR_materials_emissive_strength'].includes(e));
  if (unsupported.length) {
    const draco = unsupported.some((e) => /draco|meshopt/i.test(e));
    throw new Error(draco ? 'Maillage compressé (Draco / meshopt) non pris en charge : réexportez le fichier sans compression' : 'Extension glTF requise non prise en charge : ' + unsupported.join(', '));
  }
  const parts = [];
  const matColor = (mi) => {
    const m = gltf.materials && gltf.materials[mi];
    const f = m && m.pbrMetallicRoughness && m.pbrMetallicRoughness.baseColorFactor;
    if (!f) return null;
    const h = (x) => Math.round(Math.max(0, Math.min(1, Math.pow(x, 1 / 2.2))) * 255).toString(16).padStart(2, '0');
    return '#' + h(f[0]) + h(f[1]) + h(f[2]);
  };
  const meshPart = (meshIndex, matrix, name) => {
    const mesh = gltf.meshes[meshIndex];
    const prims = (mesh.primitives || []).filter((pr) => [undefined, 4, 5, 6].includes(pr.mode) && pr.attributes.POSITION !== undefined);
    prims.forEach((prim, k) => {
      const mat = gltf.materials && gltf.materials[prim.material];
      const pname = prims.length > 1 ? `${name || mesh.name || fileName}_${(mat && mat.name) || k + 1}` : (name || mesh.name || fileName);
      primPart(prim, matrix, pname, matColor(prim.material));
    });
  };
  // Couleur moyenne des sommets (COLOR_0), utilisée faute de couleur de matériau.
  const vertexColor = (prim) => {
    if (prim.attributes.COLOR_0 === undefined) return null;
    const acc = gltf.accessors[prim.attributes.COLOR_0];
    const C = readAccessor(gltf, buffers, prim.attributes.COLOR_0);
    const nc = NCOMP[acc.type];
    const norm = !acc.normalized && acc.componentType !== 5126 ? (acc.componentType === 5121 ? 255 : 65535) : 1;
    const sum = [0, 0, 0];
    const n = C.length / nc;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sum[k] += C[i * nc + k] / norm;
    // Valeurs reprises telles quelles (la plupart des exporteurs y écrivent des couleurs sRGB).
    const h = (x) => Math.round(Math.max(0, Math.min(1, x / n)) * 255).toString(16).padStart(2, "0");
    return n ? '#' + h(sum[0]) + h(sum[1]) + h(sum[2]) : null;
  };
  const primPart = (primIn, matrix, partName, colorIn) => {
    const color = colorIn || vertexColor(primIn);
    const pos = [], idx = [];
    const v = new Vector3();
    for (const prim of [primIn]) {
      const mode = prim.mode === undefined ? 4 : prim.mode;
      if (![4, 5, 6].includes(mode) || prim.attributes.POSITION === undefined) continue;
      const P = readAccessor(gltf, buffers, prim.attributes.POSITION);
      const base = pos.length / 3;
      for (let i = 0; i < P.length; i += 3) { v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(matrix); pos.push(v.x, v.y, v.z); }
      const n = P.length / 3;
      const I = prim.indices !== undefined ? readAccessor(gltf, buffers, prim.indices) : Array.from({ length: n }, (_, i) => i);
      if (mode === 4) for (let i = 0; i + 2 < I.length; i += 3) idx.push(base + I[i], base + I[i + 1], base + I[i + 2]);
      else if (mode === 5) for (let i = 0; i + 2 < I.length; i++) idx.push(...(i % 2 ? [I[i + 1], I[i], I[i + 2]] : [I[i], I[i + 1], I[i + 2]]).map((x) => base + x));
      else for (let i = 1; i + 1 < I.length; i++) idx.push(base + I[0], base + I[i], base + I[i + 1]);
    }
    // Un déterminant négatif retourne les faces : on les remet dans le bon sens.
    if (matrix.determinant() < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    if (idx.length) parts.push({ name: partName, color, pos: new Float32Array(pos), idx: new Uint32Array(idx) });
  };
  const nodes = gltf.nodes || [];
  const visit = (ni, parentM, depth) => {
    const n = nodes[ni];
    if (!n || depth > 64) return;
    const m = parentM.clone().multiply(nodeMatrix(n));
    if (n.mesh !== undefined) meshPart(n.mesh, m, n.name);
    for (const c of n.children || []) visit(c, m, depth + 1);
  };
  let roots;
  if (gltf.scenes && gltf.scenes.length) roots = gltf.scenes[gltf.scene || 0].nodes || [];
  else {
    const child = new Set(nodes.flatMap((n) => n.children || []));
    roots = nodes.map((_, i) => i).filter((i) => !child.has(i));
  }
  for (const r of roots) visit(r, new Matrix4(), 0);
  if (!parts.length && gltf.meshes) gltf.meshes.forEach((_, i) => meshPart(i, new Matrix4()));
  return finish(parts, fileName);
}

export function parseGLB(arrayBuffer, fileName = 'Maillage') {
  const dv = new DataView(arrayBuffer);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("Ce n'est pas un fichier GLB valide");
  if (dv.getUint32(4, true) !== 2) throw new Error('Seul glTF 2.0 est pris en charge');
  let off = 12, json = null, bin = null;
  const total = Math.min(dv.getUint32(8, true), dv.byteLength);
  while (off + 8 <= total) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const data = new Uint8Array(arrayBuffer, off + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data));
    else if (type === 0x004e4942 && !bin) bin = data;
    off += 8 + len;
  }
  if (!json) throw new Error('Bloc JSON absent du fichier GLB');
  const buffers = (json.buffers || []).map((b, i) => (b.uri ? (b.uri.startsWith('data:') ? b64ToBytes(b.uri.split(',')[1]) : null) : i === 0 ? bin : null));
  return gltfParts(json, buffers, fileName);
}

export function parseGLTF(text, fileName = 'Maillage') {
  const json = JSON.parse(text);
  const buffers = (json.buffers || []).map((b) => (b.uri && b.uri.startsWith('data:') ? b64ToBytes(b.uri.split(',')[1]) : null));
  return gltfParts(json, buffers, fileName);
}

// Écrit un .glb (un nœud et un maillage par pièce). Coordonnées déjà en Y vers le haut, en mètres.
export function writeGLB(parts) {
  const views = [], accessors = [], meshes = [], nodes = [];
  const chunks = [];
  let len = 0;
  const materials = [];
  const matByColor = new Map();
  const matIndex = (hex) => {
    const c = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.toLowerCase() : '#cccccc';
    if (!matByColor.has(c)) {
      const lin = [1, 3, 5].map((i) => Math.pow(parseInt(c.slice(i, i + 2), 16) / 255, 2.2));
      materials.push({ name: 'Couleur ' + c, pbrMetallicRoughness: { baseColorFactor: [...lin.map((x) => +x.toFixed(4)), 1], metallicFactor: 0.05, roughnessFactor: 0.6 } });
      matByColor.set(c, materials.length - 1);
    }
    return matByColor.get(c);
  };
  const addView = (arr, target) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    views.push({ buffer: 0, byteOffset: len, byteLength: bytes.length, target });
    chunks.push(bytes);
    len += bytes.length;
    const pad = (4 - (len % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); len += pad; }
    return views.length - 1;
  };
  parts.forEach((p, k) => {
    const n = p.pos.length / 3;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = p.pos[i * 3 + c]; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; }
    const pv = addView(p.pos instanceof Float32Array ? p.pos : new Float32Array(p.pos), 34962);
    accessors.push({ bufferView: pv, componentType: 5126, count: n, type: 'VEC3', min, max });
    const iv = addView(p.idx instanceof Uint32Array ? p.idx : new Uint32Array(p.idx), 34963);
    accessors.push({ bufferView: iv, componentType: 5125, count: p.idx.length, type: 'SCALAR' });
    meshes.push({ name: p.name, primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1, material: matIndex(p.color), mode: 4 }] });
    nodes.push({ name: p.name || 'Objet' + (k + 1), mesh: k });
  });
  const gltf = {
    asset: { version: '2.0', generator: 'FreeCAD Lite' },
    scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes,
    materials,
    accessors, bufferViews: views, buffers: [{ byteLength: len }],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jpad = (4 - (jsonBytes.length % 4)) % 4;
  if (jpad) { const j = new Uint8Array(jsonBytes.length + jpad).fill(0x20); j.set(jsonBytes); jsonBytes = j; }
  const total = 12 + 8 + jsonBytes.length + 8 + len;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let o = 20 + jsonBytes.length;
  dv.setUint32(o, len, true); dv.setUint32(o + 4, 0x004e4942, true);
  o += 8;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// Ouvre un fichier maillage d'après son nom ou son contenu.
export function parseMeshFile(name, arrayBuffer) {
  const base = name.replace(/\.[^.]+$/, '') || 'Maillage';
  const u8 = new Uint8Array(arrayBuffer);
  const isGLB = u8.length >= 4 && u8[0] === 0x67 && u8[1] === 0x6c && u8[2] === 0x54 && u8[3] === 0x46;
  if (isGLB) return parseGLB(arrayBuffer, base);
  const text = new TextDecoder().decode(u8);
  if (/\.gltf$/i.test(name) || /^\s*\{/.test(text)) return parseGLTF(text, base);
  if (/\.obj$/i.test(name) || /^\s*(#|v\s|o\s|g\s|mtllib)/m.test(text)) return parseOBJ(text, base);
  throw new Error('Format non reconnu (attendu : .obj, .glb ou .gltf)');
}

// ---------- Stockage compact d'une pièce dans le document ----------
export function packPart(p) {
  const nv = p.pos.length / 3, nt = p.idx.length;
  const buf = new ArrayBuffer(8 + nv * 12 + nt * 4);
  const dv = new DataView(buf);
  dv.setUint32(0, nv, true); dv.setUint32(4, nt, true);
  new Float32Array(buf, 8, nv * 3).set(p.pos);
  new Uint32Array(buf, 8 + nv * 12, nt).set(p.idx);
  const bytes = new Uint8Array(buf);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += Math.max(1, bytes.length >> 16)) { h ^= bytes[i]; h = Math.imul(h, 16777619) >>> 0; }
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { key: `m${h.toString(36)}_${bytes.length.toString(36)}`, b64: btoa(s) };
}

export function unpackPart(b64) {
  const bytes = b64ToBytes(b64);
  const dv = new DataView(bytes.buffer);
  const nv = dv.getUint32(0, true), nt = dv.getUint32(4, true);
  return { pos: new Float32Array(bytes.buffer.slice(8, 8 + nv * 12)), idx: new Uint32Array(bytes.buffer.slice(8 + nv * 12, 8 + nv * 12 + nt * 4)) };
}

// ---------- Outils de maillage ----------

// Soude les sommets distants de moins de « tol » et retire les triangles dégénérés ou en double.
export function weldMesh(pos, idx, tol = 0) {
  const n = pos.length / 3;
  const map = new Uint32Array(n);
  const keyOf = tol > 0
    ? (i) => `${Math.round(pos[i * 3] / tol)},${Math.round(pos[i * 3 + 1] / tol)},${Math.round(pos[i * 3 + 2] / tol)}`
    : (i) => `${pos[i * 3]},${pos[i * 3 + 1]},${pos[i * 3 + 2]}`;
  const seen = new Map();
  const out = [];
  for (let i = 0; i < n; i++) {
    const k = keyOf(i);
    let j = seen.get(k);
    if (j === undefined) { j = out.length / 3; seen.set(k, j); out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    map[i] = j;
  }
  const tris = new Map(); // triangle trié -> [indice dans la liste, orientation]
  const keep = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = map[idx[t]], b = map[idx[t + 1]], c = map[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    const s = [a, b, c].sort((x, y) => x - y);
    const k = s.join(',');
    // Orientation : rotation paire de (a,b,c) par rapport à l'ordre trié.
    const rot = (a === s[0] && b === s[1]) || (b === s[0] && c === s[1]) || (c === s[0] && a === s[1]);
    const prev = tris.get(k);
    if (prev) {
      if (prev.rot !== rot) { keep[prev.i] = null; tris.delete(k); } // faces opposées collées : faces internes
      continue;
    }
    tris.set(k, { i: keep.length, rot });
    keep.push([a, b, c]);
  }
  const tri = keep.filter(Boolean);
  const outIdx = new Uint32Array(tri.length * 3);
  tri.forEach((t, i) => outIdx.set(t, i * 3));
  return { pos: new Float32Array(out), idx: outIdx };
}

// Composantes connexes (par sommets communs, après soudure exacte). Renvoie des pièces { pos, idx }.
export function splitComponents(pos, idx, maxParts = 100) {
  const w = weldMesh(pos, idx, 0);
  const nv = w.pos.length / 3;
  const parent = new Int32Array(nv).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < w.idx.length; t += 3) {
    const a = find(w.idx[t]), b = find(w.idx[t + 1]), c = find(w.idx[t + 2]);
    if (a !== b) parent[a] = b;
    const b2 = find(b);
    if (find(c) !== b2) parent[find(c)] = b2;
  }
  const groups = new Map();
  for (let t = 0; t < w.idx.length; t += 3) {
    const r = find(w.idx[t]);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(t);
  }
  let list = [...groups.values()].sort((a, b) => b.length - a.length);
  if (list.length > maxParts) list = [...list.slice(0, maxParts - 1), list.slice(maxParts - 1).flat()];
  return list.map((tris) => {
    const map = new Map(), p = [], ix = new Uint32Array(tris.length * 3);
    tris.forEach((t, k) => {
      for (let j = 0; j < 3; j++) {
        const v = w.idx[t + j];
        let m = map.get(v);
        if (m === undefined) { m = p.length / 3; map.set(v, m); p.push(w.pos[v * 3], w.pos[v * 3 + 1], w.pos[v * 3 + 2]); }
        ix[k * 3 + j] = m;
      }
    });
    return { pos: new Float32Array(p), idx: ix };
  });
}

export function concatMeshes(list) {
  return mergeParts(list.map((m) => ({ pos: m.pos, idx: m.idx })), '');
}

// Réoriente les triangles pour que deux faces voisines parcourent leur arête commune en sens opposés.
export function orientMesh(idx) {
  const out = idx.slice();
  const nt = out.length / 3;
  const edges = new Map(); // arête non orientée -> triangles
  const key = (a, b) => (a < b ? a + ',' + b : b + ',' + a);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const e = key(out[t * 3 + k], out[t * 3 + (k + 1) % 3]);
    if (!edges.has(e)) edges.set(e, []);
    edges.get(e).push(t);
  }
  const done = new Uint8Array(nt);
  const has = (t, a, b) => { for (let k = 0; k < 3; k++) if (out[t * 3 + k] === a && out[t * 3 + (k + 1) % 3] === b) return true; return false; };
  for (let s = 0; s < nt; s++) {
    if (done[s]) continue;
    done[s] = 1;
    const stack = [s];
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const a = out[t * 3 + k], b = out[t * 3 + (k + 1) % 3];
        const nb = edges.get(key(a, b));
        if (nb.length !== 2) continue;
        const u = nb[0] === t ? nb[1] : nb[0];
        if (done[u]) continue;
        // La voisine doit contenir l'arête b→a ; sinon on la retourne.
        if (has(u, a, b)) { const x = out[u * 3 + 1]; out[u * 3 + 1] = out[u * 3 + 2]; out[u * 3 + 2] = x; }
        done[u] = 1;
        stack.push(u);
      }
    }
  }
  return out;
}

// Transforme une surface ouverte en solide d'épaisseur t (décalage selon les normales, bords refermés).
export function thickenMesh(pos, idx, t) {
  const w = weldMesh(pos, idx, 0);
  const tri = orientMesh(w.idx);
  const P = w.pos, nv = P.length / 3;
  const N = new Float64Array(nv * 3);
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) { N[v] += nx; N[v + 1] += ny; N[v + 2] += nz; }
  }
  const out = new Float32Array(nv * 6);
  out.set(P);
  for (let v = 0; v < nv; v++) {
    const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) out[(nv + v) * 3 + k] = P[v * 3 + k] - (N[v * 3 + k] / l) * t;
  }
  const faces = [];
  for (let i = 0; i < tri.length; i += 3) {
    faces.push(tri[i], tri[i + 1], tri[i + 2]);
    faces.push(tri[i] + nv, tri[i + 2] + nv, tri[i + 1] + nv);
  }
  // Arêtes de bord (une seule face) : on referme par des quadrilatères.
  const count = new Map();
  const key = (a, b) => (a < b ? a + ',' + b : b + ',' + a);
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) { const e = key(tri[i + k], tri[i + (k + 1) % 3]); count.set(e, (count.get(e) || 0) + 1); }
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = tri[i + k], b = tri[i + (k + 1) % 3];
    if (count.get(key(a, b)) !== 1) continue;
    faces.push(b, a, a + nv, b, a + nv, b + nv);
  }
  return { pos: out, idx: new Uint32Array(faces) };
}
