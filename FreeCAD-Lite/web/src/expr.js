// Expressions des valeurs (atelier Conception) : paramètres nommés, unités, fonctions.
// Longueurs en mm, angles en degrés. Exemples : « 2 * largeur + 5 mm », « epaisseur / 2 », « 1 in + 3 mm »,
// « Extrusion1.length », « if(gt(L, 100), 8, 6) », « 2,5 mm » (virgule décimale).

const UNITS = {
  mm: 1, cm: 10, m: 1000, km: 1e6, um: 0.001, µm: 0.001, nm: 1e-6, in: 25.4, ft: 304.8, yd: 914.4, mil: 0.0254,
  deg: 1, '°': 1, rad: 180 / Math.PI,
};
const D2R = Math.PI / 180;
const FUNCS = {
  sin: (a) => Math.sin(a * D2R), cos: (a) => Math.cos(a * D2R), tan: (a) => Math.tan(a * D2R),
  asin: (x) => Math.asin(x) / D2R, acos: (x) => Math.acos(x) / D2R, atan: (x) => Math.atan(x) / D2R, atan2: (y, x) => Math.atan2(y, x) / D2R,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, abs: Math.abs, sign: Math.sign, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil,
  round: (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; }, trunc: Math.trunc, mod: (a, b) => a - b * Math.floor(a / b),
  exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, pow: Math.pow, hypot: Math.hypot,
  lt: (a, b) => +(a < b), le: (a, b) => +(a <= b), gt: (a, b) => +(a > b), ge: (a, b) => +(a >= b), eq: (a, b) => +(Math.abs(a - b) < 1e-9), ne: (a, b) => +(Math.abs(a - b) >= 1e-9),
};
const CONSTS = { pi: Math.PI, PI: Math.PI, e: Math.E };
export const RESERVED = new Set([...Object.keys(UNITS), ...Object.keys(FUNCS), ...Object.keys(CONSTS), 'if']);

const isIdStart = (c) => /[\p{L}_]/u.test(c);
const isId = (c) => /[\p{L}\p{N}_]/u.test(c);

// Découpe en jetons. La virgule entre deux chiffres est décimale, sauf dans les arguments d'une fonction.
export function tokenize(src) {
  const s = String(src).replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const out = [];
  const parens = []; // true = parenthèse d'appel de fonction
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      const inFn = parens.length && parens[parens.length - 1];
      while (j < s.length && (/[0-9.]/.test(s[j]) || (!inFn && s[j] === ',' && /[0-9]/.test(s[j - 1] || '') && /[0-9]/.test(s[j + 1] || '')))) j++;
      if (/[eE]/.test(s[j] || '') && /[-+0-9]/.test(s[j + 1] || '') && (/[0-9]/.test(s[j + 1]) || /[0-9]/.test(s[j + 2] || ''))) {
        j++; if (/[-+]/.test(s[j])) j++;
        while (j < s.length && /[0-9]/.test(s[j])) j++;
      }
      const txt = s.slice(i, j).replace(',', '.');
      const v = Number(txt);
      if (!Number.isFinite(v)) throw new Error(`Nombre invalide « ${s.slice(i, j)} »`);
      out.push({ t: 'num', v, pos: i });
      i = j;
      continue;
    }
    if (c === '"' && out.length && out[out.length - 1].t === 'num') { out.push({ t: 'id', v: 'in', pos: i }); i++; continue; }
    if (c === '°') { out.push({ t: 'id', v: '°', pos: i }); i++; continue; }
    if (isIdStart(c)) {
      let j = i + 1;
      while (j < s.length && (isId(s[j]) || (s[j] === '.' && isIdStart(s[j + 1] || '')))) j++;
      out.push({ t: 'id', v: s.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '==', '!='].includes(two)) { out.push({ t: 'op', v: two, pos: i }); i += 2; continue; }
    if ('+-*/^%<>(),;='.includes(c)) {
      if (c === '(') parens.push(out.length > 0 && out[out.length - 1].t === 'id' && (FUNCS[out[out.length - 1].v] || out[out.length - 1].v === 'if'));
      if (c === ')') parens.pop();
      out.push({ t: 'op', v: c === ';' ? ',' : c, pos: i });
      i++;
      continue;
    }
    throw new Error(`Caractère inattendu « ${c} »`);
  }
  return out;
}

