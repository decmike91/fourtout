// Test d'interface 1.12 : atelier Conception (façon SolidCraft) — ruban, esquisse au clavier, cote avec paramètre,
// extrusion (E) avec « nom = valeur », perçage (H) sur une face cliquée, historique (retour arrière, suppression,
// édition), paramètres, recherche de commandes (S), souris (droit = orbite, milieu = déplacer, gauche = cadre,
// appui long = sélectionner un autre, clic droit = menu), passage par les autres ateliers.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const exe = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const shots = process.env.SHOTS || '/tmp/fcl-shots';
mkdirSync(shots, { recursive: true });
const url = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1360, height: 840 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const fail = (m) => { console.error('ÉCHEC :', m); process.exitCode = 1; };
const check = (c, m) => { if (!c) fail(m); else console.log('ok -', m); };
const ready = () => page.waitForFunction(() => window.fcReady === true, null, { timeout: 30000 });
const wait = (ms = 250) => page.waitForTimeout(ms);
const ev = (fn, arg) => page.evaluate(fn, arg);
const volOf = (name) => ev((n) => { const a = window.fcApp; const o = a.doc.objects.find((x) => x.name === n); const e = o && a.doc.cache.get(o.id); return e?.shape ? e.shape.volume() : null; }, name);
const near = (a, b, tol = 1) => a != null && Math.abs(a - b) < tol;

await page.goto(url);
await ready();
await ev(() => localStorage.setItem('fclite.settings', JSON.stringify({ startup: 'empty', closeSave: 'ask', hand: 'right', boxSel: true })));
await page.reload(); await ready();
await ev(() => {
  const a = window.fcApp;
  a.doc.load({ version: 1, name: 'Plaque', nextId: 1, objects: [], activeBody: null });
  a.setWorkbench('conception');
  a.refresh(true);
});
await wait(400);
check(await ev(() => document.body.classList.contains('wb-solid') && !!document.querySelector('#toolbar.ribbon .rb-tab.on') && !document.querySelector('#timeline').hidden), 'atelier Conception : thème sombre, ruban à onglets et historique');
check(await ev(() => [...document.querySelectorAll('.rb-tab')].map((t) => t.textContent).join(',')) === 'Modèle,Tôlerie,Insérer,Inspecter,Fabriquer,Vue', 'onglets du ruban : Modèle, Tôlerie, Insérer, Inspecter, Fabriquer, Vue');
check(await ev(() => !document.querySelector('[data-cmd=fillet].dis') && !!document.querySelector('[data-cmd=extrude]')), 'groupes Esquisse / Créer / Modifier / Disposer (congé actif)');

// 1. Nouvelle esquisse : choix du plan XY dans le panneau de droite
await page.click('[data-cmd=sketch]');
await wait();
check(await ev(() => document.querySelector('#featPanel .fp-head b')?.textContent) === 'CRÉER UNE ESQUISSE', 'Nouvelle esquisse : panneau « Créer une esquisse »');
await page.click('.fp-plane >> text=Dessus (XY)');
await wait(400);
check(await ev(() => !!window.fcApp.state.editing && !!document.querySelector('.rb-tab.sketch') && !!document.querySelector('[data-cmd=s_finish]')), 'esquisse ouverte : onglet Esquisse et « Terminer l\'esquisse »');

// 2. Rectangle au clavier (R) puis deux clics
const sc = (x, y) => ev(([x, y]) => { const e = window.fcApp.editor; const r = e.canvas.getBoundingClientRect(); const [sx, sy] = e.toScreen(x, y); return [r.left + sx, r.top + sy]; }, [x, y]);
await ev(() => { const e = window.fcApp.editor; e.view.scale = 5; e.view.ox = 300; e.view.oy = 400; e.snapGrid = false; e.render(); });
await page.keyboard.press('r');
check(await ev(() => window.fcApp.editor.tool) === 'rect', 'R : outil rectangle');
let p = await sc(0, 0); await page.mouse.click(p[0], p[1]); await wait(120);
p = await sc(50, 30); await page.mouse.click(p[0], p[1]); await wait(200);
await page.keyboard.press('Escape');
check(await ev(() => window.fcApp.editor.tool) === 'select', 'Échap : retour à l\'outil Sélection (l\'esquisse reste ouverte)');
check(await ev(() => !!window.fcApp.state.editing), 'esquisse toujours en cours');

