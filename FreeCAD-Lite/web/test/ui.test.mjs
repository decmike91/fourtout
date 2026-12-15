// Test de l'interface réelle (Chromium sans écran, format téléphone) avec captures.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { initGeom, torus, meshOf } from '../src/geom.js';
import { writeGLB, parseGLB } from '../src/meshio.js';
import { fileURLToPath } from 'node:url';

const exe = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const shots = process.env.SHOTS || '/tmp/fcl-shots';
mkdirSync(shots, { recursive: true });
const url = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const fail = (m) => { console.error('ÉCHEC :', m); process.exitCode = 1; };
const check = (c, m) => { if (!c) fail(m); else console.log('ok -', m); };

await page.goto(url);
await page.waitForFunction(() => window.fcReady === true, null, { timeout: 30000 });
await page.waitForTimeout(400);
await page.screenshot({ path: `${shots}/1-demarrage.png` });
const info = await page.evaluate(() => {
  const { doc } = window.fcApp;
  const b = doc.objects.find((o) => o.type === 'PartDesign::Body');
  return { n: doc.objects.length, vol: doc.cache.get(b.id).shape.volume(), err: doc.objects.filter((o) => doc.cache.get(o.id)?.error).map((o) => o.name) };
});
check(info.err.length === 0, 'exemple bride sans erreur ' + JSON.stringify(info.err));
check(info.vol > 20000 && info.vol < 30000, 'volume de la bride ' + info.vol.toFixed(0));

// Nouveau document, atelier Part Design, nouvelle esquisse XY.
await page.evaluate(() => { const a = window.fcApp; a.doc.load({ version: 1, name: 'Test', nextId: 1, objects: [], activeBody: null }); a.state.sel = null; a.setWorkbench('partdesign'); a.refresh(true); });
const tool = (label) => page.locator('#toolbar .tool', { hasText: label }).first().click();
await tool('Corps');
await tool('Esquisse');
await page.locator('#dialogBox button', { hasText: 'Créer' }).click();
await page.waitForTimeout(300);
check(await page.evaluate(() => !!window.fcApp.state.editing), 'éditeur d\'esquisse ouvert');

// Dessin d'un rectangle au doigt puis d'un cercle.
const box = await page.locator('#sketchCanvas').boundingBox();
const tapAt = async (x, y) => { await page.mouse.move(box.x + x, box.y + y); await page.mouse.down(); await page.mouse.move(box.x + x + 1, box.y + y); await page.mouse.up(); await page.waitForTimeout(60); };
await tool('Rectangle');
await tapAt(box.width * 0.2, box.height * 0.75);
await tapAt(box.width * 0.8, box.height * 0.3);
await tool('Cercle');
await tapAt(box.width * 0.5, box.height * 0.52);
await tapAt(box.width * 0.58, box.height * 0.52);
const sk = await page.evaluate(() => { const s = window.fcApp.doc.get(window.fcApp.state.editing).props; return { g: s.geo.length, c: s.constraints.length, dof: window.fcApp.editor.info.dof }; });
check(sk.g === 5 && sk.c === 4, `rectangle + cercle dessinés (${sk.g} géométries, ${sk.c} contraintes, ${sk.dof} ddl)`);

// Contrainte de rayon via la sélection du cercle.
await tool('Sélection');
await tapAt(box.width * 0.58, box.height * 0.52);
await tool('Rayon');
await page.waitForSelector('#dialogBox input');
await page.fill('#dialogBox input', '5');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(200);
const r = await page.evaluate(() => window.fcApp.doc.get(window.fcApp.state.editing).props.geo.find((g) => g.type === 'circle').r);
check(Math.abs(r - 5) < 1e-6, 'contrainte de rayon appliquée (r = ' + r + ')');
await page.screenshot({ path: `${shots}/2-esquisse.png` });

