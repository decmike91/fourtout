'use strict';
/* Système de fichiers du moteur dans le navigateur (Android) :
   - fichiers choisis par l'utilisateur : objets File/Blob lus à la demande (FileReaderSync, pas de copie en mémoire) ;
   - fichiers créés (résultats, temporaires d'empilement, vidéos converties) : en mémoire.
   Implémente le sous-ensemble de « fs » utilisé par le moteur d'AstroForge. */
const { Buffer } = require('buffer');
const files = new Map();      // chemin → { blob?, data?: Uint8Array, size, mtime }
const dirs = new Set(['/']);
const fds = new Map(); let nextFd = 3;
let reader = null;
const norm = (p) => { p = String(p).replace(/\\/g, '/').replace(/\/+/g, '/'); const out = []; for (const s of p.split('/')) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); } return '/' + out.join('/'); };
const parent = (p) => norm(p).replace(/\/[^/]*$/, '') || '/';
function enoent(p) { const e = new Error(`ENOENT: fichier introuvable, ${p}`); e.code = 'ENOENT'; return e; }
function mkdirp(d) { d = norm(d); while (d !== '/' && !dirs.has(d)) { dirs.add(d); d = parent(d); } }
function entry(p) { const e = files.get(norm(p)); if (!e) throw enoent(p); return e; }
function ensureCap(e, n) {
  if (e.blob) { const b = new Uint8Array(readBlob(e.blob, 0, e.size)); e.blob = null; e.data = b; }
  if (!e.data) e.data = new Uint8Array(0);
  if (e.data.length >= n) return;
  let cap = Math.max(1024, e.data.length); while (cap < n) cap *= 2;
  const d = new Uint8Array(cap); d.set(e.data.subarray(0, e.size)); e.data = d;
}
function readBlob(blob, start, len) {
  if (!reader) reader = new FileReaderSync();
  return reader.readAsArrayBuffer(blob.slice(start, start + len));
}
function toBytes(data, enc) {
  if (typeof data === 'string') return Buffer.from(data, enc || 'utf8');
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}
function stat(e, isDir = false) {
  const mt = e ? e.mtime : new Date();
  return { size: e ? e.size : 0, mtime: mt, mtimeMs: mt.getTime(), isFile: () => !isDir, isDirectory: () => isDir, isSymbolicLink: () => false };
}

