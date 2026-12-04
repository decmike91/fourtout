/* RAW (LibRaw), vidéos AVI, écriture SER progressive, dérotation planétaire */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { ok, near, done } = require('./helpers');
const Img = require('../src/core/image');
const IO = require('../src/core/io');
const Raw = require('../src/core/raw');
const { AviReader, writeAvi } = require('../src/core/avi');
const { SerWriter, SerReader } = require('../src/core/ser');
const Der = require('../src/core/derotation');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'af-media-'));
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();

(async () => {
  console.log('RAW');
  {
    const w = 120, h = 80, v = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) v[y * w + x] = ((y & 1) * 2 + (x & 1)) * 12000 + 3 * x + y;
    for (const pat of ['RGGB', 'BGGR', 'GRBG', 'GBRG']) {
      const p = path.join(TMP, `t_${pat}.dng`); Raw.writeTestDng(p, w, h, v, pat, { exposure: 180 });
      const im = await IO.load(p);
      let e = 0; for (let i = 0; i < w * h; i++) e = Math.max(e, Math.abs(im.ch[0][i] * 65535 - v[i]));
      ok(im.w === w && im.h === h && im.c === 1 && im.meta.bayer === pat && e < 0.6, `DNG ${pat} : données brutes exactes (écart ${e.toFixed(2)} ADU), motif détecté`);
    }
    const hd = IO.readHeader(path.join(TMP, 't_RGGB.dng'));
    ok(hd.EXPTIME === 180 && hd.BAYERPAT === 'RGGB', 'en-tête RAW sans décodage des pixels (tri de session)');
    ok(IO.isImage('x.CR2') && IO.isImage('x.nef') && IO.isImage('x.cr3') && IO.isImage('x.ARW'), 'extensions RAW reconnues');
    const samples = process.env.RAW_SAMPLES ? fs.readdirSync(process.env.RAW_SAMPLES).filter(Raw.isRaw) : [];
    for (const f of samples) {
      try { const im = await IO.load(path.join(process.env.RAW_SAMPLES, f)); ok(im.w > 100, `${f} : ${im.w}×${im.h} ${im.meta.bayer || 'RVB'} ${im.meta.header.INSTRUME || ''}`); }
      catch (e) { ok(/non pris en charge|endommag|illisible/i.test(e.message), `${f} : refus propre (${e.message.slice(0, 80)})`); }
    }
  }
  console.log('AVI');
  {
    const frames = [0, 1, 2, 3].map(i => { const im = Img.create(48, 32, 3); for (let q = 0; q < 48 * 32; q++) { im.ch[0][q] = ((q * 3 + i * 17) % 256) / 255; im.ch[1][q] = (q % 48) / 47; im.ch[2][q] = (i + 1) / 5; } return im; });
    const p = writeAvi(path.join(TMP, 'rgb.avi'), frames, { fps: 15 });
    const r = new AviReader(p);
    let e = 0; for (let i = 0; i < 4; i++) { const f = r.frame(i); for (let k = 0; k < 3; k++) for (let q = 0; q < f.ch[k].length; q++) e = Math.max(e, Math.abs(f.ch[k][q] - frames[i].ch[k][q])); }
    ok(r.count === 4 && Math.abs(r.fps - 15) < 0.01 && e < 0.003, `AVI 24 bits : 4 images exactes (écart ${e.toFixed(4)}), 15 i/s`);
    ok(r.timestamps && r.timestamps.length === 4, 'AVI : instants estimés (date du fichier et cadence)');
    r.close();
    const mono = frames.map(f => ({ w: f.w, h: f.h, c: 1, ch: [f.ch[0]] }));
    const r2 = new AviReader(writeAvi(path.join(TMP, 'y800.avi'), mono, { fourccCode: 'Y800' }));
    const f2 = r2.frame(2); let e2 = 0; for (let q = 0; q < f2.ch[0].length; q++) e2 = Math.max(e2, Math.abs(f2.ch[0][q] - mono[2].ch[0][q]));
    ok(f2.c === 1 && e2 < 0.003, 'AVI Y800 (mono 8 bits, de haut en bas)'); r2.close();
    if (hasFfmpeg) {
      const ref = path.join(TMP, 'ref.png');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10:duration=1', '-frames:v', '1', ref]);
      const R = IO.load(ref);
      const refImg = await R;
      for (const [name, args] of [['MJPEG', ['-c:v', 'mjpeg', '-q:v', '2']], ['YUY2', ['-c:v', 'rawvideo', '-pix_fmt', 'yuyv422']], ['I420', ['-c:v', 'rawvideo', '-pix_fmt', 'yuv420p']], ['BGR24', ['-c:v', 'rawvideo', '-pix_fmt', 'bgr24']], ['GRAY', ['-c:v', 'rawvideo', '-pix_fmt', 'gray']]]) {
        const f = path.join(TMP, name + '.avi');
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10:duration=1', ...args, f]);
        const a = new AviReader(f), im = a.frame(0); a.close();
        let err = 0; const n = im.w * im.h;
        for (let q = 0; q < n; q++) { const L = im.c === 3 ? 0.299 * im.ch[0][q] + 0.587 * im.ch[1][q] + 0.114 * im.ch[2][q] : im.ch[0][q]; err += Math.abs(L - (0.299 * refImg.ch[0][q] + 0.587 * refImg.ch[1][q] + 0.114 * refImg.ch[2][q])); }
        ok(a.count === 10 && err / n < 0.02, `AVI ${name} (ffmpeg) : 10 images, écart moyen ${(err / n).toFixed(4)}`);
      }
    } else console.log('  — ffmpeg absent : AVI compressés non testés');
  }
  console.log('SER progressif');
  {
    const p = path.join(TMP, 'w.ser'), w = new SerWriter(p, 4, 2, { mono: false });
    const t = new Date(Date.UTC(2026, 11, 4, 2, 0, 0));
    for (let i = 0; i < 3; i++) { const rgba = new Uint8Array(32); for (let q = 0; q < 8; q++) { rgba[q * 4] = 10 * i; rgba[q * 4 + 1] = 100; rgba[q * 4 + 2] = 200; rgba[q * 4 + 3] = 255; } w.addRGBA(rgba, new Date(t.getTime() + i * 40)); }
    w.close();
    const r = new SerReader(p), f = r.frame(2);
    ok(r.count === 3 && Math.abs(f.ch[0][0] - 20 / 255) < 1e-6 && Math.abs(f.ch[2][7] - 200 / 255) < 1e-6 && r.timestamps[2].getTime() === t.getTime() + 80, 'SER écrit au fil de l\'eau : images et horodatages');
    r.close();
  }
  console.log('Dérotation');
  {
    const per = Der.PLANETS['Jupiter (Système II)'].period, f = 0.06487;
    const planet = (t, { P = -15, De = 2, R = 80, cx = 150, cy = 120, mirror = false } = {}) => {
      const im = Img.create(300, 240, 3), G = Der.makeGeom({ cx, cy, R, P }, f, mirror), cE = Math.cos(De * Math.PI / 180), sE = Math.sin(De * Math.PI / 180), om = 2 * Math.PI * t / (per * 3600);
      for (let y = 0; y < 240; y++) for (let x = 0; x < 300; x++) {
        const q = y * 300 + x, [X, Y] = G.toSphere(x, y), r2 = X * X + Y * Y;
        if (r2 >= 1) { for (let k = 0; k < 3; k++) im.ch[k][q] = 0.02; continue; }
        const Z = Math.sqrt(1 - r2), xb = X, yb = Y * cE + Z * sE, zb = -Y * sE + Z * cE, lat = Math.asin(yb), lon = Math.atan2(xb, zb) - om;
        const v = (0.5 + 0.2 * Math.sin(lat * 9) + 0.15 * Math.cos(lon * 6) * Math.cos(lat * 3) + 0.15 * Math.exp(-((lon - 0.2) ** 2 + (lat + 0.3) ** 2) / 0.01)) * Math.sqrt(Z);
        im.ch[0][q] = v; im.ch[1][q] = v * 0.9; im.ch[2][q] = v * 0.7;
      }
      return im;
    };
    const d = Der.fitDisc(planet(0));
    near(d.cx, 150, 0.6, 'disque : centre x'); near(d.cy, 120, 0.6, 'disque : centre y'); near(d.a, 80, 1.5, 'disque : rayon équatorial'); near(d.P, -15, 2, 'disque : angle du pôle (aplatissement)');
    const err = (A, B) => { let e = 0, n = 0; const G = Der.makeGeom({ cx: 150, cy: 120, R: 80, P: -15 }, f, false); for (let y = 0; y < 240; y++) for (let x = 0; x < 300; x++) { const [u, v] = G.toSphere(x, y); if (u * u + v * v > 0.6) continue; const q = y * 300 + x; e += Math.abs(A.ch[0][q] - B.ch[0][q]); n++; } return e / n; };
    const A = planet(0), B = planet(900);
    const r = Der.derotate(B, -900, { geomIn: { cx: 150, cy: 120, R: 80, P: -15 }, period: per, f, De: 2 });
    ok(err(A, B) > 0.02 && err(A, r.image) < 1e-4, `dérotation exacte avec la géométrie connue (${err(A, B).toFixed(4)} → ${err(A, r.image).toExponential(1)})`);
    const s = Der.derotateSet([0, 300, 600, 900].map((t, i) => ({ img: planet(t, { cx: 150 + i, cy: 120 - i }), time: new Date(t * 1000) })), { planet: 'Jupiter (Système II)', De: 2, P: 'auto', t0: new Date(0) });
    ok(err(A, s.image) < 0.006, `empilement dérotée de 4 images décalées (écart ${err(A, s.image).toFixed(4)}, P mesuré ${s.P.toFixed(1)}°)`);
    const m = Der.derotate(planet(900, { mirror: true }), -900, { geomIn: { cx: 150, cy: 120, R: 80, P: -15 }, period: per, f, De: 2, mirror: true });
    ok(err(planet(0, { mirror: true }), m.image) < 1e-4, 'images en miroir');
    const sep = Der.derotateSet([{ img: A, time: new Date(0) }, { img: B, time: new Date(900000) }], { planet: 'Jupiter (Système II)', De: 2, P: -15, mode: 'Séparées' });
    ok(sep.images.length === 2 && Math.abs(sep.t0.getTime() - 450000) < 1, 'images séparées ramenées à l\'instant moyen');
  }
  fs.rmSync(TMP, { recursive: true, force: true });
  done('test_media');
})().catch(e => { console.error(e); process.exit(1); });
