'use strict';
/* exécution des scripts JavaScript de l'utilisateur (onglet Outils) */
module.exports = { runInNewContext(code, sandbox) { const keys = Object.keys(sandbox); return new Function(...keys, '"use strict"; return ' + code + ';')(...keys.map(k => sandbox[k])); } };