// 3. Cote D sur l'arête du bas, avec création du paramètre « largeur »
const bottom = await ev(() => { const sk = window.fcApp.doc.get(window.fcApp.state.editing).props; const ln = sk.geo.filter((g) => g.type === 'line'); const P = (id) => sk.points.find((q) => q.id === id); const l = ln.find((g) => Math.abs(P(g.p1).y - P(g.p2).y) < 1e-6 && Math.max(P(g.p1).y, P(g.p2).y) < 15); return [P(l.p1).x + (P(l.p2).x - P(l.p1).x) * 0.3, P(l.p1).y]; });
p = await sc(bottom[0], bottom[1]); await page.mouse.click(p[0], p[1]); await wait(150);
await page.keyboard.press('d');
await wait(300);
check(await ev(() => !document.querySelector('#dialog').hidden && document.querySelector('#dialogBox input.expr') != null), 'D : saisie de la cote avec expressions');
await page.fill('#dialogBox input.expr', 'largeur = 60');
await page.keyboard.press('Enter');
await wait(300);
check(await ev(() => window.fcApp.doc.params.find((x) => x.name === 'largeur')?.expr === '60'), 'paramètre « largeur » créé depuis la cote');
check(await ev(() => window.fcApp.doc.get(window.fcApp.state.editing).props.constraints.some((c) => c.expr === 'largeur' && Math.abs(Math.abs(c.value) - 60) < 1e-6)), 'cote pilotée par « largeur » (ƒx)');
await page.screenshot({ path: shots + '/solid-esquisse.png' });

// 4. Terminer l'esquisse, puis E : extrusion avec « ep = 8 » et Entrée
await page.click('[data-cmd=s_finish]');
await wait(300);
check(await ev(() => !window.fcApp.state.editing), 'Terminer l\'esquisse');
await page.keyboard.press('e');
await wait(400);
check(await ev(() => document.querySelector('#featPanel .fp-head b')?.textContent) === 'EXTRUSION', 'E : panneau Extrusion à droite');
check(await ev(() => document.querySelector('#featPanel select')?.closest('.fp-body').textContent.includes('Opération')), 'champs Profil, Direction, Type de limite, Distance, Opération');
const distIn = page.locator('#featPanel input.expr').first();
await distIn.fill('ep = 8');
await distIn.press('Enter');
await wait(500);
check(await ev(() => document.querySelector('#featPanel').hidden), 'Entrée valide la fonction');
const v1 = await volOf('Corps');
check(near(v1, 60 * 30 * 8, 2), `corps 60 × 30 × 8 (${v1?.toFixed(1)})`);
check(await ev(() => window.fcApp.doc.objects.find((o) => o.name === 'Extrusion')?.exprs?.length === 'ep'), 'longueur de l\'extrusion pilotée par « ep »');

