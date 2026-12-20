/* Captures d'écran pour l'aide (docs/aide/images) : l'application réelle sous Xvfb, avec des images synthétiques
   (nébuleuse, Jupiter, Soleil en Hα, éclipse). Usage : xvfb-run -a node test/captures_aide.js */
'use strict';
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');
const IO = require('../src/core/io'), Img = require('../src/core/image'), F = require('../src/core/filters'), Ser = require('../src/core/ser');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'aide', 'images');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function noise(w, h, sigma, seed) { const r = rng(seed), a = new Float32Array(w * h).map(() => r() - 0.5); const b = F.gaussian(a, w, h, sigma); let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); return b.map(v => v / (m || 1)); }

/* nébuleuse en couleur avec étoiles */
function nebula(w = 960, h = 640) {
  const im = Img.create(w, h, 3), n1 = noise(w, h, 40, 3), n2 = noise(w, h, 14, 5), n3 = noise(w, h, 5, 7), r = rng(11);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, dx = (x - w * 0.52) / (w * 0.32), dy = (y - h * 0.5) / (h * 0.36), env = Math.exp(-(dx * dx + dy * dy) * 1.4);
    const t = Math.max(0, env * (0.55 + 0.45 * n1[i]) + 0.25 * n2[i] * env + 0.08 * n3[i] * env);
    const core = Math.exp(-(((x - w * 0.5) / 60) ** 2 + ((y - h * 0.48) / 45) ** 2));
    im.ch[0][i] = 0.06 + 0.32 * t + 0.25 * core; im.ch[1][i] = 0.055 + 0.12 * t + 0.2 * core; im.ch[2][i] = 0.065 + 0.16 * t * (0.6 + 0.4 * n2[i]) + 0.22 * core;
  }
  for (let k = 0; k < 900; k++) {
    const x = r() * w, y = r() * h, a = 0.02 + 0.9 * r() ** 6, s = 1 + 1.6 * a, col = [[1, 0.85, 0.7], [0.85, 0.9, 1], [1, 1, 1]][Math.floor(r() * 3)];
    for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) { const xx = Math.round(x) + i, yy = Math.round(y) + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const v = a * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * s * s)); for (let c = 0; c < 3; c++) im.ch[c][yy * w + xx] += v * col[c]; }
  }
  const nr = rng(13); for (const a of im.ch) for (let q = 0; q < a.length; q++) a[q] = Math.min(1, Math.max(0, a[q] + 0.006 * (nr() - 0.5)));
  return im;
}
/* Jupiter (disque aplati, bandes, tache rouge) */
function jupiter(w = 420, h = 340, shift = [0, 0], blur = 0, seed = 1) {
  const im = Img.create(w, h, 3), a = 150, b = 140, cx = w / 2 + shift[0], cy = h / 2 + shift[1], tex = noise(w, h, 2.5, 17);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x - cx) / a, v = (y - cy) / b, rr = u * u + v * v; if (rr > 1) continue;
    const mu = Math.sqrt(1 - rr), lat = v, band = 0.5 + 0.5 * Math.cos(lat * 22 + 0.6 * Math.sin(u * 3)), dark = lat > 0.1 && lat < 0.3 || lat < -0.15 && lat > -0.32;
    let R = 0.78, G = 0.68, B = 0.55; if (dark) { R = 0.55; G = 0.4; B = 0.3; }
    const grs = Math.exp(-(((u - 0.25) / 0.13) ** 2 + ((v - 0.24) / 0.06) ** 2));
    const L = (0.55 + 0.45 * mu) * (0.85 + 0.15 * band) * (1 + 0.06 * tex[y * w + x]);
    im.ch[0][y * w + x] = L * (R + 0.2 * grs); im.ch[1][y * w + x] = L * (G - 0.15 * grs); im.ch[2][y * w + x] = L * (B - 0.15 * grs);
  }
  if (blur) for (let c = 0; c < 3; c++) im.ch[c] = F.gaussian(im.ch[c], w, h, blur);
  const r = rng(seed); for (const ch of im.ch) for (let q = 0; q < ch.length; q++) ch[q] = Math.max(0, ch[q] + 0.02 * (r() - 0.5));
  return im;
}
/* Soleil en Hα : assombrissement centre-bord, granulation chromosphérique, filaments, plages, protubérances */
function sun(w = 900, h = 900, R = 360, moon = null) {
  const im = Img.create(w, h, 1), cx = w / 2, cy = h / 2, t1 = noise(w, h, 2, 21), t2 = noise(w, h, 9, 23), t3 = noise(w, h, 30, 29), a = im.ch[0];
  const fil = [[0.2, -0.3, 0.35, 0.025, 0.5], [-0.35, 0.1, 0.25, 0.02, -0.8], [0.05, 0.45, 0.3, 0.018, 0.2]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, u = (x - cx) / R, v = (y - cy) / R, d = Math.hypot(u, v);
    if (d <= 1) {
      const mu = Math.sqrt(1 - d * d);
      let val = 0.62 * (0.45 + 0.55 * mu) * (1 + 0.1 * t1[i] + 0.08 * t2[i]);
      for (const [fx, fy, len, wd, ang] of fil) { const ca = Math.cos(ang), sa = Math.sin(ang), px = (u - fx) * ca + (v - fy) * sa, py = -(u - fx) * sa + (v - fy) * ca; val *= 1 - 0.55 * Math.exp(-((px / len) ** 4) - (py / wd) ** 2 * (1 + 0.5 * t2[i])); }
      val *= 1 + 0.35 * Math.exp(-(((u + 0.3) / 0.12) ** 2 + ((v + 0.35) / 0.08) ** 2)) * (0.7 + 0.3 * t1[i]);
      a[i] = val;
    } else {
      const hgt = d - 1, ang = Math.atan2(v, u);
      let p = 0;
      for (const [a0, wdt, ht] of [[0.6, 0.06, 0.09], [2.4, 0.1, 0.06], [-1.9, 0.05, 0.12], [-0.4, 0.03, 0.05]]) { const da = Math.atan2(Math.sin(ang - a0), Math.cos(ang - a0)); p += Math.exp(-((da / wdt) ** 2)) * Math.exp(-hgt / ht) * (0.6 + 0.4 * t2[i]); }
      a[i] = 0.004 + 0.06 * Math.exp(-hgt / 0.012) + 0.07 * p * (0.8 + 0.4 * t1[i]);
    }
    if (moon) { const dm = Math.hypot(x - moon[0], y - moon[1]); if (dm < moon[2]) a[i] = 0.004; }
  }
  const r = rng(31); for (let q = 0; q < a.length; q++) a[q] = Math.max(0, a[q] + 0.004 * (r() - 0.5));
  return im;
}

