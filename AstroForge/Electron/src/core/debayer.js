'use strict';
/* Dématriçage des capteurs couleur (matrice de Bayer RGGB, BGGR, GRBG, GBRG) :
   bilinéaire (pleine résolution) ou super-pixel (demi-résolution, sans interpolation).
   Extraction Ha / OIII pour les filtres duo-bande. */
const Img = require('./image');

const PAT = { RGGB: ['R', 'G', 'G', 'B'], BGGR: ['B', 'G', 'G', 'R'], GRBG: ['G', 'R', 'B', 'G'], GBRG: ['G', 'B', 'R', 'G'] };
function colorAt(pattern, x, y) { return PAT[pattern][(y & 1) * 2 + (x & 1)]; }

function bilinear(cfa, pattern) {
  if (!PAT[pattern]) throw new Error('matrice de Bayer inconnue : ' + pattern);
  const { w, h } = cfa, a = cfa.ch[0], out = Img.create(w, h, 3), [R, G, B] = out.ch;
  const at = (x, y) => a[(y < 0 ? -y : y >= h ? 2 * h - 2 - y : y) * w + (x < 0 ? -x : x >= w ? 2 * w - 2 - x : x)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, c = colorAt(pattern, x, y), v = a[i];
    const cross = (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 4;
    const diag = (at(x - 1, y - 1) + at(x + 1, y - 1) + at(x - 1, y + 1) + at(x + 1, y + 1)) / 4;
    const horiz = (at(x - 1, y) + at(x + 1, y)) / 2, vert = (at(x, y - 1) + at(x, y + 1)) / 2;
    if (c === 'R') { R[i] = v; G[i] = cross; B[i] = diag; }
    else if (c === 'B') { B[i] = v; G[i] = cross; R[i] = diag; }
    else {
      G[i] = v;
      // vert sur une ligne rouge ou bleue : voisins horizontaux de la couleur de la ligne
      const rowColor = colorAt(pattern, x + 1, y);
      if (rowColor === 'R') { R[i] = horiz; B[i] = vert; } else { B[i] = horiz; R[i] = vert; }
    }
  }
  out.meta = Object.assign({}, cfa.meta, { bayer: null, debayered: pattern });
  return out;
}
function superpixel(cfa, pattern) {
  const w = cfa.w >> 1, h = cfa.h >> 1, a = cfa.ch[0], out = Img.create(w, h, 3), [R, G, B] = out.ch;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const v = a[(2 * y + j) * cfa.w + 2 * x + i], c = colorAt(pattern, i, j);
      if (c === 'R') r += v; else if (c === 'B') b += v; else g += v / 2;
    }
    const k = y * w + x; R[k] = r; G[k] = g; B[k] = b;
  }
  out.meta = Object.assign({}, cfa.meta, { bayer: null, debayered: pattern });
  return out;
}
function debayer(cfa, pattern, method = 'bilinéaire') {
  return method === 'superpixel' ? superpixel(cfa, pattern) : bilinear(cfa, pattern);
}
/* Ha = photosites rouges, OIII = moyenne verts + bleus (demi-résolution, agrandie ensuite si demandé) */
function extractHaOiii(cfa, pattern) {
  const w = cfa.w >> 1, h = cfa.h >> 1, a = cfa.ch[0], ha = new Float32Array(w * h), o3 = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, gb = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const v = a[(2 * y + j) * cfa.w + 2 * x + i]; if (colorAt(pattern, i, j) === 'R') r = v; else gb += v / 3; }
    ha[y * w + x] = r; o3[y * w + x] = gb;
  }
  return { ha: Img.fromChannels([ha], w, h), oiii: Img.fromChannels([o3], w, h) };
}

module.exports = { debayer, bilinear, superpixel, extractHaOiii, colorAt, PATTERNS: Object.keys(PAT) };