// 5. Perçage H sur la face du dessus cliquée
await ev(() => { const v = window.fcApp.viewer; v.setView('top'); v.fit(); });
await wait(300);
const at = (x, y, z) => ev(([x, y, z]) => { const v = window.fcApp.viewer, r = v.canvas.getBoundingClientRect(); const q = new v.camera.position.constructor(x, y, z).project(v.camera); return [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height]; }, [x, y, z]);
p = await at(15, 15, 8);
await page.mouse.click(p[0], p[1]);
await wait(200);
check(await ev(() => window.fcApp.state.face?.isFace && Math.abs(window.fcApp.state.face.normal[2] - 1) < 1e-6), 'clic gauche : face du dessus sélectionnée');
await page.keyboard.press('h');
await wait(400);
check(await ev(() => document.querySelector('#featPanel .fp-head b')?.textContent) === 'PERÇAGE', 'H : panneau Perçage');
await page.locator('#featPanel .fp-row:has-text("Type") select').selectOption('clearance');
await wait(250);
await page.locator('#featPanel .fp-row:has-text("Limite") select').selectOption('through');
await wait(300);
await page.click('#featPanel .fp-ok');
await wait(400);
const v2 = await volOf('Corps');
check(near(v2, 60 * 30 * 8 - Math.PI * 3.3 ** 2 * 8, 3), `trou de passage M6 (⌀ 6,6) traversant (${v2?.toFixed(1)})`);
await page.screenshot({ path: shots + '/solid-percage.png' });

// 6. Historique : retour arrière, fin, suppression d'une étape
const n = await ev(() => document.querySelectorAll('.tl-item').length);
check(n === 4, `historique : 4 étapes (esquisse, extrusion, positions, perçage) — ${n}`);
await page.click('.tl-btn[title="Étape précédente"]');
await wait(300);
check(near(await volOf('Corps'), 60 * 30 * 8, 2), 'marqueur reculé : le perçage n\'est plus calculé');
check(await ev(() => document.querySelectorAll('.tl-item.after').length) === 1, 'étape après le marqueur grisée');
await page.click('.tl-btn[title="À la fin"]');
await wait(300);
check(near(await volOf('Corps'), v2, 1), 'marqueur à la fin : perçage rétabli');
const holeBtn = page.locator('.tl-item').nth(3);
await holeBtn.click({ button: 'right' });
await wait(200);
await page.click('.ctx-item >> text=Supprimer l\'étape');
await wait(300);
check(near(await volOf('Corps'), 60 * 30 * 8, 2) && await ev(() => document.querySelectorAll('.tl-item.sup').length === 1), 'clic droit › Supprimer l\'étape : désactivée (hachurée)');
await page.locator('.tl-item').nth(3).click({ button: 'right' });
await page.click('.ctx-item >> text=Réactiver');
await wait(300);
check(near(await volOf('Corps'), v2, 1), 'Réactiver l\'étape');
// Double-clic sur l'extrusion : édition dans le panneau, Annuler ne change rien
await page.locator('.tl-item').nth(1).dblclick();
await wait(300);
check(await ev(() => document.querySelector('#featPanel .fp-head b')?.textContent) === 'MODIFIER L\'EXTRUSION', 'double-clic dans l\'historique : modifier l\'extrusion');
await page.locator('#featPanel input.expr').first().fill('20');
await page.locator('#featPanel input.expr').first().press('Tab');
await wait(400);
const vlive = await volOf('Corps');
check(near(vlive, 60 * 30 * 20 - Math.PI * 3.3 ** 2 * 20, 5), `aperçu en direct (20 mm) : ${vlive?.toFixed(1)}`);
await page.keyboard.press('Escape');
await wait(400);
check(near(await volOf('Corps'), v2, 1) && await ev(() => window.fcApp.doc.objects.find((o) => o.name === 'Extrusion').exprs?.length === 'ep'), 'Échap : modification annulée, expression conservée');

// 7. Paramètres : ep = 12 reconstruit le corps
await page.click('[data-cmd=params]');
await wait(300);
check(await ev(() => document.querySelector('#dialogBox h3')?.textContent) === 'Paramètres', 'Paramètres : tableau des paramètres');
const epRow = page.locator('.ptable:not(.model) .pr', { has: page.locator('input[value="ep"]') });
await epRow.locator('input.expr').fill('largeur / 5');
await epRow.locator('input.expr').press('Enter');
await wait(400);
check(near(await volOf('Corps'), 60 * 30 * 12 - Math.PI * 3.3 ** 2 * 12, 5), 'ep = largeur / 5 → épaisseur 12 mm, perçage suivi');
check(await ev(() => document.querySelectorAll('.ptable.model .pr').length) > 3, 'paramètres du modèle listés (fonctions cotées)');
await page.click('.dlg-buttons button >> text=Fermer');
await wait(200);