await tool('Fermer');
await page.waitForTimeout(200);
await tool('Protrusion');
await page.waitForSelector('#dialogBox input');
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/3-protrusion.png` });
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const pad = await page.evaluate(() => {
  const { doc } = window.fcApp;
  const b = doc.objects.find((o) => o.type === 'PartDesign::Body');
  const e = doc.cache.get(b.id);
  return { vol: e.shape ? e.shape.volume() : 0, err: e.error, feats: b.props.features.length };
});
check(pad.vol > 0 && !pad.err, `protrusion créée (volume ${pad.vol.toFixed(0)} mm³)`);
await page.locator('.tabs button', { hasText: 'Propriétés' }).click();
await page.waitForTimeout(200);
await page.screenshot({ path: `${shots}/4-proprietes.png` });

// Atelier Part : booléens.
await page.selectOption('#wb', 'part');
await tool('Cube');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await tool('Sphère');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await tool('Soustraire');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const bool = await page.evaluate(() => { const { doc } = window.fcApp; const o = doc.objects.find((x) => x.type === 'Part::Boolean'); const e = doc.cache.get(o.id); return { err: e.error, vol: e.shape?.volume() }; });
check(!bool.err && bool.vol > 0, `soustraction booléenne (volume ${bool.vol?.toFixed(0)} mm³)`);
await page.locator('.tabs button', { hasText: 'Modèle' }).click();
await page.screenshot({ path: `${shots}/5-part.png` });

// Annuler et paysage.
await page.click('#btnUndo');
await page.waitForTimeout(200);
check(await page.evaluate(() => !window.fcApp.doc.objects.some((x) => x.type === 'Part::Boolean')), 'annulation du booléen');
await page.setViewportSize({ width: 860, height: 412 });
await page.waitForTimeout(400);
await page.screenshot({ path: `${shots}/6-paysage.png` });


// Esquisse sur une face de la bride : silhouette affichée, puis glisser un point.
await page.setViewportSize({ width: 412, height: 860 });
await page.evaluate(() => { const a = window.fcApp; a.leaveSketch(false); });
await page.click('#btnMenu');
await page.locator('#menuList button', { hasText: 'bride' }).click();
await page.waitForTimeout(500);
await page.locator('#viewBtns button[data-v="top"]').click();
await page.waitForTimeout(300);
const vb = await page.locator('#view3d').boundingBox();
await page.mouse.click(vb.x + vb.width * 0.5 + vb.width * 0.17, vb.y + vb.height * 0.5 - vb.height * 0.02);
await page.waitForTimeout(200);
const face = await page.evaluate(() => window.fcApp.state.face);
check(face && face.isFace && Math.abs(face.normal[2] - 1) < 1e-6, 'face supérieure touchée ' + JSON.stringify(face?.normal));
await tool('Esquisse');
await page.locator('#dialogBox .plane', { hasText: 'Face sélectionnée' }).click();
await page.locator('#dialogBox button', { hasText: 'Créer' }).click();
await page.waitForTimeout(400);
const ul = await page.evaluate(() => window.fcApp.editor.underlay.length);
check(ul >= 1, 'silhouette de la pièce dans l\'esquisse sur face (' + ul + ' contours)');
await tool('Ligne');
const b2 = await page.locator('#sketchCanvas').boundingBox();
const tap2 = async (x, y) => { await page.mouse.move(b2.x + x, b2.y + y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(50); };
await tap2(100, 200); await tap2(250, 210); await tap2(250, 330); await tap2(100, 200);
const tri = await page.evaluate(() => { const s = window.fcApp.doc.get(window.fcApp.state.editing).props; return { g: s.geo.length, h: s.constraints.filter((c) => c.type === 'horizontal' || c.type === 'vertical').length }; });
check(tri.g === 3, `triangle fermé à la ligne continue (${tri.g} segments, ${tri.h} auto-contraintes)`);
await tool('Sélection');
await page.mouse.move(b2.x + 250, b2.y + 330); await page.mouse.down();
await page.mouse.move(b2.x + 280, b2.y + 360, { steps: 5 }); await page.mouse.up();
await page.waitForTimeout(100);
await page.screenshot({ path: `${shots}/7-esquisse-face.png` });
await tool('Fermer');
await tool('Cavité');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const pk = await page.evaluate(() => { const { doc } = window.fcApp; const p = doc.objects.filter((o) => o.type === 'PartDesign::Pocket').pop(); return doc.cache.get(p.id).error; });
check(!pk, 'cavité depuis l\'esquisse sur face ' + (pk || ''));
await page.locator('#viewBtns button[data-v="iso"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/8-cavite.png` });


