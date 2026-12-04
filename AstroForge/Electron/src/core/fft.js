'use strict';
/* FFT radix-2 (Cooley-Tukey, en place) 1D et 2D, corrélation de phase avec pic sous-pixel. */

function nextPow2(n) { let p = 1; while (p < n) p <<= 1; return p; }

function fft1(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/* FFT 2D sur tableaux W×H (puissances de 2), données en lignes */
function fft2(re, im, W, H, inverse = false) {
  const rr = new Float64Array(W), ri = new Float64Array(W);
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) { rr[x] = re[o + x]; ri[x] = im[o + x]; }
    fft1(rr, ri, inverse);
    for (let x = 0; x < W; x++) { re[o + x] = rr[x]; im[o + x] = ri[x]; }
  }
  const cr = new Float64Array(H), ci = new Float64Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) { cr[y] = re[y * W + x]; ci[y] = im[y * W + x]; }
    fft1(cr, ci, inverse);
    for (let y = 0; y < H; y++) { re[y * W + x] = cr[y]; im[y * W + x] = ci[y]; }
  }
}

/* prépare un bloc : soustraction de la moyenne, fenêtre de Hann, remplissage à W×H */
function prepare(a, w, h, W, H, window = true) {
  const re = new Float64Array(W * H), im = new Float64Array(W * H);
  let m = 0; for (let i = 0; i < w * h; i++) m += a[i]; m /= w * h;
  for (let y = 0; y < h; y++) {
    const wy = window ? 0.5 - 0.5 * Math.cos(2 * Math.PI * (y + 0.5) / h) : 1;
    for (let x = 0; x < w; x++) {
      const wx = window ? 0.5 - 0.5 * Math.cos(2 * Math.PI * (x + 0.5) / w) : 1;
      re[y * W + x] = (a[y * w + x] - m) * wx * wy;
    }
  }
  return [re, im];
}

/* Corrélation de phase : renvoie {dx, dy, peak} tel que mov décalé de (dx, dy) ≈ ref,
   c'est-à-dire mov(x - dx, y - dy) ≈ ref(x, y)… convention : translate(mov, dx, dy) recale mov sur ref. */
function phaseCorrelate(ref, mov, w, h, opts = {}) {
  const { refine = 2 } = opts;
  let r = phaseCorrelate1(ref, mov, w, h, opts);
  if (refine > 0 && r.peak > 0.02) {
    // affinage : on recale mov avec l'estimation puis on mesure le résidu (pic quasi centré, sans biais)
    const Img = require('./image');
    let dx = r.dx, dy = r.dy;
    for (let it = 0; it < refine; it++) {
      const shifted = Img.translate({ w, h, c: 1, ch: [mov] }, dx, dy, 'bicubique').ch[0];
      const q = phaseCorrelate1(ref, shifted, w, h, Object.assign({}, opts, { maxShift: 3 }));
      if (Math.abs(q.dx) > 2 || Math.abs(q.dy) > 2) break;
      dx += q.dx; dy += q.dy;
      if (Math.abs(q.dx) < 0.005 && Math.abs(q.dy) < 0.005) break;
    }
    r = { dx, dy, peak: r.peak };
  }
  return r;
}
function phaseCorrelate1(ref, mov, w, h, { window = true, maxShift = 0 } = {}) {
  const W = nextPow2(w), H = nextPow2(h);
  const [ar, ai] = prepare(ref, w, h, W, H, window);
  const [br, bi] = prepare(mov, w, h, W, H, window);
  fft2(ar, ai, W, H); fft2(br, bi, W, H);
  const n = W * H;
  for (let i = 0; i < n; i++) {
    // R = A · conj(B) / |A · conj(B)|
    const r = ar[i] * br[i] + ai[i] * bi[i], im = ai[i] * br[i] - ar[i] * bi[i];
    const m = Math.hypot(r, im) + 1e-12;
    ar[i] = r / m; ai[i] = im / m;
  }
  fft2(ar, ai, W, H, true);
  let best = -Infinity, bx = 0, by = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = x > W / 2 ? x - W : x, sy = y > H / 2 ? y - H : y;
    if (maxShift && (Math.abs(sx) > maxShift || Math.abs(sy) > maxShift)) continue;
    const v = ar[y * W + x]; if (v > best) { best = v; bx = x; by = y; }
  }
  const at = (x, y) => ar[((y + H) % H) * W + ((x + W) % W)];
  const sub = (m1, c, p1) => { const d = m1 - 2 * c + p1; return Math.abs(d) > 1e-12 ? 0.5 * (m1 - p1) / d : 0; };
  let dx = bx > W / 2 ? bx - W : bx, dy = by > H / 2 ? by - H : by;
  dx += Math.max(-0.5, Math.min(0.5, sub(at(bx - 1, by), best, at(bx + 1, by))));
  dy += Math.max(-0.5, Math.min(0.5, sub(at(bx, by - 1), best, at(bx, by + 1))));
  return { dx, dy, peak: best };
}

module.exports = { nextPow2, fft1, fft2, phaseCorrelate, prepare };
