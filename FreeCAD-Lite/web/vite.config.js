import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Le moteur wasm est déjà fourni en base64 (src/wasm-inline.js) : on empêche Vite de l'intégrer une seconde fois.
const noWasmUrl = {
  name: 'no-wasm-url',
  transform(code, id) {
    if (id.includes('manifold-3d') && id.endsWith('manifold.js')) {
      return code.replace('new URL("manifold.wasm",import.meta.url).href', '"manifold.wasm"');
    }
    return null;
  },
};

// Un seul fichier HTML autonome (JS, CSS et moteur wasm intégrés) : utilisable hors ligne
// dans le navigateur et chargé tel quel par l'application Android.
export default defineConfig({
  base: './',
  plugins: [noWasmUrl, viteSingleFile()],
  build: { target: 'es2020', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
