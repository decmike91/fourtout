'use strict';
/* Registre des filtres de finition (repris d'AstroForge Python) : chaque filtre a des paramètres
   décrits pour l'interface (curseurs ou listes) et des valeurs neutres. apply() applique un filtre,
   éventuellement à travers un masque. */
const Img = require('./image');
const F = require('./filters');
const S = require('./stretch');
const C = require('./color');

// [clé, libellé, min, max, pas, défaut, décimales]  (décimales -1 : liste de choix, voir CHOICES)
const FILTERS = [
  { id: 'autostretch', group: 'Étirement', label: 'Étirement automatique (médiane/MAD)', params: [['shadowsClip', 'Point noir (σ)', -6, 0, 0.1, -2.8, 1], ['targetBg', 'Fond cible', 0.05, 0.5, 0.01, 0.25, 2], ['linked', 'Canaux', 0, 0, 0, 0, -1]], neutralIsIdentity: false },
  { id: 'levels', group: 'Étirement', label: 'Niveaux', params: [['black', 'Noir', 0, 0.5, 0.005, 0, 3], ['gamma', 'Gamma', 0.2, 5, 0.05, 1, 2], ['white', 'Blanc', 0.5, 1, 0.005, 1, 3]] },
  { id: 'ghs', group: 'Étirement', label: 'Étirement hyperbolique généralisé (GHS)', params: [['D', 'Intensité D', 0, 10, 0.1, 0, 2], ['b', 'Forme b', -5, 15, 0.5, 0, 1], ['SP', 'Point de symétrie', 0, 1, 0.005, 0, 3], ['LP', 'Protection des ombres', 0, 1, 0.005, 0, 3], ['HP', 'Protection des hautes lumières', 0, 1, 0.005, 1, 3], ['method', 'Application', 0, 0, 0, 0, -1]] },
  { id: 'arcsinh', group: 'Étirement', label: 'Étirement arcsinh (couleurs préservées)', params: [['stretch', 'Intensité β', 0, 1000, 1, 0, 0], ['black', 'Point noir', 0, 0.5, 0.001, 0, 3]] },
  { id: 'curves', group: 'Étirement', label: 'Courbe (contraste en S)', params: [['contrast', 'Contraste', -1, 1, 0.05, 0, 2], ['midtone', 'Tons moyens', 0.1, 0.9, 0.01, 0.5, 2]] },
  { id: 'gradient', group: 'Fond', label: 'Suppression de gradient', params: [['degree', 'Degré du polynôme (0 = cases)', 0, 4, 1, 2, 0], ['kernel', 'Taille des cases (degré 0)', 16, 256, 8, 64, 0], ['method', 'Méthode', 0, 0, 0, 0, -1]], neutralIsIdentity: false },
  { id: 'background_neutral', group: 'Couleur', label: 'Neutralisation du fond', params: [['percentile', 'Centile du fond', 0.5, 25, 0.5, 5, 1], ['strength', 'Force', 0, 1, 0.05, 1, 2]], neutralIsIdentity: false },
  { id: 'star_color', group: 'Couleur', label: 'Étalonnage des couleurs sur les étoiles', params: [], neutralIsIdentity: false },
  { id: 'white_balance', group: 'Couleur', label: 'Balance des blancs (R/V/B)', params: [['wr', 'Gain rouge', 0, 2, 0.01, 1, 2], ['wg', 'Gain vert', 0, 2, 0.01, 1, 2], ['wb', 'Gain bleu', 0, 2, 0.01, 1, 2]] },
  { id: 'saturation', group: 'Couleur', label: 'Saturation', params: [['amount', 'Facteur', 0, 3, 0.05, 1, 2]] },
  { id: 'vibrance', group: 'Couleur', label: 'Vibrance', params: [['amount', 'Intensité', 0, 2, 0.05, 1, 2]] },
  { id: 'scnr', group: 'Couleur', label: 'Suppression du vert (SCNR)', params: [['strength', 'Force', 0, 1, 0.05, 0, 2]] },
  { id: 'hsl', group: 'Couleur', label: 'Teinte / saturation / luminosité', params: [['hue', 'Teinte globale (°)', -180, 180, 1, 0, 0], ['sat', 'Saturation globale', 0, 2, 0.05, 1, 2], ['lum', 'Luminosité globale', -1, 1, 0.05, 0, 2],
    ['r_hue', 'Rouge — teinte', -30, 30, 1, 0, 0], ['r_sat', 'Rouge — saturation', 0, 2, 0.05, 1, 2], ['y_hue', 'Jaune — teinte', -30, 30, 1, 0, 0], ['y_sat', 'Jaune — saturation', 0, 2, 0.05, 1, 2],
    ['g_hue', 'Vert — teinte', -30, 30, 1, 0, 0], ['g_sat', 'Vert — saturation', 0, 2, 0.05, 1, 2], ['c_hue', 'Cyan — teinte', -30, 30, 1, 0, 0], ['c_sat', 'Cyan — saturation', 0, 2, 0.05, 1, 2],
    ['b_hue', 'Bleu — teinte', -30, 30, 1, 0, 0], ['b_sat', 'Bleu — saturation', 0, 2, 0.05, 1, 2], ['m_hue', 'Magenta — teinte', -30, 30, 1, 0, 0], ['m_sat', 'Magenta — saturation', 0, 2, 0.05, 1, 2]] },
  { id: 'split_tone', group: 'Couleur', label: 'Tonalité divisée', params: [['sh_r', 'Ombres — rouge', 0, 1, 0.05, 0.5, 2], ['sh_g', 'Ombres — vert', 0, 1, 0.05, 0.5, 2], ['sh_b', 'Ombres — bleu', 0, 1, 0.05, 0.5, 2], ['hl_r', 'Hautes lumières — rouge', 0, 1, 0.05, 0.5, 2], ['hl_g', 'Hautes lumières — vert', 0, 1, 0.05, 0.5, 2], ['hl_b', 'Hautes lumières — bleu', 0, 1, 0.05, 0.5, 2], ['balance', 'Équilibre', -1, 1, 0.05, 0, 2], ['force', 'Force', 0, 1, 0.05, 0, 2]] },
  { id: 'gradient_map', group: 'Couleur', label: 'Mappage de dégradé', params: [['r0', 'Ombres — rouge', 0, 1, 0.05, 0, 2], ['g0', 'Ombres — vert', 0, 1, 0.05, 0, 2], ['b0', 'Ombres — bleu', 0, 1, 0.05, 0, 2], ['r1', 'Milieux — rouge', 0, 1, 0.05, 0.5, 2], ['g1', 'Milieux — vert', 0, 1, 0.05, 0.5, 2], ['b1', 'Milieux — bleu', 0, 1, 0.05, 0.5, 2], ['r2', 'Hauts — rouge', 0, 1, 0.05, 1, 2], ['g2', 'Hauts — vert', 0, 1, 0.05, 1, 2], ['b2', 'Hauts — bleu', 0, 1, 0.05, 1, 2], ['intensity', 'Intensité', 0, 1, 0.05, 0, 2]] },
  { id: 'shadows_highlights', group: 'Détail', label: 'Tons clairs / tons sombres', params: [['shadows', 'Tons sombres', -1, 1, 0.05, 0, 2], ['highlights', 'Tons clairs', -1, 1, 0.05, 0, 2], ['radius', 'Rayon du masque (px)', 2, 200, 2, 24, 0]] },
  { id: 'local_contrast', group: 'Détail', label: 'Contraste local (clarté)', params: [['radius', 'Rayon (px)', 4, 200, 4, 32, 0], ['gain', 'Gain', 0, 2, 0.05, 0, 2]] },
  { id: 'unsharp', group: 'Détail', label: 'Masque flou (netteté)', params: [['radius', 'Rayon (σ)', 0.2, 20, 0.1, 2, 1], ['gain', 'Gain', 0, 3, 0.05, 0, 2]] },
  { id: 'wavelets', group: 'Détail', label: 'Ondelettes (netteté et débruitage par couche)', params: [1, 2, 3, 4, 5, 6].flatMap(i => [['g' + i, `Netteté ${i}`, 0, 5, 0.05, 1, 2], ['n' + i, `Débruitage ${i}`, 0, 3, 0.05, 0, 2]]) },
  { id: 'deconvolution', group: 'Détail', label: 'Déconvolution (Richardson-Lucy)', params: [['sigma', 'PSF (σ, px)', 0.5, 5, 0.1, 1.2, 1], ['iterations', 'Itérations (0 = neutre)', 0, 50, 1, 0, 0]] },
  { id: 'denoise_median', group: 'Bruit', label: 'Débruitage médian', params: [['radius', 'Rayon (px, 0 = neutre)', 0, 3, 1, 0, 0], ['iterations', 'Répétitions', 1, 8, 1, 1, 0]] },
  { id: 'denoise_bilateral', group: 'Bruit', label: 'Débruitage bilatéral (bords préservés)', params: [['sigmaS', 'Rayon spatial', 0, 6, 0.5, 0, 1], ['sigmaR', 'Tolérance d\'intensité', 0.01, 0.3, 0.01, 0.05, 2]] },
  { id: 'chroma_denoise', group: 'Bruit', label: 'Débruitage de la chrominance', params: [['strength', 'Force', 0, 1, 0.05, 0, 2], ['scales', 'Échelles', 1, 6, 1, 4, 0]] },
  { id: 'star_reduction', group: 'Étoiles', label: 'Réduction d\'étoiles', params: [['amount', 'Force', 0, 1, 0.05, 0, 2], ['iterations', 'Passes d\'érosion', 1, 4, 1, 1, 0]] },
  { id: 'invert', group: 'Géométrie', label: 'Négatif', params: [], neutralIsIdentity: false }
];
const CHOICES = { autostretch: { linked: ['Séparés', 'Liés'] }, ghs: { method: ['Canaux', 'Luminance (couleurs préservées)'] }, gradient: { method: ['Soustraire', 'Diviser'] } };
const BY_ID = Object.fromEntries(FILTERS.map(f => [f.id, f]));

