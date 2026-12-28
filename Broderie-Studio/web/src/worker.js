import { generer } from './moteur/generer.js';
import { analyserImage } from './import/image.js';
onmessage = ({ data: { id, tache, args } }) => {
  try { if (tache === 'generer') { const r = generer(args); postMessage({ id, r }, [r.v.buffer]); } else if (tache === 'image') postMessage({ id, r: analyserImage(args.image, args.options) }); } catch (e) { postMessage({ id, erreur: e.message + '\n' + (e.stack || '') }); }
};
