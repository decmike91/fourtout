'use strict';
/* Calcul sur carte graphique (WebGPU), fenêtre cachée reliée directement au moteur de calcul par un MessagePort.
   Opérations (un canal Float32 w×h à la fois, mêmes formules et mêmes bords que le calcul sur processeur) :
   conv (convolution séparable), atrous (couches d'ondelettes B3), rl (Richardson-Lucy), median, bilateral, warp. */
let device = null, info = null, port = null, limits = null;
const WG = 16;

const COMMON = /* wgsl */`
struct P { w: u32, h: u32, r: i32, step: i32, a: f32, b: f32, c: f32, d: f32, e: f32, f: f32, m: u32, n: u32 };
@group(0) @binding(0) var<uniform> p: P;
fn mir(i: i32, n: i32) -> i32 { var j = i; if (j < 0) { j = -j; } if (j >= n) { j = 2 * n - 2 - j; } return clamp(j, 0, n - 1); }
fn clp(i: i32, n: i32) -> i32 { return clamp(i, 0, n - 1); }
fn nanv() -> f32 { return -3.0e38; }   // « pas de donnée » (converti en NaN par le moteur)
`;
const SHADERS = {
  convH: `${COMMON}
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> k: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let w = i32(p.w); let y = i32(g.y); let x = i32(g.x); var s = 0.0;
  for (var i = -p.r; i <= p.r; i++) { s += src[y * w + mir(x + i * p.step, w)] * k[i + p.r]; }
  dst[y * w + x] = s;
}`,
  convV: `${COMMON}
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> k: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let w = i32(p.w); let h = i32(p.h); let y = i32(g.y); let x = i32(g.x); var s = 0.0;
  for (var i = -p.r; i <= p.r; i++) { s += src[mir(y + i * p.step, h) * w + x] * k[i + p.r]; }
  dst[y * w + x] = s;
}`,
  // a = obs / max(conv, eps)
  ratio: `${COMMON}
@group(0) @binding(1) var<storage, read> obs: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> conv: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let i = g.y * p.w + g.x; dst[i] = obs[i] / max(conv[i], 1e-6);
}`,
  // est = clamp(est * corr, 0, 4)
  rlUpdate: `${COMMON}
@group(0) @binding(1) var<storage, read> corr: array<f32>;
@group(0) @binding(2) var<storage, read_write> est: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let i = g.y * p.w + g.x; est[i] = clamp(est[i] * corr[i], 0.0, 4.0);
}`,
  // couche = cur − next
  diff: `${COMMON}
@group(0) @binding(1) var<storage, read> cur: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> nxt: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let i = g.y * p.w + g.x; dst[i] = cur[i] - nxt[i];
}`,
  median: `${COMMON}
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let w = i32(p.w); let h = i32(p.h); let y = i32(g.y); let x = i32(g.x);
  var v: array<f32, 49>; var n = 0;
  for (var j = -p.r; j <= p.r; j++) { let yy = clp(y + j, h); for (var i = -p.r; i <= p.r; i++) { v[n] = src[yy * w + clp(x + i, w)]; n++; } }
  for (var i = 1; i < n; i++) { let t = v[i]; var j = i - 1; loop { if (j < 0) { break; } if (v[j] <= t) { break; } v[j + 1] = v[j]; j--; } v[j + 1] = t; }
  dst[y * w + x] = v[n / 2];
}`,
  // a = sigmaS, b = 1 / (2 sigmaR²)
  bilateral: `${COMMON}
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let w = i32(p.w); let h = i32(p.h); let y = i32(g.y); let x = i32(g.x);
  let c = src[y * w + x]; var s = 0.0; var n = 0.0; let s2 = 2.0 * p.a * p.a;
  for (var j = -p.r; j <= p.r; j++) { let yy = clp(y + j, h);
    for (var i = -p.r; i <= p.r; i++) { let v = src[yy * w + clp(x + i, w)]; let d = v - c;
      let wt = exp(-f32(i * i + j * j) / s2) * exp(-d * d * p.b); s += v * wt; n += wt; } }
  dst[y * w + x] = s / n;
}`,
  // a..f = inverse affine ; m = méthode (0 bilinéaire, 1 bicubique, 2 lanczos) ; n = largeur source, r = hauteur source
  warp: `${COMMON}
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
fn cubicW(t0: f32) -> f32 { let t = abs(t0); if (t < 1.0) { return 1.5 * t * t * t - 2.5 * t * t + 1.0; } if (t < 2.0) { return -0.5 * t * t * t + 2.5 * t * t - 4.0 * t + 2.0; } return 0.0; }
fn lanczosW(t0: f32) -> f32 { let t = abs(t0); if (t < 1e-8) { return 1.0; } if (t >= 3.0) { return 0.0; } let q = 3.14159265358979 * t; return 3.0 * sin(q) * sin(q / 3.0) / (q * q); }
fn kern(t: f32) -> f32 { if (p.m == 1u) { return cubicW(t); } return lanczosW(t); }
@compute @workgroup_size(${WG}, ${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= p.w || g.y >= p.h) { return; }
  let sw = i32(p.n); let sh = p.r; let fx = f32(g.x); let fy = f32(g.y);
  let x = p.a * fx + p.b * fy + p.c; let y = p.d * fx + p.e * fy + p.f;
  var out = nanv();
  if (p.m == 0u) {
    if (!(x < 0.0 || y < 0.0 || x > f32(sw - 1) || y > f32(sh - 1))) {
      let x0 = i32(floor(x)); let y0 = i32(floor(y)); let x1 = min(x0 + 1, sw - 1); let y1 = min(y0 + 1, sh - 1);
      let tx = x - f32(x0); let ty = y - f32(y0);
      out = (src[y0 * sw + x0] * (1.0 - tx) + src[y0 * sw + x1] * tx) * (1.0 - ty) + (src[y1 * sw + x0] * (1.0 - tx) + src[y1 * sw + x1] * tx) * ty;
    }
  } else if (!(x < -0.5 || y < -0.5 || x > f32(sw) - 0.5 || y > f32(sh) - 0.5)) {
    var R = 3; if (p.m == 1u) { R = 2; }
    let xi = i32(floor(x)); let yi = i32(floor(y)); var s = 0.0; var ws = 0.0;
    for (var j = -R + 1; j <= R; j++) { let yy = yi + j; let wy = kern(y - f32(yy)); if (wy == 0.0) { continue; } let cy = clp(yy, sh);
      for (var i = -R + 1; i <= R; i++) { let xx = xi + i; let wx = kern(x - f32(xx)); if (wx == 0.0) { continue; } let ww = wx * wy; s += src[cy * sw + clp(xx, sw)] * ww; ws += ww; } }
    if (ws != 0.0) { out = s / ws; }
  }
  dst[g.y * p.w + g.x] = out;
}`
};

