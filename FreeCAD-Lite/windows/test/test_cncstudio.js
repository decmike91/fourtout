/* Liaison FreeCAD Lite → CNC Studio : dossier de données, lecture des machines et des outils.
   node test/test_cncstudio.js
   Si les sources de CNC Studio sont présentes (CNC_STUDIO_SRC, ou ../../../suivi-tache/cnc-studio), la lecture est
   aussi vérifiée sur les machines et outils tels que CNC Studio les enregistre. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const cnc = require('../src/main/cncstudio');
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); n++; console.log('  ✓ ' + m); };

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cnc-'));
  const prog = path.join(base, 'Outils', 'FreeCAD_Lite');
  const cncDir = path.join(base, 'Outils', 'CNC_Studio');
  const data = path.join(cncDir, 'CNC_Studio_donnees');
  fs.mkdirSync(prog, { recursive: true }); fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(cncDir, 'CNC_Studio.exe'), 'MZ');
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ nomPoste: 'ATELIER', supPort: 8799, supPin: '123456', recepActif: true }));
  fs.writeFileSync(path.join(data, 'machines.json'), JSON.stringify({ fraiseuse: { name: 'Fraiseuse atelier', kind: 'mill', axes: { X: { travel: 300 } } } }));
  fs.writeFileSync(path.join(data, 'outils.json'), JSON.stringify([{ number: 7, name: 'Fraise', kind: 'endmill', diameter: 6 }]));

  ok(cnc.trouverDossier({ dossierProgramme: prog }) === data, 'dossier de CNC Studio trouvé à côté de FreeCAD Lite (Outils\\CNC_Studio)');
  ok(cnc.normaliser(cncDir) === data && cnc.normaliser(data) === data && cnc.normaliser(path.join(base, 'Outils')) === data && cnc.normaliser(prog) === null, 'dossier choisi : programme, données ou dossier parent acceptés ; autre dossier refusé');
  ok(cnc.trouverDossier({ dossierProgramme: path.join(base, 'ailleurs', 'x') }) === null, 'pas de CNC Studio installé : rien trouvé, sans erreur');
  const r = cnc.lireDonnees(data);
  ok(r.machines.fraiseuse.name === 'Fraiseuse atelier' && r.outils.length === 1 && r.materiaux === null, 'machines et outils lus, fichier absent = null');
  ok(r.config.port === 8799 && !JSON.stringify(r).includes('123456'), 'port de réception lu, code PIN jamais transmis à l\'interface');
  ok(r.programme === path.join(cncDir, 'CNC_Studio.exe'), 'CNC_Studio.exe repéré pour le lancer au besoin');
  // données dans le profil Windows : chemin du programme noté par CNC Studio 2.1.1 dans config.json
  const prof = path.join(base, 'AppData', 'CNC Studio', 'donnees'), ailleurs = path.join(base, 'Programmes', 'CNC', 'CNC_Studio.exe');
  fs.mkdirSync(prof, { recursive: true }); fs.mkdirSync(path.dirname(ailleurs), { recursive: true }); fs.writeFileSync(ailleurs, 'MZ');
  fs.writeFileSync(path.join(prof, 'config.json'), JSON.stringify({ nomPoste: 'X', supPort: 8686, programme: ailleurs }));
  ok(cnc.lireDonnees(prof).programme === ailleurs, 'programme retrouvé par le chemin noté dans config.json');
  fs.writeFileSync(path.join(prof, 'config.json'), JSON.stringify({ nomPoste: 'X', supPort: 8686, programme: path.join(base, 'autre.exe') }));
  ok(cnc.lireDonnees(prof).programme === null, 'chemin noté refusé s\'il ne désigne pas CNC_Studio.exe');

  // Machines enregistrées par le vrai CNC Studio (sources présentes localement).
  const src = process.env.CNC_STUDIO_SRC || path.join(__dirname, '..', '..', '..', '..', 'suivi-tache', 'cnc-studio');
  if (fs.existsSync(path.join(src, 'src', 'core', 'machine.js'))) {
    const M = require(path.join(src, 'src', 'core', 'machine.js'));
    const O = require(path.join(src, 'src', 'core', 'ops.js'));
    fs.writeFileSync(path.join(data, 'machines.json'), JSON.stringify(M.defaultMachines(), null, 2));
    fs.writeFileSync(path.join(data, 'outils.json'), JSON.stringify(O.DEFAULT_TOOLS, null, 2));
    const C = await import(path.join(__dirname, '..', '..', 'web', 'src', 'cncstudio.js'));
    const lu = cnc.lireDonnees(data);
    const ms = C.machinesFrom(lu), f = ms.find((m) => m.key === 'fraiseuse'), l = ms.find((m) => m.key === 'laser');
    ok(f.axes.X.travel === 400 && f.axes.Y.travel === 300 && f.axes.Z.travel === 100 && f.spindleMax === 24000 && f.axes.X.maxRate === 3000, 'vrai CNC Studio : fraiseuse (courses, vitesses, broche) lue comme CNC Studio l\'enregistre');
    ok(l.laser && l.spindleMax === 1000 && !l.axes.Z.enabled, 'vrai CNC Studio : graveur laser (S max, pas d\'axe Z)');
    const outils = C.toolsFrom(lu);
    ok(outils.length === 6 && outils.every((t) => t.diameter > 0) && outils.some((t) => t.number === 7 && t.feed === 450), 'vrai CNC Studio : 6 fraises et forets repris, outils de tour et laser écartés');
  } else console.log('  — sources de CNC Studio absentes : contrôle avec ses machines par défaut ignoré');
  console.log(`test_cncstudio : ${n} contrôles OK`);
})().catch((e) => { console.error(e); process.exit(1); });
