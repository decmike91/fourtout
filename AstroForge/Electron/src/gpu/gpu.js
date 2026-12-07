'use strict';
/* Fenêtre cachée de calcul GPU (version Windows) : reçoit un MessagePort relié directement au moteur de calcul. */
window.addEventListener('message', async (ev) => {
  if (!ev.data || ev.data.type !== 'gpu-port' || !ev.ports || !ev.ports[0]) return;
  const gport = ev.ports[0];
  const st = await AFGpu.init(Object.assign({}, ev.data.opts || {}, { onLost: (i) => window.gpuBridge.status(i) })).catch(e => ({ ok: false, reason: e.message }));
  window.gpuBridge.status(st);
  gport.onmessage = async (e) => {
    const { id, op, args } = e.data || {};
    try { gport.postMessage({ id, ok: true, result: op === 'info' ? AFGpu.status() : await AFGpu.run(op, args) }); }
    catch (err) { gport.postMessage({ id, ok: false, error: err.message || String(err) }); }
  };
  gport.postMessage({ type: 'status', status: st });
});
