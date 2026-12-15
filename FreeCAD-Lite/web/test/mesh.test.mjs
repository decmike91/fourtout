// Tests des maillages : lecture OBJ / GLB / glTF, écriture GLB, objets « Maillage importé ».
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import { initGeom } from '../src/geom.js';
import { parseOBJ, parseGLB, parseGLTF, writeGLB, writeOBJ, parseMeshFile, packPart, unpackPart } from '../src/meshio.js';
import { Doc } from '../src/model.js';

await initGeom();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-4, m = '') => assert.ok(Math.abs(a - b) < e, `${m} ${a} ≈ ${b}`);

// Cube de côté 2 en quadrilatères, indices négatifs dans la dernière face, deux groupes.
const CUBE = `# cube
v 0 0 0
v 2 0 0
v 2 2 0
v 0 2 0
v 0 0 2
v 2 0 2
v 2 2 2
v 0 2 2
o Cube
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 2/1 3/1 7/1 6/1
f 3//1 4//1 8//1 7//1
f -4 -1 -5 -8
`;

await t('OBJ : quadrilatères, indices négatifs, v/vt/vn', () => {
  const parts = parseOBJ(CUBE, 'cube');
  assert.equal(parts.length, 1);
  assert.equal(parts[0].name, 'Cube');
  assert.equal(parts[0].idx.length, 36);
  assert.equal(parts[0].pos.length, 24);
});

await t('OBJ : plusieurs objets', () => {
  const two = CUBE + 'o Second\nv 5 5 5\nv 6 5 5\nv 5 6 5\nf 9 10 11\n';
  const parts = parseOBJ(two, 'x');
  assert.equal(parts.length, 2);
  assert.equal(parts[1].idx.length, 3);
  assert.equal(parts[1].pos.length, 9);
});

await t('GLB : écriture valide (Khronos glTF Validator) et relecture', async () => {
  const p = parseOBJ(CUBE)[0];
  const glb = writeGLB([{ name: 'Cube', pos: p.pos, idx: p.idx }]);
  const report = await validator.validateBytes(glb);
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages.slice(0, 3)));
  const back = parseGLB(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength));
  assert.equal(back.length, 1);
  assert.deepEqual(Array.from(back[0].idx), Array.from(p.idx));
  assert.deepEqual(Array.from(back[0].pos), Array.from(p.pos));
});

await t('glTF : nœuds avec transformation, indices 16 bits, base64 intégré', () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const idx = new Uint16Array([0, 1, 2, 0]);
  const bin = new Uint8Array(36 + 8);
  bin.set(new Uint8Array(pos.buffer), 0); bin.set(new Uint8Array(idx.buffer), 36);
  const gltf = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ children: [1], translation: [10, 0, 0] }, { mesh: 0, scale: [2, 2, 2], name: 'Tri' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
    buffers: [{ byteLength: bin.length, uri: 'data:application/octet-stream;base64,' + Buffer.from(bin).toString('base64') }],
  };
  const parts = parseGLTF(JSON.stringify(gltf));
  assert.equal(parts[0].name, 'Tri');
  assert.deepEqual(Array.from(parts[0].pos), [10, 0, 0, 12, 0, 0, 10, 2, 0]);
  assert.throws(() => parseGLTF(JSON.stringify({ ...gltf, extensionsRequired: ['KHR_draco_mesh_compression'] })), /Draco/);
});

await t('détection du format', () => {
  const p = parseOBJ(CUBE)[0];
  const glb = writeGLB([p]);
  assert.equal(parseMeshFile('sans-extension', glb.buffer.slice(0)).length, 1);
  assert.equal(parseMeshFile('a.obj', new TextEncoder().encode(CUBE).buffer).length, 1);
  assert.throws(() => parseMeshFile('a.txt', new TextEncoder().encode('bonjour').buffer), /Format non reconnu/);
});

await t('stockage compact', () => {
  const p = parseOBJ(CUBE)[0];
  const { key, b64 } = packPart(p);
  const q = unpackPart(b64);
  assert.ok(key.startsWith('m'));
  assert.deepEqual(Array.from(q.pos), Array.from(p.pos));
  assert.deepEqual(Array.from(q.idx), Array.from(p.idx));
});

await t('maillage fermé : solide, axe Y, échelle, origine, booléen', () => {
  const d = new Doc();
  const { key, b64 } = packPart(parseOBJ(CUBE)[0]);
  d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Y', scale: 10, origin: 'floor', simplify: 0 });
  d.recompute();
  const e = d.cache.get(m.id);
  assert.equal(e.error, null);
  near(e.shape.volume(), 8000, 1e-3);
  const bb = e.shape.boundingBox();
  near(bb.min[2], 0); near(bb.max[2], 20); near(bb.min[0], -10); near(bb.max[1], 10);
  const cyl = d.add('Part::Cylinder', { radius: 3, height: 40, placement: { pos: [0, 0, -5], rot: [0, 0, 0] } });
  const cut = d.add('Part::Boolean', { op: 'cut', base: m.id, tool: cyl.id });
  d.recompute();
  near(d.cache.get(cut.id).shape.volume(), 8000 - Math.PI * 9 * 20, 5);
  // Axe Y : la face y=2 du fichier devient z=2.
  m.props.up = 'Y'; m.props.scale = 1; m.props.origin = 'file'; d.recompute();
  const b2 = d.cache.get(m.id).shape.boundingBox();
  near(b2.min[1], -2); near(b2.max[2], 2);
  m.props.scale = 10; m.props.origin = 'floor'; d.recompute();
  // Sauvegarde complète puis relecture dans un nouveau document.
  const v1 = d.cache.get(cut.id).shape.volume();
  const d2 = new Doc(); d2.load(d.serialize()); d2.recompute();
  near(d2.cache.get(cut.id).shape.volume(), v1, 1e-6);
  assert.ok(!d.snapshot().includes(b64.slice(0, 40)), 'les maillages ne sont pas copiés dans l\'historique');
});