const fs = {
  /* ajout d'un fichier choisi par l'utilisateur (File/Blob) */
  addBlob(p, blob) { p = norm(p); mkdirp(parent(p)); files.set(p, { blob, size: blob.size, mtime: blob.lastModified ? new Date(blob.lastModified) : new Date() }); return p; },
  getBytes(p) { const e = entry(p); return e.blob ? new Uint8Array(readBlob(e.blob, 0, e.size)) : e.data.subarray(0, e.size); },
  getBlob(p) { const e = entry(p); return e.blob || new Blob([e.data.subarray(0, e.size)]); },
  existsSync(p) { p = norm(p); return files.has(p) || dirs.has(p); },
  statSync(p) { p = norm(p); if (dirs.has(p)) return stat(null, true); return stat(entry(p)); },
  lstatSync(p) { return fs.statSync(p); },
  fstatSync(fd) { const f = fds.get(fd); if (!f) throw new Error('EBADF'); return stat(files.get(f.path)); },
  openSync(p, flags = 'r') {
    p = norm(p);
    if (/^[wa]/.test(flags)) {
      mkdirp(parent(p));
      if (flags[0] === 'w' || !files.has(p)) files.set(p, { data: new Uint8Array(0), size: 0, mtime: new Date() });
    } else if (!files.has(p)) throw enoent(p);
    const fd = nextFd++; fds.set(fd, { path: p, pos: flags[0] === 'a' ? files.get(p).size : 0 }); return fd;
  },
  closeSync(fd) { fds.delete(fd); },
  readSync(fd, buf, offset = 0, length, position) {
    if (typeof offset === 'object' && offset) ({ offset = 0, length, position } = offset);
    const f = fds.get(fd); if (!f) throw new Error('EBADF');
    const e = files.get(f.path); if (length == null) length = buf.length - offset;
    const pos = position == null ? f.pos : Number(position);
    const n = Math.max(0, Math.min(length, e.size - pos));
    if (n > 0) {
      const dst = new Uint8Array(buf.buffer, buf.byteOffset + offset, n);
      if (e.blob) dst.set(new Uint8Array(readBlob(e.blob, pos, n))); else dst.set(e.data.subarray(pos, pos + n));
    }
    if (position == null) f.pos += n;
    return n;
  },
  writeSync(fd, data, a, b, c) {
    const f = fds.get(fd); if (!f) throw new Error('EBADF');
    let bytes, position;
    if (typeof data === 'string') { bytes = Buffer.from(data, typeof b === 'string' ? b : 'utf8'); position = a; }
    else { const src = toBytes(data); const off = a || 0, len = b == null ? src.length - off : b; bytes = src.subarray(off, off + len); position = c; }
    const e = files.get(f.path), pos = position == null ? f.pos : Number(position);
    ensureCap(e, pos + bytes.length); e.data.set(bytes, pos);
    e.size = Math.max(e.size, pos + bytes.length); e.mtime = new Date();
    if (position == null) f.pos = pos + bytes.length;
    return bytes.length;
  },
  readFileSync(p, opt) { const b = Buffer.from(fs.getBytes(p)); const enc = typeof opt === 'string' ? opt : opt && opt.encoding; return enc ? b.toString(enc) : b; },
  writeFileSync(p, data, opt) { p = norm(p); mkdirp(parent(p)); const b = toBytes(data, typeof opt === 'string' ? opt : opt && opt.encoding); const d = new Uint8Array(b.length); d.set(b); files.set(p, { data: d, size: d.length, mtime: new Date() }); },
  appendFileSync(p, data) { const fd = fs.openSync(p, 'a'); fs.writeSync(fd, typeof data === 'string' ? data : toBytes(data)); fs.closeSync(fd); },
  mkdirSync(p) { mkdirp(p); },
  mkdtempSync(prefix) { const d = norm(prefix + Math.random().toString(36).slice(2, 8)); mkdirp(d); return d; },
  readdirSync(p, opt) {
    p = norm(p); const pre = p === '/' ? '/' : p + '/', names = new Map();
    for (const k of files.keys()) if (k.startsWith(pre)) { const rest = k.slice(pre.length); const n = rest.split('/')[0]; names.set(n, names.get(n) || !rest.includes('/')); }
    for (const k of dirs) if (k.startsWith(pre) && k !== p) { const n = k.slice(pre.length).split('/')[0]; if (!names.has(n)) names.set(n, false); }
    const list = [...names.keys()].sort();
    if (opt && opt.withFileTypes) return list.map(n => ({ name: n, isFile: () => files.has(pre + n), isDirectory: () => !files.has(pre + n) }));
    return list;
  },
  rmSync(p, opt = {}) {
    p = norm(p);
    if (files.delete(p)) return;
    if (dirs.has(p)) { for (const k of [...files.keys()]) if (k.startsWith(p + '/')) files.delete(k); for (const k of [...dirs]) if (k === p || k.startsWith(p + '/')) dirs.delete(k); return; }
    if (!opt.force) throw enoent(p);
  },
  unlinkSync(p) { if (!files.delete(norm(p))) throw enoent(p); },
  renameSync(a, b) { const e = entry(a); files.delete(norm(a)); mkdirp(parent(b)); files.set(norm(b), e); },
  copyFileSync(a, b) { fs.writeFileSync(b, fs.getBytes(a)); },
  usage() { let mem = 0, n = 0; for (const e of files.values()) { n++; if (e.data) mem += e.data.length; } return { files: n, memory: mem }; }
};
fs.promises = {
  async open(p, flags = 'r') {
    const fd = fs.openSync(p, flags);
    return { fd, async read(buf, off, len, pos) { return { bytesRead: fs.readSync(fd, buf, off, len, pos), buffer: buf }; }, async write(buf, off, len, pos) { return { bytesWritten: fs.writeSync(fd, buf, off, len, pos) }; },
      async stat() { return fs.fstatSync(fd); }, async close() { fs.closeSync(fd); } };
  },
  async readFile(p, o) { return fs.readFileSync(p, o); }, async writeFile(p, d, o) { return fs.writeFileSync(p, d, o); },
  async mkdir(p) { return fs.mkdirSync(p); }, async unlink(p) { return fs.unlinkSync(p); }, async copyFile(a, b) { return fs.copyFileSync(a, b); },
  async stat(p) { return fs.statSync(p); }
};
module.exports = fs;
