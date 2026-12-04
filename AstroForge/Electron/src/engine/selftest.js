'use strict';
/* Auto-test intégré (AstroForge.exe --selftest) : formats, empilement complet sur données synthétiques, filtres,
   planétaire, JPEG via Electron. Renvoie { ok, failed, lines }. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Img = require('../core/image');
const IO = require('../core/io');
const Deep = require('../core/deepsky');
const Fin = require('../core/finishing');
const Planet = require('../core/planetary');
const Ser = require('../core/ser');

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function field(w, h, stars, dx, dy, seed) {
  const img = Img.create(w, h, 1), a = img.ch[0], r = rng(seed), s2 = (3 / 2.3548) ** 2;
  a.fill(0.1);
  for (const s of stars) {
    const x = s.x + dx, y = s.y + dy;
    for (let j = -9; j <= 9; j++) for (let i = -9; i <= 9; i++) {
      const xx = Math.round(x) + i, yy = Math.round(y) + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      a[yy * w + xx] += s.a * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * s2));
    }
  }
  for (let i = 0; i < a.length; i++) { let u = 0; while (!u) u = r(); a[i] += 0.01 * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  return Img.clampInPlace(img);
}

async function run({ log = () => {} } = {}) {
  const lines = []; let failed = 0;
  const ok = (c, m) => { lines.push((c ? '✓ ' : '✗ ') + m); if (!c) failed++; };
  const dir = fs.mkdtempSync(path.join(process.env.ASTROFORGE_TMP || os.tmpdir(), 'selftest-'));
  try {
    const r = rng(5), stars = Array.from({ length: 70 }, () => ({ x: 15 + r() * 290, y: 15 + r() * 210, a: 0.1 + 0.7 * r() ** 2 }));
    const lights = [];
    for (let i = 0; i < 6; i++) {
      const p = path.join(dir, `light_${i}.fits`);
      await IO.save(p, field(320, 240, stars, (i % 3) * 1.7, (i >> 1) * 1.3, 10 + i), { header: { IMAGETYP: 'Light Frame', EXPTIME: 60, OBJECT: 'Test' } });
      lights.push(p);
    }
    const t0 = Date.now();
    const res = await Deep.run({ lights, align: Deep.ALIGN_MODES[0], method: 'Sigma-clipping', normalize: 'Additive + échelle' });
    ok(res.image.w === 320 && res.image.h === 240 && res.image.meta.header.NCOMBINE === 6, `ciel profond : 6 images empilées en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const noise1 = Img.mad(Img.crop(field(320, 240, [], 0, 0, 99), 0, 0, 320, 240).ch[0]);
    const noiseS = Img.mad(res.image.ch[0]);
    ok(noiseS < noise1, `bruit réduit par l'empilement (${noiseS.toFixed(4)} < ${noise1.toFixed(4)})`);
    for (const ext of ['fits', 'xisf', 'tif', 'png']) {
      const p = path.join(dir, 'out.' + ext); await IO.save(p, res.image);
      const back = await IO.load(p);
      ok(back.w === 320 && back.h === 240, `enregistrement et relecture ${ext.toUpperCase()}`);
    }
    try {
      const pj = path.join(dir, 'out.jpg'); await IO.save(pj, Fin.apply('autostretch', res.image, Fin.defaults('autostretch')));
      const bj = await IO.load(pj);
      ok(bj.w === 320 && bj.h === 240, 'JPEG (encodage et décodage par Electron)');
    } catch (e) { ok(false, 'JPEG : ' + e.message); }
    let nf = 0;
    for (const f of Fin.FILTERS) {
      try { const o = Fin.apply(f.id, Img.toColor(Img.resize(res.image, 96, 72)), Fin.defaults(f.id)); if (o && o.w === 96) nf++; else ok(false, 'filtre ' + f.id); }
      catch (e) { ok(false, `filtre ${f.id} : ${e.message}`); }
    }
    ok(nf === Fin.FILTERS.length, `${nf} filtres de finition exécutés`);
    const ngc = require('../core/astrometry').loadNgc();
    ok(ngc.length > 1000, `catalogue OpenNGC : ${ngc.length} objets`);
    // planétaire : petite vidéo SER
    const frames = [];
    for (let i = 0; i < 12; i++) {
      const im = Img.create(96, 96, 1), a = im.ch[0], cx = 48 + (i % 4) - 2, cy = 48 + ((i * 3) % 5) - 2;
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) { const d = Math.hypot(x - cx, y - cy); a[y * 96 + x] = d < 25 ? 0.6 + 0.2 * Math.sin((x - cx) / 3) : 0.02; }
      frames.push(im);
    }
    const ps = path.join(dir, 'planete.ser'); Ser.writeSer(ps, frames, {});
    const pr = await Planet.run([ps], { keepPercent: 50 });
    ok(pr.image && pr.image.w > 0, `planétaire : ${pr.kept.length} images sur 12 retenues et empilées`);
  } catch (e) { ok(false, 'exception : ' + (e.stack || e.message)); }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignoré */ } }
  lines.forEach(l => log(l));
  return { ok: failed === 0, failed, lines };
}
module.exports = { run };
