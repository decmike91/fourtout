// Test d'interface 1.11 : sélection multiple à la souris — cadre au bouton droit (fenêtre / capture),
// Maj et Ctrl + clic dans la vue 3D, Ctrl / Maj + clic dans l'arborescence, cadre dans l'esquisse et le dessin,
// clic droit simple = menu contextuel, réglage « Déplacer la vue », gaucher.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const exe = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const shots = process.env.SHOTS || '/tmp/fcl-shots';
mkdirSync(shots, { recursive: true });
const url = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const fail = (m) => { console.error('ÉCHEC :', m); process.exitCode = 1; };
const check = (c, m) => { if (!c) fail(m); else console.log('ok -', m); };
const ready = () => page.waitForFunction(() => window.fcReady === true, null, { timeout: 30000 });
const sels = () => page.evaluate(() => window.fcApp.state.sels.map((id) => window.fcApp.doc.get(id).name).sort().join(','));

await page.goto(url);
await ready();
await page.evaluate(() => localStorage.setItem('fclite.settings', JSON.stringify({ startup: 'empty', closeSave: 'ask', hand: 'right' })));
await page.reload(); await ready();

// trois blocs alignés en X, vus de dessus
await page.evaluate(() => {
  const a = window.fcApp;
  a.doc.load({ version: 1, name: 'Selection', nextId: 1, objects: [], activeBody: null });
  a.setWorkbench('part');
  for (const [n, x] of [['A', 0], ['B', 40], ['C', 80]]) a.doc.add('Part::Box', { length: 20, width: 20, height: 10, placement: { pos: [x, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } }, n);
  a.refresh(true); a.select(null);
  a.viewer.setView('top'); a.viewer.fit();
});
await page.waitForTimeout(500);
const box = await page.locator('#view3d').boundingBox();
// position écran d'un point 3D
const at = (x, y, z = 10) => page.evaluate(([x, y, z]) => {
  const v = window.fcApp.viewer, r = v.canvas.getBoundingClientRect();
  const p = new v.camera.position.constructor(x, y, z).project(v.camera);
  return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height];
}, [x, y, z]);
const drag = async (p, q, { button = 'right', mods = [] } = {}) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(p[0], p[1]); await page.mouse.down({ button });
  for (let k = 1; k <= 8; k++) await page.mouse.move(p[0] + (q[0] - p[0]) * k / 8, p[1] + (q[1] - p[1]) * k / 8);
  await page.mouse.up({ button });
  for (const m of mods) await page.keyboard.up(m);
  await page.waitForTimeout(250);
};
const click = async (p, { button = 'left', mods = [] } = {}) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.click(p[0], p[1], { button });
  for (const m of mods) await page.keyboard.up(m);
  await page.waitForTimeout(200);
};
const camAvant = await page.evaluate(() => window.fcApp.viewer.camera.position.toArray().join());

// 1. cadre « fenêtre » (vers la droite) : A et B entièrement dedans, C seulement à moitié
let p = await at(-8, -8), q = await at(68, 28);
await page.mouse.move(p[0], p[1]); await page.mouse.down({ button: 'right' });
for (let k = 1; k <= 8; k++) await page.mouse.move(p[0] + (q[0] - p[0]) * k / 8, p[1] + (q[1] - p[1]) * k / 8);
const cadreVisible = await page.evaluate(() => { const b = document.querySelector('.selbox'); return b && b.style.display === 'block' && b.style.borderStyle === 'solid'; });
await page.screenshot({ path: shots + '/sel1_cadre.png' });
await page.mouse.up({ button: 'right' }); await page.waitForTimeout(250);
check(cadreVisible, 'cadre bleu affiché pendant le glissé du bouton droit');
check(await sels() === 'A,B', 'fenêtre vers la droite : objets entièrement dans le cadre (A,B) — ' + await sels());
check(await page.evaluate(() => window.fcApp.viewer.camera.position.toArray().join()) === camAvant, 'le bouton droit glissé ne déplace plus la vue');
check(await page.evaluate(() => document.querySelector('#ctxMenu')?.hidden !== false), 'pas de menu contextuel après un cadre');

// 2. cadre « capture » (vers la gauche) touchant B et C
await drag(await at(90, 12), await at(55, 5));
check(await sels() === 'B,C', 'capture vers la gauche : objets touchés (B,C) — ' + await sels());
check(await page.evaluate(() => document.querySelector('.selbox').style.display === 'none'), 'cadre effacé au relâchement');

// 3. Maj en relâchant : ajoute à la sélection
await drag(await at(-8, -8), await at(28, 28), { mods: ['Shift'] });
check(await sels() === 'A,B,C', 'Maj + cadre : ajouté à la sélection (A,B,C)');

// 4. Maj + clic : retire / ajoute un objet ; clic simple : remplace
await click(await at(50, 10), { mods: ['Shift'] });
check(await sels() === 'A,C', 'Maj + clic sur B : retiré (A,C)');
await click(await at(50, 10), { mods: ['Shift'] });
check(await sels() === 'A,B,C', 'Maj + clic sur B : rajouté');
await click(await at(10, 10));
check(await sels() === 'A', 'clic simple : sélection remplacée (A)');
await click(await at(90, 10), { mods: ['Control'] });
check(await sels() === 'A,C', 'Ctrl + clic : ajouté (A,C)');
await click(await at(30, 10), { mods: ['Shift'] });
check(await sels() === 'A,C', 'Maj + clic dans le vide : sélection gardée — ' + await sels());
const unionOk = await page.evaluate(() => { const n = window.fcApp.doc.objects.length; document.querySelectorAll('#toolbar .tool').forEach((b) => { if (/Union/.test(b.textContent)) b.click(); }); return window.fcApp.doc.objects.length > n; });
check(unionOk, 'la sélection multiple sert directement aux booléens (Union)');
await page.evaluate(() => { const d = document.querySelector('#dialog'); if (d && !d.hidden) d.click(); });
await page.waitForTimeout(200);
await page.keyboard.press('Control+z'); await page.waitForTimeout(300);