const pipelines = {};
function pipeline(name) {
  if (!pipelines[name]) pipelines[name] = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: SHADERS[name] }), entryPoint: 'main' } });
  return pipelines[name];
}
const STO = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
function buffer(bytes, data) {
  const b = device.createBuffer({ size: Math.max(16, Math.ceil(bytes / 4) * 4), usage: STO });
  if (data) device.queue.writeBuffer(b, 0, data.buffer, data.byteOffset, data.byteLength);
  return b;
}
function uniform(o) {
  const ab = new ArrayBuffer(48), u = new Uint32Array(ab), i = new Int32Array(ab), f = new Float32Array(ab);
  u[0] = o.w; u[1] = o.h; i[2] = o.r | 0; i[3] = o.step || 1;
  ['a', 'b', 'c', 'd', 'e', 'f'].forEach((k, n) => { f[4 + n] = o[k] || 0; });
  u[10] = o.m || 0; u[11] = o.n || 0;
  const b = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(b, 0, ab);
  return b;
}
/* ajoute une passe au codeur : entries = [uniform, ...stockages] dans l'ordre des bindings */
function pass(enc, name, w, h, buffers) {
  const pl = pipeline(name);
  const bg = device.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: buffers.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const cp = enc.beginComputePass(); cp.setPipeline(pl); cp.setBindGroup(0, bg);
  cp.dispatchWorkgroups(Math.ceil(w / WG), Math.ceil(h / WG)); cp.end();
}
async function readback(buf, bytes) {
  const st = device.createBuffer({ size: Math.ceil(bytes / 4) * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(buf, 0, st, 0, Math.ceil(bytes / 4) * 4); device.queue.submit([enc.finish()]);
  await st.mapAsync(GPUMapMode.READ);
  const out = new Float32Array(st.getMappedRange().slice(0, bytes)); st.unmap(); st.destroy();
  return out;
}
function gaussKernel(sigma) {
  const r = Math.max(1, Math.ceil(3 * sigma)), k = new Float32Array(2 * r + 1);
  let s = 0; for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-i * i / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}
function checkSize(n) { if (n * 4 > limits.maxStorageBufferBindingSize || n * 4 > limits.maxBufferSize) throw new Error('image trop grande pour la carte graphique'); }

/* convolution séparable (dans un codeur existant) : src → dst, tmp intermédiaire */
function convInto(enc, w, h, src, tmp, dst, kbuf, r, step = 1) {
  const u = uniform({ w, h, r, step });
  pass(enc, 'convH', w, h, [u, src, tmp, kbuf]);
  pass(enc, 'convV', w, h, [u, tmp, dst, kbuf]);
  return u;
}

const OPS = {
  async conv({ a, w, h, k }) {
    checkSize(w * h);
    const n = w * h, src = buffer(n * 4, a), tmp = buffer(n * 4), dst = buffer(n * 4), kb = buffer(k.length * 4, k);
    const enc = device.createCommandEncoder(); const u = convInto(enc, w, h, src, tmp, dst, kb, (k.length - 1) >> 1); device.queue.submit([enc.finish()]);
    const out = await readback(dst, n * 4); [src, tmp, dst, kb, u].forEach(b => b.destroy()); return out;
  },
  async gaussian({ a, w, h, sigma }) { return OPS.conv({ a, w, h, k: gaussKernel(sigma) }); },
  async atrous({ a, w, h, levels = 6 }) {
    checkSize(w * h);
    const n = w * h, kb = buffer(20, new Float32Array([1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]));
    let cur = buffer(n * 4, a), next = buffer(n * 4); const tmp = buffer(n * 4), lay = buffer(n * 4);
    const layers = [], trash = [];
    for (let l = 0; l < levels; l++) {
      const enc = device.createCommandEncoder();
      trash.push(convInto(enc, w, h, cur, tmp, next, kb, 2, 1 << l));
      const u = uniform({ w, h }); trash.push(u);
      pass(enc, 'diff', w, h, [u, cur, lay, next]);
      device.queue.submit([enc.finish()]);
      layers.push(await readback(lay, n * 4));
      [cur, next] = [next, cur];
    }
    layers.push(await readback(cur, n * 4));
    [kb, cur, next, tmp, lay, ...trash].forEach(b => b.destroy());
    return layers;
  },
  async rl({ a, w, h, sigma, iterations }) {
    checkSize(w * h);
    const n = w * h, k = gaussKernel(sigma), r = (k.length - 1) >> 1, kb = buffer(k.length * 4, k);
    const obs = buffer(n * 4, a), est = buffer(n * 4, a), tmp = buffer(n * 4), conv = buffer(n * 4), ratio = buffer(n * 4);
    const u = uniform({ w, h, r, step: 1 }), u0 = uniform({ w, h });
    for (let it = 0; it < iterations; it++) {
      const enc = device.createCommandEncoder();
      pass(enc, 'convH', w, h, [u, est, tmp, kb]); pass(enc, 'convV', w, h, [u, tmp, conv, kb]);
      pass(enc, 'ratio', w, h, [u0, obs, ratio, conv]);
      pass(enc, 'convH', w, h, [u, ratio, tmp, kb]); pass(enc, 'convV', w, h, [u, tmp, conv, kb]);
      pass(enc, 'rlUpdate', w, h, [u0, conv, est]);
      device.queue.submit([enc.finish()]);
    }
    const out = await readback(est, n * 4);
    [kb, obs, est, tmp, conv, ratio, u, u0].forEach(b => b.destroy());
    return out;
  },
  async median({ a, w, h, r = 1, iterations = 1 }) {
    checkSize(w * h);
    if (r > 3) throw new Error('rayon médian > 3');
    const n = w * h; let s = buffer(n * 4, a), d = buffer(n * 4); const u = uniform({ w, h, r });
    for (let i = 0; i < iterations; i++) { const enc = device.createCommandEncoder(); pass(enc, 'median', w, h, [u, s, d]); device.queue.submit([enc.finish()]); [s, d] = [d, s]; }
    const out = await readback(s, n * 4); [s, d, u].forEach(b => b.destroy()); return out;
  },
  async bilateral({ a, w, h, sigmaS = 2, sigmaR = 0.05 }) {
    checkSize(w * h);
    const n = w * h, s = buffer(n * 4, a), d = buffer(n * 4), u = uniform({ w, h, r: Math.ceil(2 * sigmaS), a: sigmaS, b: 1 / (2 * sigmaR * sigmaR) });
    const enc = device.createCommandEncoder(); pass(enc, 'bilateral', w, h, [u, s, d]); device.queue.submit([enc.finish()]);
    const out = await readback(d, n * 4); [s, d, u].forEach(b => b.destroy()); return out;
  },
  async warp({ a, sw, sh, w, h, inv, method }) {
    checkSize(Math.max(sw * sh, w * h));
    const m = method === 'bicubique' || method === 'bicubic' ? 1 : method === 'lanczos' || method === 'lanczos3' ? 2 : 0;
    const s = buffer(sw * sh * 4, a), d = buffer(w * h * 4), u = uniform({ w, h, r: sh, n: sw, m, a: inv[0], b: inv[1], c: inv[2], d: inv[3], e: inv[4], f: inv[5] });
    const enc = device.createCommandEncoder(); pass(enc, 'warp', w, h, [u, s, d]); device.queue.submit([enc.finish()]);
    const out = await readback(d, w * h * 4); [s, d, u].forEach(b => b.destroy()); return out;
  },
  info: async () => info
};

async function init(opts = {}) {
  if (!navigator.gpu) return { ok: false, reason: 'WebGPU indisponible dans ce moteur' };
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return { ok: false, reason: 'aucune carte graphique compatible WebGPU' };
  const ai = adapter.info || {};
  const soft = adapter.isFallbackAdapter || /swiftshader|warp|llvmpipe/i.test((ai.architecture || '') + ' ' + (ai.description || '') + ' ' + (ai.device || ''));
  if (soft && !opts.allowSoftware) return { ok: false, reason: 'seulement un rendu logiciel (pas de carte graphique utilisable)', adapter: ai.description || ai.architecture };
  const want = {};
  for (const k of ['maxStorageBufferBindingSize', 'maxBufferSize', 'maxComputeWorkgroupsPerDimension']) want[k] = adapter.limits[k];
  device = await adapter.requestDevice({ requiredLimits: want });
  limits = device.limits;
  device.lost.then((l) => { info = Object.assign({}, info, { ok: false, reason: 'carte graphique perdue : ' + l.message }); device = null; window.gpuBridge.status(info); });
  info = { ok: true, vendor: ai.vendor || '', architecture: ai.architecture || '', description: ai.description || ai.device || '', software: soft,
    maxBuffer: limits.maxStorageBufferBindingSize };
  return info;
}

window.addEventListener('message', async (ev) => {
  if (!ev.data || ev.data.type !== 'gpu-port' || !ev.ports || !ev.ports[0]) return;
  port = ev.ports[0];
  const st = await init(ev.data.opts || {}).catch(e => ({ ok: false, reason: e.message }));
  info = st;
  window.gpuBridge.status(st);
  port.onmessage = async (e) => {
    const { id, op, args } = e.data || {};
    try {
      if (!device && op !== 'info') throw new Error(info && info.reason || 'carte graphique indisponible');
      if (!OPS[op]) throw new Error('opération GPU inconnue : ' + op);
      device && device.pushErrorScope('validation');
      device && device.pushErrorScope('out-of-memory');
      let result = await OPS[op](args || {});
      if (device) {
        const oom = await device.popErrorScope(), val = await device.popErrorScope();
        if (oom) throw new Error('mémoire de la carte graphique insuffisante');
        if (val) throw new Error('erreur WebGPU : ' + val.message.split('\n')[0]);
      }
      if (op === 'warp') for (let i = 0; i < result.length; i++) if (result[i] <= -1e38) result[i] = NaN;
      port.postMessage({ id, ok: true, result });
    } catch (err) { port.postMessage({ id, ok: false, error: err.message || String(err) }); }
  };
  port.postMessage({ type: 'status', status: st });
});