// Arc (centre, départ, fin en glissant) puis modification d'une cote par double appui.
await tool('Esquisse');
await page.locator('#dialogBox .plane', { hasText: 'Plan XZ' }).click();
await page.locator('#dialogBox button', { hasText: 'Créer' }).click();
await page.waitForTimeout(300);
const b3 = await page.locator('#sketchCanvas').boundingBox();
const tap3 = async (x, y) => { await page.mouse.move(b3.x + x, b3.y + y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(50); };
await tool('Arc');
await tap3(200, 300); await tap3(300, 300);
await page.mouse.move(b3.x + 290, b3.y + 250); await page.mouse.down();
await page.mouse.move(b3.x + 250, b3.y + 215, { steps: 4 }); await page.mouse.move(b3.x + 200, b3.y + 200, { steps: 4 }); await page.mouse.up();
const arc = await page.evaluate(() => { const s = window.fcApp.doc.get(window.fcApp.state.editing).props; const g = s.geo.find((x) => x.type === 'arc'); if (!g) return null; const P = (id) => s.points.find((p) => p.id === id); return { s: P(g.s), e: P(g.e), c: P(g.c) }; });
check(arc && arc.s.x > arc.c.x && arc.e.y > arc.c.y, 'arc tracé dans le sens trigonométrique ' + JSON.stringify(arc));
await tool('Ligne');
await tap3(300, 300); await tap3(200, 200); await tap3(200, 200);
await tool('Sélection');
await tap3(250, 250);
await tool('Distance');
await page.waitForSelector('#dialogBox input');
await page.fill('#dialogBox input', '30');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(200);
const lab = await page.evaluate(() => window.fcApp.editor.labels.map((l) => ({ x: l.x + l.w / 2, y: l.y + l.h / 2 })).pop());
await tap3(lab.x, lab.y); await page.waitForTimeout(80); await tap3(lab.x, lab.y);
await page.waitForSelector('#dialogBox input');
await page.fill('#dialogBox input', '40');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(200);
const dist = await page.evaluate(() => { const s = window.fcApp.doc.get(window.fcApp.state.editing).props; const l = s.geo.find((g) => g.type === 'line'); const a = s.points.find((p) => p.id === l.p1), b = s.points.find((p) => p.id === l.p2); return Math.hypot(a.x - b.x, a.y - b.y); });
check(Math.abs(dist - 40) < 1e-6, 'cote modifiée par double appui (longueur ' + dist.toFixed(4) + ')');
await page.screenshot({ path: `${shots}/9-arc.png` });
await tool('Fermer');


// Maillages : ouvrir un .glb, le percer, importer un .obj, réexporter en GLB et OBJ.
await initGeom();
const tm = meshOf(torus(0.02, 0.006)); // tore de 2 cm en mètres, Y vers le haut après conversion
const tp = new Float32Array(tm.pos.length / tm.numProp * 3);
for (let i = 0; i < tp.length / 3; i++) { const x = tm.pos[i * tm.numProp], y = tm.pos[i * tm.numProp + 1], z = tm.pos[i * tm.numProp + 2]; tp[i * 3] = x; tp[i * 3 + 1] = z; tp[i * 3 + 2] = -y; }
writeFileSync(`${shots}/anneau.glb`, writeGLB([{ name: 'Anneau', pos: tp, idx: tm.tri }]));
writeFileSync(`${shots}/plaque.obj`, 'o Plaque\nv -30 -1 -30\nv 30 -1 -30\nv 30 -1 30\nv -30 -1 30\nf 1 2 3 4\n');
await page.click('#btnMenu');
let chooser = page.waitForEvent('filechooser');
await page.locator('#menuList button', { hasText: 'Ouvrir' }).click();
await (await chooser).setFiles(`${shots}/anneau.glb`);
await page.waitForFunction(() => window.fcApp.doc.objects.some((o) => o.type === 'Mesh::Import'), null, { timeout: 15000 });
await page.waitForTimeout(300);
const ring = await page.evaluate(() => { const { doc } = window.fcApp; const o = doc.objects[0]; const e = doc.cache.get(o.id); const b = e.shape.boundingBox(); return { n: doc.objects.length, name: doc.data.name, vol: e.shape.volume(), zmax: b.max[2], xmax: b.max[0] }; });
check(ring.n === 1 && ring.name === 'anneau' && Math.abs(ring.xmax - 26) < 0.1 && Math.abs(ring.zmax - 6) < 0.1, `GLB ouvert (mètres → mm, Y → Z) ${JSON.stringify(ring)}`);
await tool('Cylindre');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.evaluate(() => { const a = window.fcApp; const [m, c] = a.doc.objects; c.props.radius = 4; c.props.placement = { pos: [20, 0, -5], rot: [0, 0, 0] }; a.state.history = [m.id, c.id]; });
await tool('Soustraire');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const cut = await page.evaluate(() => { const { doc } = window.fcApp; const o = doc.objects.find((x) => x.type === 'Part::Boolean'); const e = doc.cache.get(o.id); return { err: e.error, vol: e.shape?.volume() }; });
check(!cut.err && cut.vol < ring.vol, `maillage percé par un booléen (${ring.vol.toFixed(0)} → ${cut.vol?.toFixed(0)} mm³)`);
await page.click('#btnMenu');
chooser = page.waitForEvent('filechooser');
await page.locator('#menuList button', { hasText: 'Importer un maillage' }).click();
await (await chooser).setFiles(`${shots}/plaque.obj`);
await page.waitForFunction(() => window.fcApp.doc.objects.filter((o) => o.type === 'Mesh::Import').length === 2, null, { timeout: 15000 });
const plate = await page.evaluate(() => { const { doc } = window.fcApp; const o = doc.objects.filter((x) => x.type === 'Mesh::Import')[1]; const e = doc.cache.get(o.id); return { open: !!e.mesh, warn: !!e.warning, name: o.name }; });
check(plate.open && plate.warn && plate.name === 'Plaque', 'OBJ ouvert importé dans le document (maillage non fermé signalé)');
await page.evaluate(() => window.fcApp.select(null));
await page.click('#btnMenu');
let dl = page.waitForEvent('download');
await page.locator('#menuList button', { hasText: 'Exporter en GLB' }).click();
const glbPath = `${shots}/export.glb`;
await (await dl).saveAs(glbPath);
const gb = readFileSync(glbPath);
const back = parseGLB(gb.buffer.slice(gb.byteOffset, gb.byteOffset + gb.length));
check(back.length === 2, `export GLB relu (${back.length} objets, ${gb.length} octets)`);
await page.click('#btnMenu');
dl = page.waitForEvent('download');
await page.locator('#menuList button', { hasText: 'Exporter en OBJ' }).click();
const objTxt = await (await dl).createReadStream().then((st) => new Promise((r) => { let d = ''; st.on('data', (c) => { d += c; }); st.on('end', () => r(d)); }));
check(/^o Plaque/m.test(objTxt) && /^f /m.test(objTxt), 'export OBJ');
await page.screenshot({ path: `${shots}/10-maillages.png` });
await page.waitForTimeout(700);
const persisted = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('fclite', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('autosave'); q.onsuccess = () => res(q.result ? q.result.length : 0); }; r.onerror = () => res(0); }));
check(persisted > 1000, `sauvegarde automatique avec les maillages (IndexedDB, ${persisted} caractères)`);


