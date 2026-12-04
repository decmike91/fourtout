'use strict';
/* Tri automatique d'une session : classe chaque fichier (lumière, offset, dark, dark de flat, flat)
   d'après l'en-tête (IMAGETYP, EXPTIME, FILTER, GAIN, CCD-TEMP, XBINNING, OBJECT) ou, à défaut,
   d'après le nom du fichier et de ses dossiers ; regroupe les lumières par objet · filtre · pose. */
const path = require('path');
const IO = require('./io');

function classify(p, h) {
  const t = String(h.IMAGETYP || h.FRAME || h.FRAMETYP || '').toLowerCase();
  const name = p.toLowerCase().replace(/\\/g, '/');
  const has = (re) => re.test(t) || re.test(name);
  if (/dark ?flat|flat ?dark|darkflat|flatdark/.test(t) || /dark[ _-]?flat|flat[ _-]?dark|darkflat|flatdark/.test(name)) return 'darkflat';
  if (/bias|offset|zero/.test(t)) return 'bias';
  if (/dark/.test(t)) return 'dark';
  if (/flat/.test(t)) return 'flat';
  if (/light|science|object/.test(t)) return 'light';
  if (has(/(^|[\/_\- .])(bias|offset|offsets|biases)([\/_\- .0-9]|$)/)) return 'bias';
  if (has(/(^|[\/_\- .])(dark|darks)([\/_\- .0-9]|$)/)) return 'dark';
  if (has(/(^|[\/_\- .])(flat|flats)([\/_\- .0-9]|$)/)) return 'flat';
  return 'light';
}
function infoOf(p) {
  const h = IO.readHeader(p);
  const num = (...k) => { for (const x of k) if (h[x] != null && h[x] !== '' && !isNaN(Number(h[x]))) return Number(h[x]); return null; };
  const str = (...k) => { for (const x of k) if (h[x] != null && String(h[x]).trim()) return String(h[x]).trim(); return ''; };
  let filter = str('FILTER', 'FILTNAME');
  if (!filter) { const m = /(?:^|[\/_\- .])(L|R|G|B|Ha|OIII|SII|Lum|Red|Green|Blue)(?=[\/_\- .0-9]|$)/i.exec(path.basename(p, path.extname(p))); if (m) filter = m[1]; }
  return { path: p, type: classify(p, h), exposure: num('EXPTIME', 'EXPOSURE'), filter, gain: num('GAIN', 'EGAIN'), temp: num('CCD-TEMP', 'CCD_TEMP', 'SET-TEMP'),
    binning: num('XBINNING') || 1, object: str('OBJECT'), date: str('DATE-OBS'), width: num('NAXIS1'), height: num('NAXIS2'), bayer: str('BAYERPAT') || null, header: h };
}

function plan(paths) {
  const infos = paths.map(infoOf);
  const by = t => infos.filter(i => i.type === t);
  const lights = by('light'), groups = new Map();
  for (const l of lights) {
    const k = [l.object || '—', l.filter || '—', l.exposure != null ? l.exposure + ' s' : '—', l.gain != null ? 'gain ' + l.gain : ''].filter(Boolean).join(' · ');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  const near = (a, b, tol) => a == null || b == null || Math.abs(a - b) <= tol;
  const result = [];
  for (const [key, ls] of groups) {
    const ref = ls[0];
    const darks = by('dark').filter(d => near(d.exposure, ref.exposure, Math.max(1, 0.1 * (ref.exposure || 0))) && near(d.gain, ref.gain, 0.5) && near(d.temp, ref.temp, 3) && d.binning === ref.binning);
    let flats = by('flat').filter(f => !ref.filter || !f.filter || f.filter.toLowerCase() === ref.filter.toLowerCase());
    if (ref.filter && flats.some(f => f.filter)) flats = flats.filter(f => f.filter && f.filter.toLowerCase() === ref.filter.toLowerCase());
    const flatExp = flats.length ? flats[0].exposure : null;
    const darkflats = by('darkflat').filter(d => near(d.exposure, flatExp, Math.max(0.5, 0.1 * (flatExp || 0))));
    const bias = by('bias').filter(b => near(b.gain, ref.gain, 0.5) && b.binning === ref.binning);
    result.push({ key, lights: ls.map(i => i.path), darks: darks.map(i => i.path), flats: flats.map(i => i.path), darkflats: darkflats.map(i => i.path), bias: bias.map(i => i.path),
      exposure: ref.exposure, filter: ref.filter, object: ref.object, bayer: ref.bayer });
  }
  return { groups: result, counts: Object.fromEntries(['light', 'dark', 'flat', 'darkflat', 'bias'].map(t => [t, by(t).length])), infos };
}

/* en-tête du résultat : nombre d'images, pose totale, dates, objet, filtre */
function stackHeader(lightPaths, extra = {}) {
  const infos = lightPaths.map(infoOf), exp = infos.map(i => i.exposure).filter(x => x != null);
  const dates = infos.map(i => i.date).filter(Boolean).sort();
  const h = { NCOMBINE: lightPaths.length };
  if (exp.length) { h.EXPTIME = exp.reduce((a, b) => a + b, 0); h.EXPOSURE = h.EXPTIME; }
  if (dates.length) { h['DATE-OBS'] = dates[0]; h['DATE-END'] = dates[dates.length - 1]; }
  const first = infos[0] || {};
  if (first.object) h.OBJECT = first.object;
  if (first.filter) h.FILTER = first.filter;
  for (const k of ['TELESCOP', 'INSTRUME', 'FOCALLEN', 'XPIXSZ', 'YPIXSZ', 'GAIN', 'CCD-TEMP', 'RA', 'DEC', 'OBJCTRA', 'OBJCTDEC', 'SITELAT', 'SITELONG']) if (first.header && first.header[k] != null) h[k] = first.header[k];
  return Object.assign(h, extra);
}

module.exports = { classify, infoOf, plan, stackHeader };
