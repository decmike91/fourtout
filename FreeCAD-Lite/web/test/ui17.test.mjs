// Test d'interface 1.7 (format ordinateur, souris) : suppression, menu contextuel, gaucher, reprise de session,
// atelier Dessin (ligne de commande, accrochages, DXF), mise en plan, atelier Usinage (G-code, simulation).
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const exe = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const shots = process.env.SHOTS || '/tmp/fcl-shots';
mkdirSync(shots, { recursive: true });
const url = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const fail = (m) => { console.error('ÉCHEC :', m); process.exitCode = 1; };
const check = (c, m) => { if (!c) fail(m); else console.log('ok -', m); };
const tool = (label) => page.locator('#toolbar .tool', { hasText: label }).first().click();
const ready = () => page.waitForFunction(() => window.fcReady === true, null, { timeout: 30000 });

await page.goto(url);
await ready();
await page.evaluate(() => { localStorage.setItem('fclite.settings', JSON.stringify({ startup: 'last', closeSave: 'ask', hand: 'right' })); });

// ---------- Suppression avec dépendants ----------
await page.evaluate(() => {
  const a = window.fcApp;
  a.doc.load({ version: 1, name: 'Suppression', nextId: 1, objects: [], activeBody: null });
  const b1 = a.doc.add('Part::Box', { length: 20, width: 20, height: 20 }, 'Bloc');
  const b2 = a.doc.add('Part::Cylinder', { radius: 5, height: 30 }, 'Axe');
  a.doc.add('Part::Boolean', { op: 'cut', base: b1.id, tools: [b2.id] }, 'Perçage');
  a.state.sel = b2.id; a.state.sels = [b2.id]; a.setWorkbench('part'); a.refresh(true); a.viewer.setView('iso');
});
await tool('Supprimer');
await page.waitForSelector('#dialogBox button');
const btns = await page.locator('#dialogBox button').allTextContents();
check(btns.some((t) => /Tout supprimer/.test(t)) && btns.some((t) => /Garder/.test(t)), 'dialogue de suppression avec dépendants ' + JSON.stringify(btns));
await page.locator('#dialogBox button', { hasText: 'Garder' }).click();
await page.waitForTimeout(200);
let names = await page.evaluate(() => window.fcApp.doc.objects.map((o) => o.name));
check(names.join() === 'Bloc,Perçage', 'objet supprimé, le booléen dépendant est gardé ' + names);
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
check((await page.evaluate(() => window.fcApp.doc.objects.length)) === 3, 'annuler rétablit l\'objet supprimé');

// ---------- Menu contextuel (clic droit) et gaucher ----------
await page.evaluate(() => { const a = window.fcApp; a.state.sel = null; a.state.sels = []; a.refresh(); a.viewer.setView('top'); a.viewer.fit(); });
await page.waitForTimeout(300);
const vb = await page.locator('#view3d').boundingBox();
await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2, { button: 'right' });
await page.waitForTimeout(250);
const ctxItems = await page.locator('#ctxMenu:not([hidden]) .ctx-item').allTextContents();
check(ctxItems.some((t) => /Supprimer/.test(t)) && ctxItems.some((t) => /Masquer/.test(t)), 'clic droit sur la pièce : menu contextuel ' + ctxItems.length + ' entrées');
await page.screenshot({ path: `${shots}/30-menu-contextuel.png` });
await page.keyboard.press('Escape');
await page.mouse.click(vb.x + 20, vb.y + 20);
await page.evaluate(() => { const m = document.querySelector('#ctxMenu'); if (m) m.hidden = true; });
// Configuration : gaucher → le bouton gauche ouvre le menu.
await page.locator('#btnMenu').click();
await page.locator('#menuList button', { hasText: 'Configuration' }).click();
await page.waitForSelector('#dialogBox');
await page.screenshot({ path: `${shots}/31-configuration.png` });
await page.locator('#dialogBox button', { hasText: 'Gaucher' }).click();
await page.locator('#dialogBox button', { hasText: /Fermer|OK|Enregistrer/ }).last().click();
await page.waitForTimeout(150);
check(await page.evaluate(() => JSON.parse(localStorage.getItem('fclite.settings')).hand === 'left'), 'réglage gaucher enregistré');
await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2, { button: 'left' });
await page.waitForTimeout(250);
check(await page.locator('#ctxMenu:not([hidden])').count() === 1, 'gaucher : le bouton gauche ouvre le menu contextuel');
await page.evaluate(() => { document.querySelector('#ctxMenu').hidden = true; });
await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2, { button: 'right' });
await page.waitForTimeout(250);
check(await page.evaluate(() => window.fcApp.state.sel != null), 'gaucher : le bouton droit sélectionne');
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('fclite.settings')); s.hand = 'right'; localStorage.setItem('fclite.settings', JSON.stringify(s)); });

