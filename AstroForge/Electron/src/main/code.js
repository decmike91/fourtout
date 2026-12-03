'use strict';
/* Extraction du code Python d'AstroForge (dossier py/ de app.asar) vers un dossier réel, lisible par Python.
   Une extraction par version et par contenu (empreinte BUILD_ID) ; un fichier .complet marque une
   extraction terminée ; les anciennes versions sont supprimées (on garde la précédente, pour le retour
   arrière). Fonctionne avec le fs d'Electron (lecture transparente de l'asar) comme avec un dossier normal. */
const fs = require('fs');
const path = require('path');

function copier(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const nom of fs.readdirSync(src)) {
    if (nom === '__pycache__') continue;
    const s = path.join(src, nom), d = path.join(dst, nom);
    const st = fs.statSync(s);
    if (st.isDirectory()) n += copier(s, d);
    else { fs.writeFileSync(d, fs.readFileSync(s)); n++; }
  }
  return n;
}

function buildId(src) {
  try { return fs.readFileSync(path.join(src, 'BUILD_ID'), 'utf8').trim().slice(0, 12) || 'dev'; } catch (e) { return 'dev'; }
}

function nettoyer(base, garder, log) {
  let dossiers;
  try { dossiers = fs.readdirSync(base).filter(n => fs.statSync(path.join(base, n)).isDirectory()); } catch (e) { return; }
  // garder la version courante et la plus récente des autres (version précédente)
  const autres = dossiers.filter(n => n !== garder)
    .map(n => ({ n, t: (() => { try { return fs.statSync(path.join(base, n, '.complet')).mtimeMs; } catch (e) { return 0; } })() }))
    .sort((a, b) => b.t - a.t);
  for (const { n } of autres.slice(1)) {
    try { fs.rmSync(path.join(base, n), { recursive: true, force: true }); log && log('Ancien code supprimé : ' + n); } catch (e) { /* fichier ouvert : plus tard */ }
  }
}

function extraire(src, base, version, log) {
  const id = buildId(src);
  const nom = `${version}-${id}`;
  const dir = path.join(base, nom);
  const ok = path.join(dir, '.complet');
  if (!fs.existsSync(ok) || id === 'dev') {
    const t0 = Date.now();
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    const tmp = dir + '.tmp';
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true, force: true });
    const n = copier(src, tmp);
    fs.renameSync(tmp, dir);
    fs.writeFileSync(ok, new Date().toISOString());
    log && log(`Code Python ${nom} extrait (${n} fichiers, ${Date.now() - t0} ms) dans ${dir}`);
    nettoyer(base, nom, log);
  }
  return { dir, nom, id };
}

module.exports = { extraire, copier, nettoyer, buildId };
