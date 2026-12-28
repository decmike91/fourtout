// Fichiers machine : DST (Tajima), EXP (Melco), PES (Brother), et relecture DST.
import { POINT, SAUT, COUPE, COULEUR, STOP } from './aiguille.js';
import { rgb } from './profils.js';

/** Points en dixièmes de mm, y vers le haut, centrés sur le dessin. */
function dixiemes(r, { retour = true, retourner = false } = {}) {
  const b = r.boite, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, s = retourner ? -1 : 1, out = [], v = r.v; let x = 0, y = 0;
  for (let i = 0; i < v.length; i += 3) { const c = v[i + 2], X = Math.round((v[i] - cx) * 10 * s), Y = Math.round((cy - v[i + 1]) * 10 * s); if (c === POINT || c === SAUT) { if (c === SAUT && X === x && Y === y) continue; out.push([X, Y, c]); x = X; y = Y; } else out.push([x, y, c]); }
  if (out.length && out[out.length - 1][2] === COUPE) out.pop(); if (retour) out.push([x, y, COUPE], [0, 0, SAUT]); return out;
}

function octetsDST(x, y, type) {
  let a = 0, b = 0, c = type; const t = [[81, 2, 2, 3], [27, 1, 2, 3], [9, 0, 2, 3], [3, 1, 0, 1], [1, 0, 0, 1]], o = [0, 0, 0]; o[2] = c;
  for (const [p, n, plus, moins] of t) { const l = (p - 1) / 2; if (x > l) { o[n] |= 1 << plus; x -= p; } else if (x < -l) { o[n] |= 1 << moins; x += p; } if (y > l) { o[n] |= 1 << (7 - plus); y -= p; } else if (y < -l) { o[n] |= 1 << (7 - moins); y += p; } }
  if (x || y) throw new Error('déplacement DST hors limites'); return o;
}
const morceler = (dx, dy, max, mini = 1) => { const n = Math.max(mini, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / max)), out = []; let x = 0, y = 0; for (let i = 1; i <= n; i++) { const X = Math.round((dx * i) / n), Y = Math.round((dy * i) / n); out.push([X - x, Y - y]); x = X; y = Y; } return out; };

export function ecrireDST(r, nom, options = {}) {
  const pts = dixiemes(r, options), o = []; let x = 0, y = 0, n = 0, coul = 0, x0 = 0, x1 = 0, y0 = 0, y1 = 0, coupe = false;
  for (const [X, Y, c] of pts) {
    if (c === COUPE) { coupe = true; continue; } if (c === COULEUR || c === STOP) { o.push(0, 0, 0xc3); n++; coul++; continue; }
    // Trois sauts d'affilée : la machine coupe le fil.
    for (const [dx, dy] of morceler(X - x, Y - y, 121, c === SAUT && coupe ? 3 : 1)) { o.push(...octetsDST(dx, dy, c === SAUT ? 0x83 : 0x03)); n++; }
    coupe = false; x = X; y = Y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  o.push(0, 0, 0xf3); n++; const N = (v, l) => String(Math.abs(v)).padStart(l), S = (v) => (v < 0 ? '-' : '+') + N(v, 5);
  const t = [`LA:${ascii(nom, 16).padEnd(16)}`, `ST:${N(n, 7)}`, `CO:${N(coul, 3)}`, `+X:${N(x1, 5)}`, `-X:${N(x0, 5)}`, `+Y:${N(y1, 5)}`, `-Y:${N(y0, 5)}`, `AX:${S(x)}`, `AY:${S(y)}`, 'MX:+    0', 'MY:+    0', 'PD:******'].join('\r') + '\r\x1a';
  const u = new Uint8Array(512 + o.length).fill(0x20); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); u.set(o, 512); return u;
}
export const ascii = (s, l) => String(s || 'broderie').normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[^\w\- ]/g, '').trim().slice(0, l) || 'broderie';

export function ecrireEXP(r, nom, options) {
  const o = []; let x = 0, y = 0, prem = true; const u8 = (v) => v & 0xff;
  for (const [X, Y, c] of dixiemes(r, options)) {
    if (c === COUPE) { o.push(0x80, 0x80, 0x07, 0x00); continue; } if (c === COULEUR || c === STOP) { o.push(0x80, 0x01, 0, 0); continue; }
    for (const [dx, dy] of morceler(X - x, Y - y, 127)) { if (c === SAUT) o.push(0x80, 0x04); o.push(u8(dx), u8(dy)); } x = X; y = Y; prem = false;
  }
  return Uint8Array.from(o);
}

// Les 64 fils de la table PEC (Brother) : la machine affiche la couleur la plus proche.
const PEC = '1a0a94 0f75ff 00934c babdfe ec0000 e4995a cc48ab fdc4fa dd84cd 6bd38a e4a945 ffbd42 ffe600 6cd900 c1a941 b5ad97 ba9c5f faf59e 808080 000000 001cdf df00b8 626262 69260d ff0060 bf8200 f39178 ff6805 f0f0f0 c832cd b0bf9b 65bfeb ffba04 fff06c feca15 f38101 37a923 23465f a6a695 cebfa6 96aa02 ffe3c6 ff99d7 007004 edccfb c089d8 e7d9b4 e90e86 cf6829 408615 db1797 ffa704 b9ffff 228927 b612cd 00aa00 fea9dc fed510 0097df ffff84 cfe774 ffc864 ffc8c8 ffc8c8'.split(' ');
const pec = (h) => { const [r, g, b] = rgb(h); let m = 1e9, k = 20; PEC.forEach((p, i) => { const q = rgb('#' + p), rm = (r + q[0]) / 2, d = (2 + rm / 256) * (r - q[0]) ** 2 + 4 * (g - q[1]) ** 2 + (2 + (255 - rm) / 256) * (b - q[2]) ** 2; if (d < m) { m = d; k = i + 1; } }); return k; };