// Pièces d'un .glb d'un seul tenant : décomposer, sélection multiple, fusion, manipulation au doigt.
{
  const { Manifold } = (await import('../src/geom.js')).api();
  const a = Manifold.cube([0.02, 0.02, 0.02], true), b = Manifold.sphere(0.008, 32).translate([0.04, 0, 0]);
  const both = Manifold.compose([a, b]);
  const me = both.getMesh();
  const pos = new Float32Array(me.vertProperties.length / me.numProp * 3);
  for (let i = 0; i < pos.length / 3; i++) for (let j = 0; j < 3; j++) pos[i * 3 + j] = me.vertProperties[i * me.numProp + j];
  writeFileSync(`${shots}/robot.glb`, writeGLB([{ name: 'Robot', pos, idx: me.triVerts, color: '#3366cc' }]));
}
await page.click('#btnMenu');
chooser = page.waitForEvent('filechooser');
await page.locator('#menuList button', { hasText: 'Ouvrir' }).click();
await (await chooser).setFiles(`${shots}/robot.glb`);
await page.waitForFunction(() => window.fcApp.doc.data.name === 'robot', null, { timeout: 15000 });
await page.waitForTimeout(300);
const hint = await page.locator('#toast').textContent();
check(/2 pièces séparées/.test(hint), 'pièces détectées à l\'ouverture : ' + hint);
check(await page.evaluate(() => window.fcApp.doc.objects[0].props.color === '#3366cc'), 'couleur du matériau glTF reprise');
await tool('Décomposer');
await page.waitForTimeout(300);
const pcs = await page.evaluate(() => window.fcApp.doc.objects.filter((o) => o.type === 'Mesh::Import').map((o) => ({ id: o.id, name: o.name, solid: !!window.fcApp.doc.cache.get(o.id).shape })));
check(pcs.length === 2 && pcs.every((p) => p.solid), 'décomposition en 2 pièces solides ' + JSON.stringify(pcs));
// Sélection d'une pièce en la touchant dans la vue 3D.
const scr = await page.evaluate((id) => {
  const a = window.fcApp, v = a.viewer;
  const e = a.doc.cache.get(id).shape.boundingBox();
  const c = e.min.map((x, i) => (x + e.max[i]) / 2);
  const r = v.canvas.getBoundingClientRect();
  const THREE = v.camera.position.constructor; const p = new THREE(...c).project(v.camera);
  return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
}, pcs[1].id);
await page.mouse.click(scr.x, scr.y);
await page.waitForTimeout(150);
check(await page.evaluate((id) => window.fcApp.state.sel === id, pcs[1].id), 'pièce sélectionnée en la touchant dans la vue 3D');
// Déplacer au doigt avec la poignée (centre de la poignée).
await tool('Déplacer');
await page.waitForTimeout(200);
const before = await page.evaluate((id) => window.fcApp.doc.get(id).props.placement.pos.slice(), pcs[1].id);
const piv = await page.evaluate(() => {
  const v = window.fcApp.viewer; const r = v.canvas.getBoundingClientRect();
  const p = v.pivot.position.clone().project(v.camera);
  return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
});
await page.mouse.move(piv.x, piv.y); await page.mouse.down();
await page.mouse.move(piv.x + 30, piv.y + 10, { steps: 4 }); await page.mouse.move(piv.x + 60, piv.y + 20, { steps: 4 }); await page.mouse.up();
await page.waitForTimeout(300);
const after = await page.evaluate((id) => window.fcApp.doc.get(id).props.placement.pos.slice(), pcs[1].id);
check(JSON.stringify(after) !== JSON.stringify(before) && await page.evaluate((id) => window.fcApp.state.sel === id, pcs[1].id), `pièce déplacée au doigt ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
await page.screenshot({ path: `${shots}/11-deplacer.png` });
// Étirer (poignée simulée : facteur 2 en X autour du centre).
await tool('Étirer');
const vol0 = await page.evaluate((id) => window.fcApp.doc.cache.get(id).shape.volume(), pcs[1].id);
await page.evaluate(() => {
  const v = window.fcApp.viewer, t = v.gizmoTarget;
  const M = v.pivot.matrix.clone(), S = M.clone().makeScale(2, 1, 1);
  t.onCommit(M.clone().multiply(S).multiply(M.clone().invert()));
});
await page.waitForTimeout(200);
const vol1 = await page.evaluate((id) => window.fcApp.doc.cache.get(id).shape.volume(), pcs[1].id);
check(Math.abs(vol1 / vol0 - 2) < 1e-3, `pièce étirée ×2 en X (volume ${vol0.toFixed(0)} → ${vol1.toFixed(0)})`);
await tool('Étirer');
// Ajouter un cylindre, sélection multiple de trois pièces, fusion.
await tool('Cylindre');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await tool('Multiple');
await page.locator('.tabs button', { hasText: 'Modèle' }).click();
for (const name of [pcs[0].name, pcs[1].name]) // le cylindre reste sélectionné en passant en mode multiple
  await page.locator('.tree-row', { hasText: name }).first().click();
check(await page.evaluate(() => window.fcApp.state.sels.length === 3), 'trois pièces sélectionnées');
await page.locator('.tabs button', { hasText: 'Propriétés' }).click();
await page.screenshot({ path: `${shots}/12-multiple.png` });
await page.locator('#props .act', { hasText: 'Fusionner' }).click();
await page.waitForTimeout(300);
const fused = await page.evaluate(() => { const { doc } = window.fcApp; const o = doc.objects.find((x) => x.type === 'Part::Boolean'); const e = doc.cache.get(o.id); return { tools: o.props.tools.length, err: e.error, vis: doc.displayShapes().length }; });
check(fused.tools === 2 && !fused.err && fused.vis === 1, 'fusion des trois pièces ' + JSON.stringify(fused));
await tool('Multiple');
await page.locator('.tabs button', { hasText: 'Modèle' }).click();
await page.locator('#viewBtns button[data-v="iso"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/13-fusion.png` });


