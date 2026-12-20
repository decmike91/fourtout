'use strict';
/* AstroForge — interface */
/* window.af : pont vers le processus principal (preload) */
let INFO = null, CONFIG = null, OPTS = null, FILTERS = null, PLANETS = [];
const State = { docs: [], cur: null, lastRows: null };

/* ======================= documents ======================= */
function curId() { return State.cur && State.cur.id; }
function needDoc() { if (!State.cur) { toast(LANG === 'en' ? 'Open or create an image first.' : "Ouvrez ou créez d'abord une image."); return false; } return true; }
function upsertDoc(info) {
  const i = State.docs.findIndex(d => d.id === info.id);
  if (i >= 0) State.docs[i] = info; else State.docs.push(info);
  renderDocs();
  Planet.refreshGifDocs();
  if (typeof SolarUI !== 'undefined') SolarUI.fillDocLists();
}
function renderDocs() {
  const box = $('#docs'); box.innerHTML = '';
  const sel = $('#v-docs'); sel.innerHTML = '';
  for (const d of State.docs) {
    box.append(el('div', { class: 'doc' + (State.cur && d.id === State.cur.id ? ' actif' : ''), title: d.path || d.name, onclick: () => select(d.id) },
      d.name, ' ', el('small', {}, `${d.w}×${d.h}${d.c === 3 ? ' RVB' : ''}`)));
    sel.append(el('option', { value: d.id }, d.name));
  }
  if (State.cur) sel.value = State.cur.id;
  $('#b-undo').disabled = !(State.cur && State.cur.canUndo);
  $('#b-redo').disabled = !(State.cur && State.cur.canRedo);
}
function select(id, keepView = false) {
  const d = State.docs.find(x => x.id === Number(id));
  State.cur = d || null;
  Finish.stopPreview();
  Viewer.show(State.cur, keepView);
  renderDocs(); renderInfo(); histogram();
  if (typeof SolarUI !== 'undefined') SolarUI.onDoc();
}
/* image modifiée (filtre, géométrie, annuler…) */
function changed(info) {
  if (!info) return;
  upsertDoc(info);
  const keep = State.cur && State.cur.id === info.id && State.cur.w === info.w && State.cur.h === info.h;
  State.cur = info;
  Viewer.show(info, keep);
  renderDocs(); renderInfo(); histogram();
  if (typeof SolarUI !== 'undefined') SolarUI.onDoc();
}
function added(info) { if (!info) return; upsertDoc(info); select(info.id); logLine(`${info.name} — ${info.w}×${info.h}${info.c === 3 ? ' RVB' : ''}`); }

async function openFiles(paths) {
  if (!paths || !paths.length) paths = await af.open({ multi: true, title: T('Ouvrir…') });
  if (!paths) return;
  for (const p of paths) {
    if (/\.ser$/i.test(p)) { switchTab('planet'); Planet.openVideo([p]); continue; }
    const info = await job(`${T('Ouvrir')} ${base(p)}`, () => E('open', { path: p }));
    added(info);
  }
}
const SAVE_FORMATS = [['fits', 'FITS (32 bits flottants)', 'fits'], ['xisf', 'XISF (32 bits flottants)', 'xisf'], ['tiff16', 'TIFF 16 bits', 'tif'], ['tiff32', 'TIFF 32 bits flottants', 'tif'],
  ['png16', 'PNG 16 bits', 'png'], ['png8', 'PNG 8 bits', 'png'], ['jpeg', 'JPEG', 'jpg']];
async function saveCurrent(format, name) {
  if (!needDoc()) return;
  const f = SAVE_FORMATS.find(x => x[0] === format) || SAVE_FORMATS[0];
  const stem = (name || State.cur.name).replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]/g, '_');
  const p = await af.saveAs({ name: name || `${stem}.${f[2]}`, filters: [{ name: f[1], extensions: [f[2]] }] });
  if (!p) return;
  const r = await job(T('Enregistrer…'), () => E('save', { doc: curId(), path: p, format: f[0] }));
  if (r) {
    if (af.afterSave) await job(T('Exporter'), () => af.afterSave(p), { quiet: true });   // Android : copie dans Documents/AstroForge
    logLine(`${LANG === 'en' ? 'Saved' : 'Enregistré'} : ${af.platform === 'android' ? 'Documents/AstroForge/' + base(p) : p}`); toast(base(p), true);
  }
}
function saveDialog() {
  if (!needDoc()) return;
  const s = dropdown(SAVE_FORMATS.map(f => [f[0], f[1]]), 'fits');
  modal(T('Enregistrer…'), el('div', {}, field('Format', s),
    el('p', { class: 'doux' }, LANG === 'en' ? 'FITS / XISF keep the full linear data and the header (including the astrometric solution). JPEG/PNG 8 bits: save a stretched image.'
      : "FITS et XISF conservent les données linéaires complètes et l'en-tête (avec la solution astrométrique). Pour le JPEG ou le PNG 8 bits, enregistrez une image déjà étirée.")),
  [{ label: T('Enregistrer…'), primary: true, click: () => { saveCurrent(s.value); } }]);
}

/* ======================= informations et histogramme ======================= */
function renderInfo() {
  const box = $('#infos'); box.innerHTML = '';
  const d = State.cur; if (!d) return;
  const row = (k, v) => box.append(el('div', {}, el('span', {}, k), el('span', {}, v)));
  row(T('Taille'), `${d.w} × ${d.h} px`); row(T('Canaux'), d.c === 3 ? 'RVB' : (d.bayer ? `mono (Bayer ${d.bayer})` : 'mono'));
  if (d.path) row(T('Fichier'), base(d.path));
  for (const [k, v] of Object.entries(d.header || {})) row(k, String(v));
  if (d.wcs) { row('AD', fmtRA(d.wcs.center[0])); row('Déc', fmtDec(d.wcs.center[1])); row(T('Échelle'), d.wcs.scale.toFixed(3) + ' "/px'); row(T('Rotation'), d.wcs.rotation.toFixed(1) + '°'); }
}
let histTok = 0;
async function histogram() {
  const c = $('#c-hist'), g = c.getContext('2d');
  c.width = c.clientWidth * devicePixelRatio; c.height = c.clientHeight * devicePixelRatio;
  g.clearRect(0, 0, c.width, c.height);
  if (!State.cur) return;
  const tok = ++histTok;
  let hs; try { hs = await E('histogram', { doc: curId(), mode: Viewer.S.stf ? 'auto' : 'linéaire' }); } catch (e) { return; }
  if (tok !== histTok) return;
  const cols = hs.length === 3 ? ['rgba(255,90,90,.75)', 'rgba(90,230,120,.75)', 'rgba(100,150,255,.75)'] : ['rgba(220,225,240,.85)'];
  let mx = 0; for (const h of hs) for (let i = 1; i < 255; i++) mx = Math.max(mx, Math.log1p(h[i]));
  g.globalCompositeOperation = 'lighter';
  hs.forEach((h, k) => {
    g.fillStyle = cols[k]; g.beginPath(); g.moveTo(0, c.height);
    for (let i = 0; i < 256; i++) g.lineTo(i / 255 * c.width, c.height - (Math.log1p(h[i]) / (mx || 1)) * c.height * 0.95);
    g.lineTo(c.width, c.height); g.closePath(); g.fill();
  });
  g.globalCompositeOperation = 'source-over';
}

/* ======================= onglets ======================= */
function switchTab(t) {
  for (const b of $$('.onglet')) b.classList.toggle('actif', b.dataset.tab === t);
  for (const p of $$('.panneau')) p.classList.toggle('actif', p.id === 'p-' + t);
  for (const p of $$('.plein')) p.classList.toggle('actif', p.id === 'p-' + t);
  if (t !== 'finish') Finish.stopPreview(); else Finish.resume();
  if (t === 'solar') SolarUI.activate(); else SolarUI.deactivate();
  if (t === 'update') Update.render();
}

/* ======================= CIEL PROFOND ======================= */
const Deep = (() => {
  const P = $('#p-deep');
  const L = {}, o = {};
  function build() {
    P.innerHTML = '';
    const imp = el('div', { class: 'carte' },
      el('div', { class: 'ligne' }, el('button', { onclick: importSession }, T('Importer une session (dossier)…'))),
      el('p', {}, LANG === 'en' ? 'Sorts lights, darks, flats, flat darks and bias by FITS header (IMAGETYP) or file name, and groups lights by object, filter and exposure.'
        : "Trie lumières, darks, flats, darks de flat et offsets d'après l'en-tête FITS (IMAGETYP) ou le nom des fichiers, et regroupe les lumières par objet, filtre et pose."),
      o.group = el('div'));
    const files = el('div', { class: 'carte' });
    for (const [k, t] of [['lights', 'Images de lumière (brutes)'], ['darks', 'Darks'], ['flats', 'Flats'], ['darkflats', 'Darks de flat'], ['bias', 'Offsets (bias)']]) files.append(L[k] = fileList(t));
    const opts = el('div', { class: 'carte' }, el('h3', {}, T('Options')),
      field('Matrice de Bayer', o.bayer = dropdown(OPTS.bayer.map(b => [b, b === 'auto' ? (LANG === 'en' ? 'automatic (header)' : 'automatique (en-tête)') : b === 'Aucune' ? (LANG === 'en' ? 'none (mono)' : 'aucune (mono)') : b]), 'auto')),
      field('Sortie', o.output = dropdown(OPTS.outputs, OPTS.outputs[0])),
      field('Alignement', o.align = dropdown(OPTS.deepAlign, OPTS.deepAlign[0])),
      field('Interpolation', o.interp = dropdown(['bicubique', 'lanczos', 'bilinéaire'], 'lanczos')),
      field('Normalisation', o.normalize = dropdown(OPTS.normalize, 'Additive + échelle')),
      field('Méthode', o.method = dropdown(OPTS.methods, 'Sigma-clipping')),
      field('Kappa (σ)', o.kappa = number(2.5, { min: 1, max: 6, step: 0.1 })),
      field('Pondération', o.weight = dropdown(OPTS.weights, 'Mixte')),
      field('Échelle du dark', o.darkScale = dropdown([['auto', LANG === 'en' ? 'automatic (optimized)' : 'automatique (optimisée)'], ['1', '1 (aucune)']], 'auto')),
      field('Drizzle', o.drizzle = dropdown([['0', T('Aucun')], ['1.5', '×1,5'], ['2', '×2'], ['3', '×3']], '0')),
      field('Pixfrac', o.pixfrac = number(0.7, { min: 0.1, max: 1, step: 0.05 })),
      o.reject = check('Rejeter les images aberrantes', true));
    const go = el('div', { class: 'carte' }, el('div', { class: 'ligne' },
      el('button', { onclick: analyze }, T('Analyser les brutes')),
      el('button', { class: 'principal', onclick: stack }, T('Empiler')),
      o.res = el('button', { onclick: showRows, disabled: true }, T('Résultats du dernier empilement'))));
    P.append(imp, files, opts, go);
  }
  async function importSession() {
    const d = await af.open({ folder: true, title: T('Importer une session (dossier)…') });
    if (!d) return;
    const r = await job(T('Importer une session (dossier)…'), () => E('sessionPlan', { folder: d[0], recursive: true }));
    if (!r) return;
    logLine(`Session : ${r.counts.light} lumières, ${r.counts.dark} darks, ${r.counts.flat} flats, ${r.counts.darkflat} darks de flat, ${r.counts.bias} offsets`);
    o.group.innerHTML = '';
    if (!r.groups.length) { toast(LANG === 'en' ? 'No light frames found.' : 'Aucune image de lumière trouvée.'); return; }
    const apply = (g) => { for (const k of ['lights', 'darks', 'flats', 'darkflats', 'bias']) L[k].set(g[k]); if (g.bayer) o.bayer.value = 'auto'; };
    if (r.groups.length > 1) {
      const s = dropdown(r.groups.map((g, i) => [String(i), `${g.key} (${g.lights.length})`]), '0', (v) => apply(r.groups[Number(v)]));
      o.group.append(field('Groupe', s));
    }
    apply(r.groups[0]);
  }
  function options() {
    const dz = Number(o.drizzle.value);
    return { lights: L.lights.files.slice(), darks: L.darks.files.slice(), flats: L.flats.files.slice(), darkflats: L.darkflats.files.slice(), bias: L.bias.files.slice(),
      bayer: o.bayer.value, output: o.output.value, align: o.align.value, interp: o.interp.value, normalize: o.normalize.value, method: o.method.value,
      kappa: Number(o.kappa.value), weightMode: o.weight.value, darkScale: o.darkScale.value === 'auto' ? 'auto' : 1, rejectBad: o.reject.input.checked,
      drizzle: dz ? { scale: dz, pixfrac: Number(o.pixfrac.value) } : null };
  }
  const COLS = () => [{ key: 'path', label: T('Fichier'), fn: r => base(r.path) }, { key: 'stars', label: T('Étoiles') }, { key: 'fwhm', label: 'FWHM', d: 2 }, { key: 'ecc', label: 'Exc.', d: 2 },
    { key: 'background', label: T('Fond'), d: 4 }, { key: 'noise', label: T('Bruit'), d: 5 }, { key: 'snr', label: 'SNR', d: 1 }, { key: 'reason', label: T('Rejet'), fn: r => r.reject ? (r.reason || '✗') : '' }];
  async function analyze() {
    if (!L.lights.files.length) { toast(T('aucune image')); return; }
    const rows = await job(T('Analyser les brutes'), () => E('analyze', { paths: L.lights.files, bayer: o.bayer.value }), { cancel: true });
    if (rows) { State.lastRows = rows; modal(T('Analyser les brutes'), table(COLS(), rows, { rowClass: r => r.reject ? 'rejet' : '' })); }
  }
  async function stack() {
    if (!L.lights.files.length) { toast(T('aucune image')); return; }
    const r = await job(T('Empiler'), () => E('stack', { opts: options() }), { cancel: true });
    if (!r) return;
    State.lastRows = r.rows; o.res.disabled = false;
    added(r.doc);
  }
  function showRows() { if (State.lastRows) modal(T('Résultats du dernier empilement'), table(COLS(), State.lastRows, { rowClass: r => r.reject ? 'rejet' : '' })); }
  return { build, L };
})();

