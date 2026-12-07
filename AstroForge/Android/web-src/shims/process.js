'use strict';
// « process » minimal : pas de versions.node, pour que LibRaw (Emscripten) se sache dans un navigateur
const proc = { env: { ASTROFORGE_TMP: '/tmp' }, platform: 'android', versions: {}, argv: [], cwd: () => '/', nextTick: (f, ...a) => Promise.resolve().then(() => f(...a)), hrtime: { bigint: () => BigInt(Math.round(performance.now() * 1e6)) } };
export { proc as process };