// ---------- Reprise du dernier projet ----------
await page.evaluate(async () => { const a = window.fcApp; a.doc.data.name = 'Projet repris'; a.refresh(); await window.fcFlush(); });
await page.reload();
await ready();
const back = await page.evaluate(() => ({ name: window.fcApp.doc.data.name, n: window.fcApp.doc.objects.length }));
check(back.name === 'Projet repris' && back.n === 3, 'à l\'ouverture, on retrouve le dernier projet ' + JSON.stringify(back));

// ---------- Atelier Dessin ----------
await page.evaluate(() => { const a = window.fcApp; a.doc.load({ version: 1, name: 'Plaque', nextId: 1, objects: [], activeBody: null }); a.state.sel = null; a.setWorkbench('draft'); a.refresh(true); });
await tool('Nouveau dessin');
await page.locator('#dialogBox button', { hasText: 'Créer' }).click();
await page.waitForSelector('#draftUI:not([hidden])');
const cmd = async (...inputs) => { for (const t of inputs) { await page.fill('.draft-input', t); await page.press('.draft-input', 'Enter'); await page.waitForTimeout(30); } };
await cmd('L', '0,0', '100,0', '@0,60', '@-100,0', 'C');
await cmd('C', '30,30', '8');
await cmd('CERCLE', '70,30', 'D', '16');
let ents = await page.evaluate(() => window.fcApp.draft.data.entities.map((e) => e.type));
check(ents.join() === 'line,line,line,line,circle,circle', 'ligne de commande : L … C (clore), C centre rayon, CERCLE diamètre ' + ents);
// Rectangle à la souris avec accrochage aux extrémités.
await cmd('Z');
const cb = await page.locator('.draft-canvas').boundingBox();
const toS = (p) => page.evaluate((q) => window.fcApp.draft.toScreen(q), p);
await cmd('REC');
let s1 = await toS([100, 60]);
await page.mouse.move(cb.x + s1[0] + 3, cb.y + s1[1] - 2);
await page.mouse.click(cb.x + s1[0] + 3, cb.y + s1[1] - 2);
await cmd('@20,-60');
const rect = await page.evaluate(() => window.fcApp.draft.data.entities.at(-1));
check(rect.type === 'poly' && rect.closed && Math.abs(rect.pts[0][0] - 100) < 1e-9 && Math.abs(rect.pts[0][1] - 60) < 1e-9 && Math.abs(rect.pts[2][0] - 120) < 1e-9, 'rectangle accroché à l\'extrémité (100,60) puis @20,-60');
// Cote horizontale, décalage, raccord, ajuster, effacer.
await cmd('DLI', '0,0', '100,0', '50,-12');
const dim = await page.evaluate(() => { const d = window.fcApp.draft.data; const e = d.entities.at(-1); return { kind: e.kind, layer: e.layer }; });
check(dim.kind === 'horizontal' && dim.layer === 'Cotes', 'cote horizontale sur le calque Cotes');
await cmd('Z', 'E');
let s2 = await toS([120, 30]);
await page.mouse.click(cb.x + s2[0], cb.y + s2[1]);
await cmd('');
check(await page.evaluate(() => window.fcApp.draft.data.entities.length === 7), 'effacer le rectangle (choix au clic puis Entrée)');
await page.screenshot({ path: `${shots}/32-dessin.png` });
// Clic droit dans le dessin : menu de commande.
await page.mouse.click(cb.x + cb.width * 0.8, cb.y + cb.height * 0.2, { button: 'right' });
await page.waitForTimeout(200);
check(await page.locator('#ctxMenu:not([hidden])').count() === 1, 'clic droit dans le dessin : menu contextuel');
await page.evaluate(() => { document.querySelector('#ctxMenu').hidden = true; });
// Export DXF
const [dl] = await Promise.all([page.waitForEvent('download'), cmd('DXFOUT')]);
const dxf = readFileSync(await dl.path(), 'utf8');
check(/AC1009/.test(dxf) && /CIRCLE/.test(dxf) && /Cotes/.test(dxf), 'export DXF (' + dl.suggestedFilename() + ')');
await page.locator('.draft-top .tool', { hasText: 'Fermer' }).click();
await page.waitForTimeout(200);
check(await page.evaluate(() => !window.fcApp.state.drafting && document.querySelector('#draftUI').hidden), 'fermeture de l\'éditeur de dessin');
// Le dessin sert de profil d'extrusion.
await tool('Extrusion');
await page.waitForSelector('#dialogBox');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(300);
const ext = await page.evaluate(() => { const { doc } = window.fcApp; const x = doc.objects.find((o) => o.type === 'Part::Extrusion'); const e = doc.cache.get(x.id); return { err: e.error, vol: e.shape?.volume(), L: x.props.length }; });
check(!ext.err && Math.abs(ext.vol - (6000 - Math.PI * 128) * ext.L) < 5, 'extrusion du dessin : plaque percée de deux trous ' + JSON.stringify(ext));

