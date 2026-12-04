'use strict';
/* Moteur de calcul d'AstroForge (processus utilitaire séparé de l'interface) : garde les images en mémoire,
   exécute les traitements et renvoie des aperçus 8 bits. Messages : { id, cmd, args } → { id, ok, result | error } ;
   notifications : { type: 'progress' | 'log' | 'live' | 'request', … }. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Img = require('../core/image');
const IO = require('../core/io');
const S = require('../core/stretch');
const Fin = require('../core/finishing');
const C = require('../core/color');
const Deep = require('../core/deepsky');
const Session = require('../core/session');
const Planet = require('../core/planetary');
const Tools = require('../core/tools');
const Astro = require('../core/astrometry');
const Stars = require('../core/stars');
const Calib = require('../core/calib');
const F = require('../core/filters');
const Match = require('../core/match');
const Stack = require('../core/stack');
const Debayer = require('../core/debayer');
const { SerReader } = require('../core/ser');
const Accel = require('../core/accel');
const Der = require('../core/derotation');
IO.Raw.init().catch(() => {});

function createEngine(post) {
  const docs = new Map();
  let nextDoc = 1, cancelFlag = false, live = null, video = null;
  const pending = new Map(); let nextReq = 1;

  /* requêtes vers le processus principal (décodage JPEG…) */
  function request(kind, payload) {
    const rid = nextReq++;
    return new Promise((resolve, reject) => { pending.set(rid, { resolve, reject }); post({ type: 'request', rid, kind, payload }); });
  }
  IO.setExternal({
    decode: (p) => request('decode', { path: p }),
    encode: (rgba, w, h, fmt) => request('encode', { rgba, w, h, fmt }).then(b => Buffer.from(b))
  });

  /* vidéos compressées (MP4, MOV, AVI H.264) : décodées par Electron et converties en SER (cache de session) */
  const converted = new Map();
  async function convert(p) {
    const st = fs.statSync(p), key = p + '|' + st.size + '|' + st.mtimeMs;
    if (converted.has(key) && fs.existsSync(converted.get(key))) return converted.get(key);
    const tmp = process.env.ASTROFORGE_TMP || require('os').tmpdir();
    const out = path.join(tmp, 'video_' + Date.now().toString(36) + '.ser');
    const r = await request('video', { path: p, out });
    log(`${path.basename(p)} : ${r.frames} images décodées`);
    converted.set(key, r.path);
    return r.path;
  }
  Accel.gpu.onStatus = (st) => log(st.ok ? `Carte graphique : ${st.description || st.architecture || st.vendor}${st.software ? ' (rendu logiciel)' : ''}` : `Carte graphique non utilisée : ${st.reason}`);
  /* instant d'une image : document planétaire, en-tête DATE-OBS (+ moitié de la pose), nom WinJUPOS */
  function timeOf(img, name, docTime) {
    if (docTime) return new Date(docTime);
    const w = Planet.parseWinjupos(name || ''); if (w) return w;
    const h = (img && img.meta && img.meta.header) || {};
    if (h['DATE-OBS']) { const t = Date.parse(String(h['DATE-OBS']) + (/[Z+]/.test(String(h['DATE-OBS']).slice(10)) ? '' : 'Z')); if (isFinite(t)) return new Date(t + (Number(h.EXPTIME) > 0 && Number(h.EXPTIME) < 600 ? h.EXPTIME * 500 : 0)); }
    return null;
  }

  const progress = (job) => (d, t, label) => post({ type: 'progress', job, d, t, label });
  const log = (text) => post({ type: 'log', text });
  const cancelled = () => cancelFlag;

  /* ---------- documents ---------- */
  function addDoc(img, name, extra = {}) {
    const id = nextDoc++;
    const doc = { id, img, name: name || ('Image ' + id), path: extra.path || null, history: [], redo: [], wcs: extra.wcs || null, version: 1, cache: {} };
    if (!doc.wcs && img.meta && img.meta.header) doc.wcs = Astro.fromHeader(img.meta.header, img.h, img.meta.flipped !== false);
    docs.set(id, doc);
    return info(doc);
  }
  function getDoc(id) { const d = docs.get(id); if (!d) throw new Error('image introuvable (document ' + id + ')'); return d; }
  function info(doc) {
    const h = (doc.img.meta && doc.img.meta.header) || {};
    const keep = {}; for (const k of ['OBJECT', 'EXPTIME', 'NCOMBINE', 'FILTER', 'DATE-OBS', 'INSTRUME', 'TELESCOP', 'FOCALLEN', 'XPIXSZ', 'GAIN', 'CCD-TEMP', 'BAYERPAT', 'RA', 'DEC', 'OBJCTRA', 'OBJCTDEC']) if (h[k] != null) keep[k] = h[k];
    return { id: doc.id, name: doc.name, path: doc.path, w: doc.img.w, h: doc.img.h, c: doc.img.c, bayer: doc.img.meta && doc.img.meta.bayer, header: keep,
      canUndo: doc.history.length > 0, canRedo: doc.redo.length > 0, version: doc.version,
      wcs: doc.wcs ? { scale: Astro.pixelScale(doc.wcs), rotation: Astro.rotationDeg(doc.wcs), center: Astro.pixToSky(doc.wcs, doc.img.w / 2, doc.img.h / 2) } : null };
  }
  function setImage(doc, img, label) {
    doc.history.push({ img: doc.img, label, wcs: doc.wcs });
    // historique borné : 12 niveaux et environ 1,5 Go
    const bytes = (im) => im.ch.reduce((a, c) => a + c.byteLength, 0);
    while (doc.history.length > 12 || (doc.history.length > 1 && doc.history.reduce((a, x) => a + bytes(x.img), 0) > 1.5e9)) doc.history.shift();
    doc.redo = [];
    img.meta = Object.assign({}, doc.img.meta, img.meta || {});
    doc.img = img; doc.version++; doc.cache = {};
    if (label && /Recadrage|Rotation|Retournement|Redimension|Binning/.test(label)) doc.wcs = null;
    return info(doc);
  }
  function proxy(doc, max = 1400) {
    if (doc.cache.proxy && doc.cache.proxyMax === max) return doc.cache.proxy;
    const k = Math.min(1, max / Math.max(doc.img.w, doc.img.h));
    doc.cache.proxy = k < 1 ? Img.resize(doc.img, doc.img.w * k, doc.img.h * k, 'bilinéaire') : doc.img;
    doc.cache.proxyMax = max;
    return doc.cache.proxy;
  }
  function displayParams(doc, img, mode) {
    if (mode !== 'auto') return null;
    const key = 'stf_' + (img === doc.img ? 'full' : 'other');
    if (img === doc.img && doc.cache[key]) return doc.cache[key];
    const src = proxy(doc, 1000);
    const p = src.c === 1 ? [S.autoParams(src.ch[0])] : src.ch.map(a => S.autoParams(a));
    if (img === doc.img) doc.cache[key] = p;
    return p;
  }
  /* rendu 8 bits d'une région (x0, y0, w, h) réduite à au plus maxW × maxH ; mode : 'auto' | 'linéaire' */
  function render(doc, img, { x0 = 0, y0 = 0, w, h, maxW = 1600, maxH = 1200, mode = 'auto', paramsFrom = null } = {}) {
    w = Math.min(img.w - x0, w || img.w); h = Math.min(img.h - y0, h || img.h);
    let reg = (x0 || y0 || w !== img.w || h !== img.h) ? Img.crop(img, x0, y0, w, h) : img;
    const k = Math.min(1, maxW / reg.w, maxH / reg.h);
    if (k < 1) reg = Img.resize(reg, reg.w * k, reg.h * k, k < 0.5 ? 'bilinéaire' : 'bilinéaire');
    else if (k > 1) { /* agrandi par l'interface */ }
    const P = paramsFrom || displayParams(doc, img, mode);
    const luts = P ? P.map(p => S.lutFromParams(p)) : null;
    const rgba = Img.toRGBA8(reg, luts ? (v, c) => luts[Math.min(c, luts.length - 1)][Math.max(0, Math.min(4095, (v * 4095) | 0))] : null);
    return { rgba, w: reg.w, h: reg.h, scale: reg.w / w };
  }
  function histogram(img, mode, doc) {
    const k = Math.min(1, 800 / Math.max(img.w, img.h)), src = k < 1 ? Img.resize(img, img.w * k, img.h * k, 'bilinéaire') : img;
    const P = mode === 'auto' ? displayParams(doc, doc.img, 'auto') : null;
    return src.ch.map((a, k) => {
      const b = P ? a.map(v => S.applyParams(v, P[Math.min(k, P.length - 1)])) : a;
      return Array.from(Img.histogram(b, 256, 0, 1));
    });
  }

  /* ---------- commandes ---------- */
  const H = {
    ping: () => 'pong',
    cancel: () => { cancelFlag = true; return true; },
    async open({ path: p }) {
      const img = await IO.load(p);
      return addDoc(img, path.basename(p), { path: p });
    },
    info: ({ doc }) => info(getDoc(doc)),
    list: () => [...docs.values()].map(info),
    close: ({ doc }) => { docs.delete(doc); return true; },
    duplicate: ({ doc }) => { const d = getDoc(doc); return addDoc(Img.clone(d.img), d.name + ' (copie)', { wcs: d.wcs }); },
    preview: ({ doc, ...o }) => { const d = getDoc(doc); return render(d, d.img, o); },
    histogram: ({ doc, mode }) => { const d = getDoc(doc); return histogram(d.img, mode, d); },
    pixel: ({ doc, x, y }) => {
      const d = getDoc(doc), xi = Math.floor(x), yi = Math.floor(y);
      if (xi < 0 || yi < 0 || xi >= d.img.w || yi >= d.img.h) return null;
      const v = d.img.ch.map(a => a[yi * d.img.w + xi]);
      const sky = d.wcs ? Astro.pixToSky(d.wcs, x, y) : null;
      return { x: xi, y: yi, v, sky };
    },
    stats: ({ doc }) => { const d = getDoc(doc); return Img.stats(proxy(d, 2000)); },
    starsInfo: ({ doc }) => { const d = getDoc(doc); const q = require('../core/quality').analyze(d.img); return { stars: q.stars, fwhm: q.fwhm, ecc: q.ecc, snr: q.snr, background: q.background, noise: q.noise }; },
    filters: () => ({ filters: Fin.FILTERS, choices: Fin.CHOICES, masks: C.MASK_TYPES }),
    options: () => ({ deepAlign: Deep.ALIGN_MODES, outputs: Deep.OUTPUTS, methods: Stack.METHODS, weights: require('../core/quality').WEIGHT_MODES,
      planetAlign: Planet.ALIGN_MODES, palettes: Object.keys(Tools.PALETTES), palChannels: Object.fromEntries(Object.entries(Tools.PALETTES).map(([k, v]) => [k, [...new Set(Object.values(v).flat().map(x => x[0]))]])), bayer: ['auto', 'Aucune', ...Debayer.PATTERNS], normalize: ['Aucune', 'Additive', 'Multiplicative', 'Additive + échelle'] }),
    /* aperçu d'un filtre : sur la région visible à pleine résolution si elle est petite, sinon sur l'image réduite */
    filterPreview: async ({ doc, filter, params, mask, region, maxW = 1600, maxH = 1200, mode = 'linéaire' }) => {
      const d = getDoc(doc);
      let src, scale = 1, x0 = 0, y0 = 0;
      if (region && region.w * region.h <= 2.2e6) { x0 = Math.max(0, Math.floor(region.x0)); y0 = Math.max(0, Math.floor(region.y0)); src = Img.crop(d.img, x0, y0, region.w, region.h); }
      else { src = proxy(d, Math.max(maxW, maxH)); scale = src.w / d.img.w; }
      const out = await Accel.applyFilter(filter, src, params, mask, { log });
      const P = mode === 'auto' ? displayParams(d, d.img, 'auto') : null;
      const r = render(d, out, { maxW, maxH, mode: 'linéaire', paramsFrom: P });
      return Object.assign(r, { region: region && src !== d.cache.proxy ? { x0, y0, w: src.w, h: src.h } : null, proxyScale: scale });
    },
    applyFilter: async ({ doc, filter, params, mask }) => {
      const d = getDoc(doc);
      return setImage(d, await Accel.applyFilter(filter, d.img, params, mask, { log }), Fin.BY_ID[filter].label);
    },
    undo: ({ doc }) => { const d = getDoc(doc); const h = d.history.pop(); if (!h) return info(d); d.redo.push({ img: d.img, label: h.label, wcs: d.wcs }); d.img = h.img; d.wcs = h.wcs; d.version++; d.cache = {}; return info(d); },
    redo: ({ doc }) => { const d = getDoc(doc); const h = d.redo.pop(); if (!h) return info(d); d.history.push({ img: d.img, label: h.label, wcs: d.wcs }); d.img = h.img; d.wcs = h.wcs; d.version++; d.cache = {}; return info(d); },
    history: ({ doc }) => getDoc(doc).history.map(h => h.label),
    geometry: ({ doc, op, args = {} }) => {
      const d = getDoc(doc), im = d.img;
      const ops = {
        crop: () => [Img.crop(im, args.x0, args.y0, args.w, args.h), 'Recadrage'],
        rot90: () => [Img.rot90(im, true), 'Rotation 90° horaire'],
        rot270: () => [Img.rot90(im, false), 'Rotation 90° antihoraire'],
        rotate: () => [Img.rotate(im, args.deg || 0), `Rotation ${args.deg}°`],
        flipH: () => [Img.flipH(im), 'Retournement horizontal'],
        flipV: () => [Img.flipV(im), 'Retournement vertical'],
        resize: () => [Img.resize(im, im.w * args.scale, im.h * args.scale, args.method || 'lanczos'), `Redimensionnement ×${args.scale}`],
        bin2: () => [Img.bin(im, 2), 'Binning 2×2'],
        mono: () => [Img.toMono(im), 'Conversion en niveaux de gris'],
        debayer: () => [Debayer.debayer(im, args.pattern || (im.meta && im.meta.bayer) || 'RGGB'), 'Dématriçage'],
        alignRGB: () => [Planet.alignRGB(im).image, 'Alignement R/V/B']
      };
      if (!ops[op]) throw new Error('opération inconnue : ' + op);
      const [img, label] = ops[op]();
      return setImage(d, img, label);
    },
    async save({ doc, path: p, format, withWcs = true }) {
      const d = getDoc(doc);
      const header = Object.assign({}, (d.img.meta && d.img.meta.header) || {});
      for (const k of Object.keys(header)) if (/^(CTYPE|CRVAL|CRPIX|CD\d_|CDELT|CROTA|CUNIT|PC\d_|A_|B_|AP_|BP_)/.test(k)) delete header[k];
      if (withWcs && d.wcs) Object.assign(header, Astro.toHeader(d.wcs, d.img.h));
      await IO.save(p, d.img, { format, header });
      d.path = p;
      return { path: p };
    },
    setHeader: ({ doc, header }) => { const d = getDoc(doc); d.img.meta = Object.assign({}, d.img.meta, { header: Object.assign({}, d.img.meta && d.img.meta.header, header) }); return info(d); },

    /* ---------- ciel profond ---------- */
    sessionPlan: async ({ paths, folder, recursive = true }) => {
      await IO.Raw.init().catch(() => {});
      const list = folder ? IO.listImages(folder, recursive) : paths;
      const p = Session.plan(list);
      return { groups: p.groups, counts: p.counts };
    },
    async analyze({ paths, bayer }) { cancelFlag = false; return Deep.analyzeFiles(paths, { progress: progress('analyse'), bayer }); },
    async stack({ opts }) {
      cancelFlag = false;
      opts.warpFn = (im, M, o) => Accel.warp(im, M, Object.assign({ log }, o));
      const r = await Deep.run(opts, { progress: progress('empilement'), log, cancelled });
      const name = (r.image.meta.header.OBJECT || 'Empilement') + ` (${r.image.meta.header.NCOMBINE} images)`;
      return { doc: addDoc(r.image, name), rows: r.rows, reference: r.reference };
    },

    /* ---------- planétaire ---------- */
    async videoOpen({ paths, bayer = 'auto' }) {
      if (video) video.close();
      cancelFlag = false;
      video = await Planet.openSource(paths, { bayer, convert, log });
      const f = await video.frame(0);
      return { count: video.count, w: f.w, h: f.h, c: f.c, name: path.basename(paths[0]), times: !!video.times };
    },
    async videoFrame({ index, maxW = 1200, maxH = 900 }) {
      if (!video) throw new Error('aucune vidéo ouverte');
      const f = await video.frame(Math.max(0, Math.min(video.count - 1, index)));
      const tmp = { img: f, cache: {} };
      return render(tmp, f, { maxW, maxH, mode: 'linéaire' });
    },
    async planetary({ paths, opts }) {
      cancelFlag = false;
      if (video) { video.close(); video = null; }
      opts.convert = convert;
      const r = await Planet.run(paths, opts, { progress: progress('planétaire'), log, cancelled });
      const d = addDoc(r.image, path.basename(paths[0]).replace(/\.[^.]+$/, '') + ' (empilement)');
      docs.get(d.id).time = r.time;
      return { doc: d, rows: r.rows, kept: r.kept, time: r.time };
    },
    winjupos: ({ doc, observer, filter, ext }) => { const d = getDoc(doc); const t = d.time || (d.img.meta && d.img.meta.time) || new Date(); return Planet.winjuposName(t, observer, filter, ext); },

    /* ---------- outils ---------- */
    async compose({ files, palette, align = true, normalize = true, saturation = 1 }) {
      const chs = {};
      for (const [k, p] of Object.entries(files)) if (p) chs[k] = await IO.load(p);
      let img;
      if (palette.startsWith('LRGB')) {
        if (!chs.L || !chs.RGB) throw new Error('LRGB : image de luminance (L) et image couleur (RVB) requises');
        let rgb = chs.RGB;
        if (align) { const r = Match.matchStars(Stars.detect(rgb).stars, Stars.detect(chs.L).stars); if (r) rgb = Img.warp(rgb, r.M, { w: chs.L.w, h: chs.L.h }); }
        img = Tools.lrgb(chs.L, rgb, saturation);
      } else {
        const mono = {}; for (const [k, v] of Object.entries(chs)) if (k !== 'RGB') mono[k] = Img.toMono(v);
        img = Tools.compose(align && Object.keys(mono).length > 1 ? Tools.alignChannels(mono) : mono, palette, { normalize });
      }
      return addDoc(img, 'Composition ' + palette);
    },
    async mosaic({ paths, feather = 64 }) {
      const imgs = []; for (const p of paths) imgs.push(await IO.load(p));
      const r = Tools.mosaic(imgs, { feather });
      return addDoc(r.image, `Mosaïque (${paths.length} panneaux)`);
    },
    async comet({ paths, first, last }) {
      const imgs = [], times = [];
      for (const p of paths) {
        const im = await IO.load(p); imgs.push(im);
        const t = im.meta.header && im.meta.header['DATE-OBS'] ? Date.parse(im.meta.header['DATE-OBS'] + (String(im.meta.header['DATE-OBS']).endsWith('Z') ? '' : 'Z')) / 1000 : null;
        times.push(t);
      }
      const T = times.every(t => t != null && isFinite(t)) ? times : times.map((_, i) => i);
      const r = Tools.cometStack(imgs, T, first, last);
      return addDoc(r.image, `Comète (${paths.length} images)`);
    },
    async liveStart({ folder, includeExisting = false, darks = [], flats = [], bayer = 'auto', interval = 2000 }) {
      if (live) { clearInterval(live.timer); live = null; }
      const masters = {};
      if (darks.length) masters.dark = await Calib.buildMaster(darks, IO.load);
      if (flats.length) masters.flat = await Calib.buildMaster(flats, IO.load, { normalizeFlat: true });
      const stacker = new Tools.LiveStacker({ masters, bayer }), watcher = new Tools.FolderWatcher(folder, includeExisting);
      const doc = addDoc(Img.create(16, 16, 1), 'Empilement en direct');
      live = { stacker, watcher, doc: doc.id, busy: false };
      live.timer = setInterval(async () => {
        if (!live || live.busy) return;
        const ready = live.watcher.poll(); if (!ready.length) return;
        live.busy = true;
        try {
          for (const p of ready) { const ok = await live.stacker.add(p); log(`${ok ? 'Empilée' : 'Rejetée'} : ${path.basename(p)}${ok ? '' : ' (' + live.stacker.rejected[live.stacker.rejected.length - 1][1] + ')'}`); }
          const img = live.stacker.image();
          if (img) { const d = docs.get(live.doc); d.img = img; d.version++; d.cache = {}; }
          post({ type: 'live', doc: live.doc, status: live.stacker.status() });
        } finally { if (live) live.busy = false; }
      }, interval);
      return { doc, status: 'Surveillance de ' + folder };
    },
    liveStop: () => { if (live) { clearInterval(live.timer); const s = live.stacker.status(); live = null; return s; } return 'arrêté'; },
    solve: ({ doc, catalogPath, catalogText, ra, dec, radius, scale }) => {
      const d = getDoc(doc);
      const cat = Astro.loadCatalog(catalogText || fs.readFileSync(catalogPath, 'utf8'));
      const w = Astro.solve(d.img, cat, { ra0: ra, dec0: dec, radius, scale });
      d.wcs = { crval: w.crval, crpix: w.crpix, cd: w.cd };
      log(`Image résolue : centre ${w.crval[0].toFixed(4)}°, ${w.crval[1].toFixed(4)}° — ${w.scaleArcsec.toFixed(3)}"/px, rotation ${w.rotation.toFixed(1)}°, ${w.matched} étoiles`);
      return Object.assign(info(d), { matched: w.matched });
    },
    annotate: ({ doc, maxMag = 14 }) => {
      const d = getDoc(doc); if (!d.wcs) throw new Error("image non résolue : lancez d'abord la résolution astrométrique");
      return Astro.objectsInField(d.wcs, d.img.w, d.img.h, { maxMag });
    },
    headerCenter: ({ doc }) => {
      const d = getDoc(doc), h = (d.img.meta && d.img.meta.header) || {};
      const ra = h.RA != null ? Number(h.RA) : h.OBJCTRA ? Astro.parseAngle(h.OBJCTRA, true) : (h.CRVAL1 != null ? h.CRVAL1 : null);
      const dec = h.DEC != null ? Number(h.DEC) : h.OBJCTDEC ? Astro.parseAngle(h.OBJCTDEC, false) : (h.CRVAL2 != null ? h.CRVAL2 : null);
      const scale = h.FOCALLEN && h.XPIXSZ ? 206.265 * h.XPIXSZ * (h.XBINNING || 1) / h.FOCALLEN : null;
      return { ra, dec, scale, object: h.OBJECT || null };
    },
    async lightcurve({ paths, target, comps, radius = 5 }) {
      const imgs = [], times = [];
      for (const p of paths) {
        const im = await IO.load(p); imgs.push(im);
        const dt = im.meta.header && im.meta.header['DATE-OBS'];
        times.push(dt ? Astro.julianDate(new Date(String(dt).endsWith('Z') ? dt : dt + 'Z')) : imgs.length);
      }
      // alignement sur la première image (étoiles) pour suivre les positions
      const ref = Stars.detect(imgs[0]).stars;
      const aligned = imgs.map((im, i) => { if (!i) return im; const r = Match.matchStars(Stars.detect(im).stars, ref); return r ? Img.warp(im, r.M) : im; });
      const rows = Astro.lightCurve(aligned, times, target, comps, { r: radius });
      const csv = 'jd,mag,err,flux\n' + rows.map(r => `${r.jd.toFixed(6)},${isFinite(r.mag) ? r.mag.toFixed(4) : ''},${isFinite(r.err) ? r.err.toFixed(4) : ''},${r.flux.toFixed(6)}`).join('\n');
      return { rows, csv };
    },
    solar: ({ doc, op, params = {} }) => {
      const d = getDoc(doc);
      if (op === 'limb') return setImage(d, Tools.flattenLimb(d.img, params), 'Aplatissement du limbe');
      if (op === 'prominences') return setImage(d, Tools.prominences(d.img, params), 'Protubérances');
      throw new Error('opération solaire inconnue');
    },
    async animation({ paths, docs: docIds, delay = 10, maxSize = 800, out }) {
      const frames = []; let W = 0, Hh = 0;
      const imgs = [];
      if (docIds && docIds.length) for (const id of docIds) imgs.push(getDoc(id).img);
      else for (const p of paths) imgs.push(await IO.load(p));
      for (const im of imgs) {
        const k = Math.min(1, maxSize / Math.max(im.w, im.h)), r = k < 1 ? Img.resize(im, im.w * k, im.h * k) : im;
        if (!W) { W = r.w; Hh = r.h; }
        const fit = (r.w === W && r.h === Hh) ? r : Img.resize(r, W, Hh);
        frames.push(Img.toRGBA8(Img.toColor(S.autoStretch(fit, { linked: true }))));
      }
      fs.writeFileSync(out, Tools.gifEncode(frames, W, Hh, delay));
      return { path: out, frames: frames.length, w: W, h: Hh };
    },
    starList: ({ doc, max = 300 }) => { const d = getDoc(doc); return Stars.detect(d.img, { maxStars: max }).stars.map(s => ({ x: s.x, y: s.y, fwhm: s.fwhm, snr: s.snr })); },
    /* script JavaScript : API af.* et image courante (image), résultat avec setImage(img) */
    async script({ code, doc }) {
      const out = []; let result = null;
      const d = doc ? docs.get(doc) : null;
      const sandbox = {
        af: { image: Img, io: IO, stretch: S, filters: F, color: C, finishing: Fin, stack: Stack, stars: Stars, match: Match, calib: Calib, debayer: Debayer, planetary: Planet, tools: Tools, astrometry: Astro, session: Session, deepsky: Deep },
        image: d ? d.img : null,
        print: (...a) => out.push(a.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' ')),
        setImage: (img) => { result = img; },
        console: { log: (...a) => out.push(a.join(' ')) },
        Math, Float32Array, Uint8Array, Array, Object, JSON, Date, Number, String, Promise
      };
      const fn = vm.runInNewContext(`(async () => {\n${code}\n})()`, sandbox, { timeout: 600000, filename: 'script.js' });
      await fn;
      let docInfo = null;
      if (result) docInfo = d ? setImage(d, result, 'Script') : addDoc(result, 'Résultat du script');
      return { output: out.join('\n'), doc: docInfo };
    },
    newFromFile: async ({ path: p }) => H.open({ path: p }),
    /* ---------- dérotation ---------- */
    derotItems: async ({ docs: ids = [], paths = [] }) => {
      const out = [];
      for (const id of ids) { const d = getDoc(id); const t = timeOf(d.img, d.name, d.time); out.push({ kind: 'doc', id, name: d.name, time: t ? t.toISOString() : null }); }
      for (const p of paths) { let t = Planet.parseWinjupos(path.basename(p)); if (!t) { const h = IO.readHeader(p); t = timeOf({ meta: { header: h } }, path.basename(p)); } out.push({ kind: 'file', path: p, name: path.basename(p), time: t ? t.toISOString() : null }); }
      return out;
    },
    async derotate({ items, planet, period, De = 0, P = 'auto', mirror = false, limb = 0.5, mode = 'Moyenne', t0 = null }) {
      const list = [];
      for (const it of items) {
        const img = it.kind === 'doc' ? getDoc(it.id).img : await IO.load(it.path);
        list.push({ img, time: it.time ? new Date(it.time) : null, name: it.name });
      }
      const r = Der.derotateSet(list, { planet, period: period || undefined, De, P, mirror, limb, mode, t0: t0 ? new Date(t0) : null });
      log(`Dérotation vers ${r.t0.toISOString().slice(0, 19)} UT : rayon ${r.radius.toFixed(1)} px, P ${r.P.toFixed(1)}°, rotations ${r.shifts.map(v => v.toFixed(1) + '°').join(', ')}`);
      const stamp = (img) => { img.meta = { header: { 'DATE-OBS': r.t0.toISOString().slice(0, 19), NCOMBINE: list.length } }; return img; };
      if (r.images) return { docs: r.images.map((im, i) => { const info2 = addDoc(stamp(im), list[i].name.replace(/\.[^.]+$/, '') + ' (dérotée)'); docs.get(info2.id).time = r.t0.toISOString(); return info2; }), t0: r.t0.toISOString() };
      const info2 = addDoc(stamp(r.image), `Dérotation (${list.length} images)`);
      docs.get(info2.id).time = r.t0.toISOString();
      return { doc: info2, t0: r.t0.toISOString() };
    },
    planets: () => Object.keys(Der.PLANETS),
    /* ---------- carte graphique ---------- */
    gpuStatus: () => Object.assign({ enabled: Accel.gpu.enabled, connected: !!Accel.gpu.port }, Accel.gpu.status),
    gpuEnable: ({ enabled }) => { Accel.gpu.enabled = !!enabled; Accel.gpu.failures = 0; return Accel.gpu.enabled; },
    async gpuBench({ size = 2048 } = {}) {
      const w = size, h = size, a = new Float32Array(w * h); for (let i = 0; i < a.length; i++) a[i] = Math.random();
      const res = {};
      let t = Date.now(); const cpu = F.richardsonLucy(a, w, h, 1.5, 10); res.cpu = Date.now() - t;
      if (Accel.gpu.ready) {
        t = Date.now(); const g = await Accel.gpu.call('rl', { a, w, h, sigma: 1.5, iterations: 10 }); res.gpu = Date.now() - t;
        let e = 0; for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(g[i] - cpu[i])); res.maxDiff = e;
      }
      return res;
    },
    async selftest() { return require('./selftest').run({ log }); },
    async selftestGpu() { return require('./selftest').runGpu({ log, gpu: Accel.gpu }); }
  };

  async function handle(msg) {
    if (msg.type === 'response') {
      const p = pending.get(msg.rid); if (!p) return;
      pending.delete(msg.rid);
      if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result);
      return;
    }
    const { id, cmd, args } = msg;
    try {
      if (!H[cmd]) throw new Error('commande inconnue : ' + cmd);
      const result = await H[cmd](args || {});
      post({ id, ok: true, result });
    } catch (e) {
      post({ id, ok: false, error: e && e.message ? e.message : String(e) });
    }
  }
  return { handle, docs };
}

module.exports = { createEngine };

// exécution comme processus utilitaire d'Electron
if (process.parentPort) {
  const engine = createEngine((m) => process.parentPort.postMessage(m));
  process.parentPort.on('message', (e) => {
    if (e.data && e.data.type === 'gpu-port' && e.ports && e.ports[0]) { Accel.gpu.attach(e.ports[0]); return; }
    engine.handle(e.data);
  });
}
