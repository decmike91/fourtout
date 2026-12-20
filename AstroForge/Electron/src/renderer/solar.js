'use strict';
/* Onglet « Solaire » : disque, éphémérides et orientation ; traitements ; annotations (grille de Stonyhurst, régions NOAA,
   Wolf, Terre à l'échelle, barre d'échelle, légende) ; mesures ; export annoté ; timelapse MP4 ; mosaïque ; lots ; sessions. */
const SolarUI = (() => {
  const P = $('#p-solar');
  const o = {};
  let st = null, geo = null, meas = [], spots = null, regionsList = null;
  const en = () => LANG === 'en';
  const fx = (v, d = 2) => (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(d);
  const legend = () => Object.assign({ observer: '', place: '', equipment: '', seeing: '', wavelength: 'Hα 656,3 nm' }, CONFIG.solarLegend || {});

  function build() {
    P.innerHTML = '';
    const L = legend();
    // 1. disque, date, éphémérides
    o.date = el('input', { type: 'datetime-local', step: 1, style: 'width:100%', onchange: async () => { await setState({ date: o.date.value ? new Date(o.date.value + 'Z').toISOString() : null }); } });
    o.eph = el('div', { class: 'infos' });
    const disc = el('div', { class: 'carte' }, el('h3', {}, T('Disque et éphémérides')),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: detect }, T('Détecter le limbe')), el('button', { onclick: () => switchTab('planet') }, T('Empiler une vidéo…'))),
      field('Date et heure (UT)', o.date), o.eph);
    // 2. orientation
    o.angle = number(0, { min: -360, max: 360, step: 0.1 });
    o.angle.addEventListener('change', () => setState({ angle: Number(o.angle.value) }));
    o.mirror = check('Image en miroir (est et ouest inversés)', false, (v) => setState({ mirror: v }));
    o.camera = number(0, { min: -180, max: 180, step: 0.5 });
    const orient = el('details', { class: 'carte', open: true }, el('summary', {}, T('Orientation et recadrage')),
      el('p', {}, en() ? 'Angle of solar north in the image (counter-clockwise from the top). With celestial north up it equals P; the assistant finds it from the NOAA regions, even on a rotated or mirrored image.'
        : "Angle du nord solaire dans l'image (sens antihoraire depuis le haut). Nord céleste en haut : il vaut P ; l'assistant le trouve d'après les régions NOAA, même si l'image est tournée ou en miroir."),
      field('Nord solaire (°)', o.angle), o.mirror,
      el('div', { class: 'ligne petit' }, el('span', { class: 'doux' }, T('Rotation de la caméra (°)')), o.camera,
        el('button', { onclick: async () => { const r = await job(T('Nord céleste en haut'), () => E('solarCelestialNorth', { doc: curId(), camera: Number(o.camera.value) })); if (r) show(r); } }, T('Nord céleste en haut'))),
      el('div', { class: 'ligne petit' },
        el('button', { onclick: autoOrient }, T('Orientation automatique (NOAA)')),
        el('button', { onclick: () => op('orient') }, T('Redresser (nord solaire en haut)'))),
      el('div', { class: 'ligne petit' }, el('span', { class: 'doux' }, T('Rotation fine (°)')), o.fine = number(0, { min: -45, max: 45, step: 0.1 }), el('button', { onclick: () => op('fineRotate', { deg: Number(o.fine.value) }) }, T('Tourner'))),
      el('div', { class: 'ligne petit' }, el('span', { class: 'doux' }, T('Marge (%)')), o.margin = number(12, { min: 0, max: 100, step: 1 }), el('button', { onclick: () => op('crop', { margin: Number(o.margin.value) / 100 }) }, T('Recadrer sur le disque'))));
    // 3. traitements
    const go = (id) => () => { switchTab('finish'); Finish.choose(id); };
    o.compSel = el('select'); o.fusion = el('div', { class: 'liste' });
    const proc = el('details', { class: 'carte' }, el('summary', {}, T('Traitement solaire')),
      el('p', {}, en() ? 'Opens the filter in Finishing (live preview, masks, presets).' : "Ouvre le filtre dans l'onglet Finition (aperçu en direct, masques, préréglages)."),
      el('div', { class: 'ligne petit' },
        ...[['wavelets', 'Ondelettes'], ['deconvolution', 'Déconvolution'], ['gradient', 'Gradient'], ['limb_flatten', 'Aplatir le limbe'], ['tone', 'Tonalité'], ['clarity', 'Clarté'], ['texture', 'Texture'],
          ['solar_prominences', 'Protubérances'], ['solar_filaments', 'Filaments'], ['solar_black_disc', 'Disque noir'], ['solar_hdr', 'HDR solaire'], ['tone_map', 'Mappage de tons'], ['solar_palette', 'Palette'], ['invert', 'Négatif']]
          .map(([id, l]) => el('button', { onclick: go(id) }, T(l)))),
      el('h3', { style: 'margin-top:10px' }, T('Disque + protubérances')),
      el('p', {}, en() ? 'The current image gives the disc; choose the long exposure that shows the prominences.' : "L'image courante donne le disque ; choisissez la pose longue qui montre les protubérances."),
      el('div', { class: 'ligne petit' }, o.compSel, el('button', { onclick: composite }, T('Composer'))),
      el('h3', { style: 'margin-top:10px' }, T("HDR : fusion d'expositions")),
      o.fusion, el('div', { class: 'ligne petit' }, el('button', { onclick: fusion }, T('Fusionner les images cochées'))));
    // 4. annotations
    o.grid = check('Grille de Stonyhurst', true, refreshAnnot);
    o.step = dropdown([['10', '10°'], ['15', '15°'], ['30', '30°']], '15', refreshAnnot);
    o.style = dropdown([['complet', T('complète')], ['equateur', T('équateur et méridien central')]], 'complet', refreshAnnot);
    o.showReg = check('Régions NOAA', true, refreshAnnot);
    o.showSpots = check('Taches détectées', false, refreshAnnot);
    o.earth = check('Terre à l\'échelle', true, refreshAnnot);
    o.bar = check('Barre d\'échelle', true, refreshAnnot);
    o.legendOn = check('Légende', true, refreshAnnot);
    o.wolf = el('div', { class: 'doux' }, '');
    const lf = (k, label) => { const i = el('input', { value: L[k] || '', style: 'width:100%' }); i.addEventListener('change', async () => { const l2 = legend(); l2[k] = i.value; CONFIG = await af.setConfig({ solarLegend: l2 }); refreshAnnot(); }); return field(label, i); };
    const annot = el('details', { class: 'carte', open: true }, el('summary', {}, T('Annotations et données')),
      el('div', { class: 'ligne petit' }, o.grid, o.step, o.style),
      el('div', { class: 'ligne petit' }, o.showReg, el('button', { class: 'mini', onclick: noaa }, T('Régions NOAA…')), el('button', { class: 'mini', onclick: noaaFile }, T('Rapport SRS (fichier)…')), el('button', { class: 'mini', onclick: regionTable }, T('Tableau'))),
      el('div', { class: 'ligne petit' }, o.showSpots, el('button', { class: 'mini', onclick: detectSpots }, T('Détecter les taches'))),
      o.wolf,
      el('div', { class: 'ligne petit' }, o.earth, o.bar, o.legendOn),
      lf('observer', 'Observateur'), lf('place', 'Lieu'), lf('equipment', 'Instrument'), lf('wavelength', 'Longueur d\'onde'), lf('seeing', 'Conditions (seeing)'));
    // 5. mesures
    o.measOut = el('div', { class: 'infos' });
    const mes = el('details', { class: 'carte' }, el('summary', {}, T('Mesures')),
      el('div', { class: 'ligne petit' },
        el('button', { onclick: () => measure('distance') }, T('Distance')), el('button', { onclick: () => measure('area') }, T('Surface (ellipse)')),
        el('button', { onclick: () => measure('height') }, T('Hauteur au-dessus du limbe')), el('button', { onclick: () => measure('filament') }, T('Filament (longueur, largeur)')), el('button', { onclick: () => measure('point') }, T('Position')),
        el('button', { class: 'mini', onclick: () => { meas = []; o.measOut.innerHTML = ''; refreshAnnot(); } }, T('Effacer'))),
      o.measOut);
    // 6. export annoté
    o.fmt = dropdown([['png', 'PNG'], ['jpg', 'JPEG']], 'png');
    o.scale = dropdown([['1', '×1'], ['2', '×2'], ['3', '×3'], ['4', '×4']], '1');
    o.both = check('Aussi une version sans annotations', true);
    o.gray = check('Aussi une version en niveaux de gris', false);
    o.stfExp = check('Appliquer l\'étirement d\'affichage', false);
    const exp = el('details', { class: 'carte' }, el('summary', {}, T('Export annoté')),
      el('div', { class: 'ligne petit' }, el('span', { class: 'doux' }, T('Format')), o.fmt, el('span', { class: 'doux' }, T('Agrandissement')), o.scale),
      o.both, o.gray, o.stfExp,
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: exportAnnotated }, T('Exporter…'))));
    // 7. timelapse
    o.tlFiles = fileList('Images'); o.tlDocs = el('div', { class: 'liste' });
    o.tlCenter = check('Centrer le Soleil (limbe, sinon corrélation)', true);
    o.tlStamp = check('Date et heure sur chaque image', true);
    const tl = el('details', { class: 'carte' }, el('summary', {}, T('Timelapse (MP4)')),
      o.tlDocs, o.tlFiles, o.tlCenter, o.tlStamp,
      field('Images par seconde', o.tlFps = number(10, { min: 1, max: 60, step: 1 })),
      field('Taille max (px)', o.tlMax = number(1280, { min: 240, max: 3840, step: 16 })),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: () => timelapse() }, T('Créer le timelapse…'))));
    // 8. mosaïque
    o.mosFiles = fileList('Panneaux'); o.mosDocs = el('div', { class: 'liste' });
    const mos = el('details', { class: 'carte' }, el('summary', {}, T('Mosaïque solaire')),
      el('p', {}, en() ? 'Panels are registered on the chromosphere (correlation), levels are matched and seams blended.' : 'Les panneaux sont recalés sur la chromosphère (corrélation), les niveaux égalisés et les raccords fondus.'),
      o.mosDocs, o.mosFiles, field('Fondu (px)', o.mosFeather = number(48, { min: 0, max: 400, step: 8 })),
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: mosaic }, T('Assembler'))));
    // 9. lots
    o.batchFiles = fileList('Vidéos ou images'); o.recipeSel = el('select');
    o.bFmt = dropdown([['png16', 'PNG 16 bits'], ['tiff16', 'TIFF 16 bits'], ['tiff32', 'TIFF 32 bits flottants'], ['jpeg', 'JPEG'], ['fits', 'FITS']], 'png16');
    o.bResume = check('Reprendre (ignorer ce qui est déjà fait)', true); o.bRaw = check('Garder aussi l\'empilement brut', false); o.bCenter = check('Recentrer et recadrer sur le disque', true);
    const batch = el('details', { class: 'carte' }, el('summary', {}, T('Traitement par lots')),
      el('p', {}, en() ? 'Every video is stacked with the Planetary tab settings, then processed with the chosen recipe (sequence of steps recorded on an image).' : "Chaque vidéo est empilée avec les réglages de l'onglet Planétaire, puis traitée avec la recette choisie (suite d'étapes enregistrée sur une image)."),
      o.batchFiles,
      el('div', { class: 'ligne petit' }, el('span', { class: 'doux' }, T('Recette')), o.recipeSel,
        el('button', { class: 'mini', onclick: saveRecipe }, T('Enregistrer la recette de l\'image')), el('button', { class: 'mini', onclick: applyRecipe }, T('Appliquer à l\'image'))),
      field('Format', o.bFmt), field('Taille fixe (px, 0 = auto)', o.bSize = number(0, { min: 0, max: 8000, step: 16 })), o.bCenter, o.bResume, o.bRaw,
      el('div', { class: 'ligne' }, el('button', { class: 'principal', onclick: runBatch }, T('Lancer le lot…'))));
    // 10. session
    const sess = el('details', { class: 'carte' }, el('summary', {}, T('Session')),
      el('p', {}, en() ? 'Saves the stack at full precision with all processing steps, orientation and annotations, to resume later without the video.' : "Enregistre l'empilement en pleine précision avec toutes les étapes, l'orientation et les annotations, pour reprendre plus tard sans la vidéo."),
      el('div', { class: 'ligne' }, el('button', { onclick: saveSession }, T('Enregistrer la session…')), el('button', { onclick: openSession }, T('Ouvrir une session…'))));
    P.append(disc, orient, proc, annot, mes, exp, tl, mos, batch, sess);
    fillDocLists(); fillRecipes();
  }

  /* ---------- état ---------- */
  async function load() { if (!State.cur) { st = null; show(null); return; } try { st = await E('solarState', { doc: curId() }); show(st); } catch (e) { st = null; } }
  function show(s) {
    st = s || st;
    if (!o.eph) return;
    o.eph.innerHTML = '';
    if (!st) { o.eph.append(el('div', {}, el('span', {}, en() ? 'No image' : 'Aucune image'), el('span', {}, ''))); return; }
    if (document.activeElement !== o.date) o.date.value = st.date ? st.date.slice(0, 19) : '';
    if (document.activeElement !== o.angle) o.angle.value = fx(st.angle, 1);
    o.mirror.input.checked = !!st.mirror;
    const row = (k, v) => o.eph.append(el('div', {}, el('span', {}, k), el('span', {}, v)));
    if (st.disc) row(T('Limbe'), `${fx(st.disc.cx, 1)}, ${fx(st.disc.cy, 1)} — r ${fx(st.disc.r, 1)} px`);
    if (st.disc) row('km / px', fx(695700 / st.disc.r, 1));
    if (st.moon) row(T('Limbe lunaire'), `${fx(st.moon.cx, 1)}, ${fx(st.moon.cy, 1)} — r ${fx(st.moon.r, 1)} px`);
    if (st.eclipse) row(T('Éclipse'), `${en() ? { totale: 'total', annulaire: 'annular', partielle: 'partial' }[st.eclipse.kind] : st.eclipse.kind} — ${en() ? 'magnitude' : 'magnitude'} ${fx(st.eclipse.magnitude, 3)}, ${en() ? 'obscuration' : 'obscuration'} ${fx(st.eclipse.obscuration * 100, 1)} %`);
    if (st.ephem) { row('P', fx(st.ephem.P) + '°'); row('B0', fx(st.ephem.B0) + '°'); row('L0', fx(st.ephem.L0) + '°'); row(T('Rotation de Carrington'), String(st.ephem.carrington)); row(T('Demi-diamètre'), fx(st.ephem.sd / 60, 2) + '′'); }
    else row(T('Éphémérides'), en() ? 'enter the UT date and time' : 'indiquez la date et l\'heure UT');
    if (st.regions) row(T('Régions NOAA'), `${st.regions} (${en() ? 'report' : 'rapport'} ${st.srsIssued ? st.srsIssued.slice(0, 10) : '?'})`);
  }
  async function setState(patch) { if (!needDoc()) return; show(await E('solarSet', Object.assign({ doc: curId() }, patch))); refreshAnnot(); }
  async function detect() { if (!needDoc()) return; const r = await job(T('Détecter le limbe'), () => E('solarDetect', { doc: curId() })); if (r) { show(r); refreshAnnot(); } }
  async function op(name, params = {}) { if (!needDoc()) return; const info = await job(T('Solaire'), () => E('solarOp', { doc: curId(), op: name, params })); if (info) { changed(info); await load(); refreshAnnot(); } }
  async function autoOrient() {
    if (!needDoc()) return;
    if (!st || !st.regions) { await noaa(); if (!st || !st.regions) return; }
    const r = await job(T('Orientation automatique (NOAA)'), () => E('solarAutoOrient', { doc: curId() }));
    if (!r) return; show(r.state); refreshAnnot();
    toast(`${en() ? 'Solar north' : 'Nord solaire'} ${r.angle}°${r.mirror ? (en() ? ', mirrored' : ', miroir') : ''} — ${r.matched}/${r.regions} ${en() ? 'regions' : 'régions'}`, true);
  }
  async function noaa() {
    if (!needDoc()) return;
    const r = await job(T('Régions NOAA…'), () => E('solarNoaa', { doc: curId() }));
    if (r) { regionsList = r.regions; await load(); refreshAnnot(); }
  }
  async function noaaFile() {
    if (!needDoc()) return;
    const f = await af.open({ kind: 'srs' }); if (!f) return;
    const text = await af.readText(f[0]);
    const r = await job(T('Régions NOAA…'), () => E('solarNoaa', { doc: curId(), text }));
    if (r) { regionsList = r.regions; await load(); refreshAnnot(); }
  }
  function regionTable() {
    if (!geo || !geo.regions) { toast(en() ? 'Download the NOAA regions first.' : "Téléchargez d'abord les régions NOAA."); return; }
    const rows = geo.regions.map(r => ({ number: r.number, loc: r.loc, carr: r.carr, area: r.area, z: r.z, ll: r.ll, nn: r.nn, mag: r.mag, lat: r.lat, lon: r.lonNow }));
    const csv = 'region,location_srs,lat,lon_now,carrington,area_msh,mcintosh,ll,spots,mag\n' + rows.map(r => [r.number, r.loc, r.lat, r.lon.toFixed(1), r.carr, r.area, r.z, r.ll, r.nn, r.mag].join(',')).join('\n');
    modal(T('Régions NOAA'), el('div', {}, table([{ key: 'number', label: 'NOAA' }, { key: 'loc', label: 'SRS' }, { key: 'lat', label: 'Lat.' }, { key: 'lon', label: 'Long.', d: 1 }, { key: 'area', label: 'MSH' }, { key: 'z', label: 'McIntosh' }, { key: 'nn', label: T('Taches') }, { key: 'mag', label: 'Mag.' }], rows),
      el('p', {}, `Wolf R = ${geo.wolf}`)),
      [{ label: 'CSV…', click: () => { saveText('regions_noaa.csv', csv); return false; } }, { label: 'JSON…', click: () => { saveText('regions_noaa.json', JSON.stringify({ date: geo.date, wolf: geo.wolf, regions: rows }, null, 2)); return false; } }]);
  }
  async function saveText(name, text) { const p = await af.saveAs({ name, filters: [{ name: name.split('.').pop().toUpperCase(), extensions: [name.split('.').pop()] }] }); if (p) await af.writeText(p, text); }
  async function detectSpots() {
    if (!needDoc()) return;
    spots = await job(T('Détecter les taches'), () => E('solarSpots', { doc: curId() }));
    if (spots) { o.showSpots.input.checked = true; refreshAnnot(); }
  }

  /* ---------- annotations ---------- */
  let annotTok = 0;
  async function refreshAnnot() {
    const tok = ++annotTok;
    if (!State.cur || !isActive()) { if (Viewer.S.vectors && Viewer.S.vectors.solar) { Viewer.S.vectors = null; Viewer.overlay(); } return; }
    try { geo = await E('solarGeometry', { doc: curId(), grid: o.grid.input.checked ? { step: Number(o.step.value), style: o.style.value } : null, regions: true }); }
    catch (e) { geo = null; if (Viewer.S.vectors && Viewer.S.vectors.solar) { Viewer.S.vectors = null; Viewer.overlay(); } return; }
    if (tok !== annotTok) return;
    o.wolf.textContent = geo.regions ? `${en() ? 'Wolf number (NOAA regions)' : 'Nombre de Wolf (régions NOAA)'} : R = ${geo.wolf} (${geo.regions.length} ${en() ? 'regions' : 'régions'})` : (spots ? `${en() ? 'Detected' : 'Détecté'} : R = ${spots.wolf} (${spots.groups.length} ${en() ? 'groups' : 'groupes'}, ${spots.spots.length} ${en() ? 'spots' : 'taches'})` : '');
    Viewer.S.vectors = vectors(geo, 1); Viewer.S.vectors.solar = true; Viewer.S.showAnnot = true; Viewer.overlay();
  }
  /* éléments à dessiner ; s = taille relative des traits et textes (export agrandi) */
  function vectors(g, s, { annotated = true } = {}) {
    const V = { lines: [], circles: [], texts: [], ellipses: [], rects: [] };
    if (!g || !g.disc || !annotated) return V;
    const d = g.disc, R = d.r;
    if (g.grid) {
      for (const l of g.grid.lines) V.lines.push({ pts: l.pts, color: l.kind === 'equateur' || l.kind === 'meridien' ? 'rgba(255,214,102,0.9)' : 'rgba(127,209,255,0.55)', width: (l.kind === 'equateur' || l.kind === 'meridien' ? 1.4 : 0.9) * s });
      for (const p of g.grid.poles) V.texts.push({ x: p.x, y: p.y, text: p.label, color: '#ffd166', size: 13 * s, bold: true, align: 'center', baseline: 'middle' });
    }
    V.circles.push({ x: d.cx, y: d.cy, r: R, color: 'rgba(255,191,115,0.35)', width: 0.8 * s });
    if (g.moon) {
      V.circles.push({ x: g.moon.cx, y: g.moon.cy, r: g.moon.r, color: 'rgba(170,200,255,0.85)', width: 1.2 * s, dash: [6, 4] });
      if (g.eclipse) V.texts.push({ x: g.moon.cx, y: g.moon.cy, text: `${en() ? 'Moon' : 'Lune'} — ${en() ? 'mag.' : 'magnitude'} ${fx(g.eclipse.magnitude, 3)}, ${fx(g.eclipse.obscuration * 100, 1)} %`, color: '#cfe0ff', size: 12 * s, align: 'center', baseline: 'middle' });
    }
    if (o.showReg.input.checked && g.regions) for (const r of g.regions) {
      const box = Math.max(10, R * 0.06);
      V.rects.push({ x: r.x, y: r.y, w: box * 2, h: box * 2, color: '#ffd166', width: 1.2 * s });
      V.texts.push({ x: r.x, y: r.y - box, text: `${r.number}`, color: '#ffd166', size: 12 * s, bold: true, align: 'center', dy: -3 * s });
      V.texts.push({ x: r.x, y: r.y + box, text: `${r.z} ${r.mag ? r.mag.replace(/-/g, '').replace(/Beta/g, 'β').replace(/Gamma/g, 'γ').replace(/Delta/g, 'δ').replace(/Alpha/g, 'α') : ''}`, color: '#ffe8b0', size: 10 * s, align: 'center', baseline: 'top', dy: 2 * s });
    }
    if (o.showSpots.input.checked && spots) for (const sp of spots.spots) V.circles.push({ x: sp.x, y: sp.y, r: Math.max(2, Math.sqrt(sp.area / Math.PI) + 2), color: '#ff7b7b', width: 1 * s });
    if (o.earth.input.checked) {
      const ex = d.cx + R * 1.08, ey = d.cy + R * 0.9;
      V.circles.push({ x: ex, y: ey, r: g.earthPx, fill: '#4f8fe0', color: '#cfe3ff', width: 0.6 * s });
      V.texts.push({ x: ex, y: ey + g.earthPx, text: en() ? 'Earth' : 'Terre', color: '#cfe3ff', size: 10 * s, align: 'center', baseline: 'top', dy: 3 * s });
    }
    if (o.bar.input.checked) {
      const nice = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000], target = R * 0.4 * g.kmPerPx;
      const km = nice.reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a), len = km / g.kmPerPx;
      const x0 = d.cx - R * 1.05, y0 = d.cy + R * 1.06;
      V.lines.push({ pts: [[x0, y0], [x0 + len, y0]], color: '#ffffff', width: 2 * s });
      V.lines.push({ pts: [[x0, y0 - 4 * s], [x0, y0 + 4 * s]], color: '#ffffff', width: 1.5 * s }); V.lines.push({ pts: [[x0 + len, y0 - 4 * s], [x0 + len, y0 + 4 * s]], color: '#ffffff', width: 1.5 * s });
      V.texts.push({ x: x0 + len / 2, y: y0, text: `${km.toLocaleString('fr-FR')} km`, color: '#ffffff', size: 11 * s, align: 'center', dy: -6 * s });
    }
    for (const m of meas) {
      if (m.kind === 'filament') { const f = m.res; V.ellipses.push({ x: f.center[0], y: f.center[1], a: f.halfLengthPx, b: Math.max(2, f.halfWidthPx), rot: f.angle * Math.PI / 180, color: '#9effa8', width: 1.3 * s, dash: [5, 3] }); V.lines.push({ pts: m.pts.slice(0, 2), color: '#9effa8', width: 1 * s }); }
      else if (m.kind === 'area') V.ellipses.push({ x: m.pts[0][0], y: m.pts[0][1], a: Math.abs(m.pts[1][0] - m.pts[0][0]), b: Math.abs(m.pts[1][1] - m.pts[0][1]), color: '#9effa8', width: 1.3 * s, dash: [5, 3] });
      else if (m.pts.length > 1) V.lines.push({ pts: m.pts, color: '#9effa8', width: 1.5 * s });
      V.circles.push(...m.pts.map(p => ({ x: p[0], y: p[1], px: 3, fill: '#9effa8' })));
      V.texts.push({ x: m.pts[m.pts.length - 1][0], y: m.pts[m.pts.length - 1][1], text: m.label, color: '#9effa8', size: 11 * s, dx: 6 * s, dy: -6 * s });
    }
    return V;
  }
  function legendLines(g) {
    const L = legend(), t = g && g.date ? new Date(g.date) : null, lines = [];
    if (t) lines.push(`${t.toISOString().slice(0, 10)}  ${t.toISOString().slice(11, 19)} UT`);
    if (L.wavelength) lines.push(L.wavelength);
    if (L.observer) lines.push((en() ? 'Observer: ' : 'Observateur : ') + L.observer);
    if (L.place) lines.push((en() ? 'Place: ' : 'Lieu : ') + L.place);
    if (L.equipment) lines.push(L.equipment);
    if (L.seeing) lines.push((en() ? 'Seeing: ' : 'Conditions : ') + L.seeing);
    if (g && g.ephem) lines.push(`P ${fx(g.ephem.P, 1)}°  B0 ${fx(g.ephem.B0, 1)}°  L0 ${fx(g.ephem.L0, 1)}°  CR ${g.ephem.carrington}`);
    if (g && g.regions) lines.push(`Wolf R = ${g.wolf}`);
    lines.push(en() ? 'Processed with AstroForge' : 'Traité avec AstroForge');
    return lines;
  }

  /* ---------- mesures ---------- */
  const pick = (text) => new Promise((resolve) => Viewer.setMode('pick', (x, y) => resolve([x, y]), text));
  async function measure(kind) {
    if (!needDoc()) return;
    const n = kind === 'filament' ? 3 : kind === 'distance' || kind === 'area' ? 2 : 1, pts = [];
    if (kind === 'filament') { pts.push(await pick(T('Cliquez sur une extrémité du filament'))); pts.push(await pick(T('Cliquez sur l\'autre extrémité'))); pts.push(await pick(T('Cliquez sur un bord du filament (largeur)'))); }
    else for (let i = 0; i < n; i++) pts.push(await pick(kind === 'area' ? (i ? T('Cliquez sur le bord de l\'ellipse') : T('Cliquez sur le centre de la zone')) : (i ? T('Cliquez sur le second point') : T('Cliquez sur le point à mesurer'))));
    const r = await job(T('Mesures'), () => E('solarMeasure', { doc: curId(), kind, pts }), { quiet: true });
    if (!r) return;
    let label = '', detail = '';
    if (kind === 'distance') { label = `${Math.round(r.planeKm).toLocaleString('fr-FR')} km`; detail = `${label} (${fx(r.earths, 1)} ${en() ? 'Earths' : 'Terres'})` + (r.deg != null ? ` — ${en() ? 'on the sphere' : 'sur la sphère'} ${fx(r.deg, 2)}° = ${Math.round(r.surfaceKm).toLocaleString('fr-FR')} km` : ''); }
    else if (kind === 'area') { label = `${Math.round(r.msh)} MSH`; detail = `${label} — ${(r.km2 / 1e6).toFixed(0)} ${en() ? 'million km²' : 'millions de km²'} (${en() ? 'foreshortening corrected' : 'escorzo corrigé'}, μ ${fx(r.mu, 2)})`; }
    else if (kind === 'filament') {
      const km = (v) => `${Math.round(v).toLocaleString('fr-FR')} km`, len = r.lengthKm != null ? r.lengthKm : r.planeKm;
      label = km(len);
      detail = (r.lengthKm != null ? `${en() ? 'Length on the sphere' : 'Longueur sur la sphère'} ${label} (${fx(r.deg, 2)}°, ${fx(r.earthsSurface, 1)} ${en() ? 'Earths' : 'Terres'}) — ${en() ? 'apparent' : 'apparente'} ${km(r.planeKm)}` : `${en() ? 'Apparent length (beyond the limb)' : 'Longueur apparente (au-delà du limbe)'} ${label}`)
        + (r.widthKm || r.widthPlaneKm ? ` — ${en() ? 'width' : 'largeur'} ${km(r.widthKm || r.widthPlaneKm)}${r.aspect ? `, ${en() ? 'elongation' : 'allongement'} ${fx(r.aspect, 1)}` : ''}` : '');
    }
    else if (kind === 'height') { label = `${Math.round(r.km).toLocaleString('fr-FR')} km`; detail = `${en() ? 'Height above the limb' : 'Hauteur au-dessus du limbe'} : ${label} (${fx(r.earths, 1)} ${en() ? 'Earths' : 'Terres'})`; }
    else { label = r ? `${r.lat >= 0 ? 'N' : 'S'}${Math.abs(r.lat).toFixed(1)} ${r.lon >= 0 ? 'W' : 'E'}${Math.abs(r.lon).toFixed(1)}` : (en() ? 'off disc' : 'hors du disque'); detail = r ? `${en() ? 'Heliographic position' : 'Position héliographique'} : ${label} (μ ${fx(r.mu, 2)})` : label; }
    meas.push({ kind, pts, label, res: r });
    o.measOut.append(el('div', {}, el('span', {}, T({ filament: 'Filament (longueur, largeur)', distance: 'Distance', area: 'Surface (ellipse)', height: 'Hauteur au-dessus du limbe', point: 'Position' }[kind])), el('span', {}, detail)));
    logLine(detail); refreshAnnot();
  }

  /* ---------- export annoté ---------- */
  async function renderComposite({ scale = 1, annotated = true, gray = false }) {
    const d = State.cur, r = await E('preview', { doc: d.id, maxW: d.w, maxH: d.h, mode: o.stfExp.input.checked ? 'auto' : 'linéaire' });
    const base = document.createElement('canvas'); base.width = r.w; base.height = r.h;
    base.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.rgba.buffer || r.rgba, r.rgba.byteOffset || 0, r.w * r.h * 4), r.w, r.h), 0, 0);
    const c = document.createElement('canvas'); c.width = r.w * scale; c.height = r.h * scale;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(base, 0, 0, c.width, c.height);
    if (gray) { const id = g.getImageData(0, 0, c.width, c.height), a = id.data; for (let i = 0; i < a.length; i += 4) { const v = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]; a[i] = a[i + 1] = a[i + 2] = v; } g.putImageData(id, 0, 0); }
    if (annotated && geo) {
      const s = Math.max(1, Math.min(c.width, c.height) / 900);
      drawVectors(g, vectors(geo, 1), (x, y) => [x * scale, y * scale], scale, s);
      if (o.legendOn.input.checked) {
        const lines = legendLines(geo), size = 13 * s;
        drawVectors(g, { texts: [{ x: 12, y: 12 + size, text: lines.join('\n'), size: 13, screen: true, color: '#f3f5fa' }] }, (x, y) => [x, y], 1, s);
      }
    }
    return c;
  }
  async function exportAnnotated(forced) {
    if (!needDoc()) return;
    if (!geo) await refreshAnnot();
    const t = geo && geo.date ? new Date(geo.date) : null;
    const stem = t ? `${t.toISOString().slice(0, 10).replace(/-/g, '')}_${t.toISOString().slice(11, 16).replace(':', '')}` : State.cur.name.replace(/\.[^.]+$/, '');
    const ext = o.fmt.value, mime = ext === 'png' ? 'image/png' : 'image/jpeg';
    const first = typeof forced === 'string' ? forced : await af.saveAs({ name: `${stem}_a.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!first) return;
    const dir = first.replace(/[^\\/]*$/, ''), sc = Number(o.scale.value);
    const variants = [[first, true, false]];
    if (o.both.input.checked) variants.push([dir + `${stem}.${ext}`, false, false]);
    if (o.gray.input.checked) { variants.push([dir + `${stem}_gris_a.${ext}`, true, true]); if (o.both.input.checked) variants.push([dir + `${stem}_gris.${ext}`, false, true]); }
    await job(T('Export annoté'), async () => {
      for (const [p, ann, gray] of variants) {
        const c = await renderComposite({ scale: sc, annotated: ann, gray });
        const blob = await new Promise(res => c.toBlob(res, mime, 0.95));
        await af.writeBytes(p, new Uint8Array(await blob.arrayBuffer()));
        logLine(`${en() ? 'Exported' : 'Exporté'} : ${base(p)}`);
      }
    });
    toast(base(first), true);
  }

  /* ---------- timelapse MP4 (encodeur vidéo du navigateur) ---------- */
  async function timelapse(forced, forcedIds) {
    const ids = forcedIds || $$('input', o.tlDocs).filter(i => i.checked).map(i => Number(i.value)), files = forcedIds ? [] : o.tlFiles.files.slice();
    if (ids.length + files.length < 2) { toast(en() ? 'At least 2 images.' : 'Il faut au moins 2 images.'); return; }
    if (typeof VideoEncoder === 'undefined' || typeof Mp4Muxer === 'undefined') { toast(en() ? 'Video encoder unavailable.' : 'Encodeur vidéo indisponible.'); return; }
    const out = typeof forced === 'string' ? forced : await af.saveAs({ name: 'timelapse_soleil.mp4', filters: [{ name: 'MP4', extensions: ['mp4'] }] });
    if (!out) return;
    const fps = Number(o.tlFps.value);
    await job(T('Timelapse (MP4)'), async () => {
      const info = await E('timelapseStart', { docs: ids, paths: files, center: o.tlCenter.input.checked, maxSize: Number(o.tlMax.value), stretch: 'auto' });
      const w = info.w, h = info.h;
      const codecs = ['avc1.640033', 'avc1.4d0033', 'avc1.42003e'];
      let codec = null; for (const c of codecs) { try { if ((await VideoEncoder.isConfigSupported({ codec: c, width: w, height: h, bitrate: 8e6, framerate: fps })).supported) { codec = c; break; } } catch (e) { /* suivant */ } }
      if (!codec) throw new Error(en() ? 'H.264 encoding not supported here' : 'encodage H.264 non pris en charge ici');
      const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: w, height: h }, fastStart: 'in-memory' });
      let err = null;
      const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { err = e; } });
      enc.configure({ codec, width: w, height: h, bitrate: Math.min(20e6, w * h * fps * 0.15), framerate: fps });
      const cv = new OffscreenCanvas(w, h), g = cv.getContext('2d');
      for (let i = 0; i < info.count; i++) {
        if (err) throw err;
        const f = await E('timelapseFrame', { index: i });
        g.putImageData(new ImageData(new Uint8ClampedArray(f.rgba.buffer || f.rgba, f.rgba.byteOffset || 0, f.w * f.h * 4), f.w, f.h), 0, 0);
        if (o.tlStamp.input.checked && f.time) { const sz = Math.max(12, Math.round(h / 32)); g.font = `600 ${sz}px "Segoe UI", sans-serif`; g.lineWidth = sz / 5; g.strokeStyle = 'rgba(0,0,0,.8)'; g.fillStyle = '#fff'; const txt = `${f.time.slice(0, 10)} ${f.time.slice(11, 19)} UT`; g.strokeText(txt, sz * 0.6, h - sz * 0.7); g.fillText(txt, sz * 0.6, h - sz * 0.7); }
        const vf = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
        enc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); vf.close();
        while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
        setProgress(i + 1, info.count, 'Timelapse');
      }
      await enc.flush(); enc.close(); muxer.finalize();
      await af.writeBytes(out, new Uint8Array(muxer.target.buffer));
      logLine(`Timelapse : ${info.count} ${en() ? 'frames' : 'images'} ${w}×${h}, ${fps} i/s → ${base(out)}`);
    });
  }

  /* ---------- mosaïque, fusion, composition ---------- */
  async function mosaic() {
    const ids = $$('input', o.mosDocs).filter(i => i.checked).map(i => Number(i.value));
    if (ids.length + o.mosFiles.files.length < 2) { toast(en() ? 'At least 2 panels.' : 'Au moins 2 panneaux.'); return; }
    added(await job(T('Mosaïque solaire'), () => E('solarMosaic', { docs: ids, paths: o.mosFiles.files, feather: Number(o.mosFeather.value) })));
  }
  async function fusion() {
    const ids = $$('input', o.fusion).filter(i => i.checked).map(i => Number(i.value));
    if (ids.length < 2) { toast(en() ? 'Tick at least 2 open images (same size).' : 'Cochez au moins 2 images ouvertes (de même taille).'); return; }
    added(await job(T("HDR : fusion d'expositions"), () => E('solarFusion', { docs: ids })));
  }
  async function composite() {
    if (!needDoc()) return;
    const p = Number(o.compSel.value); if (!p || p === curId()) { toast(en() ? 'Choose the prominence image.' : "Choisissez l'image des protubérances."); return; }
    added(await job(T('Disque + protubérances'), () => E('solarComposite', { doc: curId(), promDoc: p })));
  }

  /* ---------- recettes et lots ---------- */
  function fillRecipes() {
    if (!o.recipeSel) return;
    const names = Object.keys(CONFIG.recipes || {});
    o.recipeSel.innerHTML = ''; o.recipeSel.append(el('option', { value: '' }, en() ? '(none: stack only)' : '(aucune : empilement seul)'));
    for (const n of names) o.recipeSel.append(el('option', { value: n }, `${n} (${CONFIG.recipes[n].length})`));
  }
  async function saveRecipe() {
    if (!needDoc()) return;
    const ops = await E('recipe', { doc: curId() });
    if (!ops.length) { toast(en() ? 'No replayable step on this image.' : 'Aucune étape rejouable sur cette image.'); return; }
    const n = await askText(T('Nom de la recette'), State.cur.name.replace(/\.[^.]+$/, '')); if (!n) return;
    CONFIG = await af.setConfig({ recipes: Object.assign({}, CONFIG.recipes || {}, { [n]: ops }) });
    fillRecipes(); o.recipeSel.value = n;
    logLine(`${en() ? 'Recipe saved' : 'Recette enregistrée'} : ${n} — ${ops.map(x => x.kind === 'filter' ? (FILTERS.filters.find(f => f.id === x.id) || {}).label : x.op).join(' → ')}`);
  }
  async function applyRecipe() {
    if (!needDoc()) return;
    const ops = (CONFIG.recipes || {})[o.recipeSel.value]; if (!ops) { toast(en() ? 'Choose a recipe.' : 'Choisissez une recette.'); return; }
    changed(await job(T('Recette'), () => E('applyRecipe', { doc: curId(), ops })));
  }
  async function runBatch() {
    const paths = o.batchFiles.files.slice();
    if (!paths.length) { toast(en() ? 'Add videos or images.' : 'Ajoutez des vidéos ou des images.'); return; }
    let outDir;
    if (af.platform === 'android') outDir = '/export/lot';
    else { const d = await af.open({ folder: true, title: T('Dossier de sortie') }); if (!d) return; outDir = d[0]; }
    const stack = Planet.getOpts(); delete stack.exclude; delete stack.useQuality;
    const ops = (CONFIG.recipes || {})[o.recipeSel.value] || [];
    const r = await job(T('Traitement par lots'), () => E('batch', { paths, stack, ops, outDir, format: o.bFmt.value, resume: o.bResume.input.checked, raw: o.bRaw.input.checked, center: o.bCenter.input.checked, cropSize: Number(o.bSize.value) || 0 }), { cancel: true });
    if (!r) return;
    if (af.platform === 'android' && af.afterSave) for (const p of r.done) await af.afterSave(p);
    modal(T('Traitement par lots'), el('div', {}, el('p', {}, `${r.done.length} ${en() ? 'done' : 'traités'}, ${r.skipped.length} ${en() ? 'skipped (already done)' : 'ignorés (déjà faits)'}, ${r.failed.length} ${en() ? 'failed' : 'en échec'}`),
      ...r.failed.map(f => el('div', { class: 'err' }, `${base(f.path)} : ${f.error}`))));
  }

  /* ---------- sessions ---------- */
  async function saveSession() {
    if (!needDoc()) return;
    const t = st && st.date ? st.date.slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{4})$/, '$1_$2') : State.cur.name.replace(/\.[^.]+$/, '');
    const p = await af.saveAs({ name: `${t}.afsession`, filters: [{ name: 'Session AstroForge', extensions: ['afsession'] }] }); if (!p) return;
    const ui = { grid: o.grid.input.checked, step: o.step.value, style: o.style.value, showReg: o.showReg.input.checked, earth: o.earth.input.checked, bar: o.bar.input.checked, legend: o.legendOn.input.checked, meas };
    const r = await job(T('Enregistrer la session…'), () => E('saveSession', { doc: curId(), path: p, ui }));
    if (r && af.afterSave) await af.afterSave(p);
  }
  async function openSession() {
    const f = await af.open({ kind: 'session' }); if (!f) return;
    const r = await job(T('Ouvrir une session…'), () => E('openSession', { path: f[0] }), { cancel: true });
    if (!r) return;
    added(r.doc);
    const u = r.ui || {};
    if (u.grid != null) o.grid.input.checked = u.grid; if (u.step) o.step.value = u.step; if (u.style) o.style.value = u.style;
    if (u.showReg != null) o.showReg.input.checked = u.showReg; if (u.earth != null) o.earth.input.checked = u.earth; if (u.bar != null) o.bar.input.checked = u.bar; if (u.legend != null) o.legendOn.input.checked = u.legend;
    meas = u.meas || [];
    switchTab('solar');
  }

  /* listes d'images ouvertes (timelapse, mosaïque, fusion, composition) */
  function fillDocLists() {
    for (const box of [o.tlDocs, o.mosDocs, o.fusion]) {
      if (!box) continue;
      const was = new Set($$('input', box).filter(i => i.checked).map(i => i.value)); box.innerHTML = '';
      for (const d of State.docs) { const c = check(d.name, was.has(String(d.id))); c.input.value = d.id; box.append(el('div', {}, c)); }
    }
    if (o.compSel) { const v = o.compSel.value; o.compSel.innerHTML = ''; o.compSel.append(el('option', { value: '' }, '—')); for (const d of State.docs) o.compSel.append(el('option', { value: d.id }, d.name)); o.compSel.value = v; }
  }
  const isActive = () => $('#p-solar').classList.contains('actif');
  async function activate() { await load(); refreshAnnot(); }
  function deactivate() { if (Viewer.S.vectors && Viewer.S.vectors.solar) { Viewer.S.vectors = null; Viewer.overlay(); } }
  function onDoc() { fillDocLists(); if (isActive()) { spots = null; meas = []; if (o.measOut) o.measOut.innerHTML = ''; activate(); } }
  return { build, activate, deactivate, onDoc, fillDocLists, legendLines, vectors, exportAnnotated, timelapse, state: () => st, geometry: () => geo };
})();
