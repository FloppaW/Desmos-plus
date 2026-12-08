/* Desmos+ 2D renderer (canvas). */
(function (G) {
'use strict';
const E = G.Engine;
const isList = Array.isArray;

function rgba(hex, a) {
  const h = (hex || '#000').replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(f, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return { step: m * p, minor: m === 2 ? 4 : 5 };
  return { step: 10 * p, minor: 5 };
}
function fmtTick(v, step) {
  if (Math.abs(v) < step * 1e-6) return '0';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-4) return v.toExponential(Math.max(0, Math.min(6, Math.round(-Math.log10(step / a))))).replace('e+', 'e');
  const dec = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return v.toFixed(Math.min(dec, 10)).replace('-', '−');
}
const safe = (f, s) => { try { const v = f(s); return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN; } catch (e) { return NaN; } };

class Graph2D {
  constructor(canvas, hooks) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.hooks = hooks || {};
    this.view = { cx: 0, cy: 0, kx: 50, ky: 50 };
    this.model = null; this.items = new Map(); this.settings = { grid: true, minor: true, axes: true, numbers: true, degrees: false };
    this.selectedId = null; this.hover = null; this.hit = []; this.pois = [];
    this.off = document.createElement('canvas');
    this.interacting = false; this._raf = 0; this._fineTimer = 0;
    this.pointers = new Map();
    this._bind();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }
  resize() {
    const r = this.cv.parentElement.getBoundingClientRect();
    this.W = Math.max(50, r.width); this.H = Math.max(50, r.height);
    this.dpr = window.devicePixelRatio || 1;
    this.cv.width = Math.round(this.W * this.dpr); this.cv.height = Math.round(this.H * this.dpr);
    this.cv.style.width = this.W + 'px'; this.cv.style.height = this.H + 'px';
    this.draw(false);
  }
  // world <-> screen
  X(x) { return (x - this.view.cx) * this.view.kx + this.W / 2; }
  Y(y) { return this.H / 2 - (y - this.view.cy) * this.view.ky; }
  wx(X) { return this.view.cx + (X - this.W / 2) / this.view.kx; }
  wy(Y) { return this.view.cy - (Y - this.H / 2) / this.view.ky; }
  bounds() { return { xmin: this.wx(0), xmax: this.wx(this.W), ymin: this.wy(this.H), ymax: this.wy(0) }; }
  // stretch=false keeps 1 unit the same size on both axes (the whole requested box stays visible);
  // stretch=true maps the box exactly onto the canvas (used when the user types ranges by hand).
  setBounds(b, stretch) {
    const v = this.view;
    v.cx = (b.xmin + b.xmax) / 2; v.cy = (b.ymin + b.ymax) / 2;
    v.kx = this.W / (b.xmax - b.xmin); v.ky = this.H / (b.ymax - b.ymin);
    if (!stretch) v.kx = v.ky = Math.min(v.kx, v.ky);
    this.request(false); this.hooks.onView && this.hooks.onView();
  }
  setModel(model, items, settings) {
    this.model = model; this.items = new Map(items.map((it) => [it.id, it]));
    if (settings) Object.assign(this.settings, settings);
    this.request(this.interacting);
  }
  request(coarse) {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(coarse); });
    if (coarse) { clearTimeout(this._fineTimer); this._fineTimer = setTimeout(() => { if (!this.interacting) this.request(false); }, 160); }
  }

  // ------------------------------------------------------------ drawing
  draw(coarse) {
    const c = this.ctx, W = this.W, H = this.H;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    this.hit = [];
    this.drawGrid();
    if (!this.model) return;
    const res = this.model.results.filter((r) => { const it = this.items.get(r.id); return it && !it.hidden && r.plots.length && !r.error; });
    const cell = coarse ? 5 : 2;
    // regions first, then curves, then points
    for (const r of res) for (const p of r.plots) if (p.type === 'implicit2' && p.conds.some((q) => q.op !== '=')) this.drawImplicit(r, p, cell, true);
    for (const r of res) for (const p of r.plots) {
      if (p.type === 'curve2') this.drawCurve(r, p, coarse);
      else if (p.type === 'implicit2' && p.conds.every((q) => q.op === '=')) this.drawImplicit(r, p, cell, false);
      else if (p.type === 'param2') this.drawParam(r, p, coarse);
      else if (p.type === 'polar') this.drawPolar(r, p, coarse);
    }
    for (const r of res) for (const p of r.plots) if (p.type === 'geom') this.drawGeom(r, p);
    this.drawPOIs();
    this.drawHover();
  }
  // Same grid step on both axes unless one axis is stretched a lot (then each needs its own).
  gridSteps() {
    const { kx, ky } = this.view, r = kx / ky;
    if (r > 1 / 4 && r < 4) { const g = niceStep(90 / Math.min(kx, ky)); return { gx: g, gy: g }; }
    return { gx: niceStep(90 / kx), gy: niceStep(90 / ky) };
  }
  drawGrid() {
    const c = this.ctx, W = this.W, H = this.H, s = this.settings;
    const { xmin, xmax, ymin, ymax } = this.bounds();
    const { gx, gy } = this.gridSteps();
    const line = (x1, y1, x2, y2) => { c.moveTo(x1, y1); c.lineTo(x2, y2); };
    c.lineWidth = 1;
    if (s.grid && s.minor) {
      c.strokeStyle = '#f0f0f0'; c.beginPath();
      const mx = gx.step / gx.minor, my = gy.step / gy.minor;
      for (let x = Math.ceil(xmin / mx) * mx; x <= xmax; x += mx) { const X = Math.round(this.X(x)) + 0.5; line(X, 0, X, H); }
      for (let y = Math.ceil(ymin / my) * my; y <= ymax; y += my) { const Y = Math.round(this.Y(y)) + 0.5; line(0, Y, W, Y); }
      c.stroke();
    }
    if (s.grid) {
      c.strokeStyle = '#dcdcdc'; c.beginPath();
      for (let x = Math.ceil(xmin / gx.step) * gx.step; x <= xmax; x += gx.step) { const X = Math.round(this.X(x)) + 0.5; line(X, 0, X, H); }
      for (let y = Math.ceil(ymin / gy.step) * gy.step; y <= ymax; y += gy.step) { const Y = Math.round(this.Y(y)) + 0.5; line(0, Y, W, Y); }
      c.stroke();
    }
    if (!s.axes) return;
    const X0 = Math.round(this.X(0)) + 0.5, Y0 = Math.round(this.Y(0)) + 0.5;
    c.strokeStyle = '#222'; c.lineWidth = 1.4; c.beginPath();
    if (X0 >= 0 && X0 <= W) line(X0, 0, X0, H);
    if (Y0 >= 0 && Y0 <= H) line(0, Y0, W, Y0);
    c.stroke();
    if (!s.numbers) return;
    c.font = '12px system-ui, -apple-system, Segoe UI, sans-serif'; c.fillStyle = '#333';
    const halo = (txt, x, y) => { c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.9)'; c.strokeText(txt, x, y); c.fillText(txt, x, y); };
    const ly = Math.min(H - 16, Math.max(4, Y0 + 4));
    c.textAlign = 'center'; c.textBaseline = 'top';
    for (let x = Math.ceil(xmin / gx.step) * gx.step; x <= xmax; x += gx.step) {
      if (Math.abs(x) < gx.step * 1e-6) continue;
      halo(fmtTick(x, gx.step), this.X(x), ly);
    }
    const lx = Math.min(W - 4, Math.max(4, X0 - 6));
    c.textAlign = X0 - 6 < 30 ? 'left' : 'right'; c.textBaseline = 'middle';
    for (let y = Math.ceil(ymin / gy.step) * gy.step; y <= ymax; y += gy.step) {
      if (Math.abs(y) < gy.step * 1e-6) continue;
      halo(fmtTick(y, gy.step), c.textAlign === 'left' ? Math.max(lx, 4) : lx, this.Y(y));
    }
    if (X0 > 0 && X0 < W && Y0 > 0 && Y0 < H) { c.textAlign = 'right'; c.textBaseline = 'top'; halo('0', X0 - 5, Y0 + 4); }
  }
  style(r) {
    const it = this.items.get(r.id) || {};
    const st = it.style || {};
    return { color: it.color || '#2d70b3', width: st.width || 2.5, dash: st.dash || 'solid', opacity: st.opacity ?? 1, fill: st.fill ?? 0.3, point: st.point || 5, label: !!st.label };
  }
  stroke(st, lines) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = rgba(st.color, st.opacity); c.lineWidth = st.width; c.lineJoin = 'round'; c.lineCap = 'round';
    c.setLineDash(st.dash === 'dashed' ? [10, 7] : st.dash === 'dotted' ? [1, 6] : []);
    c.beginPath();
    for (const L of lines) { if (L.length < 4) continue; c.moveTo(L[0], L[1]); for (let k = 2; k < L.length; k += 2) c.lineTo(L[k], L[k + 1]); }
    c.stroke(); c.restore();
  }
  // generic adaptive sampler: P(s) → [X, Y] | null
  sample(P, s0, s1, N, maxDepth) {
    const lines = [];
    let cur = null;
    const W = this.W, H = this.H, lim = 1e5, jump = Math.hypot(W, H) * 0.35;
    const brk = () => { if (cur && cur.length >= 4) lines.push(cur); cur = null; };
    const push = (p) => {
      if (!p) { brk(); return; }
      if (!cur) cur = [];
      cur.push(Math.max(-lim, Math.min(lim, p[0])), Math.max(-lim, Math.min(lim, p[1])));
    };
    const vis = (p) => p && p[0] > -W && p[0] < 2 * W && p[1] > -H && p[1] < 2 * H;
    const refine = (a, pa, b, pb, d) => {
      if (d >= maxDepth) {
        if (pa && pb && Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) > jump) brk();
        return;
      }
      if (!pa && !pb) return;
      if (pa && pb) {
        const dd = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
        if (dd < 2.5 || (!vis(pa) && !vis(pb) && dd < H * 4 && d > 2)) return;
      }
      const m = (a + b) / 2, pm = P(m);
      refine(a, pa, m, pm, d + 1); push(pm); refine(m, pm, b, pb, d + 1);
    };
    let ps = s0, pp = P(s0);
    push(pp);
    for (let i = 1; i <= N; i++) {
      const s = s0 + (s1 - s0) * i / N, p = P(s);
      refine(ps, pp, s, p, 0); push(p);
      ps = s; pp = p;
    }
    brk();
    return lines;
  }
  drawCurve(r, p, coarse) {
    const st = this.style(r);
    const fns = p.count === null ? [p.f] : Array.from({ length: p.count }, (_, k) => (s) => { const v = p.f(s); return isList(v) ? v[k] : v; });
    const b = this.bounds();
    const N = Math.ceil((p.axis === 'x' ? this.W : this.H) / (coarse ? 6 : 3));
    for (const f of fns) {
      let lines;
      if (p.axis === 'x') lines = this.sample((s) => { const v = safe(f, s); return isFinite(v) ? [this.X(s), this.Y(v)] : null; }, b.xmin, b.xmax, N, coarse ? 4 : 7);
      else lines = this.sample((s) => { const v = safe(f, s); return isFinite(v) ? [this.X(v), this.Y(s)] : null; }, b.ymin, b.ymax, N, coarse ? 4 : 7);
      this.stroke(st, lines);
      this.hit.push({ id: r.id, kind: 'curve', axis: p.axis, f, lines, multi: p.count !== null });
    }
  }
  ptFn(f, k) {
    return (s) => {
      let v; try { v = f(s); } catch (e) { return null; }
      if (isList(v)) v = v[k];
      if (!(v instanceof E.Pt)) return null;
      const [x, y] = v.c;
      return isFinite(x) && isFinite(y) ? [this.X(x), this.Y(y)] : null;
    };
  }
  drawParam(r, p, coarse) {
    const st = this.style(r), n = p.count === null ? 1 : p.count;
    for (let k = 0; k < n; k++) {
      const lines = this.sample(this.ptFn(p.f, k), p.tmin, p.tmax, coarse ? 300 : 800, coarse ? 4 : 7);
      this.stroke(st, lines);
      this.hit.push({ id: r.id, kind: 'poly', lines });
    }
  }
  drawPolar(r, p, coarse) {
    const st = this.style(r), n = p.count === null ? 1 : p.count, sc = p.deg ? Math.PI / 180 : 1;
    for (let k = 0; k < n; k++) {
      const P = (th) => { let v = safe((s) => { const q = p.f(s); return isList(q) ? q[k] : q; }, th); if (!isFinite(v)) return null; const a = th * sc; return [this.X(v * Math.cos(a)), this.Y(v * Math.sin(a))]; };
      const lines = this.sample(P, p.min, p.max, coarse ? 300 : 900, coarse ? 4 : 7);
      this.stroke(st, lines);
      this.hit.push({ id: r.id, kind: 'poly', lines });
    }
  }
  drawImplicit(r, p, cell, shade) {
    const st = this.style(r), c = this.ctx;
    const W = this.W, H = this.H;
    const nx = Math.ceil(W / cell) + 1, ny = Math.ceil(H / cell) + 1;
    const x0 = this.wx(0), y0 = this.wy(0), dx = cell / this.view.kx, dy = cell / this.view.ky;
    const grids = p.conds.map((q) => {
      const V = new Float64Array(nx * ny);
      for (let j = 0; j < ny; j++) { const y = y0 - j * dy; for (let i = 0; i < nx; i++) V[j * nx + i] = safe((xx) => q.F(xx, y), x0 + i * dx); }
      return V;
    });
    const holds = (op, v) => (op === '<' ? v < 0 : op === '<=' ? v <= 0 : op === '>' ? v > 0 : op === '>=' ? v >= 0 : Math.abs(v) < 1e-12);
    if (shade) {
      this.off.width = nx; this.off.height = ny;
      const oc = this.off.getContext('2d'), img = oc.createImageData(nx, ny), d = img.data;
      const h = (st.color || '#000').replace('#', ''), R = parseInt(h.slice(0, 2), 16), Gc = parseInt(h.slice(2, 4), 16), Bc = parseInt(h.slice(4, 6), 16);
      const A = Math.round(255 * Math.min(1, st.fill) * st.opacity);
      for (let k = 0; k < nx * ny; k++) {
        let ok = true;
        for (let q = 0; q < p.conds.length && ok; q++) ok = holds(p.conds[q].op, grids[q][k]);
        if (ok) { d[4 * k] = R; d[4 * k + 1] = Gc; d[4 * k + 2] = Bc; d[4 * k + 3] = A; }
      }
      oc.putImageData(img, 0, 0);
      c.save(); c.imageSmoothingEnabled = true;
      c.drawImage(this.off, 0, 0, nx, ny, -cell / 2, -cell / 2, nx * cell, ny * cell);
      c.restore();
    }
    p.conds.forEach((q, qi) => {
      const V = grids[qi], segs = [];
      const at = (i, j) => V[j * nx + i];
      const F = (X, Y) => safe((xx) => q.F(xx, this.wy(Y)), this.wx(X));
      const others = p.conds.filter((_, k) => k !== qi);
      const cross = (X1, Y1, v1, X2, Y2, v2) => {
        const t = v1 / (v1 - v2), X = X1 + (X2 - X1) * t, Y = Y1 + (Y2 - Y1) * t;
        const fm = F(X, Y);
        if (!(Math.abs(fm) <= Math.max(Math.abs(v1), Math.abs(v2)))) return null; // pole, not a root
        return [X, Y];
      };
      for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const a = at(i, j), b = at(i + 1, j), cc = at(i + 1, j + 1), dd = at(i, j + 1);
        if (!(isFinite(a) && isFinite(b) && isFinite(cc) && isFinite(dd))) continue;
        const sa = a > 0, sb = b > 0, sc = cc > 0, sd = dd > 0;
        if (sa === sb && sb === sc && sc === sd) continue;
        const X = i * cell, Y = j * cell;
        const top = sa !== sb ? cross(X, Y, a, X + cell, Y, b) : null;
        const right = sb !== sc ? cross(X + cell, Y, b, X + cell, Y + cell, cc) : null;
        const bottom = sd !== sc ? cross(X, Y + cell, dd, X + cell, Y + cell, cc) : null;
        const left = sa !== sd ? cross(X, Y, a, X, Y + cell, dd) : null;
        const pts = [top, right, bottom, left];
        const cnt = (sa !== sb) + (sb !== sc) + (sd !== sc) + (sa !== sd);
        if (cnt === 4) {
          const e = (a + b + cc + dd) / 4;
          if ((e > 0) === sa) { if (top && right) segs.push(top, right); if (bottom && left) segs.push(bottom, left); }
          else { if (top && left) segs.push(top, left); if (right && bottom) segs.push(right, bottom); }
        } else {
          const got = pts.filter(Boolean);
          if (got.length === 2) segs.push(got[0], got[1]);
        }
      }
      const lines = [];
      for (let k = 0; k < segs.length; k += 2) {
        if (others.length) {
          const mX = (segs[k][0] + segs[k + 1][0]) / 2, mY = (segs[k][1] + segs[k + 1][1]) / 2, mx = this.wx(mX), my = this.wy(mY);
          if (!others.every((o) => holds(o.op, safe((xx) => o.F(xx, my), mx)))) continue;
        }
        lines.push([segs[k][0], segs[k][1], segs[k + 1][0], segs[k + 1][1]]);
      }
      const strict = q.op === '<' || q.op === '>';
      const s2 = Object.assign({}, st, strict ? { dash: 'dashed' } : {});
      this.stroke(s2, lines);
      this.hit.push({ id: r.id, kind: 'poly', lines });
    });
  }
  drawGeom(r, p) {
    const st = this.style(r), c = this.ctx;
    const it = this.items.get(r.id) || {};
    const col = rgba(st.color, st.opacity);
    for (const sh of p.shapes) {
      c.save(); c.strokeStyle = col; c.fillStyle = col; c.lineWidth = st.width; c.lineCap = 'round'; c.lineJoin = 'round';
      c.setLineDash(st.dash === 'dashed' ? [10, 7] : st.dash === 'dotted' ? [1, 6] : []);
      if (sh.kind === 'vector' || sh.kind === 'segment') {
        const A = [this.X(sh.a[0]), this.Y(sh.a[1])], Bp = [this.X(sh.b[0]), this.Y(sh.b[1])];
        const len = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]);
        if (!isFinite(len)) { c.restore(); continue; }
        const hl = sh.kind === 'vector' ? Math.min(13, len * 0.45) : 0;
        const ux = (Bp[0] - A[0]) / (len || 1), uy = (Bp[1] - A[1]) / (len || 1);
        c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(Bp[0] - ux * hl * 0.8, Bp[1] - uy * hl * 0.8); c.stroke();
        if (hl > 0) {
          c.setLineDash([]); c.beginPath();
          c.moveTo(Bp[0], Bp[1]);
          c.lineTo(Bp[0] - ux * hl - uy * hl * 0.45, Bp[1] - uy * hl + ux * hl * 0.45);
          c.lineTo(Bp[0] - ux * hl + uy * hl * 0.45, Bp[1] - uy * hl - ux * hl * 0.45);
          c.closePath(); c.fill();
        }
        this.hit.push({ id: r.id, kind: 'poly', lines: [[A[0], A[1], Bp[0], Bp[1]]] });
      } else if (sh.kind === 'line' || sh.kind === 'ray') {
        const A = [this.X(sh.a[0]), this.Y(sh.a[1])], Bp = [this.X(sh.b[0]), this.Y(sh.b[1])];
        const dx = Bp[0] - A[0], dy = Bp[1] - A[1], L = Math.hypot(dx, dy) || 1, big = 4 * (this.W + this.H) / L;
        const S = sh.kind === 'ray' ? A : [A[0] - dx * big, A[1] - dy * big], T = [A[0] + dx * big, A[1] + dy * big];
        c.beginPath(); c.moveTo(S[0], S[1]); c.lineTo(T[0], T[1]); c.stroke();
        this.hit.push({ id: r.id, kind: 'poly', lines: [[S[0], S[1], T[0], T[1]]] });
      } else if (sh.kind === 'circle' || sh.kind === 'sphere') {
        c.beginPath(); c.ellipse(this.X(sh.c[0]), this.Y(sh.c[1]), Math.abs(sh.r * this.view.kx), Math.abs(sh.r * this.view.ky), 0, 0, 2 * Math.PI); c.stroke();
        const pts = []; for (let k = 0; k <= 64; k++) { const a = k / 64 * 2 * Math.PI; pts.push(this.X(sh.c[0] + sh.r * Math.cos(a)), this.Y(sh.c[1] + sh.r * Math.sin(a))); }
        this.hit.push({ id: r.id, kind: 'poly', lines: [pts] });
      } else if (sh.kind === 'polygon') {
        if (!sh.pts.length) { c.restore(); continue; }
        c.beginPath();
        sh.pts.forEach((q, k) => (k ? c.lineTo(this.X(q[0]), this.Y(q[1])) : c.moveTo(this.X(q[0]), this.Y(q[1]))));
        c.closePath();
        c.fillStyle = rgba(st.color, st.fill * st.opacity); c.fill(); c.stroke();
        const pts = []; sh.pts.concat([sh.pts[0]]).forEach((q) => pts.push(this.X(q[0]), this.Y(q[1])));
        this.hit.push({ id: r.id, kind: 'poly', lines: [pts] });
      }
      c.restore();
    }
    const rad = st.point;
    c.save();
    c.fillStyle = col;
    c.beginPath();
    for (const q of p.points) {
      const X = this.X(q[0]), Y = this.Y(q[1]);
      if (X < -20 || X > this.W + 20 || Y < -20 || Y > this.H + 20) continue;
      c.moveTo(X + rad, Y); c.arc(X, Y, rad, 0, 2 * Math.PI);
      this.hit.push({ id: r.id, kind: 'point', X, Y, x: q[0], y: q[1], single: p.points.length === 1 });
    }
    c.fill();
    if (p.connect && p.points.length > 1) { c.strokeStyle = col; c.lineWidth = st.width; c.beginPath(); p.points.forEach((q, k) => (k ? c.lineTo(this.X(q[0]), this.Y(q[1])) : c.moveTo(this.X(q[0]), this.Y(q[1])))); c.stroke(); }
    if (st.label && p.points.length <= 60) {
      c.font = '13px system-ui, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'bottom';
      for (const q of p.points) {
        const txt = (it.style && it.style.labelText) || `(${E.fmt(q[0], 4)}, ${E.fmt(q[1], 4)})`;
        c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.9)'; c.strokeText(txt, this.X(q[0]) + 8, this.Y(q[1]) - 6);
        c.fillStyle = col; c.fillText(txt, this.X(q[0]) + 8, this.Y(q[1]) - 6);
      }
    }
    c.restore();
  }

  // ------------------------------------------------------------ points of interest
  computePOIs() {
    this.pois = [];
    if (!this.model || !this.selectedId) return;
    const sel = this.hit.filter((h) => h.id === this.selectedId && h.kind === 'curve' && h.axis === 'x' && !h.multi);
    if (!sel.length) return;
    const b = this.bounds(), N = 500;
    const xs = Array.from({ length: N + 1 }, (_, i) => b.xmin + (b.xmax - b.xmin) * i / N);
    const bisect = (g, a, c) => { let ga = g(a); for (let k = 0; k < 60; k++) { const m = (a + c) / 2, gm = g(m); if ((gm > 0) === (ga > 0)) { a = m; ga = gm; } else c = m; } return (a + c) / 2; };
    const roots = (g, kind, f) => {
      let pv = safe(g, xs[0]);
      for (let i = 1; i <= N; i++) {
        const v = safe(g, xs[i]);
        if (isFinite(pv) && isFinite(v) && (pv > 0) !== (v > 0)) {
          const x = bisect(g, xs[i - 1], xs[i]);
          const gx = safe(g, x);
          if (Math.abs(gx) < 1e-6 * (1 + Math.abs(pv) + Math.abs(v))) { const y = safe(f, x); if (isFinite(y)) this.pois.push({ x, y, kind }); }
        }
        pv = v;
      }
    };
    const f = sel[0].f;
    roots(f, 'root', f);
    const df = (x) => { const h = 1e-5 * Math.max(1, Math.abs(x)); return (safe(f, x + h) - safe(f, x - h)) / (2 * h); };
    { // extrema: sign change of derivative, verified by value comparison
      let pv = df(xs[0]);
      for (let i = 1; i <= N; i++) {
        const v = df(xs[i]);
        if (isFinite(pv) && isFinite(v) && (pv > 0) !== (v > 0)) {
          const x = bisect(df, xs[i - 1], xs[i]), y = safe(f, x);
          const yl = safe(f, xs[i - 1]), yr = safe(f, xs[i]);
          if (isFinite(y) && ((y >= yl && y >= yr) || (y <= yl && y <= yr))) this.pois.push({ x, y, kind: pv > 0 ? 'max' : 'min' });
        }
        pv = v;
      }
    }
    const y0 = safe(f, 0); if (isFinite(y0) && b.xmin < 0 && b.xmax > 0) this.pois.push({ x: 0, y: y0, kind: 'y-intercept' });
    for (const h of this.hit) {
      if (h.kind !== 'curve' || h.axis !== 'x' || h.id === this.selectedId) continue;
      const g = (x) => safe(f, x) - safe(h.f, x);
      roots(g, 'intersection', f);
    }
    const seen = new Set();
    this.pois = this.pois.filter((q) => { const k = Math.round(this.X(q.x)) + ',' + Math.round(this.Y(q.y)); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 200);
  }
  drawPOIs() {
    this.computePOIs();
    const c = this.ctx;
    c.save();
    for (const q of this.pois) {
      const X = this.X(q.x), Y = this.Y(q.y);
      c.beginPath(); c.arc(X, Y, 4.5, 0, 2 * Math.PI); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#888'; c.stroke();
      this.hit.push({ id: this.selectedId, kind: 'poi', X, Y, x: q.x, y: q.y, label: q.kind });
    }
    c.restore();
  }
  drawHover() {
    const h = this.hover; if (!h) return;
    const c = this.ctx, it = this.items.get(h.id) || {}, col = it.color || '#555';
    c.save();
    c.beginPath(); c.arc(h.X, h.Y, 5.5, 0, 2 * Math.PI); c.fillStyle = col; c.fill(); c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke();
    const txt = (h.label ? h.label + '  ' : '') + `(${E.fmt(h.x, 5)}, ${E.fmt(h.y, 5)})`;
    c.font = '13px system-ui, sans-serif';
    const w = c.measureText(txt).width + 14;
    let bx = h.X + 10, by = h.Y - 34;
    if (bx + w > this.W) bx = h.X - w - 10;
    if (by < 0) by = h.Y + 12;
    c.fillStyle = 'rgba(255,255,255,.95)'; c.strokeStyle = '#ccc'; c.lineWidth = 1;
    c.beginPath(); c.roundRect ? c.roundRect(bx, by, w, 24, 5) : c.rect(bx, by, w, 24); c.fill(); c.stroke();
    c.fillStyle = '#222'; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText(txt, bx + 7, by + 12);
    c.restore();
  }
  findHit(X, Y, rad) {
    let best = null, bd = rad;
    for (const h of this.hit) {
      if (h.kind === 'point' || h.kind === 'poi') {
        const d = Math.hypot(h.X - X, h.Y - Y) - (h.kind === 'poi' ? 2 : 0);
        if (d < bd + (h.kind === 'poi' ? 3 : 0)) { bd = d; best = Object.assign({}, h); }
      }
    }
    if (best) return best;
    for (const h of this.hit) {
      if (h.kind === 'curve' && h.axis === 'x') {
        const x = this.wx(X), y = safe(h.f, x);
        if (isFinite(y)) { const d = Math.abs(this.Y(y) - Y); if (d < bd) { bd = d; best = { id: h.id, kind: 'trace', X, Y: this.Y(y), x, y }; } }
        continue;
      }
      if (h.kind === 'curve' || h.kind === 'poly') {
        for (const L of h.lines) for (let k = 0; k + 3 < L.length; k += 2) {
          const ax = L[k], ay = L[k + 1], bx = L[k + 2], by = L[k + 3];
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((X - ax) * dx + (Y - ay) * dy) / l2)) : 0;
          const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(px - X, py - Y);
          if (d < bd) { bd = d; best = { id: h.id, kind: 'trace', X: px, Y: py, x: this.wx(px), y: this.wy(py) }; }
        }
      }
    }
    return best;
  }

  // ------------------------------------------------------------ interaction
  _bind() {
    const cv = this.cv;
    cv.style.touchAction = 'none';
    let drag = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      const [X, Y] = pos(e);
      this.pointers.set(e.pointerId, [X, Y]);
      if (this.pointers.size === 2) { drag = { type: 'pinch', start: [...this.pointers.values()], view: Object.assign({}, this.view) }; return; }
      const h = this.findHit(X, Y, 10);
      if (h && h.kind === 'point' && this.hooks.canDrag && this.hooks.canDrag(h.id)) {
        drag = { type: 'point', id: h.id }; this.interacting = true; this.hover = null; return;
      }
      if (h) { this.selectedId = h.id; this.hooks.onSelect && this.hooks.onSelect(h.id); this.hover = h; drag = { type: 'trace', moved: false, X, Y }; this.request(false); return; }
      drag = { type: 'pan', X, Y, view: Object.assign({}, this.view), moved: false };
      this.interacting = true;
    });
    cv.addEventListener('pointermove', (e) => {
      const [X, Y] = pos(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [X, Y]);
      if (!drag) {
        const h = this.findHit(X, Y, 8);
        const changed = JSON.stringify(h && [h.id, Math.round(h.X), Math.round(h.Y)]) !== JSON.stringify(this.hover && [this.hover.id, Math.round(this.hover.X), Math.round(this.hover.Y)]);
        this.hover = h; cv.style.cursor = h ? (h.kind === 'point' && this.hooks.canDrag && this.hooks.canDrag(h.id) ? 'move' : 'pointer') : 'grab';
        if (changed) this.request(false);
        return;
      }
      if (drag.type === 'pinch' && this.pointers.size === 2) {
        const [p1, p2] = [...this.pointers.values()], [s1, s2] = drag.start;
        const d0 = Math.hypot(s2[0] - s1[0], s2[1] - s1[1]) || 1, d1 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1;
        const f = d1 / d0, v = drag.view;
        const mx0 = (s1[0] + s2[0]) / 2, my0 = (s1[1] + s2[1]) / 2, mx1 = (p1[0] + p2[0]) / 2, my1 = (p1[1] + p2[1]) / 2;
        const wx0 = v.cx + (mx0 - this.W / 2) / v.kx, wy0 = v.cy - (my0 - this.H / 2) / v.ky;
        this.view.kx = v.kx * f; this.view.ky = v.ky * f;
        this.view.cx = wx0 - (mx1 - this.W / 2) / this.view.kx; this.view.cy = wy0 + (my1 - this.H / 2) / this.view.ky;
        this.interacting = true; this.request(true); return;
      }
      if (drag.type === 'pan') {
        drag.moved = drag.moved || Math.hypot(X - drag.X, Y - drag.Y) > 3;
        this.view.cx = drag.view.cx - (X - drag.X) / this.view.kx;
        this.view.cy = drag.view.cy + (Y - drag.Y) / this.view.ky;
        cv.style.cursor = 'grabbing';
        this.request(true);
      } else if (drag.type === 'point') {
        let x = this.wx(X), y = this.wy(Y);
        const steps = this.gridSteps(), g = steps.gx.step / 10, gy = steps.gy.step / 10;
        const sx = Math.round(x / (g * 10)) * g * 10, sy = Math.round(y / (gy * 10)) * gy * 10;
        if (Math.abs(this.X(sx) - X) < 7) x = sx; else x = Math.round(x / g) * g;
        if (Math.abs(this.Y(sy) - Y) < 7) y = sy; else y = Math.round(y / gy) * gy;
        x = +x.toPrecision(10); y = +y.toPrecision(10);
        this.hooks.onDragPoint && this.hooks.onDragPoint(drag.id, x, y);
      } else if (drag.type === 'trace') {
        const h = this.findHit(X, Y, 40);
        if (h && h.id === this.selectedId) { this.hover = h; this.request(false); }
      }
    });
    const end = (e) => {
      this.pointers.delete(e.pointerId);
      if (drag && drag.type === 'pan' && !drag.moved) { this.selectedId = null; this.hooks.onSelect && this.hooks.onSelect(null); }
      if (drag && drag.type === 'point') this.hooks.onDragEnd && this.hooks.onDragEnd(drag.id);
      if (drag && (drag.type === 'pan' || drag.type === 'pinch')) this.hooks.onView && this.hooks.onView();
      drag = this.pointers.size ? drag : null;
      this.interacting = false; cv.style.cursor = 'grab';
      this.request(false);
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { if (!drag && this.hover) { this.hover = null; this.request(false); } });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [X, Y] = pos(e);
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
      this.zoomAt(X, Y, f, e.shiftKey ? 'x' : e.altKey ? 'y' : 'both');
      this.interacting = true; clearTimeout(this._wheelT);
      this._wheelT = setTimeout(() => { this.interacting = false; this.request(false); this.hooks.onView && this.hooks.onView(); }, 150);
    }, { passive: false });
  }
  zoomAt(X, Y, f, axis) {
    const wx = this.wx(X), wy = this.wy(Y);
    if (axis !== 'y') this.view.kx = Math.min(1e12, Math.max(1e-9, this.view.kx * f));
    if (axis !== 'x') this.view.ky = Math.min(1e12, Math.max(1e-9, this.view.ky * f));
    this.view.cx = wx - (X - this.W / 2) / this.view.kx;
    this.view.cy = wy + (Y - this.H / 2) / this.view.ky;
    this.request(true);
  }
  zoom(f) { this.zoomAt(this.W / 2, this.H / 2, f, 'both'); setTimeout(() => this.request(false), 170); this.hooks.onView && this.hooks.onView(); }
  home() { this.view = { cx: 0, cy: 0, kx: Math.min(this.W, this.H) / 22, ky: Math.min(this.W, this.H) / 22 }; this.request(false); this.hooks.onView && this.hooks.onView(); }
  snapshot() { return this.cv.toDataURL('image/png'); }
}
G.Graph2D = Graph2D;
G.rgbaHex = rgba;
})(window);