/* ======================= PLANÉTAIRE ======================= */
const Planet = (() => {
  const P = $('#p-planet');
  const o = {}; let paths = null, count = 0;
  function build() {
    P.innerHTML = '';
    const src = el('div', { class: 'carte' }, el('h3', {}, T('Vidéo ou images')),
      el('div', { class: 'ligne' }, el('button', { onclick: () => openVideo() }, T('Ouvrir une vidéo SER ou des images…'))),
      o.name = el('div', { class: 'doux' }, '—'),
      o.canvas = el('canvas', { class: 'cadre-video', width: 340, height: 240 }),
      el('div', { class: 'ligne' }, el('span', {}, T('Image')), o.slider = el('input', { type: 'range', min: 0, max: 0, value: 0, oninput: frame }), o.idx = el('span', { class: 'doux' }, '')));
    // qualité : graphique (ordre des images), exclusion d'une plage par glisser, lecture d'une image par clic
    o.excl = new Set(); o.qrows = null;
    o.qcanvas = el('canvas', { class: 'cadre-video', width: 340, height: 120, style: 'cursor:crosshair;touch-action:none;margin-top:6px' });
    const qual = el('div', { class: 'carte' }, el('h3', {}, T('Qualité des images')),
      el('div', { class: 'ligne' }, el('button', { onclick: analyzeQuality }, T('Analyser la qualité')), el('button', { class: 'mini', onclick: () => { o.excl.clear(); drawQuality(); } }, T('Tout réinclure')),
        el('button', { class: 'mini', onclick: exportFrame }, T('Exporter l\'image affichée…'))),
      o.qcanvas, o.qinfo = el('div', { class: 'doux' }, LANG === 'en' ? 'Drag on the graph to exclude (or re-include) a range of frames, e.g. a cloud; click a bar to view that frame.' : "Glissez sur le graphique pour exclure (ou réinclure) une plage d'images, par exemple un nuage ; un clic affiche l'image."));
    let qdrag = null;
    const qIndex = (ev) => { const r = o.qcanvas.getBoundingClientRect(); return Math.max(0, Math.min(count - 1, Math.floor((ev.clientX - r.left) / r.width * count))); };
    o.qcanvas.addEventListener('pointerdown', (ev) => { if (!o.qrows) return; o.qcanvas.setPointerCapture(ev.pointerId); qdrag = { a: qIndex(ev), b: qIndex(ev) }; drawQuality(qdrag); });
    o.qcanvas.addEventListener('pointermove', (ev) => { if (qdrag) { qdrag.b = qIndex(ev); drawQuality(qdrag); } });
    o.qcanvas.addEventListener('pointerup', () => {
      if (!qdrag) return; const a = Math.min(qdrag.a, qdrag.b), b = Math.max(qdrag.a, qdrag.b); qdrag = null;
      if (a === b) { o.slider.value = a; frame(); drawQuality(); return; }
      const allOut = Array.from({ length: b - a + 1 }, (_, i) => a + i).every(i => o.excl.has(i));
      for (let i = a; i <= b; i++) allOut ? o.excl.delete(i) : o.excl.add(i);
      drawQuality();
    });
    const opts = el('div', { class: 'carte' }, el('h3', {}, T('Empilement')),
      field('Sujet', o.target = dropdown(OPTS.targets.map(t => [t, t]), OPTS.targets[0])),
      field('Taille du résultat', o.sizeMode = dropdown(OPTS.sizeModes.map(t => [t, t]), OPTS.sizeModes[0])),
      o.up2 = check('Haute résolution ×2 (images agrandies avant alignement)', false),
      field('Matrice de Bayer', o.bayer = dropdown(OPTS.bayer.map(b => [b, b === 'auto' ? (LANG === 'en' ? 'automatic' : 'automatique') : b]), 'auto')),
      field('Images retenues (%)', o.keep = number(25, { min: 1, max: 100, step: 1 })),
      field('Alignement', o.align = dropdown(OPTS.planetAlign, OPTS.planetAlign[1])),
      field("Taille des points d'alignement (px)", o.ap = number(48, { min: 16, max: 256, step: 8 })),
      field('Méthode', o.method = dropdown(['Moyenne', 'Sigma-clipping', 'Médiane'], 'Moyenne')),
      field('Taille de la zone (0 = auto)', o.size = number(0, { min: 0, max: 4096, step: 64 })),
      o.second = check('Seconde passe de référence (le premier empilement sert de référence)', false),
      field('Dérotation des trames', o.drPlanet = dropdown([['Aucune', T('Aucune')], ...PLANETS.map(p => [p, p])], 'Aucune')),
      el('p', {}, LANG === 'en' ? 'For long captures (Jupiter > 1–2 min): every frame is derotated to the mean time (SER timestamps; AVI: estimated from the file date).' : "Pour les longues captures (Jupiter au-delà de 1 à 2 min) : chaque trame est dérotée vers l'instant moyen (horodatage SER ; AVI : estimé d'après la date du fichier)."),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: run }, T('Empiler la vidéo'))));
    const after = el('div', { class: 'carte' }, el('h3', {}, T('Après empilement')),
      el('div', { class: 'ligne' },
        el('button', { onclick: () => { switchTab('finish'); Finish.choose('wavelets'); } }, T('Ondelettes…')),
        el('button', { onclick: async () => { if (needDoc()) changed(await job(T('Aligner R/V/B'), () => E('geometry', { doc: curId(), op: 'alignRGB' }))); } }, T('Aligner R/V/B'))),
      el('h3', { style: 'margin-top:10px' }, T('Nom WinJUPOS')),
      field('Observateur', o.obs = el('input', { value: profile().observer || 'Obs' })),
      field('Filtre', o.filt = el('input', { value: 'RGB' })),
      field('Format', o.fmt = dropdown([['png16', 'PNG 16 bits'], ['tiff16', 'TIFF 16 bits'], ['fits', 'FITS']], 'png16')),
      el('div', { class: 'ligne' }, el('button', { onclick: winjupos }, T('Enregistrer au nom WinJUPOS…'))));
    const gif = el('div', { class: 'carte' }, el('h3', {}, T('Animation GIF')),
      el('p', {}, LANG === 'en' ? 'Uses the selected open images (Ctrl+click in the list below) or files.' : 'Utilise les images ouvertes cochées ci-dessous, ou des fichiers.'),
      o.gifDocs = el('div', { class: 'liste' }),
      o.gifFiles = fileList('Images ouvertes ou fichiers'),
      field('Délai (1/100 s)', o.delay = number(20, { min: 2, max: 500, step: 1 })),
      field('Taille max (px)', o.gsize = number(800, { min: 64, max: 4000, step: 16 })),
      el('div', { class: 'ligne' }, el('button', { onclick: makeGif }, T('Créer le GIF…'))));
    // dérotation d'images (WinJUPOS)
    o.drItems = []; o.drTable = el('div');
    const der = el('details', { class: 'carte' }, el('summary', {}, T('Dérotation d\'images (WinJUPOS)')),
      el('p', {}, LANG === 'en' ? 'Derotates images taken at different times to a common instant, then stacks them (or keeps them separate, e.g. R, G, B before composition). Times come from the planetary stack, DATE-OBS or the WinJUPOS file name, and can be edited.'
        : "Ramène des images prises à des instants différents au même instant, puis les empile (ou les garde séparées, par exemple R, V, B avant composition). Les instants viennent de l'empilement planétaire, de DATE-OBS ou du nom WinJUPOS, et sont modifiables."),
      o.drDocs = el('div', { class: 'liste' }), o.drFiles = fileList('Images ou fichiers'),
      el('div', { class: 'ligne' }, el('button', { onclick: derotLoad }, T('Lire les instants'))), o.drTable,
      field('Planète', o.drPl2 = dropdown([...PLANETS.map(p => [p, p]), ['Personnalisée', T('Période personnalisée')]], PLANETS[0])),
      field('Période (h)', o.drPer = number('', { min: 1, max: 2000, step: 0.0001 })),
      field('Latitude du centre De (°)', o.drDe = number(0, { min: -30, max: 30, step: 0.1 })),
      field('Angle du pôle P (°)', o.drP = el('input', { value: 'auto', placeholder: 'auto ou degrés' })),
      field('Compensation du limbe', o.drLimb = number(0.5, { min: 0, max: 1.5, step: 0.05 })),
      field('Instant de référence (UT)', o.drT0 = el('input', { placeholder: LANG === 'en' ? 'mean (empty) or 2026-12-04T03:15:00' : 'moyen (vide) ou 2026-12-04T03:15:00' })),
      field('Résultat', o.drMode = dropdown([['Moyenne', T('Empilement')], ['Séparées', T('Images séparées')]], 'Moyenne')),
      o.drMirror = check('Images en miroir (est à droite)', false),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: derotRun }, T('Dérotater'))));
    // calibration darks / flats des vidéos (appliquée aux images brutes, avant dématriçage)
    const cal = CONFIG.videoCalib || {};
    o.calOn = check('Appliquer la calibration', !!cal.on);
    o.calOn.input.addEventListener('change', saveCalib);
    const slot = (k, label) => {
      const lab = el('span', { class: 'doux', style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, cal[k] ? base(cal[k]) : '—');
      o['cal_' + k] = cal[k] || null;
      const setP = (p) => { o['cal_' + k] = p; lab.textContent = p ? base(p) : '—'; lab.title = p || ''; saveCalib(); };
      lab.title = cal[k] || '';
      return el('div', { class: 'ligne petit' }, el('span', { style: 'min-width:92px' }, T(label)), lab,
        el('button', { class: 'mini', title: T('Choisir un master existant'), onclick: async () => { const p = await af.open({ title: T(label) }); if (p) setP(p[0]); } }, T('Fichier…')),
        el('button', { class: 'mini', title: T('Créer le master en moyennant une vidéo ou des images'), onclick: () => makeMaster(k, setP) }, T('Créer…')),
        el('button', { class: 'mini', onclick: () => setP(null) }, '×'));
    };
    const calib = el('details', { class: 'carte', open: !!cal.on }, el('summary', {}, T('Calibration darks / flats')),
      el('p', {}, LANG === 'en' ? 'Masters are averages of a dark video (same exposure and gain, telescope capped) and a flat video (uniform illumination, e.g. a defocused sun or a light panel). They are applied to the raw frames before debayering: (frame − dark) / flat. The flat dark is subtracted from the flat.'
        : "Les masters sont la moyenne d'une vidéo de darks (même pose et même gain, instrument obturé) et d'une vidéo de flats (éclairement uniforme : Soleil défocalisé, panneau lumineux…). Ils sont appliqués aux images brutes avant dématriçage : (image − dark) / flat. Le dark de flat est retiré du flat."),
      slot('dark', 'Dark'), slot('flat', 'Flat'), slot('flatDark', 'Dark de flat'), o.calOn,
      el('div', { class: 'ligne' }, el('button', { class: 'mini', onclick: () => { if (paths) openVideo(paths); } }, T('Revoir la vidéo calibrée'))));
    P.append(src, qual, opts, calib, after, der, gif);
    refreshGifDocs();
  }
  async function saveCalib() { CONFIG = await af.setConfig({ videoCalib: { on: o.calOn.input.checked, dark: o.cal_dark, flat: o.cal_flat, flatDark: o.cal_flatDark } }); }
  function calibOpts() { return o.calOn && o.calOn.input.checked && (o.cal_dark || o.cal_flat) ? { dark: o.cal_dark, flat: o.cal_flat, flatDark: o.cal_flatDark } : null; }
  async function makeMaster(k, setP) {
    const src = await af.open({ multi: true, kind: 'video', title: k === 'flat' ? T('Vidéo ou images de flats') : T('Vidéo ou images de darks') });
    if (!src) return;
    const kind = { dark: 'dark', flat: 'flat', flatDark: 'flatdark' }[k];
    const out = await af.saveAs({ name: `master_${kind}.fits`, filters: [{ name: 'FITS', extensions: ['fits'] }] });
    if (!out) return;
    const r = await job(T('Créer le master'), () => E('videoMaster', { paths: src, kind, flatDark: k === 'flat' ? o.cal_flatDark : null, out }), { cancel: true });
    if (!r) return;
    setP(r.path); if (!o.calOn.input.checked) { o.calOn.input.checked = true; saveCalib(); }
    logLine(`${LANG === 'en' ? 'Master' : 'Master'} ${kind} : ${r.n} ${LANG === 'en' ? 'frames' : 'images'}, ${r.w}×${r.h} → ${r.path}`);
  }
  function refreshGifDocs() {
    for (const box of [o.gifDocs, o.drDocs]) {
      if (!box) continue;
      const was = new Set($$('input', box).filter(i => i.checked).map(i => i.value));
      box.innerHTML = '';
      for (const d of State.docs) { const c = check(d.name, was.has(String(d.id))); c.input.value = d.id; box.append(el('div', {}, c)); }
    }
  }
  async function derotLoad() {
    const ids = $$('input', o.drDocs).filter(i => i.checked).map(i => Number(i.value));
    const items = await job(T('Lire les instants'), () => E('derotItems', { docs: ids, paths: o.drFiles.files }));
    if (!items) return;
    o.drItems = items; o.drTable.innerHTML = '';
    for (const it of items) {
      const inp = el('input', { value: it.time ? it.time.slice(0, 19) : '', placeholder: 'AAAA-MM-JJTHH:MM:SS', style: 'width:170px' });
      inp.addEventListener('change', () => { it.time = inp.value ? new Date(inp.value + (/[Z+]/.test(inp.value.slice(10)) ? '' : 'Z')).toISOString() : null; });
      o.drTable.append(el('div', { class: 'ligne petit' }, el('span', { style: 'flex:1;overflow:hidden;text-overflow:ellipsis' }, it.name), inp));
    }
    if (items.some(i => !i.time)) toast(LANG === 'en' ? 'Some times are unknown: enter them (UT).' : 'Certains instants sont inconnus : saisissez-les (UT).');
  }
  async function derotRun() {
    if (!o.drItems.length) await derotLoad();
    if (!o.drItems || o.drItems.length < 1) { toast(LANG === 'en' ? 'Choose images first.' : "Choisissez d'abord des images."); return; }
    const custom = o.drPl2.value === 'Personnalisée';
    const pv = o.drP.value.trim();
    const t0 = o.drT0.value.trim();
    const args = { items: o.drItems, planet: custom ? null : o.drPl2.value, period: custom || o.drPer.value ? Number(o.drPer.value) || null : null,
      De: Number(o.drDe.value) || 0, P: !pv || /^auto/i.test(pv) ? 'auto' : Number(pv.replace(',', '.')), limb: Number(o.drLimb.value), mode: o.drMode.value,
      mirror: o.drMirror.input.checked, t0: t0 ? new Date(t0 + (/[Z+]/.test(t0.slice(10)) ? '' : 'Z')).toISOString() : null };
    const r = await job(T('Dérotater'), () => E('derotate', args));
    if (!r) return;
    if (r.docs) r.docs.forEach(added); else added(r.doc);
  }
  async function openVideo(p) {
    p = p || await af.open({ multi: true, kind: 'video', title: T('Ouvrir une vidéo SER ou des images…') });
    if (!p) return;
    const r = await job(T('Ouvrir'), () => E('videoOpen', { paths: p, bayer: o.bayer ? o.bayer.value : 'auto', calib: calibOpts() }));
    if (!r) return;
    paths = p; count = r.count; o.qrows = null; o.excl.clear(); drawQuality();
    if (/\.(ser|avi|mp4|mov)$/i.test(p[0]) && /sun|sol|soleil|ha|halpha|cak/i.test(base(p[0]))) o.target.value = OPTS.targets[1];
    o.name.textContent = `${base(r.name)} — ${r.count} ${LANG === 'en' ? 'frames' : 'images'}, ${r.w}×${r.h}${r.c === 3 ? ' RVB' : ''}`;
    o.slider.max = r.count - 1; o.slider.value = 0; frame();
  }
  let fBusy = false, fNext = false;
  async function frame() {
    if (!paths) return;
    if (fBusy) { fNext = true; return; }
    fBusy = true;
    try {
      const i = Number(o.slider.value); o.idx.textContent = `${i + 1} / ${count}${o.excl && o.excl.has(i) ? (LANG === 'en' ? ' (excluded)' : ' (exclue)') : ''}`;
      if (o.qrows) drawQuality();
      const r = await E('videoFrame', { index: i, maxW: 680, maxH: 480 });
      o.canvas.width = r.w; o.canvas.height = r.h;
      o.canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.rgba), r.w, r.h), 0, 0);
    } catch (e) { logLine(e.message, true); }
    fBusy = false; if (fNext) { fNext = false; frame(); }
  }
  async function run() {
    if (!paths) { toast(LANG === 'en' ? 'Open a video first.' : "Ouvrez d'abord une vidéo."); return; }
    const opts = getOpts();
    const r = await job(T('Empiler la vidéo'), () => E('planetary', { paths, opts }), { cancel: true });
    paths = null; o.name.textContent = '—'; o.canvas.getContext('2d').clearRect(0, 0, o.canvas.width, o.canvas.height);
    if (!r) return;
    added(r.doc);
    if (r.time) logLine(`${LANG === 'en' ? 'Mid-capture time' : 'Instant médian'} : ${new Date(r.time).toISOString()}`);
  }
  function getOpts() {
    return { keepPercent: Number(o.keep.value), align: o.align.value, apSize: Number(o.ap.value), method: o.method.value, bayer: o.bayer.value, size: Number(o.size.value) || undefined,
      target: o.target.value, sizeMode: o.sizeMode.value, upscale: o.up2.input.checked ? 2 : 1, exclude: [...o.excl], useQuality: !!o.qrows,
      secondPass: o.second.input.checked, calib: calibOpts(),
      derotate: o.drPlanet.value !== 'Aucune' ? { planet: o.drPlanet.value, P: 'auto', De: Number(o.drDe ? o.drDe.value : 0) } : null };
  }
  async function analyzeQuality() {
    if (!paths) { toast(LANG === 'en' ? 'Open a video first.' : "Ouvrez d'abord une vidéo."); return; }
    const rows = await job(T('Analyser la qualité'), () => E('videoQuality', { paths, bayer: o.bayer.value, target: o.target.value, calib: calibOpts() }), { cancel: true });
    if (!rows) return; o.qrows = rows; o.excl.clear(); drawQuality();
  }
  function drawQuality(sel) {
    const c = o.qcanvas, g = c.getContext('2d'), W = c.width = c.clientWidth * devicePixelRatio || 340, H = c.height = 120 * devicePixelRatio;
    g.fillStyle = '#05070d'; g.fillRect(0, 0, W, H);
    if (!o.qrows) return;
    const n = o.qrows.length, keepN = Math.round((n - o.excl.size) * Number(o.keep.value) / 100);
    const sorted = o.qrows.filter(r => !o.excl.has(r.index)).map(r => r.quality).sort((a, b) => b - a), cut = sorted[Math.max(0, keepN - 1)] || 0;
    const bw = W / n;
    for (const r of o.qrows) {
      const x = r.index * bw, h = r.quality * (H - 6);
      g.fillStyle = o.excl.has(r.index) ? '#5a2a2a' : r.quality >= cut ? '#f0a04b' : '#3b4a6b';
      g.fillRect(x, H - h, Math.max(1, bw - (bw > 3 ? 1 : 0)), h);
    }
    g.strokeStyle = '#ffbf73'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(0, H - cut * (H - 6)); g.lineTo(W, H - cut * (H - 6)); g.stroke(); g.setLineDash([]);
    if (sel) { g.fillStyle = 'rgba(255,123,123,.25)'; const a = Math.min(sel.a, sel.b), b = Math.max(sel.a, sel.b); g.fillRect(a * bw, 0, (b - a + 1) * bw, H); }
    const cur = Number(o.slider.value); g.strokeStyle = '#7fd1ff'; g.beginPath(); g.moveTo((cur + 0.5) * bw, 0); g.lineTo((cur + 0.5) * bw, H); g.stroke();
    o.qinfo.textContent = `${n} ${LANG === 'en' ? 'frames' : 'images'} — ${o.excl.size} ${LANG === 'en' ? 'excluded' : 'exclues'} — ${keepN} ${LANG === 'en' ? 'kept (orange)' : 'retenues (orange)'}`;
  }
  async function exportFrame() {
    if (!paths) return;
    const i = Number(o.slider.value), p = await af.saveAs({ name: `image_${String(i + 1).padStart(5, '0')}.tif`, filters: [{ name: 'TIFF 16 bits', extensions: ['tif'] }, { name: 'PNG 16 bits', extensions: ['png'] }] });
    if (!p) return;
    const r = await job(T('Exporter'), () => E('videoFrameExport', { index: i, path: p, format: /\.png$/i.test(p) ? 'png16' : 'tiff16' }));
    if (r && af.afterSave) await af.afterSave(p);
  }
  async function winjupos() {
    if (!needDoc()) return;
    const ext = { png16: '.png', tiff16: '.tif', fits: '.fits' }[o.fmt.value];
    const name = await E('winjupos', { doc: curId(), observer: o.obs.value || 'Obs', filter: o.filt.value || 'RGB', ext });
    saveCurrent(o.fmt.value, name);
  }
  async function makeGif() {
    const ids = $$('input', o.gifDocs).filter(i => i.checked).map(i => Number(i.value));
    const files = o.gifFiles.files.slice();
    if (ids.length + files.length < 2) { toast(LANG === 'en' ? 'At least 2 images are needed.' : 'Il faut au moins 2 images.'); return; }
    const out = await af.saveAs({ name: 'animation.gif', filters: [{ name: 'GIF', extensions: ['gif'] }] });
    if (!out) return;
    const r = await job(T('Animation GIF'), () => E('animation', { docs: ids, paths: files, delay: Number(o.delay.value), maxSize: Number(o.gsize.value), out }));
    if (r) { logLine(`GIF : ${r.frames} images ${r.w}×${r.h} → ${out}`); if (af.afterSave) await af.afterSave(out); af.showItem(out); }
  }
  return { build, openVideo, refreshGifDocs, getOpts, drawQuality: () => drawQuality() };
})();