// 5. clic droit sans glisser : menu contextuel
await click(await at(10, 10), { button: 'right' });
check(await page.evaluate(() => !!document.querySelector('#ctxMenu') && !document.querySelector('#ctxMenu').hidden), 'clic droit simple : menu contextuel');
await page.keyboard.press('Escape'); await page.mouse.click(box.x + 5, box.y + box.height - 5); await page.evaluate(() => { const m = document.querySelector('#ctxMenu'); if (m) m.hidden = true; });

// 6. arborescence : Ctrl + clic, Maj + clic (plage)
await page.evaluate(() => window.fcApp.select(null));
const row = (n) => page.locator('#tree .tree-row', { hasText: n }).first();
await row('A').click();
await row('C').click({ modifiers: ['Shift'] });
check(await sels() === 'A,B,C', 'arborescence : Maj + clic prend la plage A → C — ' + await sels());
await row('B').click({ modifiers: ['Control'] });
check(await sels() === 'A,C', 'arborescence : Ctrl + clic retire B');

// 7. réglage « Déplacer la vue » : le bouton droit glissé déplace à nouveau la vue
await page.evaluate(() => { localStorage.setItem('fclite.settings', JSON.stringify({ startup: 'empty', closeSave: 'ask', hand: 'right', boxSel: false })); });
await page.evaluate(() => { window.fcApp.viewer.setHand('right', false); window.fcApp.select(null); });
const c0 = await page.evaluate(() => window.fcApp.viewer.camera.position.toArray().join());
await drag([box.x + 300, box.y + 300], [box.x + 420, box.y + 340]);
check(await page.evaluate(() => window.fcApp.viewer.camera.position.toArray().join()) !== c0 && await sels() === '', 'réglage « Déplacer la vue » : bouton droit glissé = déplacement');
// gaucher : le cadre passe au bouton gauche
await page.evaluate(() => window.fcApp.viewer.setHand('left', true));
await drag(await at(-8, -8), await at(108, 28), { button: 'left' });
check(await sels() === 'A,B,C', 'gaucher : cadre au bouton gauche');
await page.evaluate(() => window.fcApp.viewer.setHand('right', true));

// 8. esquisse : cadre de sélection des éléments
await page.evaluate(() => {
  const a = window.fcApp;
  const sk = a.newSketch ? null : null; void sk;
  const pts = [[0, 0], [30, 0], [30, 20], [0, 20]].map(([x, y], i) => ({ id: 10 + i, x, y }));
  const geo = pts.map((pt, i) => ({ id: 20 + i, type: 'line', p1: pt.id, p2: pts[(i + 1) % 4].id }));
  pts.push({ id: 30, x: 60, y: 10 }); geo.push({ id: 31, type: 'circle', c: 30, r: 5 });
  const o = a.doc.add('Sketcher::Sketch', { points: pts, geo, constraints: [], nextId: 40, support: { mode: 'XY', offset: 0 } }, 'Esq');
  a.refresh(true); a.openSketch(o.id);
});
await page.waitForTimeout(600);
const ed = await page.evaluate(() => { const e = window.fcApp.editor; e.fit?.(); const r = e.canvas.getBoundingClientRect(); const s = (x, y) => { const [u, v] = e.toScreen(x, y); return [r.left + u, r.top + v]; }; return { a: s(-3, -3), b: s(33, 23), c: s(58, 12), d: s(66, 30) }; });
await drag(ed.a, ed.b);
const k1 = await page.evaluate(() => [...window.fcApp.editor.sel].filter((k) => k.startsWith('g:')).sort().join());
check(k1 === 'g:20,g:21,g:22,g:23', 'esquisse : fenêtre = les 4 côtés du rectangle — ' + k1);
await drag(ed.d, ed.c, { mods: ['Shift'] });
const k2 = await page.evaluate(() => [...window.fcApp.editor.sel].filter((k) => k.startsWith('g:')).sort().join());
check(k2 === 'g:20,g:21,g:22,g:23,g:31', 'esquisse : capture + Maj ajoute le cercle — ' + k2);
await page.screenshot({ path: shots + '/sel2_esquisse.png' });
await page.evaluate(() => window.fcApp.leaveSketch(false));

// 9. dessin : cadre au bouton droit
await page.evaluate(() => {
  const a = window.fcApp, L = (p, q) => ({ type: 'line', a: p, b: q, layer: 'Contours' });
  a.newDrawing([L([0, 0], [40, 0]), L([0, 10], [40, 10]), { type: 'circle', c: [80, 5], r: 5, layer: 'Contours' }], { name: 'Dess', open: true });
});
await page.waitForTimeout(800);
const dr = await page.evaluate(() => { const d = window.fcApp.draft; d.fit(); d.view.zoom *= 0.6; d.render(); const r = d.canvas.getBoundingClientRect(); const s = (x, y) => { const [u, v] = d.toScreen([x, y]); return [r.left + u, r.top + v]; }; return { a: s(-5, -5), b: s(45, 15) }; });
await page.evaluate(() => window.fcApp.draft.sel.clear());
await drag(dr.a, dr.b);
check(await page.evaluate(() => window.fcApp.draft.sel.size) === 2, 'dessin : cadre au bouton droit = 2 lignes sélectionnées');

check(!errors.length, 'aucune erreur JavaScript ' + errors.join(' | '));
await browser.close();