// Fichier à nombreuses pièces nommées : groupes, recherche, poignée sur un groupe, épaisseur.
{
  const { Manifold } = (await import('../src/geom.js')).api();
  const parts = [];
  for (let i = 0; i < 16; i++) {
    const m = Manifold.cube([0.01, 0.01, 0.01], true).translate([i * 0.02, 0, 0]).getMesh();
    const pos = new Float32Array(m.vertProperties.length / m.numProp * 3);
    for (let k = 0; k < pos.length / 3; k++) for (let j = 0; j < 3; j++) pos[k * 3 + j] = m.vertProperties[k * m.numProp + j];
    parts.push({ name: (i < 8 ? 'AR1_piece' : 'AV1_piece') + i, pos, idx: m.triVerts });
  }
  parts.push({ name: 'pont_plat', pos: new Float32Array([0, 0.05, 0, 0.1, 0.05, 0, 0.1, 0.05, 0.1, 0, 0.05, 0.1]), idx: new Uint32Array([0, 2, 1, 0, 3, 2]) });
  writeFileSync(`${shots}/navire.glb`, writeGLB(parts));
}
await page.click('#btnMenu');
chooser = page.waitForEvent('filechooser');
await page.locator('#menuList button', { hasText: 'Ouvrir' }).click();
await (await chooser).setFiles(`${shots}/navire.glb`);
await page.waitForFunction(() => window.fcApp.doc.data.name === 'navire', null, { timeout: 15000 });
await page.waitForTimeout(300);
const grp = await page.evaluate(() => window.fcApp.doc.objects.filter((o) => o.type === 'App::Group').map((g) => g.name + ':' + g.props.items.length).join(' '));
check(grp === 'AR1:8 AV1:8', '17 pièces séparées, rangées en groupes ' + grp);
check(await page.locator('.tree-row').count() === 3, 'groupes repliés dans l\'arborescence');
await page.fill('#tree .tree-search', 'piece1');
await page.waitForTimeout(150);
check(await page.locator('.tree-row').count() === 7, 'recherche par nom (piece1, piece10…15)');
await page.fill('#tree .tree-search', '');
await page.locator('.tree-row', { hasText: 'AV1' }).click();
await tool('Déplacer');
const gm = await page.evaluate(() => {
  const a = window.fcApp, v = a.viewer, g = a.doc.get(a.state.sel);
  v.gizmoTarget.onCommit(v.pivot.matrix.clone().makeTranslation(0, 0, 50));
  return a.doc.childrenOf(g).filter((id) => a.doc.get(id).props.placement.pos[2] === 50).length;
});
check(gm === 8, 'groupe entier déplacé avec la poignée');
await tool('Déplacer');
const thick = await page.evaluate(() => { const a = window.fcApp; const o = a.doc.objects.find((x) => x.name === 'pont_plat'); const before = !!a.doc.cache.get(o.id).mesh; o.props.thickness = 5; a.refresh(); return { before, vol: a.doc.cache.get(o.id).shape?.volume() }; });
check(thick.before && Math.abs(thick.vol - 100 * 100 * 5) < 1, 'surface ouverte épaissie en solide (' + thick.vol + ' mm³)');
await page.locator('.tree-row', { hasText: 'AV1' }).click();
await page.locator('.tabs button', { hasText: 'Propriétés' }).click();
await page.locator('#props .act', { hasText: 'Sélectionner les pièces' }).click();
check(await page.evaluate(() => window.fcApp.state.sels.length === 8 && window.fcApp.state.multi), 'sélection des pièces d\'un groupe');
await page.locator('#props .act', { hasText: 'Fusionner' }).click();
await page.waitForTimeout(300);
const fu = await page.evaluate(() => { const a = window.fcApp; const u = a.doc.objects.find((o) => o.type === 'Part::Boolean'); return { err: a.doc.cache.get(u.id).error, inGroup: a.doc.groupOf(u.id)?.name }; });
check(!fu.err && fu.inGroup === 'AV1', 'fusion des pièces du groupe, rangée dans le groupe ' + JSON.stringify(fu));
await tool('Multiple');
await page.locator('.tabs button', { hasText: 'Modèle' }).click();