// 8. Souris : droit glissé = orbite (pas de menu), milieu = déplacer, clic droit = menu, cadre gauche, appui long
await ev(() => { const v = window.fcApp.viewer; v.setView('iso'); window.fcApp.select(null); });
await wait(200);
const cam0 = await ev(() => window.fcApp.viewer.camera.position.toArray());
const c0 = await at(30, 15, 6);
await page.mouse.move(c0[0], c0[1]); await page.mouse.down({ button: 'right' });
for (let k = 1; k <= 8; k++) await page.mouse.move(c0[0] + k * 12, c0[1] + k * 4);
await page.mouse.up({ button: 'right' });
await wait(250);
const cam1 = await ev(() => window.fcApp.viewer.camera.position.toArray());
const ctxOpen = () => ev(() => !!document.querySelector('#ctxMenu') && !document.querySelector('#ctxMenu').hidden);
check(cam1.some((v, i) => Math.abs(v - cam0[i]) > 1) && !(await ctxOpen()), 'bouton droit glissé : orbite, sans menu');
const t0 = await ev(() => window.fcApp.viewer.controls.target.toArray());
await page.mouse.move(c0[0], c0[1]); await page.mouse.down({ button: 'middle' });
for (let k = 1; k <= 8; k++) await page.mouse.move(c0[0] - k * 10, c0[1] - k * 6);
await page.mouse.up({ button: 'middle' });
await wait(250);
const t1 = await ev(() => window.fcApp.viewer.controls.target.toArray());
check(t1.some((v, i) => Math.abs(v - t0[i]) > 0.5), 'bouton du milieu glissé : déplacer la vue');
await ev(() => { const v = window.fcApp.viewer; v.setView('top'); v.fit(); });
await wait(250);
p = await at(30, 15, 8);
await page.mouse.click(p[0], p[1], { button: 'right' });
await wait(250);
check(await ctxOpen() && await ev(() => document.querySelector('#ctxMenu').textContent.includes('Sélectionner un autre') && document.querySelector('#ctxMenu').textContent.includes('Modifier la fonction')), 'clic droit sans bouger : menu contextuel (Sélectionner un autre…, Modifier la fonction…)');
await page.keyboard.press('Escape');
await page.mouse.click(5, 300); // ferme le menu en cliquant ailleurs (arborescence)
await wait(150);
await ev(() => { window.fcApp.select(null); window.fcApp.viewer.zoomBy(0.6); });
await wait(150);
const lo = await at(-10, -10, 8), hi = await at(70, 40, 8);
await page.mouse.move(lo[0], hi[1]); await page.mouse.down();
for (let k = 1; k <= 8; k++) await page.mouse.move(lo[0] + (hi[0] - lo[0]) * k / 8, hi[1] + (lo[1] - hi[1]) * k / 8);
await page.mouse.up();
await wait(300);
const boxSel = await ev(() => window.fcApp.state.sels.map((id) => window.fcApp.doc.get(id).name).join());
check(boxSel === 'Corps', 'bouton gauche glissé : cadre de sélection — ' + boxSel);
await ev(() => window.fcApp.select(null));
p = await at(30, 15, 8);
await page.mouse.move(p[0], p[1]); await page.mouse.down();
await wait(700);
await page.mouse.up();
await wait(250);
check(await ctxOpen() && await ev(() => document.querySelector('#ctxMenu .ctx-title')?.textContent) === 'Sélectionner…', 'appui long : liste « Sélectionner… » de tout ce qui est sous le curseur');
await page.click('#ctxMenu .ctx-item');
await wait(200);
check(await ev(() => window.fcApp.state.sels.length === 1), 'choix dans la liste : objet sélectionné');

