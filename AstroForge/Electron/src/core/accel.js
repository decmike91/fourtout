'use strict';
/* Accélération par la carte graphique : client du service WebGPU (port direct avec la fenêtre GPU) et versions
   accélérées des filtres les plus lourds. Mêmes formules que sur processeur ; en cas d'indisponibilité ou d'erreur,
   le calcul repasse automatiquement sur le processeur. */
const Img = require('./image');
const F = require('./filters');
const C = require('./color');
const Fin = require('./finishing');

const GPU_FILTERS = new Set(['unsharp', 'wavelets', 'deconvolution', 'denoise_median', 'denoise_bilateral']);

class GpuClient {
  constructor() { this.port = null; this.status = { ok: false, reason: 'non initialisé' }; this.pending = new Map(); this.next = 1; this.enabled = true; this.failures = 0; this.onStatus = null; }
  attach(port) {
    this.port = port;
    port.on('message', (e) => {
      const m = e.data;
      if (m && m.type === 'status') { this.status = m.status; this.onStatus && this.onStatus(m.status); return; }
      const p = m && this.pending.get(m.id); if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error));
    });
    port.start();
  }
  get ready() { return !!(this.port && this.status && this.status.ok && this.enabled); }
  call(op, args) {
    if (!this.port) return Promise.reject(new Error('carte graphique non connectée'));
    const id = this.next++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.port.postMessage({ id, op, args }); });
  }
}
const gpu = new GpuClient();

/* exécute fn sur la carte graphique, ou cpu() si elle n'est pas disponible / échoue */
async function tryGpu(fn, cpu, log) {
  if (!gpu.ready) return cpu();
  try { return await fn(); }
  catch (e) {
    gpu.failures++;
    if (log) log('Carte graphique : ' + e.message + ' — calcul sur le processeur');
    if (gpu.failures >= 3) { gpu.enabled = false; if (log) log('Carte graphique désactivée pour cette session après 3 erreurs'); }
    return cpu();
  }
}

/* paramètres normalisés comme dans finishing.run */
function params(id, p) {
  const P = Object.assign(Fin.defaults(id), p || {});
  for (const s of Fin.BY_ID[id].params) if (s[6] === 0 && typeof P[s[0]] === 'number') P[s[0]] = Math.round(P[s[0]]);
  return P;
}
async function perChannel(img, fn) { const out = Img.like(img); for (let k = 0; k < img.c; k++) out.ch[k] = await fn(img.ch[k], k); out.meta = img.meta; return out; }

async function runGpu(id, img, p) {
  const P = params(id, p), { w, h } = img;
  switch (id) {
    case 'unsharp': {
      if (!P.gain) return Img.clone(img);
      if (P.radius > 12) return Fin.run(id, img, p);
      return perChannel(img, async (a) => {
        const b = await gpu.call('gaussian', { a, w, h, sigma: P.radius }), out = new Float32Array(w * h);
        for (let i = 0; i < out.length; i++) out[i] = a[i] + P.gain * (a[i] - b[i]);
        return out;
      });
    }
    case 'wavelets': {
      const gains = [1, 2, 3, 4, 5, 6].map(i => P['g' + i]), dn = [1, 2, 3, 4, 5, 6].map(i => P['n' + i]);
      if (gains.every(g => g === 1) && dn.every(d => !d)) return Img.clone(img);
      return perChannel(img, async (a) => F.atrousRecompose(await gpu.call('atrous', { a, w, h, levels: 6 }), gains, dn));
    }
    case 'deconvolution':
      return P.iterations ? perChannel(img, (a) => gpu.call('rl', { a, w, h, sigma: P.sigma, iterations: P.iterations })) : Img.clone(img);
    case 'denoise_median':
      return P.radius ? perChannel(img, (a) => gpu.call('median', { a, w, h, r: P.radius, iterations: P.iterations })) : Img.clone(img);
    case 'denoise_bilateral':
      return P.sigmaS ? perChannel(img, (a) => gpu.call('bilateral', { a, w, h, sigmaS: P.sigmaS, sigmaR: P.sigmaR })) : Img.clone(img);
  }
  return Fin.run(id, img, p);
}

/* équivalent asynchrone de Fin.apply */
async function applyFilter(id, img, p, mask = null, { log } = {}) {
  const res = GPU_FILTERS.has(id) ? await tryGpu(() => runGpu(id, img, p), () => Fin.run(id, img, p), log) : Fin.run(id, img, p);
  let out = res;
  if (mask && mask.type && mask.type !== 'Aucun') out = C.applyMasked(img, res, C.makeMask(img, mask.type, mask));
  return Img.clampInPlace(out);
}

/* rééchantillonnage affine (alignement des images avant empilement) */
async function warp(img, M, { w = img.w, h = img.h, method = 'bicubique', fill = 0, log } = {}) {
  return tryGpu(async () => {
    const inv = Img.invertAffine(M), out = Img.create(w, h, img.c);
    for (let k = 0; k < img.c; k++) {
      const r = await gpu.call('warp', { a: img.ch[k], sw: img.w, sh: img.h, w, h, inv, method });
      if (fill === fill) for (let i = 0; i < r.length; i++) if (r[i] !== r[i]) r[i] = fill;
      out.ch[k] = r;
    }
    out.meta = img.meta;
    return out;
  }, () => Img.warp(img, M, { w, h, method, fill }), log);
}

module.exports = { gpu, applyFilter, warp, runGpu, GPU_FILTERS, tryGpu };
