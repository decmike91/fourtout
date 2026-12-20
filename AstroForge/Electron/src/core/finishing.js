'use strict';
/* Registre des filtres de finition (repris d'AstroForge Python) : chaque filtre a des paramètres
   décrits pour l'interface (curseurs ou listes) et des valeurs neutres. apply() applique un filtre,
   éventuellement à travers un masque. */
const Img = require('./image');
const F = require('./filters');
const S = require('./stretch');
const C = require('./color');
let Sol = null, Tools = null;
const solar = () => Sol || (Sol = require('./solar'));
const tools = () => Tools || (Tools = require('./tools'));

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
  { id: 'invert', group: 'Géométrie', label: 'Négatif', params: [], neutralIsIdentity: false },
  { id: 'tone', group: 'Tons', label: 'Réglages de tonalité (exposition, contraste, ombres, hautes lumières)', params: [['ev', 'Exposition (IL)', -3, 3, 0.05, 0, 2], ['contrast', 'Contraste', -1, 1, 0.05, 0, 2], ['highlights', 'Hautes lumières', -1, 1, 0.05, 0, 2], ['shadows', 'Ombres', -1, 1, 0.05, 0, 2], ['whites', 'Blancs', -1, 1, 0.05, 0, 2], ['blacks', 'Noirs', -1, 1, 0.05, 0, 2]] },
  { id: 'clarity', group: 'Tons', label: 'Clarté (contraste des tons moyens)', params: [['amount', 'Intensité', -1, 2, 0.05, 0, 2], ['radius', 'Rayon (px)', 5, 200, 1, 40, 0]] },
  { id: 'texture', group: 'Tons', label: 'Texture (détails moyens)', params: [['amount', 'Intensité', -1, 3, 0.05, 0, 2], ['scale', 'Échelle (px)', 1, 8, 0.5, 2, 1]] },
  { id: 'tone_map', group: 'Tons', label: 'HDR : mappage de tons local', params: [['compression', 'Compression', 0, 0.95, 0.05, 0, 2], ['radius', 'Rayon (px)', 5, 300, 5, 40, 0], ['detail', 'Détails', 0.5, 3, 0.05, 1, 2]] },
  { id: 'solar_palette', group: 'Solaire', label: 'Palette solaire (Hα, Ca-K, lumière blanche…)', params: [['palette', 'Palette', 0, 0, 0, 0, -1], ['r', 'Personnalisée — rouge', 0, 1, 0.01, 1, 2], ['g', 'Personnalisée — vert', 0, 1, 0.01, 0.5, 2], ['b', 'Personnalisée — bleu', 0, 1, 0.01, 0.2, 2], ['strength', 'Force', 0, 1, 0.05, 1, 2]], neutralIsIdentity: false },
  { id: 'solar_prominences', group: 'Solaire', label: 'Protubérances (renforcement hors du limbe)', params: [['gain', 'Gain', 1, 30, 0.5, 1, 1], ['falloff', 'Progression avec la hauteur', 0, 4, 0.1, 1, 1], ['dehalo', 'Retrait du halo', 0, 1, 0.05, 0, 2]] },
  { id: 'solar_filaments', group: 'Solaire', label: 'Filaments et détails sombres du disque', params: [['amount', 'Intensité', 0, 3, 0.05, 0, 2], ['radius', 'Taille (px)', 2, 40, 1, 6, 0]] },
  { id: 'solar_hdr', group: 'Solaire', label: 'HDR solaire : rapprocher les protubérances du disque', params: [['strength', 'Compression', 0, 1.5, 0.05, 0, 2], ['start', 'Départ (rayons)', 0.9, 1.05, 0.005, 0.98, 3]] },
  { id: 'solar_black_disc', group: 'Solaire', label: 'Disque noir (coronographe)', params: [['scale', 'Taille (rayons)', 0.95, 1.05, 0.002, 1.0, 3], ['feather', 'Adoucissement (px)', 0, 20, 0.5, 2, 1], ['level', 'Niveau', 0, 1, 0.01, 0, 2]], neutralIsIdentity: false },
  { id: 'limb_flatten', group: 'Solaire', label: 'Aplatissement du limbe (assombrissement centre-bord)', params: [['strength', 'Force', 0, 1, 0.05, 0, 2]] }
];
const CHOICES = { solar_palette: { palette: ['Hα (rouge)', 'Hα (orangé)', 'Ca-K (violet)', 'Ca-H (bleu-violet)', 'Lumière blanche (jaune)', 'Lumière blanche (neutre)', 'Continuum vert', 'Or', 'Scientifique (inferno)', 'Scientifique (SDO 304)', 'Personnalisée'] }, autostretch: { linked: ['Séparés', 'Liés'] }, ghs: { method: ['Canaux', 'Luminance (couleurs préservées)'] }, gradient: { method: ['Soustraire', 'Diviser'] } };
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
    case 'tone': return tone(img, P);
    case 'clarity': return lumaDetail(img, P.amount, (L) => { const b = F.gaussian(L, w, h, P.radius); return (v, i) => { const t = 2 * v - 1; return (1 - t * t) * (v - b[i]); }; });
    case 'texture': return lumaDetail(img, P.amount, (L) => { const a = F.gaussian(L, w, h, P.scale * 0.5), b = F.gaussian(L, w, h, P.scale * 3); return (v, i) => 1.5 * (a[i] - b[i]); });
    case 'tone_map': return P.compression ? solar().toneMap(img, P) : Img.clone(img);
    case 'solar_palette': return solar().colorize(img, P.palette, P);
    case 'solar_prominences': return P.gain === 1 && !P.dehalo ? Img.clone(img) : solar().prominences(img, disc(img, p), P);
    case 'solar_filaments': return P.amount ? solar().filaments(img, disc(img, p), P) : Img.clone(img);
    case 'solar_hdr': return P.strength ? solar().hdrRadial(img, disc(img, p), P) : Img.clone(img);
    case 'solar_black_disc': return solar().blackDisc(img, disc(img, p), P);
    case 'limb_flatten': return P.strength ? tools().flattenLimb(img, { strength: P.strength }) : Img.clone(img);
    default: throw new Error('filtre inconnu : ' + id);
  }
}
/* disque solaire : fourni par le moteur (_disc, dans le repère de l'image traitée) ou détecté */
function disc(img, p) { return (p && p._disc) || solar().limbFit(img); }
/* modifie la luminance (couleurs conservées) : L' = L + amount × détail(L) */
function lumaDetail(img, amount, make) {
  if (!amount) return Img.clone(img);
  const L = Img.luminance(img), fn = make(L), out = Img.like(img);
  for (let i = 0; i < L.length; i++) {
    const nl = Math.max(0, L[i] + amount * fn(L[i], i)), r = L[i] > 1e-6 ? nl / L[i] : 1;
    for (let k = 0; k < img.c; k++) out.ch[k][i] = img.c === 1 ? nl : img.ch[k][i] * r;
  }
  out.meta = img.meta; return out;
}
function tone(img, P) {
  if (!P.ev && !P.contrast && !P.highlights && !P.shadows && !P.whites && !P.blacks) return Img.clone(img);
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const g = Math.pow(2, P.ev), bl = P.blacks * 0.1, wh = 1 + P.whites * 0.25;
  const f = (v) => {
    v *= g;
    v = (v - bl) / (1 - bl);
    v += P.shadows * 0.5 * (1 - v) * (1 - sm(0, 0.5, v)) * (v > 0 ? 1 : 0);
    v += P.highlights * 0.5 * v * sm(0.5, 1, v);
    v = 0.5 + (v - 0.5) * (1 + P.contrast * 0.8);
    return Math.max(0, v * wh);
  };
  const L = Img.luminance(img), out = Img.like(img);
  for (let i = 0; i < L.length; i++) { const nl = f(L[i]), r = L[i] > 1e-6 ? nl / L[i] : 1; for (let k = 0; k < img.c; k++) out.ch[k][i] = img.c === 1 ? nl : img.ch[k][i] * r; }
  out.meta = img.meta; return out;
}
/* applique un filtre ; mask : { type, blur, lo, hi, invert } facultatif */
function apply(id, img, params, mask = null) {
  const res = run(id, img, params);
  let out = res;
  if (mask && mask.type && mask.type !== 'Aucun') out = C.applyMasked(img, res, C.makeMask(img, mask.type, mask));
  return Img.clampInPlace(out);
}

module.exports = { FILTERS, CHOICES, BY_ID, defaults, apply, run };