// 9. Recherche de commandes (S) et vue en coupe
await page.mouse.move(700, 450);
await page.keyboard.press('s');
await wait(200);
check(await ev(() => !document.querySelector('#cmdSearch').hidden), 'S : recherche de commandes');
await page.keyboard.type('coupe');
await wait(150);
await page.keyboard.press('Enter');
await wait(300);
check(await ev(() => !!window.fcApp.viewer.section && document.querySelector('#featPanel .fp-head b')?.textContent === 'VUE EN COUPE'), 'recherche « coupe » + Entrée : vue en coupe');
await page.screenshot({ path: shots + '/solid-coupe.png' });
await page.click('#featPanel button >> text=Fermer la coupe');
await wait(200);
check(await ev(() => !window.fcApp.viewer.section), 'coupe fermée');
await page.keyboard.press('Control+5');
await wait(150);
check(await ev(() => { const v = window.fcApp.viewer; const d = v.camera.position.clone().sub(v.controls.target).normalize(); return d.z > 0.99; }), 'Ctrl+5 : vue de dessus');
await page.click('#axisWidget .ax[data-v=right]');
await wait(150);
check(await ev(() => { const v = window.fcApp.viewer; const d = v.camera.position.clone().sub(v.controls.target).normalize(); return d.x > 0.99; }), 'repère de vue : clic sur X → vue de droite');

// 10. Mesurer (I) entre deux points
await ev(() => { const v = window.fcApp.viewer; v.setView('top'); v.fit(); });
await wait(200);
await page.keyboard.press('i');
p = await at(5, 5, 8); await page.mouse.click(p[0], p[1]); await wait(150);
p = await at(45, 5, 8); await page.mouse.click(p[0], p[1]); await wait(250);
const dist = await ev(() => document.querySelector('#featPanel .fp-val.big')?.textContent);
check(dist && Math.abs(parseFloat(dist.replace(',', '.')) - 40) < 1.5, `Mesurer : distance ≈ 40 mm (${dist})`);
await page.keyboard.press('Escape');
await wait(150);

// 11. Autres ateliers : Part Design voit le corps et le perçage ; Usinage crée un contournage ; retour
await ev(() => window.fcApp.setWorkbench('partdesign'));
await wait(300);
check(await ev(() => !document.body.classList.contains('wb-solid') && document.querySelector('#timeline').hidden && [...document.querySelectorAll('#tree .tree-row .name')].some((n) => n.textContent === 'Perçage')), 'Part Design : même document (corps, perçage), interface habituelle');
check(await ev(() => [...document.querySelectorAll('#toolbar .tool .lab')].some((l) => l.textContent === 'Perçage')), 'Part Design : bouton Perçage ajouté');
await ev(() => { const a = window.fcApp; a.setWorkbench('cam'); const b = a.doc.objects.find((o) => o.name === 'Corps'); a.camOp('contour', b.id); });
await wait(400);
await ev(() => { const a = window.fcApp; if (!document.querySelector('#dialog').hidden) document.querySelector('.dlg-buttons .primary')?.click(); a.setWorkbench('conception'); });
await wait(400);
check(await ev(() => [...document.querySelectorAll('#tree .nav-folder .name')].some((n) => n.textContent === 'Usinage') && [...document.querySelectorAll('.tl-item')].length === 5), 'retour en Conception : l\'opération d\'usinage apparaît (navigateur et historique)');
await page.click('.rb-tab >> text=Fabriquer');
await wait(200);
check(await ev(() => ['cam_contour', 'cam_sim', 'cam_gcode', 'cnc', 'views', 'stl'].every((c) => document.querySelector(`[data-cmd=${c}]`))), 'onglet Fabriquer : usinage, simulation, G-code, CNC Studio, mise en plan, export');

