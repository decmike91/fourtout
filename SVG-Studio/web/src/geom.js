/* SVG Studio — noyau géométrique (sans DOM) : matrices, chemins, formes, nœuds. */
(function (root) {
  'use strict';

  // ---------- Matrices affines {a,b,c,d,e,f} ----------
  const M = {
    id: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    of: (a, b, c, d, e, f) => ({ a, b, c, d, e, f }),
    from: (m) => ({ a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f }),
    mul(m, n) { // m · n
      return {
        a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b,
        c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
        e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f,
      };
    },
    inv(m) {
      const det = m.a * m.d - m.b * m.c;
      if (!det) return M.id();
      return {
        a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det,
        e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det,
      };
    },
    apply(m, p) { return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }; },
    translate: (x, y) => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y || 0 }),
    scale: (sx, sy) => ({ a: sx, b: 0, c: 0, d: sy === undefined ? sx : sy, e: 0, f: 0 }),
    rotate(deg, cx, cy) {
      const r = deg * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
      const m = { a: cs, b: sn, c: -sn, d: cs, e: 0, f: 0 };
      if (cx || cy) return M.mul(M.mul(M.translate(cx, cy), m), M.translate(-cx, -cy));
      return m;
    },
    skewX: (deg) => ({ a: 1, b: 0, c: Math.tan(deg * Math.PI / 180), d: 1, e: 0, f: 0 }),
    skewY: (deg) => ({ a: 1, b: Math.tan(deg * Math.PI / 180), c: 0, d: 1, e: 0, f: 0 }),
    around(m, cx, cy) { return M.mul(M.mul(M.translate(cx, cy), m), M.translate(-cx, -cy)); },
    isId(m, eps) {
      eps = eps || 1e-9;
      return Math.abs(m.a - 1) < eps && Math.abs(m.b) < eps && Math.abs(m.c) < eps &&
        Math.abs(m.d - 1) < eps && Math.abs(m.e) < eps && Math.abs(m.f) < eps;
    },
    isTranslate(m, eps) {
      eps = eps || 1e-9;
      return Math.abs(m.a - 1) < eps && Math.abs(m.b) < eps && Math.abs(m.c) < eps && Math.abs(m.d - 1) < eps;
    },
    parse(str) {
      let m = M.id();
      if (!str) return m;
      const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
      let k;
      while ((k = re.exec(str))) {
        const v = (k[2].match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || []).map(Number);
        let t;
        switch (k[1]) {
          case 'matrix': t = M.of(v[0], v[1], v[2], v[3], v[4], v[5]); break;
          case 'translate': t = M.translate(v[0] || 0, v[1] || 0); break;
          case 'scale': t = M.scale(v[0], v.length > 1 ? v[1] : v[0]); break;
          case 'rotate': t = M.rotate(v[0] || 0, v[1] || 0, v[2] || 0); break;
          case 'skewX': t = M.skewX(v[0] || 0); break;
          case 'skewY': t = M.skewY(v[0] || 0); break;
        }
        m = M.mul(m, t);
      }
      return m;
    },
    toString(m) {
      if (M.isId(m)) return '';
      if (M.isTranslate(m)) return 'translate(' + fmt(m.e) + ',' + fmt(m.f) + ')';
      return 'matrix(' + [m.a, m.b, m.c, m.d, m.e, m.f].map((v) => fmt(v, 6)).join(',') + ')';
    },
    // Décomposition pour l'affichage (rotation, échelles)
    decompose(m) {
      const sx = Math.hypot(m.a, m.b);
      const det = m.a * m.d - m.b * m.c;
      const sy = sx ? det / sx : 0;
      return { rotate: Math.atan2(m.b, m.a) * 180 / Math.PI, sx, sy, tx: m.e, ty: m.f };
    },
  };

  function fmt(v, prec) {
    if (!isFinite(v)) return '0';
    const p = prec === undefined ? 3 : prec;
    let s = (+v).toFixed(p);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    return s;
  }

  // ---------- Chemins ----------
  // Représentation normalisée : segments absolus {c:'M'|'L'|'C'|'Z', ...}
  function tokenize(d) {
    const out = [];
    const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;
    let k;
    while ((k = re.exec(d || ''))) out.push(k[1] ? k[1] : parseFloat(k[2]));
    return out;
  }

  function arcToCubics(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
    // SVG 1.1 F.6.5 : conversion paramétrique, puis approximation par cubiques
    if (x1 === x2 && y1 === y2) return [];
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
    const r = phi * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    const xp = cs * dx + sn * dy, yp = -sn * dx + cs * dy;
    let lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
    if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
    const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
    const den = rx * rx * yp * yp + ry * ry * xp * xp;
    let co = Math.sqrt(Math.max(0, num / den));
    if (fa === fs) co = -co;
    const cxp = co * rx * yp / ry, cyp = -co * ry * xp / rx;
    const cx = cs * cxp - sn * cyp + (x1 + x2) / 2, cy = sn * cxp + cs * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => {
      const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      return a;
    };
    const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
    let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
    if (!fs && dt > 0) dt -= 2 * Math.PI;
    if (fs && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
    const step = dt / n, k = 4 / 3 * Math.tan(step / 4);
    const res = [];
    let t = t1;
    const pt = (tt) => ({
      x: cx + rx * Math.cos(tt) * cs - ry * Math.sin(tt) * sn,
      y: cy + rx * Math.cos(tt) * sn + ry * Math.sin(tt) * cs,
    });
    const der = (tt) => ({
      x: -rx * Math.sin(tt) * cs - ry * Math.cos(tt) * sn,
      y: -rx * Math.sin(tt) * sn + ry * Math.cos(tt) * cs,
    });
    for (let i = 0; i < n; i++) {
      const p0 = pt(t), d0 = der(t), t2 = t + step, p3 = pt(t2), d3 = der(t2);
      res.push([p0.x + k * d0.x, p0.y + k * d0.y, p3.x - k * d3.x, p3.y - k * d3.y,
        i === n - 1 ? x2 : p3.x, i === n - 1 ? y2 : p3.y]);
      t = t2;
    }
    return res;
  }

  function parsePath(d) {
    const tk = tokenize(d);
    const segs = [];
    let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, lcx = null, lcy = null, lqx = null, lqy = null;
    const num = () => { const v = tk[i++]; return typeof v === 'number' ? v : NaN; };
    while (i < tk.length) {
      if (typeof tk[i] === 'string') cmd = tk[i++];
      else if (cmd === null) { i++; continue; }
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      let prevC = segs.length ? segs[segs.length - 1].c : null;
      if (C === 'Z') {
        segs.push({ c: 'Z' });
        x = sx; y = sy; lcx = lqx = null;
        // Z sans nombres : la commande suivante est obligatoirement une lettre
        cmd = null;
        continue;
      }
      if (typeof tk[i] !== 'number') { cmd = null; continue; }
      if (C === 'M') {
        let nx = num(), ny = num();
        if (rel) { nx += x; ny += y; }
        segs.push({ c: 'M', x: nx, y: ny });
        x = sx = nx; y = sy = ny; lcx = lqx = null;
        cmd = rel ? 'l' : 'L';
        continue;
      }
      if (prevC === 'Z' || prevC === null) {
        // Après Z, un tracé repart du point de départ : on insère un M implicite
        segs.push({ c: 'M', x, y });
      }
      if (C === 'L') {
        let nx = num(), ny = num();
        if (rel) { nx += x; ny += y; }
        segs.push({ c: 'L', x: nx, y: ny }); x = nx; y = ny; lcx = lqx = null;
      } else if (C === 'H') {
        let nx = num(); if (rel) nx += x;
        segs.push({ c: 'L', x: nx, y }); x = nx; lcx = lqx = null;
      } else if (C === 'V') {
        let ny = num(); if (rel) ny += y;
        segs.push({ c: 'L', x, y: ny }); y = ny; lcx = lqx = null;
      } else if (C === 'C' || C === 'S') {
        let x1, y1;
        if (C === 'C') { x1 = num(); y1 = num(); if (rel) { x1 += x; y1 += y; } }
        else if (lcx !== null) { x1 = 2 * x - lcx; y1 = 2 * y - lcy; }
        else { x1 = x; y1 = y; }
        let x2 = num(), y2 = num(), nx = num(), ny = num();
        if (rel) { x2 += x; y2 += y; nx += x; ny += y; }
        segs.push({ c: 'C', x1, y1, x2, y2, x: nx, y: ny });
        lcx = x2; lcy = y2; lqx = null; x = nx; y = ny;
      } else if (C === 'Q' || C === 'T') {
        let qx, qy;
        if (C === 'Q') { qx = num(); qy = num(); if (rel) { qx += x; qy += y; } }
        else if (lqx !== null) { qx = 2 * x - lqx; qy = 2 * y - lqy; }
        else { qx = x; qy = y; }
        let nx = num(), ny = num();
        if (rel) { nx += x; ny += y; }
        segs.push({ c: 'C', x1: x + 2 / 3 * (qx - x), y1: y + 2 / 3 * (qy - y), x2: nx + 2 / 3 * (qx - nx), y2: ny + 2 / 3 * (qy - ny), x: nx, y: ny });
        lqx = qx; lqy = qy; lcx = null; x = nx; y = ny;
      } else if (C === 'A') {
        const rx = num(), ry = num(), phi = num(), fa = num(), fs = num();
        let nx = num(), ny = num();
        if (rel) { nx += x; ny += y; }
        for (const c of arcToCubics(x, y, rx, ry, phi, !!fa, !!fs, nx, ny)) {
          segs.push({ c: 'C', x1: c[0], y1: c[1], x2: c[2], y2: c[3], x: c[4], y: c[5] });
        }
        x = nx; y = ny; lcx = lqx = null;
      } else { i++; }
      const ls = segs[segs.length - 1];
      if (ls && ls.c !== 'Z' && (isNaN(ls.x) || isNaN(ls.y) || (ls.c === 'C' && (isNaN(ls.x1) || isNaN(ls.y2))))) { segs.pop(); break; }
    }
    return segs;
  }

  function serializePath(segs, prec) {
    const p = prec === undefined ? 3 : prec;
    const f = (v) => fmt(v, p);
    let out = [];
    for (const s of segs) {
      if (s.c === 'M') out.push('M ' + f(s.x) + ',' + f(s.y));
      else if (s.c === 'L') out.push('L ' + f(s.x) + ',' + f(s.y));
      else if (s.c === 'C') out.push('C ' + f(s.x1) + ',' + f(s.y1) + ' ' + f(s.x2) + ',' + f(s.y2) + ' ' + f(s.x) + ',' + f(s.y));
      else if (s.c === 'Z') out.push('Z');
    }
    return out.join(' ');
  }

  function transformSegs(segs, m) {
    return segs.map((s) => {
      if (s.c === 'Z') return { c: 'Z' };
      const p = M.apply(m, s);
      if (s.c === 'C') {
        const p1 = M.apply(m, { x: s.x1, y: s.y1 }), p2 = M.apply(m, { x: s.x2, y: s.y2 });
        return { c: 'C', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y };
      }
      return { c: s.c, x: p.x, y: p.y };
    });
  }

  function segsBBox(segs) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
    let px = 0, py = 0;
    for (const s of segs) {
      if (s.c === 'Z') continue;
      if (s.c === 'C') {
        // extrema exacts de la cubique
        for (const t of cubicExtrema(px, s.x1, s.x2, s.x)) add(bez(px, s.x1, s.x2, s.x, t), bez(py, s.y1, s.y2, s.y, t));
        for (const t of cubicExtrema(py, s.y1, s.y2, s.y)) add(bez(px, s.x1, s.x2, s.x, t), bez(py, s.y1, s.y2, s.y, t));
      }
      add(s.x, s.y); px = s.x; py = s.y;
    }
    if (x0 === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  function bez(a, b, c, d, t) { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; }
  function cubicExtrema(a, b, c, d) {
    const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), Cc = b - a, res = [];
    if (Math.abs(A) < 1e-12) { if (Math.abs(B) > 1e-12) res.push(-Cc / B); }
    else {
      const disc = B * B - 4 * A * Cc;
      if (disc >= 0) { const s = Math.sqrt(disc); res.push((-B + s) / (2 * A), (-B - s) / (2 * A)); }
    }
    return res.filter((t) => t > 0 && t < 1);
  }

  // ---------- Formes → chemin ----------
  const K = 0.5522847498307936;
  function ellipseSegs(cx, cy, rx, ry) {
    const ox = rx * K, oy = ry * K;
    return [
      { c: 'M', x: cx + rx, y: cy },
      { c: 'C', x1: cx + rx, y1: cy + oy, x2: cx + ox, y2: cy + ry, x: cx, y: cy + ry },
      { c: 'C', x1: cx - ox, y1: cy + ry, x2: cx - rx, y2: cy + oy, x: cx - rx, y: cy },
      { c: 'C', x1: cx - rx, y1: cy - oy, x2: cx - ox, y2: cy - ry, x: cx, y: cy - ry },
      { c: 'C', x1: cx + ox, y1: cy - ry, x2: cx + rx, y2: cy - oy, x: cx + rx, y: cy },
      { c: 'Z' },
    ];
  }
  function rectSegs(x, y, w, h, rx, ry) {
    rx = Math.min(Math.abs(rx || 0), w / 2); ry = Math.min(Math.abs(ry || 0), h / 2);
    if (!rx || !ry) return [{ c: 'M', x, y }, { c: 'L', x: x + w, y }, { c: 'L', x: x + w, y: y + h }, { c: 'L', x, y: y + h }, { c: 'Z' }];
    const ox = rx * (1 - K), oy = ry * (1 - K);
    return [
      { c: 'M', x: x + rx, y },
      { c: 'L', x: x + w - rx, y },
      { c: 'C', x1: x + w - ox, y1: y, x2: x + w, y2: y + oy, x: x + w, y: y + ry },
      { c: 'L', x: x + w, y: y + h - ry },
      { c: 'C', x1: x + w, y1: y + h - oy, x2: x + w - ox, y2: y + h, x: x + w - rx, y: y + h },
      { c: 'L', x: x + rx, y: y + h },
      { c: 'C', x1: x + ox, y1: y + h, x2: x, y2: y + h - oy, x, y: y + h - ry },
      { c: 'L', x, y: y + ry },
      { c: 'C', x1: x, y1: y + oy, x2: x + ox, y2: y, x: x + rx, y },
      { c: 'Z' },
    ];
  }
  function pointsSegs(pts, close) {
    const v = (pts || '').match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const segs = [];
    for (let i = 0; i + 1 < v.length; i += 2) segs.push({ c: i ? 'L' : 'M', x: +v[i], y: +v[i + 1] });
    if (close && segs.length) segs.push({ c: 'Z' });
    return segs;
  }
  /** attrs : fonction (nom) => valeur numérique ou chaîne */
  function shapeSegs(tag, attr) {
    const n = (k) => parseFloat(attr(k)) || 0;
    switch (tag) {
      case 'path': return parsePath(attr('d'));
      case 'rect': {
        let rx = attr('rx'), ry = attr('ry');
        rx = rx == null || rx === '' ? null : parseFloat(rx); ry = ry == null || ry === '' ? null : parseFloat(ry);
        if (rx == null) rx = ry || 0; if (ry == null) ry = rx || 0;
        return rectSegs(n('x'), n('y'), n('width'), n('height'), rx, ry);
      }
      case 'circle': return ellipseSegs(n('cx'), n('cy'), n('r'), n('r'));
      case 'ellipse': return ellipseSegs(n('cx'), n('cy'), n('rx'), n('ry'));
      case 'line': return [{ c: 'M', x: n('x1'), y: n('y1') }, { c: 'L', x: n('x2'), y: n('y2') }];
      case 'polyline': return pointsSegs(attr('points'), false);
      case 'polygon': return pointsSegs(attr('points'), true);
    }
    return null;
  }

  // ---------- Étoiles, polygones, spirales ----------
  function starSegs(cx, cy, r, corners, ratio, isPolygon, rotDeg, rounded) {
    corners = Math.max(3, Math.round(corners));
    const pts = [];
    const rot = (rotDeg || 0) * Math.PI / 180 - Math.PI / 2;
    const n = isPolygon ? corners : corners * 2;
    for (let i = 0; i < n; i++) {
      const rr = isPolygon || i % 2 === 0 ? r : r * ratio;
      const a = rot + i * 2 * Math.PI / n;
      pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) });
    }
    if (!rounded) {
      const s = pts.map((p, i) => ({ c: i ? 'L' : 'M', x: p.x, y: p.y }));
      s.push({ c: 'Z' });
      return s;
    }
    // Arrondi : poignées tangentes (style Inkscape « rounded »)
    const segs = [{ c: 'M', x: pts[0].x, y: pts[0].y }];
    const tan = pts.map((p, i) => {
      const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
      return { x: (b.x - a.x) * rounded / 2, y: (b.y - a.y) * rounded / 2 };
    });
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n], tp = tan[i], tq = tan[(i + 1) % n];
      segs.push({ c: 'C', x1: p.x + tp.x, y1: p.y + tp.y, x2: q.x - tq.x, y2: q.y - tq.y, x: q.x, y: q.y });
    }
    segs.push({ c: 'Z' });
    return segs;
  }

  function spiralSegs(cx, cy, r, turns, divergence, inner) {
    turns = Math.max(0.5, turns); divergence = Math.max(0.05, divergence || 1); inner = inner || 0;
    const total = turns * 2 * Math.PI, steps = Math.max(8, Math.ceil(turns * 8));
    const rad = (t) => r * (inner + (1 - inner) * Math.pow(t, divergence));
    const pt = (t) => { const a = t * total, rr = rad(t); return { x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) }; };
    const der = (t) => {
      const h = 1e-4, a = pt(Math.max(0, t - h)), b = pt(Math.min(1, t + h));
      const dt = Math.min(1, t + h) - Math.max(0, t - h);
      return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
    };
    const segs = [];
    const p0 = pt(0);
    segs.push({ c: 'M', x: p0.x, y: p0.y });
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps, t1 = (i + 1) / steps, k = (t1 - t0) / 3;
      const a = pt(t0), b = pt(t1), da = der(t0), db = der(t1);
      segs.push({ c: 'C', x1: a.x + da.x * k, y1: a.y + da.y * k, x2: b.x - db.x * k, y2: b.y - db.y * k, x: b.x, y: b.y });
    }
    return segs;
  }

  // ---------- Modèle de nœuds pour l'outil Nœuds ----------
  // subpaths: [{closed, nodes:[{x,y,hin:{x,y}|null,hout:{x,y}|null,type:'cusp'|'smooth'|'symm'}]}]
  function segsToNodes(segs) {
    const subs = [];
    let cur = null;
    for (const s of segs) {
      if (s.c === 'M') { cur = { closed: false, nodes: [{ x: s.x, y: s.y, hin: null, hout: null }] }; subs.push(cur); }
      else if (!cur) continue;
      else if (s.c === 'L') cur.nodes.push({ x: s.x, y: s.y, hin: null, hout: null });
      else if (s.c === 'C') {
        const last = cur.nodes[cur.nodes.length - 1];
        last.hout = { x: s.x1, y: s.y1 };
        cur.nodes.push({ x: s.x, y: s.y, hin: { x: s.x2, y: s.y2 }, hout: null });
      } else if (s.c === 'Z') {
        cur.closed = true;
        const ns = cur.nodes;
        if (ns.length > 1) {
          const f = ns[0], l = ns[ns.length - 1];
          if (Math.abs(f.x - l.x) < 1e-6 && Math.abs(f.y - l.y) < 1e-6) { f.hin = l.hin; ns.pop(); }
        }
        cur = { closed: false, nodes: [{ x: ns[0].x, y: ns[0].y, hin: null, hout: null }], implicit: true };
        subs.push(cur);
      }
    }
    // retire les sous-chemins implicites vides créés après Z
    const res = subs.filter((sp) => !(sp.implicit && sp.nodes.length === 1));
    for (const sp of res) {
      delete sp.implicit;
      for (const n of sp.nodes) n.type = nodeType(n);
    }
    return res;
  }
  function nodeType(n) {
    if (!n.hin || !n.hout) return 'cusp';
    const ax = n.hin.x - n.x, ay = n.hin.y - n.y, bx = n.hout.x - n.x, by = n.hout.y - n.y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-9 || lb < 1e-9) return 'cusp';
    const cross = (ax * by - ay * bx) / (la * lb), dot = (ax * bx + ay * by) / (la * lb);
    if (Math.abs(cross) < 0.02 && dot < 0) return Math.abs(la - lb) < 1e-3 * Math.max(la, lb) ? 'symm' : 'smooth';
    return 'cusp';
  }
  function nodesToSegs(subs) {
    const segs = [];
    for (const sp of subs) {
      const ns = sp.nodes;
      if (!ns.length) continue;
      segs.push({ c: 'M', x: ns[0].x, y: ns[0].y });
      const seg = (a, b) => {
        if (!a.hout && !b.hin) segs.push({ c: 'L', x: b.x, y: b.y });
        else {
          const h1 = a.hout || a, h2 = b.hin || b;
          segs.push({ c: 'C', x1: h1.x, y1: h1.y, x2: h2.x, y2: h2.y, x: b.x, y: b.y });
        }
      };
      for (let i = 1; i < ns.length; i++) seg(ns[i - 1], ns[i]);
      if (sp.closed) {
        const a = ns[ns.length - 1], b = ns[0];
        if (a.hout || b.hin) seg(a, b);
        segs.push({ c: 'Z' });
      }
    }
    return segs;
  }

  function splitSubpaths(segs) {
    const out = [];
    let cur = null;
    for (const s of segs) {
      if (s.c === 'M') { cur = [s]; out.push(cur); }
      else if (cur) cur.push(s);
    }
    return out.filter((sp) => sp.length > 1);
  }

  function reverseSegs(segs) {
    const subs = segsToNodes(segs);
    for (const sp of subs) {
      sp.nodes.reverse();
      for (const n of sp.nodes) { const t = n.hin; n.hin = n.hout; n.hout = t; }
      if (sp.closed) sp.nodes.unshift(sp.nodes.pop());
    }
    return nodesToSegs(subs);
  }

  // Point sur une cubique & découpe (De Casteljau) pour l'insertion de nœud
  function splitCubic(p0, p1, p2, p3, t) {
    const lerp = (a, b) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const a = lerp(p0, p1), b = lerp(p1, p2), c = lerp(p2, p3), d = lerp(a, b), e = lerp(b, c), f = lerp(d, e);
    return [[p0, a, d, f], [f, e, c, p3]];
  }

  // ---------- Unités ----------
  const UNITS = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, q: 96 / 101.6 };
  function parseLength(s) {
    const m = /^\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(s || '');
    if (!m) return null;
    return { value: parseFloat(m[1]), unit: (m[2] || 'px').toLowerCase() };
  }
  function toPx(s) {
    const l = parseLength(s);
    if (!l) return null;
    if (l.unit === '%') return null;
    return l.value * (UNITS[l.unit] || 1);
  }

  // ---------- Couleurs ----------
  const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000', olive: '#808000', lime: '#00ff00', teal: '#008080', navy: '#000080', purple: '#800080', orange: '#ffa500', pink: '#ffc0cb', brown: '#a52a2a', gold: '#ffd700' };
  function parseColor(s) {
    if (!s) return null;
    s = String(s).trim().toLowerCase();
    if (NAMED[s]) s = NAMED[s];
    let m;
    if ((m = /^#([0-9a-f]{3,8})$/.exec(s))) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
      if (h.length !== 6 && h.length !== 8) return null;
      return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
    }
    if ((m = /^rgba?\(([^)]*)\)$/.exec(s))) {
      const v = m[1].split(/[\s,\/]+/).filter(Boolean);
      const c = (x) => (x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x));
      return { r: Math.round(c(v[0])), g: Math.round(c(v[1])), b: Math.round(c(v[2])), a: v[3] !== undefined ? (v[3].endsWith('%') ? parseFloat(v[3]) / 100 : parseFloat(v[3])) : 1 };
    }
    return null;
  }
  function toHex(c) {
    const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + h(c.r) + h(c.g) + h(c.b);
  }
  function rgb2hsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return { h, s: mx ? d / mx : 0, v: mx };
  }
  function hsv2rgb(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  }

  // ---------- Style CSS en ligne ----------
  function parseStyle(s) {
    const o = {};
    (s || '').split(';').forEach((kv) => {
      const i = kv.indexOf(':');
      if (i > 0) { const k = kv.slice(0, i).trim(); if (k) o[k] = kv.slice(i + 1).trim(); }
    });
    return o;
  }
  function styleToString(o) {
    return Object.keys(o).filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== '').map((k) => k + ':' + o[k]).join(';');
  }

  const Geom = {
    M, fmt, parsePath, serializePath, transformSegs, segsBBox, arcToCubics, shapeSegs, ellipseSegs, rectSegs,
    starSegs, spiralSegs, segsToNodes, nodesToSegs, nodeType, splitSubpaths, reverseSegs, splitCubic,
    UNITS, parseLength, toPx, parseColor, toHex, rgb2hsv, hsv2rgb, parseStyle, styleToString,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Geom;
  else root.Geom = Geom;
})(typeof globalThis !== 'undefined' ? globalThis : this);
