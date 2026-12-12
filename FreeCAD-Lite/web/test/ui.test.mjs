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

check(errors.length === 0, 'aucune erreur JavaScript ' + (errors.length ? JSON.stringify(errors) : ''));
await browser.close();