function defaults(id) {
  const f = BY_ID[id], out = {};
  for (const p of f.params) out[p[0]] = p[6] === -1 ? CHOICES[id][p[0]][0] : p[5];
  return out;
}

function perChannel(img, fn) { const out = Img.like(img); for (let k = 0; k < img.c; k++) out.ch[k] = fn(img.ch[k], k); out.meta = img.meta; return out; }

function run(id, img, p) {
  const P = Object.assign(defaults(id), p || {});
  for (const s of BY_ID[id].params) if (s[6] === 0 && typeof P[s[0]] === 'number') P[s[0]] = Math.round(P[s[0]]);   // paramètres entiers
  const { w, h } = img;
  switch (id) {
    case 'autostretch': return S.autoStretch(img, { shadowsClip: P.shadowsClip, targetBg: P.targetBg, linked: P.linked === 'Liés' });
    case 'levels': return S.levels(img, P);
    case 'ghs': return S.ghs(img, P);
    case 'arcsinh': return S.arcsinh(img, P);
    case 'curves': {
      if (!P.contrast && P.midtone === 0.5) return Img.clone(img);
      const m = P.midtone, c = P.contrast * 0.2;
      const f = S.curve([[0, 0], [m / 2, Math.max(0, m / 2 - c)], [m, m], [(1 + m) / 2, Math.min(1, (1 + m) / 2 + c)], [1, 1]]);
      const mid = S.mtf(1 - m, 0.5) === 0.5 ? (x => x) : (x => S.mtf(1 - m, x));
      return Img.map(img, v => f(mid(v)));
    }
    case 'gradient': return C.removeGradient(img, { degree: P.degree, kernel: P.degree === 0 ? P.kernel : 0, method: P.method });
    case 'background_neutral': return C.backgroundNeutral(img, P);
    case 'star_color': return C.starColorCalibration(img).image;
    case 'white_balance': return C.whiteBalance(img, P);
    case 'saturation': return C.saturation(img, P);
    case 'vibrance': return C.vibrance(img, P);
    case 'scnr': return C.scnrGreen(img, P);
    case 'hsl': return C.hsl(img, P);
    case 'split_tone': return C.splitTone(img, P);
    case 'gradient_map': return C.gradientMap(img, P);
    case 'shadows_highlights': return C.shadowsHighlights(img, P);
    case 'local_contrast': return C.localContrast(img, P);
    case 'unsharp': return P.gain ? perChannel(img, a => F.unsharp(a, w, h, P.radius, P.gain)) : Img.clone(img);
    case 'wavelets': {
      const gains = [1, 2, 3, 4, 5, 6].map(i => P['g' + i]), dn = [1, 2, 3, 4, 5, 6].map(i => P['n' + i]);
      if (gains.every(g => g === 1) && dn.every(d => !d)) return Img.clone(img);
      return perChannel(img, a => F.atrousRecompose(F.atrous(a, w, h, 6), gains, dn));
    }
    case 'deconvolution': return P.iterations ? perChannel(img, a => F.richardsonLucy(a, w, h, P.sigma, P.iterations)) : Img.clone(img);
    case 'denoise_median': {
      if (!P.radius) return Img.clone(img);
      return perChannel(img, a => { let b = a; for (let i = 0; i < P.iterations; i++) b = F.median(b, w, h, P.radius); return b; });
    }
    case 'denoise_bilateral': return P.sigmaS ? perChannel(img, a => F.bilateral(a, w, h, P.sigmaS, P.sigmaR)) : Img.clone(img);
    case 'chroma_denoise': return C.chromaDenoise(img, P);
    case 'star_reduction': return C.starReduction(img, P);
    case 'invert': return Img.map(img, v => 1 - v);
    default: throw new Error('filtre inconnu : ' + id);
  }
}
/* applique un filtre ; mask : { type, blur, lo, hi, invert } facultatif */
function apply(id, img, params, mask = null) {
  const res = run(id, img, params);
  let out = res;
  if (mask && mask.type && mask.type !== 'Aucun') out = C.applyMasked(img, res, C.makeMask(img, mask.type, mask));
  return Img.clampInPlace(out);
}

module.exports = { FILTERS, CHOICES, BY_ID, defaults, apply, run };