await t('maillage fermé aux faces inversées', () => {
  const p = parseOBJ(CUBE)[0];
  for (let i = 0; i < p.idx.length; i += 3) [p.idx[i + 1], p.idx[i + 2]] = [p.idx[i + 2], p.idx[i + 1]];
  const d = new Doc();
  const { key, b64 } = packPart(p); d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', simplify: 0 });
  d.recompute();
  near(d.cache.get(m.id).shape.volume(), 8, 1e-6);
});

await t('maillage ouvert : affichage, export et booléens par épaississement', () => {
  const p = parseOBJ(CUBE.split('\n').filter((l) => !l.startsWith('f -4')).join('\n'))[0];
  const d = new Doc();
  const { key, b64 } = packPart(p); d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', simplify: 0, placement: { pos: [100, 0, 0], rot: [0, 0, 0] } });
  const box = d.add('Part::Box');
  const b = d.add('Part::Boolean', { op: 'fuse', base: m.id, tool: box.id });
  d.recompute();
  const e = d.cache.get(m.id);
  assert.equal(e.error, null);
  assert.ok(e.mesh && e.warning);
  near(e.mesh.pos[0], 100);
  const eb = d.cache.get(b.id);
  assert.equal(eb.error, null, eb.error);
  assert.ok(eb.shape && eb.note, 'union calculée avec une surface épaissie');
  b.props.op = 'cut'; d.recompute();
  assert.equal(d.cache.get(b.id).error, null, 'soustraction possible sur une surface ouverte');
  d.remove(b.id); d.recompute();
  assert.equal(d.displayShapes().length, 2);
  assert.ok(writeOBJ([{ name: 'x', pos: e.mesh.pos, idx: e.mesh.tri }]).includes('f 1'));
});

await t('soudure : un maillage à coutures redevient un solide', async () => {
  const { weldMesh } = await import('../src/meshio.js');
  const p = parseOBJ(CUBE)[0];
  // Sommets dupliqués par face et décalés de 1e-4 (couture de textures).
  const pos = [], idx = [];
  for (let t = 0; t < p.idx.length; t++) { const v = p.idx[t]; pos.push(p.pos[v * 3] + (t % 3) * 1e-4, p.pos[v * 3 + 1], p.pos[v * 3 + 2]); idx.push(t); }
  const d = new Doc();
  const { key, b64 } = packPart({ pos: new Float32Array(pos), idx: new Uint32Array(idx) }); d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', simplify: 0, weld: 0 });
  d.recompute();
  assert.ok(d.cache.get(m.id).mesh, 'ouvert avant soudure');
  m.props.weld = 0.01; d.recompute();
  near(d.cache.get(m.id).shape.volume(), 8, 1e-2);
  const w = weldMesh(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0]), new Uint32Array([0, 1, 2, 3, 2, 1, 1, 1, 2]));
  assert.equal(w.idx.length, 0, 'faces opposées collées et triangles dégénérés retirés');
});

await t('décomposer, dupliquer, union de plusieurs outils, étirement', async () => {
  const { matrixToPlacement, placementMatrix } = await import('../src/model.js');
  const two = CUBE + 'v 10 0 0\nv 11 0 0\nv 11 1 0\nv 10 1 0\nv 10 0 1\nv 11 0 1\nv 11 1 1\nv 10 1 1\n' +
    'f 9 12 11 10\nf 13 14 15 16\nf 9 10 14 13\nf 10 11 15 14\nf 11 12 16 15\nf 12 9 13 16\n';
  const p = parseOBJ(two)[0];
  const d = new Doc();
  const { key, b64 } = packPart(p); d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', simplify: 0, weld: 0, color: '#ff0000' });
  d.recompute();
  const parts = d.decompose(m.id);
  assert.equal(parts.length, 2);
  assert.equal(d.get(m.id), undefined, 'l\'original est remplacé');
  d.recompute();
  near(d.cache.get(parts[0].id).shape.volume(), 8, 1e-4);
  near(d.cache.get(parts[1].id).shape.volume(), 1, 1e-4);
  assert.deepEqual(parts[1].props.placement.pos, [10.5, 0.5, 0.5]);
  assert.equal(parts[1].props.color, '#ff0000');
  const cp = d.duplicate(parts[1].id);
  cp.props.placement.pos = [0.5, 0.5, 2.5];
  cp.props.placement.scale = [2, 1, 3]; // étiré : 2 × 1 × 3
  d.recompute();
  near(d.cache.get(cp.id).shape.volume(), 6, 1e-4);
  const u = d.add('Part::Boolean', { op: 'fuse', base: parts[0].id, tools: [parts[1].id, cp.id] });
  d.recompute();
  near(d.cache.get(u.id).shape.volume(), 8 + 1 + 6 - 1.5, 1e-3); // recouvrement de 1,5 avec le cube
  const pl = { pos: [1, 2, 3], rot: [10, 20, 30], scale: [1, 2, 3] };
  const back = matrixToPlacement(placementMatrix(pl));
  back.pos.forEach((v, i) => near(v, pl.pos[i])); back.rot.forEach((v, i) => near(v, pl.rot[i], 1e-3)); back.scale.forEach((v, i) => near(v, pl.scale[i]));
});

console.log(`\n${n} tests réussis`);
