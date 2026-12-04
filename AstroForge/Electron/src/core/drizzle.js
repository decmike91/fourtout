'use strict';
/* Drizzle (noyau carré, pixfrac) : chaque pixel d'entrée, réduit à une goutte de côté pixfrac, est projeté
   par la transformation M (image → référence) dans la grille de sortie agrandie (échelle s) et réparti
   au prorata de la surface de recouvrement. Nécessite un léger décalage (dithering) entre les poses. */
const Img = require('./image');

class Drizzle {
  constructor(w, h, c, scale = 2, pixfrac = 0.7) {
    this.W = Math.round(w * scale); this.H = Math.round(h * scale); this.c = c; this.s = scale; this.pf = pixfrac;
    this.sum = Img.create(this.W, this.H, c); this.wt = new Float32Array(this.W * this.H);
  }
  add(img, M, weight = 1) {
    const s = this.s, half = this.pf / 2, W = this.W, H = this.H;
    const src = Img.toColor(img);
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
      // coins de la goutte (approximation : transformée du centre ± demi-côté transformé)
      const cx = M[0] * x + M[1] * y + M[2], cy = M[3] * x + M[4] * y + M[5];
      const sc = Math.sqrt(Math.abs(M[0] * M[4] - M[1] * M[3]));
      const x0 = (cx - half * sc + 0.5) * s - 0.5, x1 = (cx + half * sc + 0.5) * s - 0.5;
      const y0 = (cy - half * sc + 0.5) * s - 0.5, y1 = (cy + half * sc + 0.5) * s - 0.5;
      const area = (x1 - x0) * (y1 - y0);
      if (area <= 0) continue;
      for (let oy = Math.max(0, Math.floor(y0 + 0.5)); oy <= Math.min(H - 1, Math.floor(y1 + 0.5)); oy++) {
        const ov = Math.min(y1, oy + 0.5) - Math.max(y0, oy - 0.5); if (ov <= 0) continue;
        for (let ox = Math.max(0, Math.floor(x0 + 0.5)); ox <= Math.min(W - 1, Math.floor(x1 + 0.5)); ox++) {
          const oh = Math.min(x1, ox + 0.5) - Math.max(x0, ox - 0.5); if (oh <= 0) continue;
          const f = oh * ov / area * weight, q = oy * W + ox;
          for (let k = 0; k < this.c; k++) this.sum.ch[k][q] += (this.c === 1 ? img.ch[0] : src.ch[k])[y * img.w + x] * f;
          this.wt[q] += f;
        }
      }
    }
  }
  result() {
    const out = Img.create(this.W, this.H, this.c);
    for (let k = 0; k < this.c; k++) for (let q = 0; q < this.wt.length; q++) out.ch[k][q] = this.wt[q] > 1e-6 ? this.sum.ch[k][q] / this.wt[q] : 0;
    // trous (couverture nulle) : bouchés par la moyenne des voisins
    for (let k = 0; k < this.c; k++) {
      const a = out.ch[k];
      for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
        const q = y * this.W + x; if (this.wt[q] > 1e-6) continue;
        let s = 0, n = 0;
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const xx = x + i, yy = y + j; if (xx >= 0 && yy >= 0 && xx < this.W && yy < this.H && this.wt[yy * this.W + xx] > 1e-6) { s += a[yy * this.W + xx]; n++; } }
        if (n) a[q] = s / n;
      }
    }
    return out;
  }
}

module.exports = { Drizzle };