// 12. Nouvelle extrusion « Couper » depuis une esquisse sur la face, insérée au marqueur
await page.click('.rb-tab >> text=Modèle');
await ev(() => { const v = window.fcApp.viewer; v.setView('top'); v.fit(); window.fcApp.select(null); });
await wait(200);
p = await at(45, 20, 8); await page.mouse.click(p[0], p[1]); await wait(150);
await page.keyboard.press('c');
await wait(300);
check(await ev(() => { const a = window.fcApp; const o = a.doc.get(a.state.editing); return o?.props.support?.mode === 'XY' && /Extrusion\.length/.test(o.exprs?.['support.offset'] || '') && a.editor.tool === 'circle'; }), 'C hors esquisse : esquisse sur la face cliquée (rattachée au dessus de l\'extrusion), outil cercle');
await ev(() => { const e = window.fcApp.editor; e.snapGrid = false; e.fit(); });
await wait(150);
const ctr = await ev(() => { const a = window.fcApp; const s = a.doc.get(a.state.editing); const M = window.fcApp.doc.bodyMatrix(s.id); void M; return null; });
void ctr;
const cs = await ev(() => { const e = window.fcApp.editor; const r = e.canvas.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, e.view.scale]; });
await page.mouse.click(cs[0], cs[1]); await wait(120);
await page.mouse.click(cs[0] + 4 * cs[2], cs[1]); await wait(200);
await page.click('[data-cmd=s_finish]');
await wait(300);
await page.keyboard.press('e');
await wait(400);
await page.locator('#featPanel .fp-row:has-text("Opération") select').selectOption('cut');
await wait(300);
await page.locator('#featPanel .fp-row:has-text("Type de limite") select').selectOption('through');
await wait(400);
await page.click('#featPanel .fp-ok');
await wait(400);
const v3 = await volOf('Corps');
check(v3 != null && v3 < 60 * 30 * 12 - Math.PI * 3.3 ** 2 * 12 - Math.PI * 9 * 12, `Extrusion « Couper » à travers tout depuis un cercle (${v3?.toFixed(0)})`);
check(await ev(() => window.fcApp.doc.objects.some((o) => o.type === 'PartDesign::Pocket' && o.props.mode === 'through')), 'Couper = cavité Part Design (à travers tout)');

// 13. Annuler (Ctrl+Z) puis rétablir
await ev(() => window.fcApp.select(null));
await page.keyboard.press('Control+z');
await wait(300);
const vz = await volOf('Corps');
check(near(vz, 60 * 30 * 12 - Math.PI * 3.3 ** 2 * 12, 5), 'Ctrl+Z : la coupe est annulée — ' + vz?.toFixed(1) + ' ' + await ev(() => window.fcApp.doc.historyItems().map((o) => o.name).join()));
await page.keyboard.press('Control+y');
await wait(300);
check(near(await volOf('Corps'), v3, 2), 'Ctrl+Y : rétablie');
await page.screenshot({ path: shots + '/solid-final.png' });

