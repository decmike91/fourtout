'use strict';
/* Test réel du script d'installation des mises à jour d'AstroForge (Windows uniquement : exécuté par la CI sur windows-latest).
   Une fausse application (.cmd) remplace l'exécutable : elle écrit (ou non) le marqueur de démarrage réussi.
   Vérifie : attente de la fermeture du processus, remplacement de app.asar, copie de secours app.asar.bak,
   suppression du fichier téléchargé, relance, et retour à l'ancienne version si le marqueur n'apparaît pas. */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, spawnSync } = require('child_process');
const M = require('../src/main/updater');

if (process.platform !== 'win32') { console.log('— test d\'installation Windows ignoré (plateforme ' + process.platform + ')'); process.exit(0); }

let n = 0, fail = 0;
const ok = (c, m) => { if (c) { n++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const attendre = async (cond, ms = 15000) => { const t = Date.now(); while (!cond() && Date.now() - t < ms) await new Promise(r => setTimeout(r, 250)); return cond(); };
const lignes = f => (lire(f) || '').trim().split(/\r?\n/).filter(Boolean).length;
const lire = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;

function preparer(nom, ecritMarqueur) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astroforge-inst-' + nom + '-'));
  const res = path.join(dir, 'resources'); fs.mkdirSync(res);
  fs.writeFileSync(path.join(res, 'app.asar'), 'ANCIENNE');
  const neuf = path.join(dir, 'app-9.9.9.asar.new'); fs.writeFileSync(neuf, 'NOUVELLE');
  const marqueur = path.join(dir, 'demarrage_ok.txt'); fs.writeFileSync(marqueur, 'ancien marqueur');
  const lance = path.join(dir, 'lancements.txt');
  const exe = path.join(dir, 'Fausse_appli.cmd');
  fs.writeFileSync(exe, ['@echo off', `echo lance>> "${lance}"`, ecritMarqueur ? `echo ok> "${marqueur}"` : 'rem pas de marqueur : démarrage raté', 'exit'].join('\r\n') + '\r\n');
  return { dir, res, neuf, marqueur, lance, exe, asar: path.join(res, 'app.asar'), bak: path.join(res, 'app.asar.bak') };
}
function executer(e, opts) {
  const script = path.join(e.dir, 'maj.cmd');
  fs.writeFileSync(script, M.installScript(Object.assign({ exe: e.exe, resources: e.res, newAsar: e.neuf, marqueur: e.marqueur }, opts)));
  const t0 = Date.now();
  const r = spawnSync('cmd.exe', ['/d', '/c', script], { stdio: 'ignore', windowsHide: true, timeout: 180000 });
  return { ms: Date.now() - t0, code: r.status, script };
}

(async () => {
  // 1) mise à jour réussie, en attendant la fin d'un processus encore actif
  {
    const e = preparer('ok', true);
    const occupe = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore' });
    const r = executer(e, { pid: occupe.pid, controles: 10 });
    ok(r.ms >= 3500, `attend la fermeture du processus ${occupe.pid} (${r.ms} ms)`);
    ok(lire(e.asar) === 'NOUVELLE', 'app.asar remplacé par la nouvelle version');
    ok(lire(e.bak) === 'ANCIENNE', 'copie de secours app.asar.bak conservée');
    ok(!fs.existsSync(e.neuf), 'fichier téléchargé supprimé');
    ok(await attendre(() => lignes(e.lance) === 1), 'application relancée une fois');
    ok((lire(e.marqueur) || '').trim() === 'ok', 'ancien marqueur effacé puis réécrit par la nouvelle version');
    ok(!fs.existsSync(r.script), 'le script s\'efface après usage');
  }
  // 2) la nouvelle version ne démarre pas : retour automatique à l'ancienne
  {
    const e = preparer('echec', false);
    const r = executer(e, { pid: 999999, controles: 3 });
    ok(lire(e.asar) === 'ANCIENNE', `marqueur absent → ancienne version restaurée (${r.ms} ms)`);
    ok(await attendre(() => lignes(e.lance) === 2), 'application relancée après la restauration (lancement asynchrone)');
  }
  // 3) restauration manuelle (bouton « revenir à la version précédente »)
  {
    const e = preparer('retour', true);
    fs.writeFileSync(e.bak, 'PRECEDENTE');
    executer(e, { pid: 999999, restore: true, marqueur: null });
    ok(lire(e.asar) === 'PRECEDENTE', 'retour à la version précédente depuis app.asar.bak');
  }
  console.log(fail ? `✗ ${fail} échec(s)` : `✓ ${n} vérifications réussies (installation Windows)`);
  process.exit(fail ? 1 : 0);
})();