export function ecrirePES(r, nom, options, couleurs) {
  const pts = dixiemes(r, options), o = [], t = (s) => { for (const c of s) o.push(c.charCodeAt(0)); }, le16 = (v) => o.push(v & 255, (v >> 8) & 255), be16 = (v) => o.push((v >> 8) & 255, v & 255), le24 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
  t('#PES0001'); o.push(22, 0, 0, 0); for (let i = 0; i < 10; i++) o.push(0); const debut = o.length; // PES « tronqué » : seules les données PEC, lues par la machine
  t('LA:' + ascii(nom, 8).padEnd(16) + '\r'); for (let i = 0; i < 12; i++) o.push(0x20); o.push(0xff, 0, 6, 38); for (let i = 0; i < 12; i++) o.push(0x20);
  let n = 1; for (const p of pts) if (p[2] === COULEUR || p[2] === STOP) n++; const cs = Array.from({ length: n }, (_, i) => pec(couleurs[i] || couleurs[couleurs.length - 1] || '#000000')); o.push(n - 1, ...cs); while (o.length - debut < 512) o.push(0x20);
  const bloc = o.length; le16(0); const long = o.length; o.push(0, 0, 0, 0x31, 0xff, 0xf0); const xs = pts.map((p) => p[0]), ys = pts.map((p) => -p[1]), mn = (a) => a.reduce((p, q) => Math.min(p, q), 0), mx = (a) => a.reduce((p, q) => Math.max(p, q), 0), x0 = mn(xs), x1 = mx(xs), y0 = mn(ys), y1 = mx(ys);
  le16(x1 - x0); le16(y1 - y0); le16(0x1e0); le16(0x1b0); be16(0x9000 | (-x0 & 0xfff)); be16(0x9000 | (-y0 & 0xfff));
  let x = 0, y = 0, deux = true, coupe = false, dernier = null; const val = (v, code) => { if (!code && v > -64 && v < 63) o.push(v & 0x7f); else { const q = (v & 0xfff) | 0x8000 | (code << 8); o.push(q >> 8, q & 255); } };
  for (const [X, Yh, c] of pts) {
    const Y = -Yh; if (c === COUPE) { coupe = true; continue; } if (c === COULEUR || c === STOP) { if (dernier === SAUT) { o.push(0, 0); } o.push(0xfe, 0xb0, deux ? 2 : 1); deux = !deux; dernier = c; continue; }
    for (const [dx, dy] of morceler(X - x, Y - y, 2000)) { const code = c === SAUT ? (coupe ? 0x20 : 0x10) : 0; if (!code && dernier === SAUT) o.push(0, 0); val(dx, code); val(dy, code); dernier = c; } coupe = false; x = X; y = Y;
  }
  o.push(0xff); const v = le24(o.length - bloc); o[long] = v[0]; o[long + 1] = v[1]; o[long + 2] = v[2];
  for (let i = 0; i <= n; i++) o.push(...vignette(pts, x0, y0, x1, y1, i - 1)); return Uint8Array.from(o);
}
function vignette(pts, x0, y0, x1, y1, bloc) {
  const g = new Uint8Array(6 * 38), px = (x, y) => { if (x >= 0 && x < 48 && y >= 0 && y < 38) g[y * 6 + (x >> 3)] |= 1 << (x & 7); }; for (let x = 4; x < 44; x++) { px(x, 1); px(x, 36); } for (let y = 4; y < 34; y++) { px(1, y); px(46, y); } for (const [a, b] of [[2, 3], [3, 2]]) for (const [X, Y] of [[a, b], [47 - a, b], [a, 37 - b], [47 - a, 37 - b]]) px(X, Y);
  const k = Math.min(40 / (x1 - x0 || 1), 30 / (y1 - y0 || 1)); let n = 0; for (const [x, y, c] of pts) { if (c === COULEUR || c === STOP) n++; else if (c === POINT && (bloc < 0 || bloc === n)) px(Math.round(24 + (x - (x0 + x1) / 2) * k), Math.round(19 + (-y - (y0 + y1) / 2) * k)); } return g;
}

/** Relit un DST : sert au contrôle de l'export. */
export function lireDST(u) {
  const pts = []; let x = 0, y = 0; for (let i = 512; i + 2 < u.length; i += 3) { const [a, b, c] = [u[i], u[i + 1], u[i + 2]]; if (c === 0xf3) break; const t = (o, k) => (o >> k) & 1; x += t(a, 0) - t(a, 1) + 9 * (t(a, 2) - t(a, 3)) + 3 * (t(b, 0) - t(b, 1)) + 27 * (t(b, 2) - t(b, 3)) + 81 * (t(c, 2) - t(c, 3)); y += t(a, 7) - t(a, 6) + 9 * (t(a, 5) - t(a, 4)) + 3 * (t(b, 7) - t(b, 6)) + 27 * (t(b, 5) - t(b, 4)) + 81 * (t(c, 5) - t(c, 4)); pts.push([x, y, (c & 0xc3) === 0xc3 ? COULEUR : c & 0x80 ? SAUT : POINT]); } return pts;
}
export const FORMATS = { dst: { nom: 'DST (Tajima)', aide: 'Votre brodeuse Maison Broderie', ecrire: ecrireDST }, exp: { nom: 'EXP (Melco, Bernina)', aide: '', ecrire: ecrireEXP }, pes: { nom: 'PES (Brother, Babylock)', aide: '', ecrire: ecrirePES } };
