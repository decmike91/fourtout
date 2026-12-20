/* Construit l'aide d'AstroForge à partir des fragments docs/aide/src/*.html :
   - docs/aide/*.html      pages complètes (en-tête, fil d'Ariane, précédent / suivant), lues par l'onglet Aide et par le .chm
   - docs/aide/recherche.js index de recherche plein texte pour l'onglet Aide
   - docs/aide/sommaire.js  sommaire pour l'onglet Aide
   - docs/AstroForge.chm    aide Windows compilée (chmcmd, paquet fp-utils), si chmcmd est présent
   Chaque fragment commence par : <!-- titre: … | section: … | motscles: a, b, c -->
   Usage : node docs/construire_aide.js [--sans-chm] */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, 'aide'), SRC = path.join(ROOT, 'src');
const VERSION = require('../package.json').version;
const SECTIONS = ['Bien démarrer', 'Référence des onglets', 'Tutoriels', 'Exemples de traitement complets', 'Annexes'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/* entités HTML pour les fichiers de sommaire et d'index du .chm (lus en page de code Windows) */
const ent = (s) => esc(s).replace(/[^\x20-\x7e]/g, (c) => `&#${c.codePointAt(0)};`);

const pages = fs.readdirSync(SRC).filter(f => /^\d\d\d?_.+\.html$/.test(f)).sort().map((f) => {
  const raw = fs.readFileSync(path.join(SRC, f), 'utf8');
  const m = /^<!--([\s\S]*?)-->/.exec(raw);
  if (!m) throw new Error(`${f} : en-tête manquant`);
  const meta = Object.fromEntries(m[1].split('|').map(x => x.trim()).filter(Boolean).map(x => { const i = x.indexOf(':'); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
  if (!SECTIONS.includes(meta.section)) throw new Error(`${f} : section inconnue « ${meta.section} »`);
  const body = raw.slice(m[0].length).trim().replace(/\{\{VERSION\}\}/g, VERSION);
  const file = f.replace(/^\d\d\d?_/, '');
  for (const m2 of body.matchAll(/ id="([^"]+)"/g)) if (!/^[a-z0-9_-]+$/.test(m2[1])) throw new Error(`${f} : identifiant « ${m2[1]} » non ASCII (refusé par le .chm)`);
  const heads = [...body.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g)].map(h => ({ id: h[1], title: h[2].replace(/<[^>]+>/g, '') }));
  return { src: f, file, title: meta.titre, section: meta.section, keys: (meta.motscles || '').split(',').map(s => s.trim()).filter(Boolean), body, heads };
});
// pages d'accueil de section
const index = pages.find(p => p.file === 'index.html');
if (!index) throw new Error('page index.html manquante');
const order = [index, ...SECTIONS.flatMap(s => pages.filter(p => p.section === s && p !== index))];

/* contrôle des liens internes et des images */
const known = new Set(order.map(p => p.file));
for (const p of order) {
  for (const l of p.body.matchAll(/href="([^"#:]+\.html)(#[^"]*)?"/g)) if (!known.has(l[1])) throw new Error(`${p.src} : lien vers ${l[1]} introuvable`);
  for (const l of p.body.matchAll(/href="([^"#:]+\.html)#([^"]+)"/g)) { const t = order.find(x => x.file === l[1]); if (t && !t.body.includes(`id="${l[2]}"`)) throw new Error(`${p.src} : ancre ${l[1]}#${l[2]} introuvable`); }
  for (const l of p.body.matchAll(/src="(images\/[^"]+)"/g)) if (!fs.existsSync(path.join(ROOT, l[1]))) throw new Error(`${p.src} : image ${l[1]} introuvable`);
}

/* pages complètes */
function page(p, i) {
  const prev = order[i - 1], next = order[i + 1];
  const nav = `<div class="nav">${prev ? `<a href="${prev.file}">&larr; ${esc(prev.title)}</a>` : '<span></span>'}<a href="index.html">Sommaire</a>${next ? `<a href="${next.file}">${esc(next.title)} &rarr;</a>` : '<span></span>'}</div>`;
  const toc = p.heads.length > 2 ? `<div class="toc"><b>Sur cette page</b><ul>${p.heads.map(h => `<li><a href="#${h.id}">${h.title}</a></li>`).join('')}</ul></div>` : '';
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta http-equiv="X-UA-Compatible" content="IE=edge"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} — AstroForge ${VERSION}</title><link rel="stylesheet" href="aide.css"></head>
<body><div class="page">
<div class="ariane"><a href="index.html">Aide d'AstroForge ${VERSION}</a>${p === index ? '' : ` &rsaquo; ${esc(p.section)}`}</div>
<h1>${esc(p.title)}</h1>
${toc}
${p.body}
${nav}
</div></body></html>
`;
}
for (const f of fs.readdirSync(ROOT)) if (f.endsWith('.html')) fs.unlinkSync(path.join(ROOT, f));
order.forEach((p, i) => fs.writeFileSync(path.join(ROOT, p.file), page(p, i)));

/* sommaire et recherche pour l'onglet Aide */
const sommaire = SECTIONS.map(s => ({ section: s, pages: order.filter(p => p.section === s && p !== index).map(p => ({ file: p.file, title: p.title, heads: p.heads })) }));
fs.writeFileSync(path.join(ROOT, 'sommaire.js'), `window.AIDE_SOMMAIRE = ${JSON.stringify({ version: VERSION, index: { file: 'index.html', title: index.title }, sections: sommaire })};\n`);
const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
const recherche = order.map(p => {
  const parts = p.body.split(/(?=<h2 id=")/);
  return parts.map((part) => { const h = /<h2 id="([^"]+)">([\s\S]*?)<\/h2>/.exec(part); return { file: p.file, page: p.title, id: h ? h[1] : '', titre: h ? text(h[2]) : p.title, texte: text(part), cles: p.keys.join(' ') }; });
}).flat();
fs.writeFileSync(path.join(ROOT, 'recherche.js'), `window.AIDE_RECHERCHE = ${JSON.stringify(recherche)};\n`);

/* projet .chm */
const images = fs.readdirSync(path.join(ROOT, 'images')).filter(f => /\.(png|jpe?g|gif|svg)$/i.test(f)).map(f => 'images\\' + f);
const hhp = `[OPTIONS]
Compatibility=1.1 or later
Compiled file=AstroForge.chm
Contents file=AstroForge.hhc
Index file=AstroForge.hhk
Default topic=index.html
Default Window=main
Display compile progress=No
Full-text search=Yes
Language=0x40c Français (France)
Title=Aide d'AstroForge ${VERSION}

[WINDOWS]
main="Aide d'AstroForge ${VERSION}","AstroForge.hhc","AstroForge.hhk","index.html","index.html",,,,,0x63520,250,0x10384e,[60,40,1260,880],,,,,,,0

[FILES]
${['aide.css', ...order.map(p => p.file), ...images].join('\r\n')}
`;
const li = (title, file, children = '') => `<LI><OBJECT type="text/sitemap"><param name="Name" value="${ent(title)}"><param name="Local" value="${file}"></OBJECT>${children}\r\n`;
const hhc = `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN"><HTML><HEAD></HEAD><BODY>
<OBJECT type="text/site properties"><param name="Window Styles" value="0x800025"></OBJECT>
<UL>
${li(index.title, 'index.html')}${SECTIONS.map(s => {
    const ps = order.filter(p => p.section === s && p !== index);
    return `<LI><OBJECT type="text/sitemap"><param name="Name" value="${ent(s)}"><param name="Local" value="${ps[0].file}"></OBJECT>\r\n<UL>\r\n${ps.map(p => li(p.title, p.file, p.heads.length ? `\r\n<UL>\r\n${p.heads.map(h => li(h.title, `${p.file}#${h.id}`)).join('')}</UL>` : '')).join('')}</UL>\r\n`;
  }).join('')}</UL>
</BODY></HTML>
`;
const entries = new Map();
for (const p of order) {
  entries.set(p.title, [p.file]);
  for (const k of p.keys) { const a = entries.get(k) || []; if (!a.includes(p.file)) a.push(p.file); entries.set(k, a); }
  for (const h of p.heads) { const a = entries.get(h.title) || []; a.push(`${p.file}#${h.id}`); entries.set(h.title, a); }
}
const hhk = `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN"><HTML><HEAD></HEAD><BODY>
<UL>
${[...entries.keys()].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' })).map(k => `<LI><OBJECT type="text/sitemap"><param name="Name" value="${ent(k)}">${entries.get(k).map(f => `<param name="Name" value="${ent(order.find(p => p.file === f.split('#')[0]).title)}"><param name="Local" value="${f}">`).join('')}</OBJECT>`).join('\r\n')}
</UL>
</BODY></HTML>
`;
fs.writeFileSync(path.join(ROOT, 'AstroForge.hhp'), hhp.replace(/\n/g, '\r\n'), 'latin1');
fs.writeFileSync(path.join(ROOT, 'AstroForge.hhc'), hhc, 'latin1');
fs.writeFileSync(path.join(ROOT, 'AstroForge.hhk'), hhk, 'latin1');
console.log(`Aide : ${order.length} pages, ${recherche.length} sections indexées, ${images.length} images, ${entries.size} entrées d'index`);

if (!process.argv.includes('--sans-chm')) {
  let chmcmd = null;
  try { chmcmd = execFileSync('which', ['chmcmd']).toString().trim(); } catch (e) { /* absent */ }
  if (!chmcmd) { console.log('chmcmd absent (paquet fp-utils) : le .chm n\'est pas reconstruit'); process.exit(0); }
  execFileSync(chmcmd, ['AstroForge.hhp'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  fs.renameSync(path.join(ROOT, 'AstroForge.chm'), path.join(__dirname, 'AstroForge.chm'));
  const st = fs.statSync(path.join(__dirname, 'AstroForge.chm'));
  console.log(`docs/AstroForge.chm : ${(st.size / 1048576).toFixed(2)} Mo`);
}