// Booléens entre objets non solides : deux esquisses (2D) puis une surface ouverte et un cylindre.
await page.evaluate(async () => {
  const a = window.fcApp;
  a.doc.load({ version: 1, name: 'NonSolides', nextId: 1, objects: [], activeBody: null });
  a.state.sel = null; a.setWorkbench('sketcher'); a.refresh(true);
});
await page.evaluate(async () => {
  const { doc } = window.fcApp;
  const mk = (pts) => {
    const props = { points: [{ id: 0, x: 0, y: 0 }], geo: [], constraints: [], nextId: 1, support: { mode: 'XY', offset: 0 } };
    pts.forEach((p, i) => props.points.push({ id: i + 1, x: p[0], y: p[1] }));
    pts.forEach((p, i) => props.geo.push({ id: 10 + i, type: 'line', p1: i + 1, p2: ((i + 1) % pts.length) + 1 }));
    return doc.add('Sketcher::Sketch', props);
  };
  mk([[0, 0], [40, 0], [40, 20], [0, 20]]); mk([[20, 0], [60, 0], [60, 20], [20, 20]]);
  window.fcApp.refresh(true);
});
await tool('Multiple');
await page.locator('.tabs button', { hasText: 'Modèle' }).click();
await page.locator('.tree-row', { hasText: 'Esquisse' }).nth(0).click();
await page.locator('.tree-row', { hasText: 'Esquisse001' }).click();
await tool('Diff. sym.');
await page.waitForTimeout(300);
const x2 = await page.evaluate(() => { const { doc } = window.fcApp; const b = doc.objects.find((o) => o.type === 'Part::Boolean'); const e = doc.cache.get(b.id); return { area: e.area, err: e.error, hidden: doc.objects.filter((o) => o.type === 'Sketcher::Sketch').every((o) => !o.visible) }; });
check(!x2.err && Math.abs(x2.area - 800) < 1e-6 && x2.hidden, 'différence symétrique de deux esquisses : forme 2D de 800 mm² ' + JSON.stringify(x2));
await tool('Multiple');
await tool('Extrusion');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const ev = await page.evaluate(() => { const { doc } = window.fcApp; const o = doc.objects.find((x) => x.type === 'Part::Extrusion'); return doc.cache.get(o.id).shape?.volume(); });
check(Math.abs(ev - 8000) < 1e-3, 'extrusion de la forme 2D (' + ev + ' mm³)');
await page.screenshot({ path: `${shots}/14-esquisses.png` });
// Surface ouverte moins cylindre.
await page.evaluate(() => {
  const a = window.fcApp; a.doc.load({ version: 1, name: 'Surface', nextId: 1, objects: [], activeBody: null }); a.state.sel = null; a.setWorkbench('part'); a.refresh(true);
});
await page.click('#btnMenu');
chooser = page.waitForEvent('filechooser');
await page.locator('#menuList button', { hasText: 'Importer un maillage' }).click();
await (await chooser).setFiles(`${shots}/plaque.obj`);
await page.waitForFunction(() => window.fcApp.doc.objects.length === 1, null, { timeout: 15000 });
await tool('Cylindre');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.evaluate(() => { const a = window.fcApp; const [m, c] = a.doc.objects; c.props.radius = 8; c.props.placement = { pos: [0, 0, -10], rot: [0, 0, 0], scale: [1, 1, 1] }; a.state.history = [m.id, c.id]; a.refresh(); });
await tool('Soustraire');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const sc = await page.evaluate(() => { const { doc } = window.fcApp; const b = doc.objects.find((o) => o.type === 'Part::Boolean'); const e = doc.cache.get(b.id); return { err: e.error, vol: e.shape?.volume(), note: e.note }; });
check(!sc.err && Math.abs(sc.vol - (3600 - Math.PI * 64) * 1) < 2 && /1 mm/.test(sc.note), 'surface ouverte percée par un cylindre ' + JSON.stringify(sc));
await page.locator('#viewBtns button[data-v="iso"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/15-surface-percee.png` });


// Aligner et uniformiser les épaisseurs.
await page.evaluate(() => {
  const a = window.fcApp; a.doc.load({ version: 1, name: 'Planches', nextId: 1, objects: [], activeBody: null }); a.state.sel = null; a.setWorkbench('part');
  const pl = (x, y, z) => ({ pos: [x, y, z], rot: [0, 0, 0], scale: [1, 1, 1] });
  a.doc.add('Part::Box', { length: 60, width: 20, height: 4, placement: pl(0, 0, 3) }, 'Planche');
  a.doc.add('Part::Box', { length: 50, width: 20, height: 7, placement: pl(0, 30, 11) }, 'Planche');
  a.doc.add('Part::Box', { length: 40, width: 20, height: 2.5, placement: pl(5, 60, -6) }, 'Planche');
  a.refresh(true);
});
await tool('Multiple');
await page.locator('.tabs button', { hasText: 'Modèle' }).click();
for (const n of ['Planche', 'Planche001', 'Planche002']) await page.locator('.tree-row').filter({ has: page.locator('.name', { hasText: new RegExp('^' + n + '$') }) }).click();
await tool('Aligner');
await page.waitForSelector('#dialogBox .seg');
await page.screenshot({ path: `${shots}/16-aligner.png` });
await page.locator('#dialogBox button', { hasText: /^Aligner$/ }).click();
await page.waitForTimeout(300);
const zs = await page.evaluate(() => window.fcApp.doc.objects.map((o) => +window.fcApp.doc.cache.get(o.id).shape.boundingBox().min[2].toFixed(4)));
check(zs.every((z) => z === 3), 'planches alignées en bas sur la première ' + JSON.stringify(zs));
await tool('Épaisseur');
await page.waitForSelector('#dialogBox .cons-row');
const cur = await page.locator('#dialogBox .cons-row b').allTextContents();
check(cur.join('|') === '4 mm (Z)|7 mm (Z)|2,5 mm (Z)', 'épaisseurs actuelles affichées ' + cur.join(' | '));
await page.fill('#dialogBox input[type=number]', '5');
await page.locator('#dialogBox .seg button', { hasText: 'Côté minimum' }).click();
await page.screenshot({ path: `${shots}/17-epaisseur.png` });
await page.locator('#dialogBox button', { hasText: 'Appliquer' }).click();
await page.waitForTimeout(300);
const th = await page.evaluate(() => window.fcApp.doc.objects.map((o) => { const b = window.fcApp.doc.cache.get(o.id).shape.boundingBox(); return [+b.min[2].toFixed(4), +b.max[2].toFixed(4)]; }));
check(th.every(([a, b]) => a === 3 && b === 8), 'trois planches à 5 mm, posées au même niveau ' + JSON.stringify(th));
await page.locator('#viewBtns button[data-v="iso"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/18-planches.png` });
await tool('Multiple');


// Tenon-mortaise entre deux pièces qui se touchent, puis filetages.
await page.evaluate(() => {
  const a = window.fcApp; a.doc.load({ version: 1, name: 'Assemblage', nextId: 1, objects: [], activeBody: null }); a.state.sel = null; a.setWorkbench('part');
  const pl = (x, y, z) => ({ pos: [x, y, z], rot: [0, 0, 0], scale: [1, 1, 1] });
  a.doc.add('Part::Box', { length: 100, width: 30, height: 60, placement: pl(0, 15, 70), color: '#c8915a' }, 'Traverse');
  a.doc.add('Part::Box', { length: 40, width: 60, height: 200, placement: pl(100, 0, 0), color: '#a0703f' }, 'Montant');
  a.refresh(true);
});
await tool('Multiple');
await page.locator('.tabs button', { hasText: 'Modèle' }).click();
await page.locator('.tree-row', { hasText: 'Traverse' }).click();
await page.locator('.tree-row', { hasText: 'Montant' }).click();
await tool('Multiple');
await page.evaluate(() => { const a = window.fcApp; a.state.multi = true; a.select(a.doc.objects[1].id); a.state.multi = false; });
await page.evaluate(() => { const a = window.fcApp; a.state.sels = [a.doc.objects[0].id, a.doc.objects[1].id]; a.state.sel = a.doc.objects[1].id; });
await tool('Tenon-mortaise');
await page.waitForSelector('#dialogBox input');
await page.locator('#dialogBox label.field', { hasText: 'Cheville' }).locator('input').fill('8');
await page.locator('#dialogBox label.field', { hasText: 'Cheville' }).locator('input').dispatchEvent('change');
await page.waitForTimeout(400);
await page.screenshot({ path: `${shots}/19-tenon-dialogue.png` });
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const tmo = await page.evaluate(() => {
  const { doc } = window.fcApp;
  const t = doc.objects.find((o) => o.type === 'Part::Tenon'), m = doc.objects.find((o) => o.type === 'Part::Mortise');
  const et = doc.cache.get(t.id), em = doc.cache.get(m.id);
  return { err: et.error || em.error, dims: et.dims, inter: et.shape.intersect(em.shape).volume(), shown: doc.displayShapes().length };
});
check(!tmo.err && Math.abs(tmo.dims.thickness - 10) < 1e-6 && tmo.inter < 1e-3 && tmo.shown === 2, 'tenon-mortaise avec cheville ' + JSON.stringify(tmo));
// Écarter le tenon pour voir la mortaise.
await page.evaluate(() => { const a = window.fcApp; const t = a.doc.objects.find((o) => o.type === 'Part::Tenon'); t.props.placement = { pos: [-60, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }; a.refresh(true); a.viewer.setView('iso'); });
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/20-tenon-mortaise.png` });
// Vis M8 et écrou.
await page.evaluate(() => { const a = window.fcApp; a.doc.load({ version: 1, name: 'Visserie', nextId: 1, objects: [], activeBody: null }); a.state.sel = null; a.state.face = null; a.refresh(true); });
await tool('Filetage');
await page.waitForSelector('#dialogBox select');
await page.locator('#dialogBox label.field', { hasText: 'Dimension' }).locator('select').selectOption('M8');
await page.waitForTimeout(600);
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await tool('Filetage');
await page.waitForSelector('#dialogBox select');
await page.locator('#dialogBox label.field', { hasText: 'Pièce' }).locator('select').selectOption('nut');
await page.locator('#dialogBox label.field', { hasText: 'Dimension' }).locator('select').selectOption('M8');
await page.waitForTimeout(600);
await page.locator('#dialogBox .placement input').nth(2).fill('8'); // hauteur quelconque : le filet se met en phase
await page.locator('#dialogBox .placement input').nth(2).dispatchEvent('change');
await page.waitForTimeout(600);
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const vs = await page.evaluate(() => { const { doc } = window.fcApp; const [v, e] = doc.objects; const sv = doc.cache.get(v.id).shape, se = doc.cache.get(e.id).shape; return { d: [v.props.diameter, v.props.pitch, e.props.diameter], inter: sv.intersect(se).volume(), err: doc.cache.get(v.id).error || doc.cache.get(e.id).error }; });
check(!vs.err && vs.d.join() === '8,1.25,8' && vs.inter < 1e-3, 'vis et écrou M8 vissés sans interférence ' + JSON.stringify(vs));
await page.locator('#viewBtns button[data-v="fit"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/21-visserie.png` });
// Trou taraudé dans une face touchée.
await page.evaluate(() => { const a = window.fcApp; a.doc.load({ version: 1, name: 'Taraudage', nextId: 1, objects: [], activeBody: null }); a.doc.add('Part::Box', { length: 30, width: 30, height: 12 }, 'Bloc'); a.state.sel = null; a.refresh(true); a.viewer.setView('top'); });
await page.waitForTimeout(300);
const vb2 = await page.locator('#view3d').boundingBox();
await page.mouse.click(vb2.x + vb2.width / 2, vb2.y + vb2.height / 2);
await page.waitForTimeout(200);
await tool('Filetage');
await page.waitForSelector('#dialogBox select');
await page.waitForTimeout(500);
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const tpo = await page.evaluate(() => { const { doc } = window.fcApp; const t = doc.objects.find((o) => o.type === 'Part::Thread'); const e = doc.cache.get(t.id); return { kind: t.props.kind, err: e.error, vol: e.shape?.volume(), shown: doc.displayShapes().map((s) => s.name) }; });
check(tpo.kind === 'tap' && !tpo.err && tpo.vol < 30 * 30 * 12 - 100 && tpo.shown.length === 1, 'trou taraudé M6 dans la face touchée ' + JSON.stringify(tpo));
await page.locator('#viewBtns button[data-v="iso"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${shots}/22-taraudage.png` });

check(errors.length === 0, 'aucune erreur JavaScript ' + (errors.length ? JSON.stringify(errors) : ''));
await browser.close();