/* ======================= FINITION ======================= */
const Finish = (() => {
  const P = $('#p-finish');
  const o = {}; let cur = null, params = {}, sliders = {}, mask = { type: 'Aucun', blur: 2, lo: 0.2, hi: 0.8, invert: false }, live = true, active = false;
  function build() {
    P.innerHTML = '';
    const sel = el('select', { onchange: () => choose(sel.value) });
    const groups = {};
    for (const f of FILTERS.filters) { if (!groups[f.group]) { groups[f.group] = el('optgroup', { label: f.group }); sel.append(groups[f.group]); } groups[f.group].append(el('option', { value: f.id }, f.label)); }
    o.sel = sel;
    o.presets = el('select', { onchange: () => { const pr = ((CONFIG.presets || {})[cur.id] || {})[o.presets.value]; if (pr) applyParams(pr); } });
    const presetRow = el('div', { class: 'ligne petit' }, el('span', { class: 'doux' }, T('Préréglages')), o.presets,
      el('button', { class: 'mini', onclick: async () => { const n = await askText(T('Nom du préréglage'), cur.label); if (!n) return; const all = Object.assign({}, CONFIG.presets || {}); all[cur.id] = Object.assign({}, all[cur.id] || {}, { [n]: Object.assign({}, params) }); CONFIG = await af.setConfig({ presets: all }); fillPresets(n); } }, T('Enregistrer')),
      el('button', { class: 'mini', onclick: async () => { const n = o.presets.value; if (!n) return; const all = Object.assign({}, CONFIG.presets || {}); if (all[cur.id]) { delete all[cur.id][n]; CONFIG = await af.setConfig({ presets: all }); } fillPresets(); } }, T('Supprimer')));
    const fcard = el('div', { class: 'carte' }, el('h3', {}, T('Filtres')), sel, presetRow, o.params = el('div', { style: 'margin-top:6px' }),
      el('div', { class: 'ligne' }, o.live = check('Aperçu en direct', true, v => { live = v; v ? preview() : stopPreview(); }), el('span', { class: 'flex' }),
        el('button', { onclick: () => choose(cur.id) }, T('Valeurs par défaut')), el('button', { class: 'principal', onclick: apply }, T('Appliquer'))));
    const mcard = el('details', { class: 'carte' }, el('summary', {}, T('Masque')),
      field('Masque', o.mtype = dropdown(FILTERS.masks, 'Aucun', v => { mask.type = v; preview(); })),
      slider(['blur', T('Flou du masque'), 0, 30, 0.5, 2, 1], 2, (k, v) => { mask.blur = v; preview(); }),
      slider(['lo', T('Bas'), 0, 1, 0.01, 0.2, 2], 0.2, (k, v) => { mask.lo = v; preview(); }),
      slider(['hi', T('Haut'), 0, 1, 0.01, 0.8, 2], 0.8, (k, v) => { mask.hi = v; preview(); }),
      check('Inverser', false, v => { mask.invert = v; preview(); }));
    const geo = el('details', { class: 'carte' }, el('summary', {}, T('Géométrie')),
      el('div', { class: 'ligne petit' },
        el('button', { onclick: () => geom('rot270') }, '⟲ 90°'), el('button', { onclick: () => geom('rot90') }, '⟳ 90°'),
        el('button', { onclick: () => geom('flipH') }, '⇋'), el('button', { onclick: () => geom('flipV') }, '⇵'),
        el('button', { onclick: crop }, T('Recadrer…'))),
      el('div', { class: 'ligne petit' }, el('span', {}, T('Rotation (°)')), o.deg = number(0, { min: -180, max: 180, step: 0.1 }), el('button', { onclick: () => geom('rotate', { deg: Number(o.deg.value) }) }, T('Tourner'))),
      el('div', { class: 'ligne petit' }, el('span', {}, T('Redimensionner ×')), o.scale = number(0.5, { min: 0.05, max: 8, step: 0.05 }), el('button', { onclick: () => geom('resize', { scale: Number(o.scale.value) }) }, 'OK'),
        el('button', { onclick: () => geom('bin2') }, T('Binning 2×2'))),
      el('div', { class: 'ligne petit' }, el('button', { onclick: () => geom('mono') }, T('Niveaux de gris')),
        o.pat = dropdown(['RGGB', 'BGGR', 'GRBG', 'GBRG'], 'RGGB'), el('button', { onclick: () => geom('debayer', { pattern: o.pat.value }) }, T('Dématricer')),
        el('button', { onclick: () => geom('alignRGB') }, T('Aligner R/V/B'))));
    const misc = el('details', { class: 'carte' }, el('summary', {}, T('Statistiques')),
      el('div', { class: 'ligne petit' }, el('button', { onclick: stats }, T('Statistiques')), el('button', { onclick: starsInfo }, T('Étoiles (FWHM)')), el('button', { onclick: history }, T('Historique'))));
    const exp = el('div', { class: 'carte' }, el('h3', {}, T('Exporter')),
      el('div', { class: 'ligne' }, o.fmt = dropdown(SAVE_FORMATS.map(f => [f[0], f[1]]), 'fits'), el('button', { onclick: () => saveCurrent(o.fmt.value) }, T('Enregistrer…'))));
    P.append(fcard, mcard, geo, misc, exp);
    choose(FILTERS.filters[0].id);
  }
  function fillPresets(selected) {
    const names = Object.keys(((CONFIG.presets || {})[cur.id]) || {});
    o.presets.innerHTML = ''; o.presets.append(el('option', { value: '' }, names.length ? '—' : (LANG === 'en' ? '(none)' : '(aucun)')));
    for (const n of names) o.presets.append(el('option', { value: n }, n));
    o.presets.value = selected || '';
  }
  function applyParams(pr) {
    for (const [k, v] of Object.entries(pr)) { params[k] = v; if (sliders[k]) sliders[k].setValue(v); }
    const sels = $$('select', o.params); cur.params.filter(p => p[6] === -1).forEach((p, i) => { if (sels[i] && pr[p[0]] != null) sels[i].value = pr[p[0]]; });
    preview();
  }
  function choose(id) {
    cur = FILTERS.filters.find(f => f.id === id); o.sel.value = id;
    if (o.presets) setTimeout(() => fillPresets(), 0);
    params = {}; sliders = {}; o.params.innerHTML = '';
    for (const p of cur.params) {
      const [key, label, , , , def, dec] = p;
      if (dec === -1) { const ch = FILTERS.choices[id][key]; params[key] = ch[0]; o.params.append(field(label, dropdown(ch, ch[0], v => { params[key] = v; preview(); }))); }
      else { params[key] = def; o.params.append(sliders[key] = slider(p, def, (k, v) => { params[k] = v; preview(); })); }
    }
    if (!cur.params.length) o.params.append(el('p', {}, LANG === 'en' ? 'No setting: click Apply.' : 'Aucun réglage : cliquez sur Appliquer.'));
    preview();
  }
  let pTimer = null;
  function preview() {
    clearTimeout(pTimer);
    pTimer = setTimeout(() => {
      if (!State.cur || !live || !isTabActive() || !cur) { stopPreview(); return; }
      active = true;
      Viewer.S.filter = { id: cur.id, group: cur.group, params: Object.assign({}, params), mask: mask.type === 'Aucun' ? null : Object.assign({}, mask) };
      Viewer.refresh(0);
    }, 120);
  }
  function stopPreview() { if (Viewer.S.filter) { Viewer.S.filter = null; Viewer.refresh(0); } active = false; }
  function resume() { if (live) preview(); }
  function isTabActive() { return $('#p-finish').classList.contains('actif'); }
  async function apply() {
    if (!needDoc() || !cur) return;
    const info = await job(cur.label, () => E('applyFilter', { doc: curId(), filter: cur.id, params, mask: mask.type === 'Aucun' ? null : mask }));
    if (info) { Viewer.S.filter = null; changed(info); logLine(cur.label); if (live) preview(); }
  }
  async function geom(op, args) {
    if (!needDoc()) return;
    const info = await job(T('Géométrie'), () => E('geometry', { doc: curId(), op, args }));
    if (info) { stopPreview(); changed(info); if (live) preview(); }
  }
  function crop() {
    if (!needDoc()) return;
    stopPreview();
    Viewer.setMode('crop', (r) => {
      modal(T('Recadrer…'), el('p', {}, `${r.w} × ${r.h} px (x ${r.x0}, y ${r.y0})`),
        [{ label: T('Appliquer'), primary: true, click: () => { Viewer.setMode(null); geom('crop', r); } }]);
    }, LANG === 'en' ? 'Draw the crop rectangle (Esc to cancel)' : 'Tracez le rectangle de recadrage (Échap pour annuler)');
  }
  async function stats() {
    if (!needDoc()) return;
    const s = await job(T('Statistiques'), () => E('stats', { doc: curId() }));
    if (!s) return;
    const names = s.length === 3 ? ['R', 'V', 'B'] : ['L'];
    modal(T('Statistiques'), table([{ key: 'c', label: '' }, { key: 'min', label: 'min', d: 5 }, { key: 'max', label: 'max', d: 5 }, { key: 'mean', label: 'moy.', d: 5 }, { key: 'median', label: 'méd.', d: 5 }, { key: 'mad', label: 'MAD', d: 6 }, { key: 'std', label: 'σ', d: 6 }],
      s.map((x, i) => Object.assign({ c: names[i] }, x))));
  }
  async function starsInfo() {
    if (!needDoc()) return;
    const s = await job(T('Étoiles (FWHM)'), () => E('starsInfo', { doc: curId() }));
    if (s) modal(T('Étoiles (FWHM)'), el('div', { class: 'infos' }, ...[[T('Étoiles'), s.stars], ['FWHM (px)', fmt(s.fwhm)], ['Exc.', fmt(s.ecc)], ['SNR', fmt(s.snr, 1)], [T('Fond'), fmt(s.background, 5)], [T('Bruit'), fmt(s.noise, 6)]]
      .map(([k, v]) => el('div', {}, el('span', {}, k), el('span', {}, String(v))))));
  }
  async function history() {
    if (!needDoc()) return;
    const h = await E('history', { doc: curId() });
    modal(T('Historique'), el('ol', {}, h.length ? h.map(x => el('li', {}, x)) : el('li', {}, '—')));
  }
  return { build, choose, stopPreview, resume, preview };
})();

