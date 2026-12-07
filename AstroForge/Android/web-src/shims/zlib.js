'use strict';
/* zlib synchrone (PNG, TIFF deflate, XISF zlib) par pako */
const pako = require('pako');
const { Buffer } = require('buffer');
const B = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
const u = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));
module.exports = {
  inflateSync: (b) => B(pako.inflate(u(b))), deflateSync: (b, o) => B(pako.deflate(u(b), o)),
  inflateRawSync: (b) => B(pako.inflateRaw(u(b))), deflateRawSync: (b, o) => B(pako.deflateRaw(u(b), o)),
  gunzipSync: (b) => B(pako.ungzip(u(b))), gzipSync: (b) => B(pako.gzip(u(b))), unzipSync: (b) => B(pako.inflate(u(b)))
};
