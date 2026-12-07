// Harnais de test : sert www/ sur http://localhost (contexte sécurisé, comme la WebView d'Android) dans une fenêtre
// Chromium d'Electron sans aucun accès à Node — reproduit les conditions de l'application Android.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const WWW = path.join(__dirname, '..', 'www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.wasm': 'application/wasm', '.csv': 'text/csv' };
if (process.env.ASTROFORGE_GPU_SOFT) app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.whenReady().then(() => {
  const srv = http.createServer((req, res) => {
    const p = path.join(WWW, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
    if (!p.startsWith(WWW) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  }).listen(0, '127.0.0.1', () => {
    const w = new BrowserWindow({ width: Number(process.env.W || 412), height: Number(process.env.H || 900), show: true, webPreferences: { contextIsolation: true, sandbox: true } });
    w.loadURL(`http://localhost:${srv.address().port}/index.html${process.env.QUERY || ''}`);
  });
});
app.on('window-all-closed', () => app.quit());
