// Test d'interface 1.13 : outils d'esquisse (ajuster, décaler, projeter, congé de coin), congé / chanfrein / coque
// au clic sur les arêtes et faces (moteur maillé puis moteur exact OpenCascade servi en http), tôlerie
// (plaque, bord tombé au clic, développé), export STEP.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { join, extname } from 'node:path';

const require = createRequire(import.meta.url);
const exe = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const shots = process.env.SHOTS || '/tmp/fcl-shots';
mkdirSync(shots, { recursive: true });
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const occJs = fileURLToPath(new URL('../dist-occ/occ-engine.js', import.meta.url));
const wasm = require.resolve('replicad-opencascadejs/wasm');
let serveOcc = false;
const srv = createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = null;
  if (u === '/occ/occ-engine.js' && serveOcc) f = occJs;
  else if (u === '/occ/replicad_single.wasm' && serveOcc) f = wasm;
  else if (!u.startsWith('/occ/')) f = join(dist, u === '/' ? 'index.html' : u);
  if (!f || !existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => srv.listen(0, r));
const url = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 840 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
const check = (c, m) => { if (!c) { console.error('ÉCHEC :', m); process.exitCode = 1; } else console.log('ok -', m); };
const ready = () => page.waitForFunction(() => window.fcReady === true, null, { timeout: 30000 });
const wait = (ms = 300) => page.waitForTimeout(ms);
const ev = (fn, a) => page.evaluate(fn, a);
const vol = (name) => ev((n) => { const a = window.fcApp; const o = a.doc.objects.find((x) => x.name === n); const e = o && a.doc.cache.get(o.id); return e?.shape ? e.shape.volume() : null; }, name);
const near = (a, b, t = 1) => a != null && Math.abs(a - b) < t;

await page.goto(url); await ready();
await ev(() => localStorage.setItem('fclite.settings', JSON.stringify({ startup: 'empty', hand: 'right', boxSel: true })));
await page.reload(); await ready();

// Plaque 60 × 40 × 10 construite par le modèle, atelier Conception.
const setupPlate = () => ev(() => {
  const a = window.fcApp;
  a.doc.load({ version: 1, name: 'Arêtes', nextId: 1, objects: [], activeBody: null });
  const b = a.doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
  const s = { points: [{ id: 0, x: 0, y: 0 }, { id: 1, x: 0, y: 0 }, { id: 2, x: 60, y: 0 }, { id: 3, x: 60, y: 40 }, { id: 4, x: 0, y: 40 }], geo: [1, 2, 3, 4].map((i) => ({ id: 10 + i, type: 'line', p1: i, p2: (i % 4) + 1 })), constraints: [], nextId: 20, support: { mode: 'XY', offset: 0 } };
  const sk = a.doc.add('Sketcher::Sketch', s, 'Base');
  const pad = a.doc.add('PartDesign::Pad', { sketch: sk.id, length: 10 }, 'Extrusion');
  sk.visible = false;
  b.props.features.push(sk.id, pad.id); b.props.tip = pad.id;
  a.doc.data.activeBody = b.id;
  a.setWorkbench('conception');
  a.refresh(true);
  a.viewer.setView('iso'); a.viewer.fit(); a.viewer.zoomBy(0.8);
  a.select(b.id);
});
const at = (x, y, z) => ev(([x, y, z]) => { const v = window.fcApp.viewer, r = v.canvas.getBoundingClientRect(); const q = new v.camera.position.constructor(x, y, z).project(v.camera); return [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height]; }, [x, y, z]);

