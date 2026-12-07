'use strict';
module.exports = { tmpdir: () => '/tmp', homedir: () => '/home', EOL: '\n', platform: () => 'android', cpus: () => Array.from({ length: (self.navigator && navigator.hardwareConcurrency) || 4 }, () => ({})), totalmem: () => ((self.navigator && navigator.deviceMemory) || 4) * 1073741824, freemem: () => 0 };
