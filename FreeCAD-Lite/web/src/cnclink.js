// Liaison avec CNC Studio (tour, fraiseuse, graveur laser) : envoi de dessins SVG, de profils de tour et de G-code
// par le réseau local (POST /api/import). Sur le même PC : 127.0.0.1:8686 sans code ; depuis un téléphone : code PIN.

const KEY = 'fcl_cnc_studio';
export const CNC_DEFAULTS = { adr: '127.0.0.1:8686', pin: '', poste: 'auto' };

export function cncConfig() {
  try { return { ...CNC_DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) { return { ...CNC_DEFAULTS }; }
}
export function saveCncConfig(c) { try { localStorage.setItem(KEY, JSON.stringify({ adr: c.adr, pin: c.pin, poste: c.poste })); } catch (e) { /* stockage indisponible */ } }

export function baseUrl(adr) {
  let a = String(adr || '').trim().replace(/\/+$/, '') || CNC_DEFAULTS.adr;
  if (!/^https?:\/\//i.test(a)) a = 'http://' + (/:\d+$/.test(a) ? a : a + ':8686');
  return a.replace(/\/+$/, '');
}

const n3 = (v) => (Math.abs(v) < 5e-7 ? '0' : (+v).toFixed(3).replace(/\.?0+$/, ''));

// Polylignes (mm, Y vers le haut) → SVG en mm (Y vers le bas, comme tout SVG). items : [{ pts, closed, color }]
export function polylinesToSVG(items, { margin = 0, title = 'FreeCAD Lite' } = {}) {
  const pts = items.flatMap((it) => it.pts);
  if (!pts.length) throw new Error('rien à envoyer');
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  const w = Math.max(x1 - x0, 1e-3) + 2 * margin, h = Math.max(y1 - y0, 1e-3) + 2 * margin;
  const X = (p) => n3(p[0] - x0 + margin), Y = (p) => n3(y1 - p[1] + margin);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${n3(w)}mm" height="${n3(h)}mm" viewBox="0 0 ${n3(w)} ${n3(h)}">`, `<title>${esc(title)}</title>`];
  for (const it of items) {
    if (it.pts.length < 2) continue;
    out.push(`<path d="M${it.pts.map((p) => X(p) + ' ' + Y(p)).join(' L')}${it.closed ? ' Z' : ''}" fill="none" stroke="${it.color || '#000000'}" stroke-width="0.1"/>`);
  }
  out.push('</svg>');
  return out.join('\n');
}

const aire = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const longueur = (l) => l.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);

// Demi-coupe (contours de l'esquisse d'une révolution) → profil de tour [[z, rayon], …] :
// z le long de l'axe (0 à la face avant, négatif vers le mandrin), rayon = distance à l'axe.
// axis 'V' : axe vertical de l'esquisse (x = rayon) ; 'H' : axe horizontal (y = rayon).
export function latheProfile(loops, axis = 'V', faceAvant = 'max') {
  if (!loops.length) throw new Error('aucun contour');
  const loop = loops.reduce((a, b) => (Math.abs(aire(b)) > Math.abs(aire(a)) ? b : a));
  let pts = loop.map(([x, y]) => (axis === 'H' ? [x, Math.abs(y)] : [y, Math.abs(x)]));
  const rMax = Math.max(...pts.map((p) => p[1]));
  const tol = Math.max(1e-4, rMax * 1e-4);
  // la plus longue suite de points hors de l'axe (l'axe et les faces qui y descendent sont retirés)
  const off = pts.map((p) => p[1] > tol);
  if (off.some((v) => !v)) {
    let best = null;
    for (let i = 0; i < pts.length; i++) {
      if (!off[i] || off[(i - 1 + pts.length) % pts.length]) continue;
      const run = []; let k = i;
      while (off[k] && run.length < pts.length) { run.push(pts[k]); k = (k + 1) % pts.length; }
      if (!best || longueur(run) > longueur(best)) best = run;
    }
    if (best) pts = best;
  } else {
    // contour qui ne touche pas l'axe (tube) : partie extérieure, du plus grand rayon côté face avant
    const zs = pts.map((p) => p[0]), zmin = Math.min(...zs), zmax = Math.max(...zs);
    pts = pts.filter((p) => p[1] >= rMax * 0.5 || p[0] === zmin || p[0] === zmax);
  }
  const zs = pts.map((p) => p[0]);
  const ref = faceAvant === 'min' ? Math.min(...zs) : Math.max(...zs), sgn = faceAvant === 'min' ? -1 : 1;
  let prof = pts.map(([a, r]) => [+(sgn * (a - ref)).toFixed(4), +r.toFixed(4)]);
  if (prof.length > 1 && prof[0][0] < prof[prof.length - 1][0]) prof = prof.reverse();
  return prof.filter((p, i) => !i || Math.hypot(p[0] - prof[i - 1][0], p[1] - prof[i - 1][1]) > 1e-6);
}

const VIEUX = 'cette version de CNC Studio ne reçoit pas les envois de FreeCAD Lite : installer CNC Studio 2.1 ou plus récent';

// Requête vers CNC Studio : par le processus principal sous Windows (pas de restriction du navigateur), sinon fetch.
export async function cncRequest(cfg, path, body = null) {
  const url = baseUrl(cfg.adr) + path;
  const D = typeof window !== 'undefined' ? window.fcDesktop : null;
  if (D && D.cncRequete) {
    const r = await D.cncRequete({ url, pin: cfg.pin || '', body: body ? JSON.stringify(body) : null });
    if (!r.status) throw new Error(`CNC Studio injoignable à ${baseUrl(cfg.adr)} (${r.erreur || 'pas de réponse'}) : application lancée ? réception activée ?`);
    let j = {}; try { j = JSON.parse(r.texte || '{}'); } catch (e) { /* réponse non JSON */ }
    if (r.status === 404) throw new Error(VIEUX);
    if (r.status >= 400) throw new Error(j.erreur || 'réponse ' + r.status);
    return j;
  }
  let r;
  try {
    r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'X-CNC-Pin': cfg.pin || '', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  } catch (e) { throw new Error(`CNC Studio injoignable à ${baseUrl(cfg.adr)} (application lancée ? réception activée ? même réseau ?)`); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 404) throw new Error(VIEUX);
  if (!r.ok) throw new Error(j.erreur || 'réponse ' + r.status);
  return j;
}

export async function cncInfo(cfg) {
  const i = await cncRequest(cfg, '/api/info');
  const [M, m] = String(i.version || '0').split('.').map((x) => +x || 0);
  if (M < 2 || (M === 2 && m < 1)) throw new Error(`${VIEUX} (version ${i.version} trouvée)`);
  return i;
}
export async function cncSend(cfg, { nom, format, contenu, poste, options = {} }) {
  try {
    return await cncRequest(cfg, '/api/import', { nom, format, contenu, poste: poste || 'auto', options, source: 'FreeCAD Lite' });
  } catch (e) {
    // CNC Studio 2.1.0 / 2.1.1 ne connaît pas encore le projet complet
    if (format === 'projet' && /format attendu/.test(e.message)) throw new Error('le projet complet demande CNC Studio 2.1.2 ou plus récent : mettre CNC Studio à jour, ou envoyer le programme G-code');
    throw e;
  }
}
