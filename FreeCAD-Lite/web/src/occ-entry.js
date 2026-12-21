// Point d'entrée du moteur exact pour la version Windows (fichier occ/occ-engine.js, chargé à la demande).
// Le .wasm est fourni par le programme (lu sur le disque) : instanciation directe, sans téléchargement.
import opencascade from 'replicad-opencascadejs';
import { createOccEngine } from './occ.js';

window.FCLOcc = {
  async init(wasmBinary) {
    const oc = await opencascade({
      print: () => {}, printErr: () => {},
      instantiateWasm: (imports, done) => {
        WebAssembly.instantiate(wasmBinary, imports).then((r) => done(r.instance, r.module));
        return {};
      },
    });
    return createOccEngine(oc);
  },
};