/* ======================= OUTILS ======================= */
function profile() { return (CONFIG && CONFIG.profiles[CONFIG.profile]) || { focal: 0, pixel: 0, observer: 'Obs' }; }
/* champ de coordonnées (x, y) avec bouton « Pointer » dans l'image */
function pointField(label, color, onset) {
  const x = number('', { step: 0.1 }), y = number('', { step: 0.1 });
  const w = el('div', { class: 'ligne petit' }, el('span', { style: 'min-width:120px' }, T(label)), x, y,
    el('button', { onclick: () => { if (!needDoc()) return; Viewer.setMode('pick', (px, py) => { x.value = px.toFixed(1); y.value = py.toFixed(1); mark(); onset && onset(); }, (LANG === 'en' ? 'Click on: ' : 'Cliquez sur : ') + T(label)); } }, T('Pointer')));
  const mark = () => { Viewer.S.marks = Viewer.S.marks.filter(m => m.key !== w); if (x.value !== '') Viewer.S.marks.push({ key: w, x: Number(x.value), y: Number(y.value), color, label: T(label) }); Viewer.overlay(); };
  w.get = () => x.value === '' ? null : { x: Number(x.value), y: Number(y.value) };
  return w;
}
const Tools = (() => {
  const P = $('#p-tools');
  const o = {};
  function build() {
    P.innerHTML = '';
    // composition
    const palettes = [...OPTS.palettes, 'LRGB'];
    o.chanBox = el('div');
    const comp = el('details', { class: 'carte', open: true }, el('summary', {}, T('Composition couleur')),
      field('Palette', o.pal = dropdown(palettes, 'HOO', () => chans())), o.chanBox,
      o.calign = check('Aligner les couches', true), o.cnorm = check('Égaliser les niveaux', true),
      slider(['sat', T('Saturation') + ' (LRGB)', 0, 2, 0.05, 1, 2], 1, (k, v) => { o.csat = v; }),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: compose }, T('Composer'))));
    o.csat = 1;
    // mosaïque
    const mos = el('details', { class: 'carte' }, el('summary', {}, T('Mosaïque')),
      o.mfiles = fileList('Images'), field('Fondu (px)', o.feather = number(64, { min: 0, max: 512, step: 8 })),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: mosaic }, T('Assembler'))));
    // comète
    const com = el('details', { class: 'carte' }, el('summary', {}, T('Comète')),
      o.cfiles = fileList('Images'),
      el('p', {}, LANG === 'en' ? 'Open the first and last frames, pick the nucleus in each; it is interpolated and refined on every frame.' : "Ouvrez la première et la dernière image, pointez le noyau dans chacune ; la position est ensuite interpolée et affinée sur chaque image."),
      el('div', { class: 'ligne petit' }, el('button', { onclick: () => o.cfiles.files.length && openFiles([o.cfiles.files[0]]) }, LANG === 'en' ? 'Open first' : 'Ouvrir la première'),
        el('button', { onclick: () => o.cfiles.files.length && openFiles([o.cfiles.files[o.cfiles.files.length - 1]]) }, LANG === 'en' ? 'Open last' : 'Ouvrir la dernière')),
      o.cfirst = pointField('Noyau (première image)', '#7fffb0'), o.clast = pointField('Noyau (dernière image)', '#ff9f7f'),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: comet }, T('Empiler sur le noyau'))));
    // direct
    const live = el('details', { class: 'carte' }, el('summary', {}, T('Empilement en direct')),
      el('div', { class: 'ligne' }, el('button', { onclick: async () => { const d = await af.open({ folder: true }); if (d) o.ldir.textContent = d[0]; } }, T('Choisir le dossier…'))),
      o.ldir = el('div', { class: 'doux' }, '—'),
      o.linc = check('Inclure les images déjà présentes', false),
      o.ldarks = fileList('Darks (facultatif)'), o.lflats = fileList('Flats (facultatif)'),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: liveStart }, T('Démarrer')), el('button', { onclick: liveStop }, T('Arrêter'))),
      o.lstat = el('div', { class: 'doux' }, ''));
    // astrométrie
    const p = profile();
    const ast = el('details', { class: 'carte' }, el('summary', {}, T('Astrométrie')),
      el('div', { class: 'ligne petit' }, el('button', { onclick: fromHeader }, T("Lire l'en-tête"))),
      field('Centre AD (°)', o.ra = el('input', { placeholder: '83.82 ou 5:35:17' })),
      field('Centre Déc (°)', o.dec = el('input', { placeholder: '-5.39 ou -5:23:28' })),
      field('Rayon de recherche (°)', o.rad = number(2, { min: 0.1, max: 30, step: 0.1 })),
      field('Échelle ("/px)', o.scale = number(p.focal && p.pixel ? (206.265 * p.pixel / p.focal).toFixed(3) : '', { min: 0.05, max: 600, step: 0.001 })),
      field('Catalogue (CSV)', el('div', { class: 'ligne petit' }, o.cat = el('span', { class: 'doux' }, CONFIG.catalog ? base(CONFIG.catalog) : '—'),
        el('button', { onclick: async () => { const f = await af.open({ kind: 'csv' }); if (f) { CONFIG = await af.setConfig({ catalog: f[0] }); o.cat.textContent = base(f[0]); } } }, T('Choisir…')),
        el('button', { onclick: gaia }, T('Télécharger Gaia')))),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: solve }, T('Résoudre'))),
      field('Magnitude max', o.mmax = number(14, { min: 5, max: 20, step: 0.5 })),
      el('div', { class: 'ligne' }, el('button', { onclick: annotate }, T('Annoter (OpenNGC)'))));
    // courbe de lumière
    o.comps = [];
    o.compBox = el('div');
    const lc = el('details', { class: 'carte' }, el('summary', {}, T('Courbe de lumière')),
      o.lfiles = fileList('Images'),
      el('p', {}, LANG === 'en' ? 'Positions are picked on the first image (open it), the others are registered on it.' : 'Les positions se pointent sur la première image (ouvrez-la) ; les autres sont alignées sur elle.'),
      el('div', { class: 'ligne petit' }, el('button', { onclick: () => o.lfiles.files.length && openFiles([o.lfiles.files[0]]) }, LANG === 'en' ? 'Open first' : 'Ouvrir la première')),
      o.target = pointField('Cible', '#ff6b6b'), o.compBox,
      el('div', { class: 'ligne petit' }, el('button', { onclick: () => { const pf = pointField(`${T('Comparaisons')} ${o.comps.length + 1}`, '#7fd1ff'); o.comps.push(pf); o.compBox.append(pf); } }, T('Ajouter une comparaison'))),
      field('Rayon (px)', o.lrad = number(5, { min: 1, max: 40, step: 0.5 })),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: lightcurve }, T('Mesurer'))));
    // solaire
    const sol = el('details', { class: 'carte' }, el('summary', {}, T('Solaire')),
      field('Force', o.sstr = number(1, { min: 0, max: 2, step: 0.05 })),
      el('div', { class: 'ligne' }, el('button', { onclick: () => solar('limb', { strength: Number(o.sstr.value) }) }, T('Aplatir le limbe'))),
      field('Gain', o.sgain = number(4, { min: 1, max: 20, step: 0.5 })), o.sinv = check('Inverser le disque', false),
      el('div', { class: 'ligne' }, el('button', { onclick: () => solar('prominences', { gain: Number(o.sgain.value), invertDisc: o.sinv.input.checked }) }, T('Protubérances'))));
    // script
    const scr = el('details', { class: 'carte' }, el('summary', {}, T('Script JavaScript')),
      o.code = el('textarea', { rows: 9, spellcheck: false, class: 'mono' }),
      el('div', { class: 'ligne' }, el('button', { onclick: async () => { const f = await af.open({ kind: 'js' }); if (f) o.code.value = await af.readText(f[0]); } }, T('Charger…')),
        el('button', { class: 'principal', onclick: script }, T('Exécuter'))),
      o.out = el('pre', { class: 'sortie' }));
    o.code.value = "// image : image courante ; af.* : modules (image, stretch, filters, color, finishing, stack…)\n// print(...) écrit dans la sortie ; setImage(img) remplace l'image (ou en crée une nouvelle)\nconst s = af.image.stats(image);\nprint('médiane', s.map(c => c.median.toFixed(5)));\nsetImage(af.stretch.autoStretch(image, { linked: true }));";
    P.append(comp, mos, com, live, ast, lc, sol, scr);
    chans();
  }
  function chans() {
    const pal = o.pal.value; o.chanBox.innerHTML = ''; o.chan = {};
    const need = pal === 'LRGB' ? ['L', 'RGB'] : OPTS.palChannels[pal];
    for (const c of need) {
      const lab = el('span', { class: 'doux' }, '—');
      o.chan[c] = null;
      o.chanBox.append(el('div', { class: 'ligne petit' }, el('b', { style: 'min-width:44px' }, c), lab, el('span', { class: 'flex' }),
        el('button', { class: 'mini', onclick: async () => { const f = await af.open({ title: c }); if (f) { o.chan[c] = f[0]; lab.textContent = base(f[0]); } } }, T('Choisir…'))));
    }
  }
  async function compose() {
    const files = Object.fromEntries(Object.entries(o.chan).filter(([, v]) => v));
    if (Object.keys(files).length < (o.pal.value === 'LRGB' ? 2 : 1)) { toast(LANG === 'en' ? 'Choose the channel images.' : 'Choisissez les images des couches.'); return; }
    added(await job(T('Composer'), () => E('compose', { files, palette: o.pal.value, align: o.calign.input.checked, normalize: o.cnorm.input.checked, saturation: o.csat })));
  }
  async function mosaic() {
    if (o.mfiles.files.length < 2) { toast(LANG === 'en' ? 'At least 2 panels.' : 'Au moins 2 panneaux.'); return; }
    added(await job(T('Mosaïque'), () => E('mosaic', { paths: o.mfiles.files, feather: Number(o.feather.value) })));
  }
  async function comet() {
    const a = o.cfirst.get(), b = o.clast.get();
    if (o.cfiles.files.length < 2 || !a || !b) { toast(LANG === 'en' ? 'Frames and both nucleus positions are needed.' : 'Il faut les images et les deux positions du noyau.'); return; }
    added(await job(T('Comète'), () => E('comet', { paths: o.cfiles.files, first: [a.x, a.y], last: [b.x, b.y] })));
  }
  async function liveStart() {
    const dir = o.ldir.textContent; if (!dir || dir === '—') { toast(LANG === 'en' ? 'Choose a folder.' : 'Choisissez un dossier.'); return; }
    const r = await job(T('Empilement en direct'), () => E('liveStart', { folder: dir, includeExisting: o.linc.input.checked, darks: o.ldarks.files, flats: o.lflats.files }));
    if (r) { added(r.doc); o.liveDoc = r.doc.id; o.lstat.textContent = r.status; }
  }
  async function liveStop() { const s = await E('liveStop', {}); o.lstat.textContent = s; logLine(T('Empilement en direct') + ' : ' + s); }
  function onLive(ev) {
    if (o.lstat) o.lstat.textContent = ev.status;
    E('info', { doc: ev.doc }).then(info => { upsertDoc(info); if (curId() === ev.doc) changed(info); }).catch(() => {});
  }
  async function fromHeader() {
    if (!needDoc()) return;
    const h = await E('headerCenter', { doc: curId() });
    if (h.ra != null) o.ra.value = Number(h.ra).toFixed(5);
    if (h.dec != null) o.dec.value = Number(h.dec).toFixed(5);
    if (h.scale) o.scale.value = h.scale.toFixed(3);
    if (h.ra == null) toast(LANG === 'en' ? 'No coordinates in the header.' : "Pas de coordonnées dans l'en-tête.");
  }
  function angle(s, hours) {
    s = String(s).trim(); if (!s) return null;
    if (/[: hms°]/.test(s.replace(/^[-+]/, ''))) {
      const sign = /^-/.test(s) ? -1 : 1, p = s.replace(/^[-+]/, '').split(/[:\shms°'′"″]+/).filter(Boolean).map(Number);
      return sign * ((p[0] || 0) + (p[1] || 0) / 60 + (p[2] || 0) / 3600) * (hours ? 15 : 1);
    }
    return Number(s);
  }
  async function gaia() {
    const ra = angle(o.ra.value, true), dec = angle(o.dec.value, false);
    if (ra == null || dec == null || !isFinite(ra) || !isFinite(dec)) { toast(LANG === 'en' ? 'Enter the approximate center first.' : "Indiquez d'abord le centre approximatif."); return; }
    const r = await job(T('Télécharger Gaia'), () => af.gaia({ ra, dec, radius: Math.min(5, Number(o.rad.value) * 1.2), maxMag: 15 }));
    if (r) { CONFIG = await af.setConfig({ catalog: r.path }); o.cat.textContent = base(r.path); logLine(`Gaia : ${r.path}${r.cached ? ' (cache)' : ''}`); }
  }
  async function solve() {
    if (!needDoc()) return;
    const ra = angle(o.ra.value, true), dec = angle(o.dec.value, false);
    if (ra == null || dec == null) { toast(LANG === 'en' ? 'Approximate center needed (header or manual).' : "Centre approximatif nécessaire (en-tête ou saisie)."); return; }
    if (!CONFIG.catalog) { toast(LANG === 'en' ? 'Choose or download a star catalog.' : 'Choisissez ou téléchargez un catalogue d\'étoiles.'); return; }
    const info = await job(T('Résoudre'), () => E('solve', { doc: curId(), catalogPath: CONFIG.catalog, ra, dec, radius: Number(o.rad.value), scale: Number(o.scale.value) || null }));
    if (info) { upsertDoc(info); State.cur = info; renderInfo(); toast(`${fmtRA(info.wcs.center[0])} ${fmtDec(info.wcs.center[1])} — ${info.wcs.scale.toFixed(3)}"/px`, true); }
  }
  async function annotate() {
    if (!needDoc()) return;
    const objs = await job(T('Annoter (OpenNGC)'), () => E('annotate', { doc: curId(), maxMag: Number(o.mmax.value) }));
    if (!objs) return;
    Viewer.S.annotations = objs.map(a => ({ x: a.x, y: a.y, r: a.r, label: a.label }));
    Viewer.S.showAnnot = true; $('#v-annot').checked = true; Viewer.overlay();
    logLine(`${objs.length} ${LANG === 'en' ? 'objects in the field' : 'objets dans le champ'}${objs.length ? ' : ' + objs.slice(0, 20).map(a => a.label).join(', ') : ''}`);
  }
  async function lightcurve() {
    const t = o.target.get(), comps = o.comps.map(c => c.get()).filter(Boolean);
    if (o.lfiles.files.length < 2 || !t || !comps.length) { toast(LANG === 'en' ? 'Frames, target and at least one comparison star are needed.' : 'Il faut les images, la cible et au moins une étoile de comparaison.'); return; }
    const r = await job(T('Courbe de lumière'), () => E('lightcurve', { paths: o.lfiles.files, target: [t.x, t.y], comps: comps.map(c => [c.x, c.y]), radius: Number(o.lrad.value) }));
    if (!r) return;
    const cv = el('canvas', { width: 640, height: 260, style: 'background:#0b101d;border-radius:6px;width:640px;height:260px' });
    const g = cv.getContext('2d'), pts = r.rows.filter(x => isFinite(x.mag));
    if (pts.length) {
      const x0 = Math.min(...pts.map(p => p.jd)), x1 = Math.max(...pts.map(p => p.jd)) || x0 + 1, y0 = Math.min(...pts.map(p => p.mag)), y1 = Math.max(...pts.map(p => p.mag));
      const X = j => 40 + (j - x0) / ((x1 - x0) || 1) * 580, Y = m => 20 + (m - y0) / ((y1 - y0) || 1) * 220;
      g.fillStyle = '#f0a04b'; for (const p of pts) { g.beginPath(); g.arc(X(p.jd), Y(p.mag), 3, 0, 7); g.fill(); }
      g.fillStyle = '#8f9ab5'; g.font = '11px sans-serif'; g.fillText(y0.toFixed(3), 2, 24); g.fillText(y1.toFixed(3), 2, 240); g.fillText('JD ' + x0.toFixed(4), 40, 256);
    }
    modal(T('Courbe de lumière'), el('div', {}, cv, el('pre', { class: 'sortie' }, r.csv)),
      [{ label: LANG === 'en' ? 'Save CSV…' : 'Enregistrer le CSV…', click: () => { af.saveAs({ name: 'courbe_de_lumiere.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] }).then(p => p && af.writeText(p, r.csv)); return false; } }]);
  }
  async function solar(op, params) { if (needDoc()) changed(await job(T('Solaire'), () => E('solar', { doc: curId(), op, params }))); }
  async function script() {
    const r = await job(T('Script JavaScript'), () => E('script', { code: o.code.value, doc: curId() }));
    if (!r) return;
    o.out.textContent = r.output || '';
    if (r.doc) { if (r.doc.id === curId()) changed(r.doc); else added(r.doc); }
  }
  return { build, onLive };
})();

/* ======================= CONFIGURATION ======================= */
const Config = (() => {
  const P = $('#p-config');
  function build() {
    P.innerHTML = '';
    const prof = el('div', { class: 'carte' }, el('h3', {}, T("Profils d'instrument")));
    const renderProfiles = () => {
      prof.querySelectorAll('.prof').forEach(e => e.remove());
      CONFIG.profiles.forEach((p, i) => {
        const n = el('input', { value: p.name }), f = number(p.focal, { min: 0, step: 1 }), px = number(p.pixel, { min: 0, step: 0.01 }), ob = el('input', { value: p.observer || '' });
        const save = () => { CONFIG.profiles[i] = { name: n.value, focal: Number(f.value), pixel: Number(px.value), observer: ob.value }; af.setConfig({ profiles: CONFIG.profiles }); scale.textContent = sc(); };
        const sc = () => Number(f.value) && Number(px.value) ? `${(206.265 * Number(px.value) / Number(f.value)).toFixed(3)} "/px` : '—';
        const scale = el('span', { class: 'doux' }, sc());
        for (const x of [n, f, px, ob]) x.addEventListener('change', save);
        const act = el('input', { type: 'radio', name: 'prof', checked: i === CONFIG.profile, onchange: () => { CONFIG.profile = i; af.setConfig({ profile: i }); } });
        prof.append(el('div', { class: 'ligne prof' }, act, el('span', {}, T('Nom')), n, el('span', {}, T('Focale (mm)')), f, el('span', {}, T('Pixel (µm)')), px, el('span', {}, T('Observateur')), ob, scale,
          CONFIG.profiles.length > 1 ? el('button', { class: 'mini danger', onclick: () => { CONFIG.profiles.splice(i, 1); CONFIG.profile = 0; af.setConfig({ profiles: CONFIG.profiles, profile: 0 }); renderProfiles(); } }, T('Supprimer')) : null));
      });
    };
    prof.append(el('div', { class: 'ligne' }, el('button', { onclick: () => { CONFIG.profiles.push({ name: 'Profil ' + (CONFIG.profiles.length + 1), focal: 0, pixel: 0, observer: 'Obs' }); af.setConfig({ profiles: CONFIG.profiles }); renderProfiles(); } }, T('Nouveau'))));
    renderProfiles();
    const lang = el('div', { class: 'carte' }, el('h3', {}, T('Langue')),
      dropdown([['fr', 'Français'], ['en', 'English']], CONFIG.lang, async v => { CONFIG = await af.setConfig({ lang: v }); LANG = v; rebuild(); }));
    const data = el('div', { class: 'carte' }, el('h3', {}, T('Dossier des données')), el('p', {}, INFO.data),
      el('div', { class: 'ligne' }, el('button', { onclick: () => af.openPath(INFO.data) }, T('Ouvrir le dossier'))),
      el('p', {}, `AstroForge ${INFO.version} · Electron ${INFO.electron} · ${INFO.cpus} CPU · ${(INFO.mem / 1073741824).toFixed(1)} Go`));
    const gst = el('div', { class: 'doux' }, '…'), bench = el('div', { class: 'doux' });
    const gpu = el('div', { class: 'carte' }, el('h3', {}, T('Carte graphique (WebGPU)')),
      field('Utilisation', dropdown([['auto', LANG === 'en' ? 'automatic (if a GPU is available)' : 'automatique (si une carte est disponible)'], ['off', LANG === 'en' ? 'disabled (processor only)' : 'désactivée (processeur seul)']], CONFIG.gpu === 'off' ? 'off' : 'auto',
        async v => { await af.gpuSet(v); CONFIG.gpu = v; setTimeout(refreshGpu, 1500); })), gst,
      el('p', {}, LANG === 'en' ? 'Accelerated: deconvolution, wavelets, unsharp mask, median and bilateral denoising, and frame resampling during deep-sky stacking. Same results as the processor; automatic fallback.'
        : "Accélérés : déconvolution, ondelettes, masque flou, débruitages médian et bilatéral, et rééchantillonnage des images pendant l'empilement du ciel profond. Mêmes résultats que le processeur ; repli automatique."),
      el('div', { class: 'ligne' }, el('button', { onclick: async () => { bench.textContent = '…'; const r = await job(T('Test de vitesse'), () => E('gpuBench', { size: 2048 })); if (r) bench.textContent = `Richardson-Lucy 2048×2048, 10 it. : ${LANG === 'en' ? 'processor' : 'processeur'} ${r.cpu} ms` + (r.gpu != null ? ` — GPU ${r.gpu} ms (×${(r.cpu / r.gpu).toFixed(1)}, ${LANG === 'en' ? 'max diff.' : 'écart max'} ${r.maxDiff.toExponential(1)})` : ` — ${LANG === 'en' ? 'GPU not available' : 'carte graphique non disponible'}`); } }, T('Test de vitesse'))), bench);
    async function refreshGpu() { const s2 = await E('gpuStatus', {}); gst.innerHTML = s2.ok && s2.enabled ? `<span class="ok">✓ ${esc(s2.description || s2.architecture || s2.vendor || 'WebGPU')}${s2.software ? ' (logiciel)' : ''}</span>` : `<span class="err">${esc(s2.reason || (LANG === 'en' ? 'disabled' : 'désactivée'))}</span>`; }
    refreshGpu();
    P.append(el('h2', {}, T('Configuration')), lang, prof, gpu, data);
  }
  return { build };
})();

/* ======================= MISE À JOUR ======================= */
const Update = (() => {
  const P = $('#p-update');
  let st = null;
  async function render() {
    st = await af.majEtat();
    P.innerHTML = '';
    if (st.android) return renderAndroid();
    const out = el('div', { class: 'doux' });
    const bar = el('div', { id: 'maj-prog', style: 'height:8px;background:#0b101d;border-radius:4px;overflow:hidden;margin:6px 0;display:none' }, el('div', { style: 'height:100%;width:0;background:var(--accent)' }));
    const src = dropdown([['github', 'GitHub (releases)'], ['dossier', 'Dossier local ou réseau']], st.source, async v => { CONFIG = await af.setConfig({ majSource: v }); render(); });
    const dir = el('div', { class: 'ligne' }, el('span', { class: 'doux' }, st.dossier || '—'), el('button', { onclick: async () => { const d = await af.open({ folder: true }); if (d) { CONFIG = await af.setConfig({ majDossier: d[0] }); render(); } } }, T('Choisir le dossier…')));
    const dl = el('button', { disabled: true, onclick: async () => {
      bar.style.display = 'block';
      try { const r = await af.majTelecharger(); out.innerHTML = `<span class="ok">✓ ${esc(r.version)} ${LANG === 'en' ? 'downloaded and verified' : 'téléchargée et contrôlée'}${r.sha ? ' (SHA-256)' : ''}.</span>`; inst.disabled = false; }
      catch (e) { out.innerHTML = `<span class="err">${esc(clean(e))}</span>`; }
    } }, T('Télécharger et contrôler'));
    const inst = el('button', { class: 'principal', disabled: !st.prete, onclick: async () => { const r = await af.majInstaller(); if (!r.ok) out.innerHTML = `<span class="err">${esc(r.msg)}</span>`; } }, T('Installer et redémarrer'));
    P.append(el('h2', {}, T('Mise à jour')),
      el('div', { class: 'carte' }, el('div', { class: 'ligne' }, el('b', {}, `${T('Version installée')} : ${st.actuelle}`), el('span', { class: 'doux' }, `Electron ${st.electron}`)),
        el('p', {}, LANG === 'en' ? 'An update replaces only resources\\app.asar (a few MB). The program AstroForge.exe is never modified; the previous version is kept as app.asar.bak.'
          : "Une mise à jour ne remplace que resources\\app.asar (quelques Mo). Le programme AstroForge.exe n'est jamais modifié ; la version précédente est gardée (app.asar.bak).")),
      el('div', { class: 'carte' }, field('Source', src), st.source === 'dossier' ? dir : null,
        check('Rechercher automatiquement', st.auto, async v => { CONFIG = await af.setConfig({ majAuto: v }); }),
        el('div', { class: 'ligne' },
          el('button', { onclick: async () => {
            out.textContent = '…';
            const r = await af.majCheck();
            if (r.erreur) out.innerHTML = `<span class="err">${esc(r.erreur)}</span>`;
            else if (!r.dispo) out.textContent = LANG === 'en' ? 'No update found.' : 'Aucune mise à jour trouvée.';
            else if (!r.nouvelle) out.innerHTML = `<span class="ok">${LANG === 'en' ? 'AstroForge is up to date' : 'AstroForge est à jour'} (${esc(r.dispo.version)}).</span>`;
            else { out.innerHTML = `<b>${LANG === 'en' ? 'Version' : 'Version'} ${esc(r.dispo.version)} ${LANG === 'en' ? 'available' : 'disponible'}</b>`; dl.disabled = false; }
          } }, T('Rechercher une mise à jour')), dl, inst),
        bar, out),
      el('div', { class: 'carte' }, el('div', { class: 'ligne' },
        el('button', { onclick: async () => { const f = await af.open({ kind: 'zip' }); if (!f) return; try { const r = await af.majFichier(f[0]); out.innerHTML = `<span class="ok">✓ ${esc(r.version)} ${LANG === 'en' ? 'ready' : 'prête'}${r.sha ? ' (SHA-256)' : ''}.</span>`; inst.disabled = false; } catch (e) { out.innerHTML = `<span class="err">${esc(clean(e))}</span>`; } } }, T('Zip de mise à jour…')),
        st.precedente ? el('button', { onclick: async () => { const r = await af.majRetour(); if (!r.ok) out.innerHTML = `<span class="err">${esc(r.msg)}</span>`; } }, `${T('Revenir à la version précédente')} (${st.precedente})`) : null)));
  }
  /* Android : nouvelle version = nouvel APK publié sur GitHub */
  function renderAndroid() {
    const out = el('div', { class: 'doux' });
    const dl = el('button', { class: 'principal', disabled: true, onclick: () => af.majTelecharger() }, LANG === 'en' ? 'Download the APK' : "Télécharger l'APK");
    P.append(el('h2', {}, T('Mise à jour')),
      el('div', { class: 'carte' }, el('div', { class: 'ligne' }, el('b', {}, `${T('Version installée')} : ${st.actuelle}`)),
        el('p', {}, LANG === 'en' ? 'New versions are published on GitHub (releases « astroforge-android-v… »). Download the APK and open it to install it over the current version: your settings are kept.'
          : "Les nouvelles versions sont publiées sur GitHub (releases « astroforge-android-v… »). Téléchargez l'APK et ouvrez-le pour l'installer par-dessus la version actuelle : vos réglages sont conservés."),
        el('div', { class: 'ligne' }, el('button', { onclick: async () => {
          out.textContent = '…'; const r = await af.majCheck();
          if (r.erreur) out.innerHTML = `<span class="err">${esc(r.erreur)}</span>`;
          else if (!r.dispo) out.textContent = LANG === 'en' ? 'No Android release found.' : 'Aucune version Android publiée.';
          else if (!r.nouvelle) out.innerHTML = `<span class="ok">${LANG === 'en' ? 'AstroForge is up to date' : 'AstroForge est à jour'} (${esc(r.dispo.version)}).</span>`;
          else { out.innerHTML = `<b>Version ${esc(r.dispo.version)} ${LANG === 'en' ? 'available' : 'disponible'}</b> (${(r.dispo.size / 1048576).toFixed(0)} Mo)`; dl.disabled = false; }
        } }, T('Rechercher une mise à jour')), dl), out));
  }
  function clean(e) { return String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  af.on('maj-progress', ({ d, t }) => { const b = $('#maj-prog'); if (b) { b.style.display = 'block'; b.firstChild.style.width = (t ? 100 * d / t : 50) + '%'; } });
  af.on('maj-dispo', (r) => { logLine(`${LANG === 'en' ? 'Update available' : 'Mise à jour disponible'} : ${r.dispo.version} (${T('Mise à jour')})`); toast(`AstroForge ${r.dispo.version} ${LANG === 'en' ? 'is available — see the Update tab.' : "est disponible — voir l'onglet Mise à jour."}`, true); });
  return { render };
})();

/* ======================= AIDE ======================= */
function buildHelp() {
  const fr = LANG !== 'en';
  $('#p-help').innerHTML = `<div class="aide">${fr ? `
<h2>AstroForge ${esc(INFO.version)} — aide</h2>
<p>AstroForge traite les images astronomiques : empilement du ciel profond, empilement planétaire, finition, outils. Tout le calcul se fait dans l'application (aucun programme externe). Les images restent en 32 bits flottants du début à la fin ; l'affichage est seulement étiré pour l'écran (case « Étirement d'affichage »).</p>
<h3>Visionneuse</h3><ul><li>Molette : zoom autour du curseur ; glisser : déplacer ; double-clic ou <kbd>Ctrl+0</kbd> : ajuster ; <kbd>Ctrl+1</kbd> : 100 %.</li>
<li>La barre du haut affiche la valeur des pixels et, si l'image est résolue, les coordonnées célestes.</li><li>Glissez des fichiers dans la fenêtre pour les ouvrir. Formats : FITS, XISF, TIFF, PNG, JPEG, BMP, WebP, RAW d'appareils photo (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF… décodés par LibRaw, données brutes du capteur) ; vidéos SER, AVI, MP4, MOV.</li>
<li>Carte graphique : les filtres lourds et le rééchantillonnage de l'empilement utilisent la carte graphique (WebGPU) quand elle est disponible (Configuration).</li></ul>
<h3>Ciel profond</h3><ol><li>« Importer une session » trie un dossier (lumières, darks, flats, darks de flat, offsets) d'après l'en-tête ou le nom des fichiers, ou ajoutez les fichiers à la main.</li>
<li>« Analyser les brutes » mesure étoiles, FWHM, excentricité, fond, bruit et SNR, et signale les images aberrantes (nuages, traînées, mise au point).</li>
<li>« Empiler » : masters, calibration (dark optimisé, correction cosmétique), dématriçage, alignement sur les étoiles (triangles, rotation et miroir compris) ou par corrélation de phase, normalisation, pondération et rejet (sigma-clipping, winsorisé, etc.), ou drizzle. La meilleure image sert de référence.</li>
<li>Le résultat s'ouvre comme une nouvelle image (en-tête : NCOMBINE, pose totale, dates…). Passez ensuite à la Finition.</li></ol>
<h3>Planétaire</h3><p>Ouvrez une vidéo SER, AVI (non compressée, MJPEG, H.264) ou MP4/MOV (décodée par Electron puis convertie en SER), ou une série d'images, réglez le pourcentage d'images retenues (classées par netteté), l'alignement global ou multipoint (points d'alignement locaux contre la turbulence), puis « Empiler la vidéo ». Option « Dérotation des trames » pour les longues captures. Ensuite : ondelettes (Finition), alignement R/V/B, enregistrement au nom WinJUPOS (AAAA-MM-JJ-HHMM_D-Obs-Filtre), dérotation d'images (plusieurs empilements ramenés au même instant, ou couches R, V, B avant composition) et animation GIF.</p>
<h3>Calibration et seconde passe</h3><p>Planétaire → « Calibration darks / flats » : créez les masters en moyennant une vidéo de darks et une vidéo de flats (et un dark de flat), puis cochez « Appliquer la calibration » ; elle s'applique aussi à l'analyse de qualité et aux lots. « Seconde passe de référence » refait l'alignement sur le premier empilement, plus net que n'importe quelle image seule.</p>
<h3>Solaire</h3><ul><li>Empilez la vidéo dans l'onglet Planétaire avec le sujet « Soleil ou Lune (champ entier) » : analyse de la qualité avec graphique (glisser pour exclure un passage nuageux), points d'alignement multiples, haute résolution ×2, taille « Agrandir » (rien de perdu si le Soleil dérive) ou « Recadrer ».</li>
<li>Onglet Solaire : détection du limbe (même un simple arc de bord), date UT et éphémérides (P, B0, L0, rotation de Carrington), orientation (nord céleste en haut, assistant automatique d'après les régions NOAA, image en miroir), redressement, recadrage carré sur le disque.</li>
<li>Traitements (dans Finition) : ondelettes, déconvolution, gradient, aplatissement du limbe, tonalité, clarté, texture, protubérances, filaments, disque noir, HDR solaire et mappage de tons, palettes (Hα, Ca-K, lumière blanche, scientifiques, couleur personnalisée), préréglages. Composition disque + protubérances et fusion d'expositions dans l'onglet Solaire.</li>
<li>Annotations : grille de Stonyhurst, régions NOAA du jour (rapports SRS depuis 1996, téléchargés ou ouverts depuis un fichier), nombre de Wolf, taches détectées, Terre à l'échelle, barre d'échelle, légende (date, observateur, lieu, instrument, conditions). Mesures en km, en Terres, en degrés héliographiques et en MSH (escorzo corrigé), hauteur des protubérances, outil filament (longueur sur la sphère et largeur, ellipse tracée).</li>
<li>Éclipse : le limbe du Soleil et celui de la Lune sont distingués (sens du contraste) ; la Lune est tracée en pointillés avec magnitude et obscuration, et les traitements utilisent le seul disque solaire.</li>
<li>Export annoté (×1 à ×4, avec ou sans annotations, couleur ou gris, nom AAAAMMJJ_HHMM), timelapse MP4, mosaïque solaire, traitement par lots avec une recette, sessions (.afsession) pour reprendre sans la vidéo.</li></ul>
<h3>Finition</h3><p>Choisissez un filtre : l'aperçu en direct s'affiche sur la partie visible de l'image (zoomez pour juger à 100 %). « Appliquer » modifie l'image ; <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> annulent et rétablissent (12 niveaux). Un masque (luminance, étoiles, plage…) limite l'effet. Ordre conseillé : gradient → neutralisation du fond → étalonnage des couleurs → étirement → saturation, contraste, netteté, bruit.</p>
<h3>Outils</h3><ul><li>Composition : palettes bande étroite (HOO, SHO…), RVB, LRGB ; les couches sont alignées sur les étoiles.</li><li>Mosaïque, comète (empilement sur le noyau), empilement en direct (surveillance d'un dossier).</li>
<li>Astrométrie : centre approximatif (en-tête ou saisie), échelle (profil d'instrument), catalogue CSV ou téléchargement Gaia DR3 ; l'image résolue reçoit un WCS (enregistré dans le FITS) et peut être annotée avec OpenNGC.</li>
<li>Courbe de lumière (photométrie d'ouverture différentielle), outils solaires, scripts JavaScript.</li></ul>
<h3>Mise à jour</h3><p>Onglet Mise à jour : la recherche se fait sur GitHub (ou dans un dossier). Seul <code>resources\\app.asar</code> est remplacé ; la version précédente est conservée et peut être restaurée.</p>
<h3>Données</h3><p>Réglages, journal, catalogues et fichiers temporaires : <code>${esc(INFO.data)}</code>.</p>` : `
<h2>AstroForge ${esc(INFO.version)} — help</h2>
<p>AstroForge processes astronomical images: deep-sky stacking, planetary stacking, finishing and tools. All computation happens inside the application. Images stay 32-bit float; only the display is stretched ("Display stretch").</p>
<h3>Viewer</h3><ul><li>Wheel: zoom at cursor; drag: pan; double-click or <kbd>Ctrl+0</kbd>: fit; <kbd>Ctrl+1</kbd>: 100%.</li><li>Drop files on the window to open them. Formats: FITS, XISF, TIFF, PNG, JPEG, BMP, WebP, camera RAW (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2… via LibRaw); SER, AVI, MP4, MOV videos.</li><li>GPU: heavy filters and stacking resampling use the graphics card (WebGPU) when available (Settings).</li></ul>
<h3>Deep sky</h3><p>Import a session folder (or add files), analyze frames, then Stack: masters, calibration, debayering, star registration, normalization, weighting and rejection, or drizzle.</p>
<h3>Planetary</h3><p>Open a SER, AVI or MP4/MOV video (frame derotation available for long captures), choose the percentage of frames kept and global or multi-point alignment, then stack. Then wavelets, R/G/B alignment, WinJUPOS naming, image derotation (WinJUPOS-style) and GIF.</p>
<h3>Calibration, second pass, eclipses</h3><p>Planetary → “Darks / flats calibration”: build masters by averaging a dark video and a flat video (plus a flat dark), then tick “Apply calibration”; it also applies to quality analysis and batches. “Second reference pass” realigns on the first stack. Solar: during an eclipse the lunar limb is told apart from the solar limb (magnitude, obscuration); the filament tool measures length on the sphere and width.</p>
<h3>Finishing</h3><p>Pick a filter: the live preview shows the visible area. Apply changes the image; Ctrl+Z / Ctrl+Y undo and redo. Masks restrict the effect.</p>
<h3>Tools</h3><p>Color composition (narrowband palettes, RGB, LRGB), mosaic, comet, live stacking, plate solving (CSV catalog or Gaia DR3 download) and OpenNGC annotation, light curve, solar tools, JavaScript scripts.</p>
<h3>Data</h3><p>Settings, log, catalogs and temporary files: <code>${esc(INFO.data)}</code>.</p>`}</div>`;
}

/* ======================= démarrage ======================= */
function rebuild() {
  applyI18n();
  Deep.build(); Planet.build(); SolarUI.build(); Finish.build(); Tools.build(); Config.build(); buildHelp();
  if ($('#p-update').classList.contains('actif')) Update.render();
}
async function init() {
  INFO = await af.info(); CONFIG = INFO.config; LANG = CONFIG.lang || 'fr';
  $('#version').textContent = INFO.version;
  OPTS = await E('options', {}); FILTERS = await E('filters', {}); PLANETS = await E('planets', {});
  rebuild();
  for (const b of $$('.onglet')) b.addEventListener('click', () => switchTab(b.dataset.tab));
  $('#b-open').onclick = () => openFiles();
  $('#b-save').onclick = saveDialog;
  $('#b-undo').onclick = async () => { if (State.cur) changed(await job(T('Annuler'), () => E('undo', { doc: curId() }), { quiet: true })); };
  $('#b-redo').onclick = async () => { if (State.cur) changed(await job('↷', () => E('redo', { doc: curId() }), { quiet: true })); };
  $('#d-dup').onclick = async () => { if (needDoc()) added(await E('duplicate', { doc: curId() })); };
  $('#d-close').onclick = closeCurrent;
  $('#v-docs').onchange = (e) => select(e.target.value);
  $('#v-fit').onclick = () => Viewer.fit(); $('#v-100').onclick = () => Viewer.zoom100();
  $('#v-zin').onclick = () => Viewer.zoomBy(1.5); $('#v-zout').onclick = () => Viewer.zoomBy(1 / 1.5);
  $('#v-stf').onchange = (e) => { Viewer.S.stf = e.target.checked; Viewer.refresh(0); histogram(); };
  $('#v-annot').onchange = (e) => { Viewer.S.showAnnot = e.target.checked; Viewer.overlay(); };
  $('#j-clear').onclick = () => { $('#journal').innerHTML = ''; };
  $('#v-tiroir').onclick = () => document.body.classList.toggle('tiroir-ouvert');
  $('#tiroir-fond').onclick = () => document.body.classList.remove('tiroir-ouvert');
  if (af.platform === 'android') document.body.classList.add('android');
  $('#b-cancel').onclick = () => E('cancel', {});
  $('#modal-x').onclick = closeModal;
  for (const l of INFO.log.slice(-5)) logLine(l.replace(/^.*? · /, ''));
  af.on('engine-event', (m) => {
    if (m.type === 'progress') setProgress(m.d, m.t, m.label || m.job);
    else if (m.type === 'log') logLine(m.text);
    else if (m.type === 'live') Tools.onLive(m);
    else if (m.type === 'crash') { toast(LANG === 'en' ? 'The computation engine stopped (out of memory?). Open images are lost.' : "Le moteur de calcul s'est arrêté (mémoire insuffisante ?). Les images ouvertes sont perdues."); State.docs = []; select(null); }
  });
  af.on('menu', (a) => ({ open: () => openFiles(), save: saveDialog, close: closeCurrent, undo: () => $('#b-undo').click(), redo: () => $('#b-redo').click(),
    fit: () => Viewer.fit(), zoom100: () => Viewer.zoom100(), zoomIn: () => Viewer.zoomBy(1.5), zoomOut: () => Viewer.zoomBy(1 / 1.5),
    stf: () => { const c = $('#v-stf'); c.checked = !c.checked; c.onchange({ target: c }); }, help: () => switchTab('help'), update: () => switchTab('update') }[a] || (() => {}))());
  af.on('open-files', (f) => openFiles(f));
  // glisser-déposer
  const vue = $('#vue');
  document.addEventListener('dragover', (e) => { e.preventDefault(); vue.classList.add('drop'); });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) vue.classList.remove('drop'); });
  document.addEventListener('drop', (e) => { e.preventDefault(); vue.classList.remove('drop'); const ps = [...e.dataTransfer.files].map(f => af.pathOf(f)).filter(Boolean); if (ps.length) openFiles(ps); });
  const pend = await af.pending(); if (pend.length) openFiles(pend);
  setInterval(() => { $('#mem').textContent = `${State.docs.length} ${LANG === 'en' ? 'image(s)' : 'image(s)'}`; }, 2000);
  af.ready();
}
async function closeCurrent() {
  if (!State.cur) return;
  await E('close', { doc: curId() });
  State.docs = State.docs.filter(d => d.id !== curId());
  select(State.docs.length ? State.docs[State.docs.length - 1].id : null);
  Planet.refreshGifDocs();
}
init().catch(e => { document.body.innerHTML = `<pre style="color:#ff7b7b;padding:20px;white-space:pre-wrap">${esc(e.stack || e.message || e)}</pre>`; console.error(e); });