// Analyse descendante : renvoie un arbre { k: 'num'|'ref'|'neg'|'bin'|'call'|'if', … }.
export function parse(src) {
  const toks = tokenize(src);
  if (!toks.length) throw new Error('Expression vide');
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v) => toks[i] && toks[i].t === 'op' && toks[i].v === v;
  const expect = (v) => { if (!isOp(v)) throw new Error(v === ')' ? 'Parenthèse fermante manquante' : `« ${v} » attendu`); i++; };
  const cmp = () => {
    let a = sum();
    while (toks[i]?.t === 'op' && ['<', '>', '<=', '>=', '==', '!='].includes(toks[i].v)) { const op = toks[i++].v; a = { k: 'bin', op, a, b: sum() }; }
    return a;
  };
  const sum = () => {
    let a = prod();
    while (isOp('+') || isOp('-')) { const op = toks[i++].v; a = { k: 'bin', op, a, b: prod() }; }
    return a;
  };
  const prod = () => {
    let a = unary();
    for (;;) {
      if (isOp('*') || isOp('/') || isOp('%')) { const op = toks[i++].v; a = { k: 'bin', op, a, b: unary() }; continue; }
      // Multiplication implicite d'un nombre par un paramètre ou une parenthèse : « 2 largeur », « 2(a+b) ».
      if (a.k === 'num' && (peek()?.t === 'id' && !UNITS[peek().v] || isOp('('))) { a = { k: 'bin', op: '*', a, b: unary() }; continue; }
      return a;
    }
  };
  const unary = () => {
    if (isOp('-')) { i++; return { k: 'neg', a: unary() }; }
    if (isOp('+')) { i++; return unary(); }
    return power();
  };
  const power = () => {
    const a = postfix();
    if (isOp('^')) { i++; return { k: 'bin', op: '^', a, b: unary() }; }
    return a;
  };
  const postfix = () => {
    let a = primary();
    // Unité après une valeur : « 5 mm », « (a + 2) cm », « 30° ».
    while (peek()?.t === 'id' && UNITS[peek().v] !== undefined && (a.k === 'num' || a.k === 'group' || a.k === 'unit')) {
      a = { k: 'unit', a, f: UNITS[toks[i++].v] };
    }
    // Nombre mixte : 2 1/8"
    return a;
  };
  const primary = () => {
    const t = peek();
    if (!t) throw new Error('Expression incomplète');
    if (t.t === 'num') {
      i++;
      // Nombre fractionnaire : « 2 1/8" ».
      if (toks[i]?.t === 'num' && toks[i + 1]?.t === 'op' && toks[i + 1].v === '/' && toks[i + 2]?.t === 'num') {
        const v = t.v + toks[i].v / toks[i + 2].v; i += 3; return { k: 'num', v };
      }
      return { k: 'num', v: t.v };
    }
    if (t.t === 'op' && t.v === '(') { i++; const e = cmp(); expect(')'); return { k: 'group', a: e }; }
    if (t.t === 'id') {
      i++;
      if (isOp('(')) {
        i++;
        const args = [];
        if (!isOp(')')) { args.push(cmp()); while (isOp(',')) { i++; args.push(cmp()); } }
        expect(')');
        if (t.v === 'if') { if (args.length !== 3) throw new Error('if(condition, alors, sinon) attend 3 valeurs'); return { k: 'if', args }; }
        if (!FUNCS[t.v]) throw new Error(`Fonction inconnue « ${t.v} »`);
        return { k: 'call', f: t.v, args };
      }
      if (CONSTS[t.v] !== undefined) return { k: 'num', v: CONSTS[t.v] };
      if (UNITS[t.v] !== undefined) throw new Error(`Unité « ${t.v} » sans valeur`);
      return { k: 'ref', name: t.v };
    }
    throw new Error(`« ${t.v} » inattendu`);
  };
  const tree = cmp();
  if (i < toks.length) throw new Error(`« ${toks[i].v} » inattendu`);
  return tree;
}

export function evalTree(n, resolve) {
  switch (n.k) {
    case 'num': return n.v;
    case 'group': return evalTree(n.a, resolve);
    case 'unit': return evalTree(n.a, resolve) * n.f;
    case 'neg': return -evalTree(n.a, resolve);
    case 'ref': {
      const v = resolve(n.name);
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Paramètre inconnu « ${n.name} »`);
      return v;
    }
    case 'call': return FUNCS[n.f](...n.args.map((a) => evalTree(a, resolve)));
    case 'if': return evalTree(n.args[0], resolve) ? evalTree(n.args[1], resolve) : evalTree(n.args[2], resolve);
    case 'bin': {
      const a = evalTree(n.a, resolve), b = evalTree(n.b, resolve);
      switch (n.op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': if (b === 0) throw new Error('Division par zéro'); return a / b;
        case '%': return a % b; case '^': return a ** b;
        case '<': return +(a < b); case '>': return +(a > b); case '<=': return +(a <= b); case '>=': return +(a >= b);
        case '==': return +(Math.abs(a - b) < 1e-9); case '!=': return +(Math.abs(a - b) >= 1e-9);
        default: throw new Error('Opérateur inconnu');
      }
    }
    default: throw new Error('Expression invalide');
  }
}

export function evaluate(src, resolve = () => undefined) {
  const v = evalTree(parse(src), resolve);
  if (!Number.isFinite(v)) throw new Error('Résultat non numérique');
  return v;
}

// Noms (paramètres, Objet.propriété) utilisés par une expression.
export function refsOf(src) {
  try { return tokenize(src).filter((t, k, a) => t.t === 'id' && !RESERVED.has(t.v) && !(a[k + 1]?.t === 'op' && a[k + 1].v === '(')).map((t) => t.v); } catch (e) { return []; }
}

// « nom = expression » : crée ou modifie un paramètre depuis un champ de valeur.
export function parseAssign(src) {
  const m = /^\s*([\p{L}_][\p{L}\p{N}_.]*)\s*=\s*(.+)$/u.exec(String(src));
  if (!m || m[2].startsWith('=')) return null;
  return { name: m[1], expr: m[2].trim() };
}

export function validName(n) {
  return /^[\p{L}_][\p{L}\p{N}_]*(\.[\p{L}_][\p{L}\p{N}_]*)*$/u.test(n) && !RESERVED.has(n) && n.length <= 64;
}

// Remplace un nom par un autre dans une expression (renommage d'un paramètre).
export function renameRef(src, from, to) {
  let toks;
  try { toks = tokenize(src); } catch (e) { return src; }
  let out = String(src);
  for (const t of toks.slice().reverse()) if (t.t === 'id' && t.v === from) out = out.slice(0, t.pos) + to + out.slice(t.pos + from.length);
  return out;
}

// Valeur numérique simple (« 12 », « 2,5 ») : renvoie le nombre, sinon null.
export function plainNumber(src) {
  const s = String(src).trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  return Number(s);
}