(async () => {
  const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'af-aide-')), DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'af-aide-data-'));
  const pNeb = path.join(FIX, 'M42_empilement.fits'); await IO.save(pNeb, nebula(), { header: { OBJECT: 'M42', EXPTIME: 3600 } });
  const lights = []; for (let i = 0; i < 6; i++) { const p = path.join(FIX, `M42_light_${String(i + 1).padStart(3, '0')}.fits`); const im = nebula(480, 320); await IO.save(p, im, { header: { IMAGETYP: 'Light Frame', OBJECT: 'M42', EXPTIME: 120 } }); lights.push(p); }
  const pJup = path.join(FIX, 'Jupiter_empilement.fits'); await IO.save(pJup, jupiter(420, 340, [0, 0], 1.6), {});
  const frames = []; const rr = rng(41);
  for (let i = 0; i < 60; i++) { const im = jupiter(320, 260, [6 * Math.sin(i / 5), 4 * Math.cos(i / 7)], 0.8 + 2.2 * rr() + (i > 34 && i < 42 ? 3 : 0), i + 2); const m = Img.create(320, 260, 1); for (let q = 0; q < m.ch[0].length; q++) m.ch[0][q] = (im.ch[0][q] + im.ch[1][q] + im.ch[2][q]) / 3; frames.push(m); }
  const pSer = path.join(FIX, 'Jupiter_2026-12-04-0315_0.ser'); Ser.writeSer(pSer, frames, {});
  const pSun = path.join(FIX, 'Soleil_Ha_20250101_1000.fits'); await IO.save(pSun, sun(), { header: { 'DATE-OBS': '2025-01-01T10:00:00' } });
  const pEcl = path.join(FIX, 'Eclipse_20260812.fits'); await IO.save(pEcl, sun(900, 900, 330, [560, 380, 340]), { header: { 'DATE-OBS': '2026-08-12T18:20:00' } });

  const app = await electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'], env: Object.assign({}, process.env, { ASTROFORGE_DATA_DIR: DATA }) });
  let win = null;
  for (let i = 0; i < 600 && !win; i++) { win = app.windows().find(w => /renderer[\\/]index\.html/.test(w.url())) || null; if (!win) await sleep(200); }
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) if (w.isVisible()) { w.setSize(1440, 900); w.center(); } });
  await win.waitForSelector('#p-deep .carte', { timeout: 90000 });
  const shot = async (name, keep = false) => { if (!keep) await win.evaluate(() => closeModal()); await sleep(900); await win.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 88 }); console.log('  capture ' + name); };
  const open = async (p) => win.evaluate(async (p) => { const i = await window.af.engine('open', { path: p }); added(i); return i; }, p);
  const filt = async (id, filter, params) => win.evaluate(async ([id, filter, params]) => changed(await window.af.engine('applyFilter', { doc: id, filter, params })), [id, filter, params]);
  const reveal = async (sel, text) => win.evaluate(([sel, text]) => { const s = [...document.querySelectorAll(sel + ' summary, ' + sel + ' h3')].find(e => e.textContent.trim().startsWith(text)); if (!s) return false; const d = s.closest('details'); if (d) d.open = true; s.scrollIntoView({ block: 'start' }); return true; }, [sel, text]);
  const waitIdle = async () => { for (let i = 0; i < 600; i++) { const busy = await win.evaluate(() => !!document.querySelector('#barre.occupe, .occupe')); if (!busy) break; await sleep(200); } await sleep(600); };
  try {
    // 1. interface et ciel profond
    const neb = await open(pNeb);
    await win.evaluate(() => switchTab('deep'));
    await win.evaluate((l) => Deep.L.lights.set(l), lights);
    await shot('interface');
    await win.getByText(/^Analyser les brutes$/).first().click();
    await waitIdle(); await sleep(4000);
    await shot('ciel_profond_analyse', true);
    // 2. finition sur la nébuleuse : GHS
    await win.evaluate(() => { switchTab('finish'); Finish.choose('ghs'); });
    await sleep(500);
    await win.evaluate(() => { const ins = [...document.querySelectorAll('#p-finish input[type=range]')]; const set = (i, v) => { if (ins[i]) { ins[i].value = v; ins[i].dispatchEvent(new Event('input', { bubbles: true })); } }; set(0, 4); set(1, 3); set(2, 0.12); });
    await sleep(2500); await shot('finition_ghs');
    await win.evaluate(() => { const d = [...document.querySelectorAll('#p-finish details')].find(x => /Masque/.test(x.textContent)); if (d) d.open = true; });
    // 3. planétaire : vidéo SER, qualité
    const jup = await open(pJup);
    const stf = (on) => win.evaluate((on) => { const c = $('#v-stf'); if (c.checked !== on) { c.checked = on; c.onchange({ target: c }); } }, on);
    await stf(false);
    await win.evaluate(() => switchTab('planet'));
    await win.evaluate((p) => Planet.openVideo([p]), pSer); await waitIdle(); await sleep(1500);
    console.log('modale :', await win.evaluate(() => $('#modal').hidden ? '' : $('#modal').textContent.slice(0, 300)));
    await win.evaluate(() => closeModal());
    await win.getByText(/^Analyser la qualité$/).first().click(); await waitIdle(); await sleep(3000);
    await shot('planetaire');
    await reveal('#p-planet', 'Empilement'); await shot('planetaire_options');
    await reveal('#p-planet', 'Calibration darks'); await shot('planetaire_calibration');
    await reveal('#p-planet', 'Dérotation d'); await shot('planetaire_derotation');
    // 4. finition sur Jupiter : ondelettes
    await win.evaluate(() => { switchTab('finish'); Finish.choose('wavelets'); document.querySelector('#p-finish').scrollTop = 0; });
    await sleep(500);
    await win.evaluate(() => { const ins = [...document.querySelectorAll('#p-finish input[type=range]')]; [2.2, 0.3, 1.7, 0, 1.3].forEach((v, i) => { if (ins[i]) { ins[i].value = v; ins[i].dispatchEvent(new Event('input', { bubbles: true })); } }); });
    await sleep(3000); await win.evaluate(() => { for (let e = document.querySelector('#p-finish'); e; e = e.parentElement) e.scrollTop = 0; }); await shot('finition_ondelettes');
    void jup;
    // 5. solaire
    const s = await open(pSun);
    await filt(s.id, 'solar_prominences', { gain: 7, falloff: 1, dehalo: 0.3 });
    await filt(s.id, 'solar_palette', { palette: 'Hα (orangé)', strength: 1 });
    await win.evaluate(() => { switchTab('solar'); SolarUI.activate(); });
    await stf(false);
    await win.getByText(/^Détecter le limbe$/).first().click(); await waitIdle(); await sleep(2500);
    await shot('solaire');
    // mesure de filament : trois clics sur l'image
    await reveal('#p-solar', 'Mesures');
    const scr = async (ix, iy) => win.evaluate(([ix, iy]) => { const v = document.querySelector('#vue'), r = v.getBoundingClientRect(), S = Viewer.S, dpr = window.devicePixelRatio || 1, W = v.clientWidth * dpr, H = v.clientHeight * dpr, k = Math.min(W / S.doc.w, H / S.doc.h), ox = S.doc.w / 2 - W / (2 * k), oy = S.doc.h / 2 - H / (2 * k); return [r.left + (ix - ox) * k / dpr, r.top + (iy - oy) * k / dpr]; }, [ix, iy]);
    const clickAt = async (ix, iy) => { const [x, y] = await scr(ix, iy); await win.mouse.click(x, y); await sleep(400); };
    // filament n° 1 : centre (0.2,-0.3) R=360, angle 0.5 rad, demi-longueur 0.35 R
    const c0 = [450 + 0.2 * 360, 450 - 0.3 * 360], L0 = 0.33 * 360, ca = Math.cos(0.5), sa = Math.sin(0.5);
    await win.getByText(/^Filament \(longueur, largeur\)$/).first().click();
    await clickAt(c0[0] - L0 * ca, c0[1] - L0 * sa); await clickAt(c0[0] + L0 * ca, c0[1] + L0 * sa); await clickAt(c0[0] - sa * 12, c0[1] + ca * 12);
    await sleep(1200);
    await win.getByText(/^Distance$/).first().click();
    await clickAt(450 - 0.3 * 360, 450 - 0.35 * 360); await clickAt(450 + 0.1 * 360, 450 + 0.45 * 360);
    await sleep(1500); await shot('solaire_mesures');
    await reveal('#p-solar', 'Export annoté'); await shot('solaire_export');
    await reveal('#p-solar', 'Traitement par lots'); await shot('solaire_lots');
    // 6. éclipse
    const ecl = await open(pEcl); await filt(ecl.id, 'solar_palette', { palette: 'Hα (rouge)', strength: 1 });
    await win.evaluate(() => { switchTab('solar'); SolarUI.activate(); });
    await win.evaluate(() => document.querySelector('#p-solar').scrollTop = 0); await stf(false);
    await win.getByText(/^Détecter le limbe$/).first().click(); await waitIdle(); await sleep(2500);
    await shot('eclipse');
    // 7. outils, configuration, mise à jour, aide
    await stf(true); await win.evaluate(() => select(1)).catch(() => {});
    await win.evaluate(() => switchTab('tools')); await shot('outils');
    await win.evaluate(() => switchTab('config')); await shot('configuration');
    await win.evaluate(() => switchTab('update')); await shot('mise_a_jour');
    void neb;
  } catch (e) { console.error(e); await win.screenshot({ path: path.join(OUT, '_erreur.png') }); process.exitCode = 1; }
  await app.close();
})();
