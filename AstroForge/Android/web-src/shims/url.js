'use strict';
module.exports = { pathToFileURL: (p) => ({ href: 'file://' + p, toString() { return 'file://' + p; } }), fileURLToPath: (u) => String(u).replace(/^file:\/\//, ''), URL: self.URL };