// 14. Exemple « bride » (Part Design) dans Conception : édition, répétition, apparence, propriétés, plan décalé, révolution
await ev(() => { const a = window.fcApp; a.doc.load(JSON.parse(JSON.stringify(window.fcApp.exampleFlange()))); a.state.sel = null; a.refresh(true); a.viewer.setView('iso'); });
await wait(400);
const title = () => ev(() => document.querySelector('#featPanel:not([hidden]) .fp-head b')?.textContent || '-');
await page.locator('#tree .nav-item:has-text("Cavité")').first().dblclick(); await wait(300);
check(await title() === 'MODIFIER L\'EXTRUSION' && !(await ev(() => document.querySelector('#featPanel .fp-body').textContent.includes('null'))), 'cavité Part Design ouverte comme extrusion « Couper » (À travers tout)');
await page.keyboard.press('Escape'); await wait(200);
await page.locator('#tree .nav-item:has-text("RépétitionCirculaire")').dblclick(); await wait(300);
await page.locator('#featPanel input.expr').nth(1).fill('n = 6'); await page.locator('#featPanel input.expr').nth(1).press('Enter'); await wait(500);
check(await ev(() => { const o = window.fcApp.doc.objects.find((x) => x.type === 'PartDesign::PolarPattern'); return o.props.count === 6 && o.exprs?.count === 'n'; }), 'répétition circulaire : occurrences = paramètre n (6)');
await ev(() => window.fcApp.select(window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Body').id));
await page.keyboard.press('a'); await wait(250);
await page.locator('.fp-swatches button').nth(9).click(); await wait(250);
await page.click('#featPanel .fp-ok'); await wait(250);
check(await ev(() => window.fcApp.doc.objects.find((o) => o.type === 'PartDesign::Body').props.color) === '#3a86ff', 'A : apparence (couleur du corps)');
await ev(() => window.fcApp.solid.run('physprops')); await wait(250);
const phys = await ev(() => document.querySelector('#featPanel:not([hidden]) .fp-body')?.textContent || '');
check(/Volume/.test(phys) && /Masse/.test(phys) && /Centre de gravité/.test(phys), 'propriétés physiques : volume, surface, masse, centre de gravité');
await page.keyboard.press('Escape');
await ev(() => window.fcApp.select(null));
await ev(() => window.fcApp.solid.run('plane')); await wait(250);
await page.locator('#featPanel input.expr').fill('h = 25'); await page.locator('#featPanel input.expr').press('Tab'); await wait(150);
await page.click('#featPanel .fp-ok'); await wait(400);
check(await ev(() => { const a = window.fcApp; const o = a.doc.get(a.state.editing); return o?.props.support.offset === 25 && o.exprs?.['support.offset'] === 'h'; }), 'plan décalé : esquisse à h = 25 mm, liée au paramètre');
await page.click('[data-cmd=s_cancel]'); await wait(300);
check(await ev(() => !window.fcApp.state.editing && !window.fcApp.doc.objects.some((o) => o.exprs?.['support.offset'] === 'h')), 'Annuler l\'esquisse : l\'esquisse créée disparaît');
await ev(() => { const a = window.fcApp; a.doc.checkpoint(); const s = a.doc.add('Sketcher::Sketch', { points: [{ id: 0, x: 0, y: 0 }, { id: 1, x: 60, y: 0 }, { id: 2, x: 70, y: 0 }, { id: 3, x: 70, y: 10 }, { id: 4, x: 60, y: 10 }], geo: [{ id: 5, type: 'line', p1: 1, p2: 2 }, { id: 6, type: 'line', p1: 2, p2: 3 }, { id: 7, type: 'line', p1: 3, p2: 4 }, { id: 8, type: 'line', p1: 4, p2: 1 }], constraints: [], nextId: 9, support: { mode: 'XZ', offset: 0 } }, 'Anneau'); a.refresh(); a.select(s.id); });
await ev(() => window.fcApp.solid.run('revolve')); await wait(400);
await page.locator('#featPanel .fp-row:has-text("Opération") select').selectOption('new'); await wait(400);
await page.click('#featPanel .fp-ok'); await wait(400);
const anneau = await ev(() => { const a = window.fcApp; const bs = a.doc.objects.filter((o) => o.type === 'PartDesign::Body'); const b = bs[bs.length - 1]; return bs.length === 2 ? a.doc.cache.get(b.id).shape?.volume() : null; });
check(anneau && Math.abs(anneau - Math.PI * (70 ** 2 - 60 ** 2) * 10) < anneau * 0.02, `révolution en « Nouveau corps » : anneau (${anneau?.toFixed(0)} mm³)`);

check(!errors.length, 'aucune erreur JavaScript' + (errors.length ? ' : ' + errors.join(' | ') : ''));
await browser.close();
