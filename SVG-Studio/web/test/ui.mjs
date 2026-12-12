// Test de l'interface réelle dans Chrome (format téléphone, écran tactile).
// CHROME=/chemin/vers/chrome SHOTS=dossier node test/ui.mjs
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let pw;
for (const p of ['playwright', 'playwright-core', '/opt/npm-tools/node_modules/playwright']) { try { pw = require(p); break; } catch (e) { /* suivant */ } }
if (!pw) { console.log('Playwright absent : test d\'interface ignoré'); process.exit(0); }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS || join(root, 'shots');
mkdirSync(shots, { recursive: true });
const browser = await pw.chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(pathToFileURL(join(root, 'dist/index.html')).href);
await page.waitForFunction(() => window.ssReady === true);
await page.waitForTimeout(300);
const shot = (n) => page.screenshot({ path: join(shots, n + '.png') });
const count = (sel) => page.evaluate((s) => S.doc.querySelectorAll(s).length, sel);
const canvas = await page.locator('#ss-canvas').boundingBox();
const at = (fx, fy) => ({ x: canvas.x + canvas.width * fx, y: canvas.y + canvas.height * fy });
async function drag(a, b, steps = 8) { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps }); await page.mouse.up(); await page.waitForTimeout(60); }
async function tap(p) { await page.mouse.click(p.x, p.y); await page.waitForTimeout(80); }
const tool = (t) => page.click(`#ss-tools [data-tool="${t}"]`);
let step = '';
try {
  step = 'démarrage'; await shot('01-demarrage');
  step = 'rectangle'; await tool('rect'); await drag(at(0.25, 0.25), at(0.55, 0.45));
  assert.equal(await count('rect'), 1);
  step = 'ellipse'; await tool('ellipse'); await drag(at(0.4, 0.35), at(0.75, 0.6));
  assert.equal(await count('ellipse'), 1);
  step = 'couleur'; await page.click('#ss-palette .pc[title="#ff0000"]');
  assert.match(await page.evaluate(() => S.sel[0].getAttribute('style')), /fill:#ff0000/);
  step = 'déplacement'; await tool('select');
  await tap(at(0.3, 0.3));
  assert.equal(await page.evaluate(() => S.sel.length && S.sel[0].localName), 'rect');
  const x0 = await page.evaluate(() => +S.sel[0].getAttribute('x'));
  await drag(at(0.3, 0.3), at(0.35, 0.33));
  const x1 = await page.evaluate(() => +S.sel[0].getAttribute('x'));
  assert.ok(x1 > x0, 'le rectangle a bougé (transformation intégrée)');
  step = 'poignées de rotation'; await tap(at(0.3, 0.3)); await shot('02-rotation');
  assert.equal(await page.evaluate(() => S.handleMode), 'rotate');
  step = 'union'; await page.keyboard.press('Control+a'); await page.keyboard.press('Control+=');
  assert.equal(await count('rect') + await count('ellipse'), 0);
  assert.equal(await count('path'), 1);
  step = 'annuler'; await page.click('#ss-btn-undo');
  assert.equal(await count('rect'), 1); assert.equal(await count('ellipse'), 1);
  step = 'différence'; await page.keyboard.press('Control+a'); await page.evaluate(() => boolOp('diff'));
  assert.equal(await count('path'), 1);
  step = 'nœuds'; await tool('node'); await tap(at(0.3, 0.3));
  const nodes = await page.locator('#ss-overlay [data-h^="n|"]').count();
  assert.ok(nodes > 3, 'nœuds affichés : ' + nodes);
  const nb = await page.locator('#ss-overlay g[data-h^="n|"]').first().boundingBox();
  const d0 = await page.evaluate(() => S.sel[0].getAttribute('d'));
  await drag({ x: nb.x + nb.width / 2, y: nb.y + nb.height / 2 }, { x: nb.x + nb.width / 2 + 30, y: nb.y + nb.height / 2 + 20 });
  assert.notEqual(await page.evaluate(() => S.sel[0].getAttribute('d')), d0);
  await shot('03-noeuds');
  step = 'étoile'; await tool('star'); await drag(at(0.7, 0.75), at(0.8, 0.85));
  step = 'spirale'; await tool('spiral'); await drag(at(0.25, 0.75), at(0.35, 0.8));
  step = 'crayon'; await tool('pencil');
  await page.mouse.move(at(0.2, 0.6).x, at(0.2, 0.6).y); await page.mouse.down();
  for (let i = 0; i <= 20; i++) await page.mouse.move(at(0.2 + i * 0.02, 0.6 + Math.sin(i / 3) * 0.05).x, at(0.2 + i * 0.02, 0.6 + Math.sin(i / 3) * 0.05).y);
  await page.mouse.up();
  step = 'plume'; await tool('pen');
  await tap(at(0.15, 0.15)); await drag(at(0.35, 0.1), at(0.45, 0.15)); await tap(at(0.6, 0.2));
  await page.keyboard.press('Enter');
  assert.ok(await count('path') >= 5, 'chemins : ' + await count('path'));
  step = 'texte'; await tool('text'); await tap(at(0.2, 0.92));
  await page.fill('#ss-modal-box textarea', 'Bonjour\nSVG Studio');
  await page.click('#ss-modal-box .tb.primary');
  await page.waitForTimeout(100);
  assert.equal(await count('text tspan'), 2);
  await shot('04-dessin');
  step = 'grouper'; await tool('select'); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+g');
  assert.equal(await page.evaluate(() => S.sel.length === 1 && S.sel[0].localName), 'g');
  await page.keyboard.press('Control+Shift+G');
  assert.ok(await page.evaluate(() => S.sel.length) > 3);
  step = 'panneaux';
  await page.keyboard.press('Escape');
  await page.evaluate(() => setSel([S.doc.querySelector('path')]));
  for (const p of ['fill', 'transform', 'align', 'layers', 'xml', 'doc', 'export']) {
    await page.evaluate((n) => openPanel(n), p);
    await page.waitForTimeout(80);
    if (p === 'fill' || p === 'xml' || p === 'layers') await shot('05-panneau-' + p);
  }
  step = 'dégradé'; await page.evaluate(() => { fillTab = 'fill'; openPanel('fill'); });
  await page.click('#ss-panel-body .seg button:has-text("Linéaire")');
  assert.ok(await count('linearGradient') >= 1);
  await shot('06-degrade');
  step = 'contour'; await page.evaluate(() => { fillTab = 'style'; renderPanel(false); });
  await shot('07-style-contour');
  step = 'transformer'; await page.evaluate(() => { trTab = 'rotate'; trVals.ang = 30; openPanel('transform'); applyTransformPanel(); });
  step = 'calque'; await page.evaluate(() => addLayer('Calque test'));
  assert.equal(await page.evaluate(() => layers().length), 2);
  step = 'enregistrement'; const svg = await page.evaluate(() => serializeDoc(false));
  assert.match(svg, /inkscape:groupmode="layer"/);
  const plain = await page.evaluate(() => serializeDoc(true));
  assert.doesNotMatch(plain, /inkscape:|sodipodi:/);
  const valid = await page.evaluate((t) => !new DOMParser().parseFromString(t, 'image/svg+xml').querySelector('parsererror'), svg);
  assert.ok(valid, 'SVG enregistré valide');
  step = 'export PNG'; const n = await page.evaluate(async () => (await renderImage({ x: S.vb.x, y: S.vb.y, width: S.vb.w, height: S.vb.h }, 300, 400, '#ffffff', false, 'image/png', 1)).length);
  assert.ok(n > 1000, 'PNG ' + n + ' octets');
  step = 'menu'; await page.evaluate(() => closePanel()); await page.click('#ss-btn-menu'); await page.waitForTimeout(100); await shot('08-menu');
  await page.click('#ss-menu', { position: { x: 400, y: 400 } });
  step = 'exemple'; await page.evaluate(() => { S.dirty = false; loadSVGText(EXAMPLE_SVG, 'exemple.svg'); });
  await page.waitForTimeout(200); await shot('09-exemple');
  step = 'double-touche groupe'; await tool('select');
  const mur = await page.evaluate(() => { updateV(); const b = bboxDoc(getById('mur')); const p = scr({ x: b.x + b.width / 2, y: b.y + 3 }); const r = stageRect(); return { x: p.x + r.left, y: p.y + r.top }; });
  await tap(mur);
  assert.equal(await page.evaluate(() => S.sel[0] && S.sel[0].id), 'maison');
  await page.mouse.dblclick(mur.x, mur.y); await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => S.ctx.id), 'maison');
  step = 'ouverture SVG externe'; await page.evaluate(() => { S.dirty = false; return window.ssOpenExternal('t.svg', btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50"><circle cx="25" cy="25" r="20" fill="teal" onclick="alert(1)"/><script>alert(2)</script></svg>')); });
  await page.waitForTimeout(150);
  assert.equal(await count('circle'), 1); assert.equal(await count('script'), 0);
  assert.equal(await page.evaluate(() => S.doc.querySelector('circle').hasAttribute('onclick')), false);
  await shot('10-ouvert');
  step = 'retour Android'; assert.equal(await page.evaluate(() => window.ssBack()), false);
  console.log('Interface OK');
} catch (e) {
  await shot('erreur');
  console.error('Échec à l\'étape « ' + step + ' » :', e.message);
  errors.push(e.message);
}
await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