// ---------- Usinage ----------
await page.evaluate(() => { const a = window.fcApp; const d = a.doc.objects.find((o) => o.type === 'Draft::Drawing'); a.state.sel = d.id; a.state.sels = [d.id]; a.setWorkbench('cam'); a.refresh(); });
await tool('Contournage');
await page.waitForSelector('#dialogBox');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.evaluate(() => { const a = window.fcApp; const d = a.doc.objects.find((o) => o.type === 'Draft::Drawing'); a.state.sel = d.id; a.state.sels = [d.id]; a.refresh(); });
await tool('Perçage');
await page.waitForSelector('#dialogBox');
await page.locator('#dialogBox button', { hasText: 'OK' }).click();
await page.waitForTimeout(200);
const cam = await page.evaluate(() => { const { doc } = window.fcApp; return doc.objects.filter((o) => o.type === 'CAM::Op').map((o) => ({ k: o.props.kind, err: doc.cache.get(o.id).error, n: doc.cache.get(o.id).path?.length, holes: doc.cache.get(o.id).holes })); });
check(cam.length === 2 && cam.every((c) => !c.err && c.n > 5) && cam[1].holes === 2, 'opérations de contournage et de perçage ' + JSON.stringify(cam));
await page.evaluate(() => { const a = window.fcApp; a.state.sel = null; a.state.sels = []; a.refresh(); a.viewer.setView('iso'); a.viewer.fit(); });
await tool('G-code');
await page.waitForSelector('#dialogBox pre.gcode');
const [nc] = await Promise.all([page.waitForEvent('download'), page.locator('#dialogBox button', { hasText: 'Enregistrer' }).click()]);
const g = readFileSync(await nc.path(), 'utf8');
check(/G21 G90/.test(g) && /M3 S/.test(g) && /M0/.test(g) && /M30/.test(g) && !/NaN/.test(g), 'export G-code (' + nc.suggestedFilename() + ', ' + g.split('\n').length + ' lignes)');
await tool('Simuler');
await page.waitForTimeout(700);
check(await page.locator('.cam-sim').count() === 1, 'simulation lancée');
await page.screenshot({ path: `${shots}/33-usinage.png` });
await page.locator('.cam-sim button', { hasText: '✕' }).click();

