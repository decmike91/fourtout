// Moteur exact (OpenCascade) en fichier séparé, copié dans la version Windows seulement.
// Le .wasm est lu par le programme Windows et passé au moteur : on évite que Vite l'intègre au script.
import { defineConfig } from 'vite';
const noWasmUrl = {
  name: 'occ-no-wasm-url',
  transform(code, id) {
    if (id.includes('replicad-opencascadejs') && id.endsWith('.js')) {
      return code.replace(/new URL\("replicad_single\.wasm",import\.meta\.url\)/g, '({href:"replicad_single.wasm"})').replace(/import\.meta\.url/g, '"file:///"');
    }
    return null;
  },
};
export default defineConfig({
  plugins: [noWasmUrl],
  build: {
    outDir: 'dist-occ',
    emptyOutDir: true,
    target: 'es2020',
    assetsInlineLimit: 0,
    lib: { entry: 'src/occ-entry.js', formats: ['iife'], name: 'FCLOccLib', fileName: () => 'occ-engine.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
