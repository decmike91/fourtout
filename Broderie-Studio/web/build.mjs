import * as esbuild from 'esbuild';
import fs from 'fs';
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist', { recursive: true });
const commun = { bundle: true, minify: true, target: ['chrome120'], format: 'iife', logLevel: 'warning', charset: 'utf8' };
await esbuild.build({ ...commun, entryPoints: ['src/main.js'], outfile: 'dist/app.js' });
await esbuild.build({ ...commun, entryPoints: ['src/worker.js'], outfile: 'dist/worker.js' });
await esbuild.build({ ...commun, entryPoints: ['src/style.css'], outfile: 'dist/style.css' });
fs.copyFileSync('src/index.html', 'dist/index.html'); fs.cpSync('public', 'dist', { recursive: true });
console.log('dist/ construit');