// ---------- Mise en plan ----------
await page.evaluate(() => { const a = window.fcApp; const x = a.doc.objects.find((o) => o.type === 'Part::Extrusion'); a.state.sel = x.id; a.state.sels = [x.id]; a.setWorkbench('draft'); a.refresh(); });
await tool('Mise en plan');
await page.waitForSelector('#dialogBox');
await page.locator('#dialogBox button', { hasText: 'Créer la mise en plan' }).click();
await page.waitForSelector('#draftUI:not([hidden])', { timeout: 20000 });
await page.waitForTimeout(300);
const mp = await page.evaluate(() => { const d = window.fcApp.draft.data; const by = {}; for (const e of d.entities) by[e.layer] = (by[e.layer] || 0) + 1; return { by, scale: d.dim.scale, circles: d.entities.filter((e) => e.type === 'circle').length }; });
check(mp.by.Contours > 4 && mp.by.Cachés > 0 && mp.by.Cartouche > 5 && mp.circles >= 2, 'mise en plan : contours, arêtes cachées, cartouche, trous reconnus ' + JSON.stringify(mp));
await page.screenshot({ path: `${shots}/34-mise-en-plan.png` });
// Cote de diamètre sur un trou de la vue de dessus.
const hole = await page.evaluate(() => window.fcApp.draft.data.entities.find((e) => e.type === 'circle'));
const hs = await toS([hole.c[0] + hole.r, hole.c[1]]);
await cmd('DDI');
await page.mouse.click(cb.x + hs[0], cb.y + hs[1]);
const ho = await toS([hole.c[0] + hole.r * 3, hole.c[1] + hole.r * 3]);
await page.mouse.click(cb.x + ho[0], cb.y + ho[1]);
const dd = await page.evaluate(() => { const ui = window.fcApp.draft; const e = ui.data.entities.at(-1); return e.type === 'dim' ? window.fcApp.draft.constructor && e.kind : null; });
const ddText = await page.evaluate(() => { const ui = window.fcApp.draft; const e = ui.data.entities.at(-1); return e.type; });
check(dd === 'diameter', 'cote de diamètre sur la mise en plan (' + ddText + ')');
await page.screenshot({ path: `${shots}/35-mise-en-plan-cote.png` });
await page.keyboard.press('Escape');
await page.locator('.draft-top .tool', { hasText: 'Fermer' }).click();

// ---------- Téléphone : dessin au doigt ----------
const ctx2 = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const ph = await ctx2.newPage();
ph.on('pageerror', (e) => errors.push('pageerror (tél.): ' + e.message));
await ph.goto(url);
await ph.waitForFunction(() => window.fcReady === true, null, { timeout: 30000 });
await ph.evaluate(() => { const a = window.fcApp; a.doc.load({ version: 1, name: 'Tél', nextId: 1, objects: [], activeBody: null }); a.refresh(true); a.newDrawing(null, {}); });
await ph.waitForSelector('#draftUI:not([hidden])');
await ph.locator('.draft-tools .tool', { hasText: 'Ligne' }).first().click();
const pb = await ph.locator('.draft-canvas').boundingBox();
for (const [x, y] of [[0.2, 0.7], [0.8, 0.7], [0.8, 0.3]]) { await ph.touchscreen.tap(pb.x + pb.width * x, pb.y + pb.height * y); await ph.waitForTimeout(80); }
await ph.locator('.draft-line button', { hasText: '↵' }).click();
const tl = await ph.evaluate(() => window.fcApp.draft.data.entities.length);
check(tl === 2, 'téléphone : deux lignes tracées au doigt, Entrée par le bouton ↵');
await ph.screenshot({ path: `${shots}/36-dessin-telephone.png` });
await ctx2.close();

check(errors.length === 0, 'aucune erreur JavaScript ' + (errors.length ? JSON.stringify(errors) : ''));
await browser.close();