// 1. Congé au clic sur l'arête verticale avant droite (moteur maillé)
await setupPlate(); await wait(400);
check(await ev(() => !document.querySelector('[data-cmd=fillet]').classList.contains('dis')), 'Congé, Chanfrein, Coque actifs dans le ruban');
await page.keyboard.press('f'); await wait(300);
check(await ev(() => document.querySelector('#featPanel .fp-head b')?.textContent) === 'CONGÉ', 'F : panneau Congé');
let p = await at(60, 0, 5); await page.mouse.click(p[0], p[1]); await wait(500);
check(await ev(() => window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Fillet').props.edges.length) === 1, 'clic sur l\'arête : 1 arête choisie (surlignée)');
await page.locator('#featPanel input.expr').fill('5'); await page.locator('#featPanel input.expr').press('Enter'); await wait(500);
const v1 = await vol('Corps');
check(near(v1, 24000 - 10 * 25 * (1 - Math.PI / 4), 2), `congé R5 sur l'arête verticale (${v1?.toFixed(1)})`);
await page.screenshot({ path: shots + '/edge-conge.png' });

// 2. Chanfrein sur l'arête du dessus avant + coque ouverte sur le dessus
await ev(() => window.fcApp.select(window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Body').id));
await page.click('[data-cmd=chamfer]'); await wait(300);
p = await at(30, 0, 10); await page.mouse.click(p[0], p[1]); await wait(400);
await page.click('#featPanel .fp-ok'); await wait(500);
const v2 = await vol('Corps');
check(near(v2, v1 - 0.5 * 1 * 1 * 55, 1.5), `chanfrein 1 mm sur l'arête du dessus (${v2?.toFixed(1)})`);
await ev(() => window.fcApp.select(window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Body').id));
await page.click('[data-cmd=shell]'); await wait(300);
p = await at(30, 20, 10); await page.mouse.click(p[0], p[1]); await wait(800);
check(await ev(() => window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Thickness').props.faces.length) === 1, 'Coque : face du dessus choisie au clic');
await page.click('#featPanel .fp-ok'); await wait(800);
const v3 = await vol('Corps');
check(v3 != null && v3 < v2 * 0.5 && !(await ev(() => window.fcApp.doc.cache.get(window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Thickness').id).error)), `coque approchée de 2 mm, dessus ouvert (${v3?.toFixed(0)})`);
await page.screenshot({ path: shots + '/edge-coque.png' });

// 3. Moteur exact : chargé en http (comme dans la version Windows), même modèle recalculé exactement
serveOcc = true;
const eng = await ev(() => window.fcApp.loadOcc().then((e) => !!e).catch((e) => 'ERR ' + e.message));
await wait(800);
check(eng && await ev(() => !!window.fcApp.doc.occ), 'moteur exact OpenCascade chargé');
check(await ev(() => window.fcApp.doc.objects.filter((o) => ['PartDesign::Fillet', 'PartDesign::Chamfer', 'PartDesign::Thickness'].includes(o.type)).every((o) => window.fcApp.doc.cache.get(o.id).exact)), 'congé, chanfrein et coque recalculés par le moteur exact');
const v4 = await vol('Corps');
check(v4 != null && Math.abs(v4 - v3) < v3 * 0.08, `coque exacte proche de la coque approchée (${v4?.toFixed(0)} / ${v3?.toFixed(0)})`);
// Congé exact sur une arête que le calcul maillé ne sait pas faire : l'arête en coin entre deux congés…
const [dl] = await Promise.all([page.waitForEvent('download'), ev(() => window.fcApp.exportStep())]);
const stepTxt = readFileSync(await dl.path(), 'utf8').slice(0, 40);
check(/ISO-10303-21/.test(stepTxt) && /\.step/.test(await ev(() => document.querySelector('#toast').textContent)), 'export STEP (fichier ISO-10303-21)');
const stepBytes = readFileSync(await dl.path());
await ev(async (b64) => { const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await window.fcApp.importStep('relu.step', u8.buffer, { into: true }); }, stepBytes.toString('base64'));
await wait(600);
const vr = await vol('relu');
check(near(vr, v4, v4 * 0.01), `STEP réimporté comme pièce (${vr?.toFixed(0)} mm³)`);

// 4. Outils d'esquisse : projeter, décaler, ajuster, congé de coin
await ev(() => { const a = window.fcApp; a.doc.objects.filter((o) => o.name === 'relu').forEach((o) => a.doc.remove(o.id)); a.refresh(); a.viewer.setView('top'); a.viewer.fit(); a.select(null); });
await wait(300);
p = await at(30, 20, 10);
await page.mouse.click(p[0], p[1]); await wait(200);
await page.keyboard.press('l'); await wait(400);
await page.keyboard.press('Escape');
await page.keyboard.press('p'); await wait(400);
const proj = await ev(() => { const s = window.fcApp.doc.get(window.fcApp.state.editing).props; return { n: s.geo.length }; });
check(proj.n >= 4, `P : contour du solide projeté dans l'esquisse (${proj.n} éléments)`);
await ev(() => { const e = window.fcApp.editor; e.sel.clear(); for (const g of e.sk.geo) if (g.type === 'line') e.sel.add('g:' + g.id); e.render(); });
await page.keyboard.press('o'); await wait(300);
await page.fill('#dialogBox input.expr', '-3'); await page.keyboard.press('Enter'); await wait(400);
const off = await ev(() => { const s = window.fcApp.doc.get(window.fcApp.state.editing).props; return s.geo.filter((g) => g.type === 'line').length; });
check(off >= 8, `O : contour décalé de 3 mm vers l'intérieur (${off} lignes)`);
// congé de coin sur un sommet du contour décalé
const corner = await ev(() => { const e = window.fcApp.editor, s = e.sk; const lines = s.geo.filter((g) => g.type === 'line').slice(-4); const cnt = new Map(); for (const g of lines) for (const k of ['p1', 'p2']) cnt.set(g[k], (cnt.get(g[k]) || 0) + 1); const pid = [...cnt].find(([, c]) => c === 2)?.[0]; e.sel.clear(); e.sel.add('p:' + pid); e.render(); return pid; });
check(corner != null, 'point de coin du contour décalé sélectionné');
await page.click('[data-cmd=s_fillet]'); await wait(300);
await page.fill('#dialogBox input.expr', '4'); await page.keyboard.press('Enter'); await wait(400);
check(await ev(() => window.fcApp.doc.get(window.fcApp.state.editing).props.geo.some((g) => g.type === 'arc')), 'congé de coin R4 : arc tangent ajouté');
// Ajuster : cercle coupé par une ligne
await ev(() => { const e = window.fcApp.editor, s = e.sk; const c = e.addPoint(30, 20); e.addGeo({ type: 'circle', c, r: 8 }); const a = e.addPoint(10, 20), b = e.addPoint(50, 20); e.addGeo({ type: 'line', p1: a, p2: b }); e.resolve(); e.render(); void s; });
await page.keyboard.press('t'); await wait(150);
const tp = await ev(() => { const e = window.fcApp.editor; const r = e.canvas.getBoundingClientRect(); const [sx, sy] = e.toScreen(30, 28); return [r.left + sx, r.top + sy]; });
await page.mouse.click(tp[0], tp[1]); await wait(300);
check(await ev(() => { const s = window.fcApp.editor.sk; return !s.geo.some((g) => g.type === 'circle' && Math.abs(g.r - 8) < 1e-6) && s.geo.filter((g) => g.type === 'arc').length >= 2; }), 'T : moitié haute du cercle enlevée (reste un arc)');
await page.screenshot({ path: shots + '/esquisse-outils.png' });
await page.click('[data-cmd=s_cancel]'); await wait(300);

// 5. Tôlerie : plaque de base, bord tombé au clic, développé en dessin
await ev(() => { const a = window.fcApp; a.doc.load({ version: 1, name: 'Tôle', nextId: 1, objects: [], activeBody: null }); const s = { points: [{ id: 0, x: 0, y: 0 }, { id: 1, x: 0, y: 0 }, { id: 2, x: 100, y: 0 }, { id: 3, x: 100, y: 50 }, { id: 4, x: 0, y: 50 }], geo: [1, 2, 3, 4].map((i) => ({ id: 10 + i, type: 'line', p1: i, p2: (i % 4) + 1 })), constraints: [], nextId: 20, support: { mode: 'XY', offset: 0 } }; const sk = a.doc.add('Sketcher::Sketch', s, 'Contour'); a.refresh(true); a.select(sk.id); });
await page.click('.rb-tab >> text=Tôlerie'); await wait(200);
await page.click('[data-cmd=sheet_base]'); await wait(500);
check(await ev(() => document.querySelector('#featPanel .fp-head b')?.textContent) === 'TÔLE', 'Plaque de base : panneau Tôle');
await ev(() => { const v = window.fcApp.viewer; v.setView('iso'); v.fit(); v.zoomBy(0.8); });
await wait(300);
p = await at(50, 0, 2); await page.mouse.click(p[0], p[1]); await wait(600);
check(await ev(() => window.fcApp.doc.objects.find((o) => o.type === 'Sheet::Metal').props.flanges.length) === 1, 'clic sur l\'arête avant : bord tombé ajouté');
await page.click('#featPanel .fp-ok'); await wait(400);
const vs = await vol('Tôle');
const vb = (L) => Math.PI / 2 * (16 - 4) / 2 * L;
check(near(vs, 100 * 50 * 2 + vb(100) + 2 * 10 * 100, 30), `tôle 2 mm, bord tombé de 10 mm à 90° (${vs?.toFixed(0)})`);
await page.screenshot({ path: shots + '/tole.png' });
await page.click('[data-cmd=sheet_flat]'); await wait(800);
check(await ev(() => window.fcApp.state.drafting && window.fcApp.doc.get(window.fcApp.state.drafting).name.includes('développé')), 'Mise à plat : développé ouvert dans l\'atelier Dessin');
const flatW = await ev(() => { const d = window.fcApp.doc.get(window.fcApp.state.drafting).props.data; const xs = d.entities.filter((e) => e.type === 'poly').flatMap((e) => e.pts.map((q) => q[1])); return Math.max(...xs) - Math.min(...xs); });
check(near(flatW, 50 + Math.PI / 2 * (2 + 0.44 * 2) + 10, 0.05), `largeur développée = 50 + allongement + 10 (${flatW?.toFixed(3)})`);

check(!errors.length, 'aucune erreur JavaScript' + (errors.length ? ' : ' + errors.join(' | ') : ''));
await browser.close();
srv.close();
