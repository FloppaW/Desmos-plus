/* Desmos+ 3D renderer (Three.js, bundled as window.THREE). Data box maps to a world cube of half-size S. */
(function (G) {
'use strict';
const E = G.Engine;
const isList = Array.isArray;
const S = 5;
const safe = (f, ...a) => { try { const v = f(...a); return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN; } catch (e) { return NaN; } };
const safeV = (f, ...a) => { try { return f(...a); } catch (e) { return null; } };
function nice(raw) { const p = Math.pow(10, Math.floor(Math.log10(raw))); for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p; return 10 * p; }
const CO = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const TETS = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];

class Graph3D {
  constructor(container, hooks) {
    const T = G.THREE;
    this.T = T; this.el = container; this.hooks = hooks || {};
    this.box = { xmin: -10, xmax: 10, ymin: -10, ymax: 10, zmin: -10, zmax: 10 };
    this.settings = { grid: true, axes: true, numbers: true, autoRotate: false, quality: 1 };
    this.renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(0xffffff, 1);
    container.appendChild(this.renderer.domElement);
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(38, 1, 0.1, 500);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(17, -21, 13);
    this.controls = new T.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false; this.controls.enableZoom = false; this.controls.enableDamping = true; this.controls.dampingFactor = 0.12; this.controls.rotateSpeed = 0.8;
    this.controls.addEventListener('change', () => this.render());
    this.scene.add(new T.AmbientLight(0xffffff, 0.75));
    const hemi = new T.HemisphereLight(0xffffff, 0x8899aa, 0.35); hemi.position.set(0, 0, 1); this.scene.add(hemi);
    this.dir = new T.DirectionalLight(0xffffff, 0.9); this.scene.add(this.dir);
    this.clip = [new T.Plane(new T.Vector3(-1, 0, 0), S + 1e-3), new T.Plane(new T.Vector3(1, 0, 0), S + 1e-3), new T.Plane(new T.Vector3(0, -1, 0), S + 1e-3), new T.Plane(new T.Vector3(0, 1, 0), S + 1e-3), new T.Plane(new T.Vector3(0, 0, -1), S + 1e-3), new T.Plane(new T.Vector3(0, 0, 1), S + 1e-3)];
    this.frame = new T.Group(); this.plots = new T.Group();
    this.scene.add(this.frame, this.plots);
    this.lineMats = new Set(); this.texCache = new Map();
    this.model = null; this.items = new Map();
    this._raf = 0; this._loop = this._loop.bind(this);
    new ResizeObserver(() => this.resize()).observe(container);
    this.renderer.domElement.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.scaleBox(Math.exp(e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), true);
    }, { passive: false });
    this.resize();
    this.buildFrame();
    requestAnimationFrame(this._loop);
  }
  _loop() {
    requestAnimationFrame(this._loop);
    if (!this.el.offsetParent) return;
    this.controls.autoRotate = !!this.settings.autoRotate;
    const changed = this.controls.update();
    if (changed || this._dirty) { this._dirty = false; this._render(); }
  }
  render() { this._dirty = true; }
  _render() {
    this.dir.position.copy(this.camera.position).add(new this.T.Vector3(4, -2, 10));
    this.renderer.render(this.scene, this.camera);
  }
  resize() {
    const r = this.el.getBoundingClientRect();
    const w = Math.max(50, r.width), h = Math.max(50, r.height);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    for (const m of this.lineMats) m.resolution.set(w, h);
    this.render();
  }
  // data → world
  wv(x, y, z) {
    const b = this.box;
    return [((x - b.xmin) / (b.xmax - b.xmin) * 2 - 1) * S, ((y - b.ymin) / (b.ymax - b.ymin) * 2 - 1) * S, ((z - b.zmin) / (b.zmax - b.zmin) * 2 - 1) * S];
  }
  scaleBox(f, interactive) {
    const b = this.box;
    for (const a of ['x', 'y', 'z']) {
      const c = (b[a + 'min'] + b[a + 'max']) / 2, h = (b[a + 'max'] - b[a + 'min']) / 2 * f;
      b[a + 'min'] = c - h; b[a + 'max'] = c + h;
    }
    this.buildFrame();
    this.rebuild(interactive);
    clearTimeout(this._wt);
    if (interactive) this._wt = setTimeout(() => { this.rebuild(false); this.hooks.onView && this.hooks.onView(); }, 180);
    else this.hooks.onView && this.hooks.onView();
  }
  setBox(b) { Object.assign(this.box, b); this.buildFrame(); this.rebuild(false); }
  home() { this.box = { xmin: -10, xmax: 10, ymin: -10, ymax: 10, zmin: -10, zmax: 10 }; this.camera.position.set(17, -21, 13); this.controls.target.set(0, 0, 0); this.buildFrame(); this.rebuild(false); this.hooks.onView && this.hooks.onView(); }
  zoom(f) { this.scaleBox(1 / f, false); }

  // ------------------------------------------------------------ helpers
  lineMat(color, width, opts) {
    const T = this.T;
    const m = new T.LineMaterial(Object.assign({ color: new T.Color(color), linewidth: width, worldUnits: false, transparent: true }, opts || {}));
    const r = this.el.getBoundingClientRect();
    m.resolution.set(Math.max(50, r.width), Math.max(50, r.height));
    this.lineMats.add(m);
    return m;
  }
  segments(pos, color, width, clip, opts) { // pos: flat array of pairs of world points
    const T = this.T;
    if (!pos.length) return null;
    const g = new T.LineSegmentsGeometry(); g.setPositions(pos);
    const m = this.lineMat(color, width, opts);
    if (clip) m.clippingPlanes = this.clip;
    return new T.LineSegments2(g, m);
  }
  polyline(pos, color, width, opts) {
    const T = this.T;
    if (pos.length < 6) return null;
    const g = new T.LineGeometry(); g.setPositions(pos);
    const m = this.lineMat(color, width, opts); m.clippingPlanes = this.clip;
    const l = new T.Line2(g, m); l.computeLineDistances();
    return l;
  }
  label(text, color, size) {
    const T = this.T;
    const key = text + '|' + color;
    let tex = this.texCache.get(key);
    if (!tex) {
      const c = document.createElement('canvas'), ctx = c.getContext('2d'), fs = 64;
      ctx.font = `${fs}px system-ui, sans-serif`;
      const w = Math.ceil(ctx.measureText(text).width) + 16;
      c.width = w; c.height = fs + 16;
      ctx.font = `${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeText(text, w / 2, c.height / 2);
      ctx.fillStyle = color; ctx.fillText(text, w / 2, c.height / 2);
      tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace; tex.userData = { aspect: w / c.height };
      this.texCache.set(key, tex);
    }
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
    sp.scale.set(size * tex.userData.aspect, size, 1);
    return sp;
  }
  clear(group) {
    for (const o of [...group.children]) {
      group.remove(o);
      o.traverse((n) => {
        if (n.geometry) n.geometry.dispose();
        if (n.material) { (isList(n.material) ? n.material : [n.material]).forEach((m) => { this.lineMats.delete(m); if (m.map && !this.texCache.size) m.map.dispose(); m.dispose(); }); }
      });
    }
  }
  buildFrame() {
    const T = this.T, b = this.box, st = this.settings;
    this.clear(this.frame);
    // bounding box edges
    const c = [-S, S], e = [];
    for (const y of c) for (const z of c) e.push(-S, y, z, S, y, z);
    for (const x of c) for (const z of c) e.push(x, -S, z, x, S, z);
    for (const x of c) for (const y of c) e.push(x, y, -S, x, y, S);
    this.frame.add(this.segments(e, '#c8c8c8', 1));
    const step = nice((b.xmax - b.xmin) / 8), stepy = nice((b.ymax - b.ymin) / 8), stepz = nice((b.zmax - b.zmin) / 8);
    const z0 = b.zmin <= 0 && b.zmax >= 0 ? 0 : b.zmin;
    if (st.grid) {
      const g = [];
      for (let x = Math.ceil(b.xmin / step) * step; x <= b.xmax + 1e-9; x += step) { const p = this.wv(x, b.ymin, z0), q = this.wv(x, b.ymax, z0); g.push(...p, ...q); }
      for (let y = Math.ceil(b.ymin / stepy) * stepy; y <= b.ymax + 1e-9; y += stepy) { const p = this.wv(b.xmin, y, z0), q = this.wv(b.xmax, y, z0); g.push(...p, ...q); }
      this.frame.add(this.segments(g, '#e3e3e3', 1));
    }
    if (st.axes) {
      const a = [];
      const o = [Math.min(Math.max(0, b.xmin), b.xmax), Math.min(Math.max(0, b.ymin), b.ymax), Math.min(Math.max(0, b.zmin), b.zmax)];
      a.push(...this.wv(b.xmin, o[1], o[2]), ...this.wv(b.xmax, o[1], o[2]));
      a.push(...this.wv(o[0], b.ymin, o[2]), ...this.wv(o[0], b.ymax, o[2]));
      a.push(...this.wv(o[0], o[1], b.zmin), ...this.wv(o[0], o[1], b.zmax));
      this.frame.add(this.segments(a, '#333333', 2));
      const names = [['x', this.wv(b.xmax, o[1], o[2]), [0.55, 0, 0]], ['y', this.wv(o[0], b.ymax, o[2]), [0, 0.55, 0]], ['z', this.wv(o[0], o[1], b.zmax), [0, 0, 0.55]]];
      for (const [n, p, d] of names) { const s = this.label(n, '#222', 0.62); s.position.set(p[0] + d[0], p[1] + d[1], p[2] + d[2]); this.frame.add(s); }
      if (st.numbers) {
        const fmt = (v, s) => (Math.abs(v) < s * 1e-6 ? null : E.fmt(+v.toPrecision(10)));
        const ticks = (axis, s0, mn, mx, place) => {
          for (let v = Math.ceil(mn / s0) * s0; v <= mx + 1e-9; v += s0 * 2) {
            const t = fmt(v, s0); if (!t) continue;
            const sp = this.label(t, '#666', 0.36); const p = place(v); sp.position.set(p[0], p[1], p[2]); this.frame.add(sp);
          }
        };
        ticks('x', step, b.xmin, b.xmax, (v) => { const p = this.wv(v, o[1], o[2]); return [p[0], p[1] - 0.35, p[2] - 0.25]; });
        ticks('y', stepy, b.ymin, b.ymax, (v) => { const p = this.wv(o[0], v, o[2]); return [p[0] + 0.35, p[1], p[2] - 0.25]; });
        ticks('z', stepz, b.zmin, b.zmax, (v) => { const p = this.wv(o[0], o[1], v); return [p[0] + 0.35, p[1] - 0.35, p[2]]; });
      }
    }
    this.render();
  }

  // ------------------------------------------------------------ plotting
  setModel(model, items, settings, interactive) {
    this.model = model; this.items = new Map(items.map((it) => [it.id, it]));
    if (settings) { const prev = JSON.stringify([this.settings.grid, this.settings.axes, this.settings.numbers]); Object.assign(this.settings, settings); if (prev !== JSON.stringify([this.settings.grid, this.settings.axes, this.settings.numbers])) this.buildFrame(); }
    this.rebuild(interactive);
  }
  style(r) {
    const it = this.items.get(r.id) || {}, st = it.style || {};
    return { color: it.color || '#2d70b3', width: st.width || 2.5, opacity: st.opacity ?? 1, fill: st.fill ?? 0.3, point: st.point || 5, surfOpacity: st.surfOpacity ?? 0.88 };
  }
  surfMat(st, opacity) {
    const T = this.T;
    const op = opacity ?? st.surfOpacity;
    return new T.MeshPhongMaterial({ color: new T.Color(st.color), side: T.DoubleSide, shininess: 35, specular: 0x222222, transparent: op < 1, opacity: op, depthWrite: op >= 0.6, clippingPlanes: this.clip, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  }
  rebuild(interactive) {
    this.clear(this.plots);
    if (!this.model) { this.render(); return; }
    const t0 = performance.now();
    const q = this.settings.quality || 1;
    const NS = Math.round((interactive ? 44 : 110) * q), NI = Math.round((interactive ? 26 : 54) * q);
    for (const r of this.model.results) {
      const it = this.items.get(r.id);
      if (!it || it.hidden || r.error || !r.plots.length) continue;
      const st = this.style(r);
      for (const p of r.plots) {
        try {
          if (p.type === 'surf') this.addSurf(p, st, NS);
          else if (p.type === 'cyl' || p.type === 'sph') this.addCylSph(p, st, NS);
          else if (p.type === 'psurf') this.addPSurf(p, st, Math.round(NS * 0.8));
          else if (p.type === 'implicit3') this.addImplicit(p, st, NI);
          else if (p.type === 'pcurve') this.addPCurve(p, st, interactive ? 300 : 900);
          else if (p.type === 'geom') this.addGeom(p, st);
        } catch (e) { console.error(e); }
      }
    }
    this.lastBuildMs = performance.now() - t0;
    this.render();
  }
  gridMesh(nu, nv, P, st, opacity) {
    const T = this.T;
    const n = (nu + 1) * (nv + 1), pos = new Float32Array(n * 3), ok = new Uint8Array(n), lim = S * 60;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const k = j * (nu + 1) + i, w = P(i / nu, j / nv);
      if (w && isFinite(w[0]) && isFinite(w[1]) && isFinite(w[2])) {
        ok[k] = 1;
        pos[3 * k] = Math.max(-lim, Math.min(lim, w[0])); pos[3 * k + 1] = Math.max(-lim, Math.min(lim, w[1])); pos[3 * k + 2] = Math.max(-lim, Math.min(lim, w[2]));
      }
    }
    const idx = [], jumpLim = S * 6;
    const far = (a, b) => Math.abs(pos[3 * a] - pos[3 * b]) + Math.abs(pos[3 * a + 1] - pos[3 * b + 1]) + Math.abs(pos[3 * a + 2] - pos[3 * b + 2]) > jumpLim;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
      const t1 = ok[a] && ok[b] && ok[c] && !far(a, b) && !far(b, c) && !far(a, c);
      const t2 = ok[a] && ok[c] && ok[d] && !far(a, c) && !far(c, d) && !far(a, d);
      if (t1) idx.push(a, b, c);
      if (t2) idx.push(a, c, d);
      if (!t1 && !t2) {
        if (ok[a] && ok[b] && ok[d] && !far(a, b) && !far(a, d)) idx.push(a, b, d);
        if (ok[b] && ok[c] && ok[d] && !far(b, c) && !far(c, d)) idx.push(b, c, d);
      }
    }
    if (!idx.length) return;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    this.plots.add(new T.Mesh(g, this.surfMat(st, opacity)));
  }
  addSurf(p, st, N) {
    const b = this.box;
    const [a1, a2] = p.axis === 'z' ? ['x', 'y'] : p.axis === 'x' ? ['y', 'z'] : ['x', 'z'];
    const r1 = [b[a1 + 'min'], b[a1 + 'max']], r2 = [b[a2 + 'min'], b[a2 + 'max']];
    this.gridMesh(N, N, (s, t) => {
      const u = r1[0] + (r1[1] - r1[0]) * s, v = r2[0] + (r2[1] - r2[0]) * t, w = safe(p.f, u, v);
      if (!isFinite(w)) return null;
      return p.axis === 'z' ? this.wv(u, v, w) : p.axis === 'x' ? this.wv(w, u, v) : this.wv(u, w, v);
    }, st);
  }
  addCylSph(p, st, N) {
    const b = this.box, sc = p.deg ? 180 / Math.PI : 1;
    if (p.type === 'cyl') {
      this.gridMesh(N, N, (s, t) => { const th = s * 2 * Math.PI, z = b.zmin + (b.zmax - b.zmin) * t, r = safe(p.f, th * sc, z); return isFinite(r) ? this.wv(r * Math.cos(th), r * Math.sin(th), z) : null; }, st);
    } else {
      this.gridMesh(N, Math.round(N / 2), (s, t) => { const th = s * 2 * Math.PI, ph = t * Math.PI, r = safe(p.f, th * sc, ph * sc); return isFinite(r) ? this.wv(r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph)) : null; }, st);
    }
  }
  addPSurf(p, st, N) {
    this.gridMesh(N, N, (s, t) => {
      const v = safeV(p.f, p.umin + (p.umax - p.umin) * s, p.vmin + (p.vmax - p.vmin) * t);
      if (!(v instanceof E.Pt) || v.c.length < 3) return null;
      return this.wv(v.c[0], v.c[1], v.c[2]);
    }, st);
  }
  addPCurve(p, st, N) {
    let cur = [];
    const flush = () => { const l = this.polyline(cur, st.color, st.width + 0.5, { opacity: st.opacity }); if (l) this.plots.add(l); cur = []; };
    let prev = null;
    for (let i = 0; i <= N; i++) {
      const v = safeV(p.f, p.tmin + (p.tmax - p.tmin) * i / N);
      if (!(v instanceof E.Pt) || !v.c.every(isFinite)) { flush(); prev = null; continue; }
      const w = this.wv(v.c[0], v.c[1], v.c[2] || 0);
      if (prev && Math.hypot(w[0] - prev[0], w[1] - prev[1], w[2] - prev[2]) > S * 2) flush();
      cur.push(...w); prev = w;
    }
    flush();
  }
  addImplicit(p, st, N) {
    const T = this.T, b = this.box;
    const strict = p.conds.some((q) => q.op !== '=');
    for (const q of p.conds) {
      const F = q.F, M = N + 1;
      const dx = (b.xmax - b.xmin) / N, dy = (b.ymax - b.ymin) / N, dz = (b.zmax - b.zmin) / N;
      const V = new Float32Array(M * M * M);
      for (let k = 0; k < M; k++) { const z = b.zmin + k * dz; for (let j = 0; j < M; j++) { const y = b.ymin + j * dy; for (let i = 0; i < M; i++) V[(k * M + j) * M + i] = safe(F, b.xmin + i * dx, y, z); } }
      const id = (i, j, k) => (k * M + j) * M + i;
      const sx = 2 * S / (b.xmax - b.xmin), sy = 2 * S / (b.ymax - b.ymin), sz = 2 * S / (b.zmax - b.zmin);
      const grad = (i, j, k) => {
        const g = (a, c, h) => (isFinite(a) && isFinite(c) ? (a - c) / h : 0);
        return [
          g(V[id(Math.min(N, i + 1), j, k)], V[id(Math.max(0, i - 1), j, k)], (Math.min(N, i + 1) - Math.max(0, i - 1)) * dx) / sx,
          g(V[id(i, Math.min(N, j + 1), k)], V[id(i, Math.max(0, j - 1), k)], (Math.min(N, j + 1) - Math.max(0, j - 1)) * dy) / sy,
          g(V[id(i, j, Math.min(N, k + 1))], V[id(i, j, Math.max(0, k - 1))], (Math.min(N, k + 1) - Math.max(0, k - 1)) * dz) / sz,
        ];
      };
      const pos = [], nor = [];
      const cv = new Float64Array(8), cp = [], cg = [];
      for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let pos0 = false, neg0 = false, bad = false;
        for (let c = 0; c < 8; c++) { const v = V[id(i + CO[c][0], j + CO[c][1], k + CO[c][2])]; cv[c] = v; if (!isFinite(v)) bad = true; else if (v < 0) neg0 = true; else pos0 = true; }
        if (bad || !pos0 || !neg0) continue;
        for (let c = 0; c < 8; c++) { const ii = i + CO[c][0], jj = j + CO[c][1], kk = k + CO[c][2]; cp[c] = this.wv(b.xmin + ii * dx, b.ymin + jj * dy, b.zmin + kk * dz); cg[c] = grad(ii, jj, kk); }
        const edge = (a, c) => {
          const t = cv[a] / (cv[a] - cv[c]);
          return [cp[a][0] + (cp[c][0] - cp[a][0]) * t, cp[a][1] + (cp[c][1] - cp[a][1]) * t, cp[a][2] + (cp[c][2] - cp[a][2]) * t,
            cg[a][0] + (cg[c][0] - cg[a][0]) * t, cg[a][1] + (cg[c][1] - cg[a][1]) * t, cg[a][2] + (cg[c][2] - cg[a][2]) * t];
        };
        const tri = (A, Bv, C) => {
          const ux = Bv[0] - A[0], uy = Bv[1] - A[1], uz = Bv[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          if (nx * (A[3] + Bv[3] + C[3]) + ny * (A[4] + Bv[4] + C[4]) + nz * (A[5] + Bv[5] + C[5]) < 0) { const t = Bv; Bv = C; C = t; }
          for (const P of [A, Bv, C]) { pos.push(P[0], P[1], P[2]); const l = Math.hypot(P[3], P[4], P[5]) || 1; nor.push(P[3] / l, P[4] / l, P[5] / l); }
        };
        for (const t of TETS) {
          const ins = t.filter((c) => cv[c] < 0), outs = t.filter((c) => cv[c] >= 0);
          if (ins.length === 0 || ins.length === 4) continue;
          if (ins.length === 1 || ins.length === 3) {
            const [odd, rest] = ins.length === 1 ? [ins[0], outs] : [outs[0], ins];
            tri(edge(odd, rest[0]), edge(odd, rest[1]), edge(odd, rest[2]));
          } else {
            const [a, c] = ins, [d, e] = outs;
            const P1 = edge(a, d), P2 = edge(a, e), P3 = edge(c, e), P4 = edge(c, d);
            tri(P1, P2, P3); tri(P1, P3, P4);
          }
        }
      }
      if (!pos.length) continue;
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
      this.plots.add(new T.Mesh(g, this.surfMat(st, strict ? Math.min(0.45, st.surfOpacity) : undefined)));
    }
  }
  addGeom(p, st) {
    const T = this.T, b = this.box;
    const span = Math.max(b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin);
    const W = (c) => this.wv(c[0], c[1], c[2] || 0);
    const inBox = (c) => c[0] >= b.xmin && c[0] <= b.xmax && c[1] >= b.ymin && c[1] <= b.ymax && (c[2] || 0) >= b.zmin && (c[2] || 0) <= b.zmax;
    const col = new T.Color(st.color);
    const pts = p.points.filter(inBox);
    if (pts.length) {
      const r = 0.075 * (st.point / 5);
      const geo = new T.SphereGeometry(r, 18, 12);
      const mesh = new T.InstancedMesh(geo, new T.MeshPhongMaterial({ color: col, shininess: 50 }), pts.length);
      const m = new T.Matrix4();
      pts.forEach((c, k) => { const w = W(c); m.makeTranslation(w[0], w[1], w[2]); mesh.setMatrixAt(k, m); });
      this.plots.add(mesh);
    }
    const segs = [], heads = [];
    for (const sh of p.shapes) {
      if (sh.kind === 'vector' || sh.kind === 'segment') {
        const A = W(sh.a), Bp = W(sh.b);
        const d = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]], L = Math.hypot(...d);
        if (!isFinite(L) || L === 0) continue;
        if (sh.kind === 'vector') {
          const hl = Math.min(0.42, L * 0.4);
          segs.push(...A, Bp[0] - d[0] / L * hl * 0.9, Bp[1] - d[1] / L * hl * 0.9, Bp[2] - d[2] / L * hl * 0.9);
          heads.push({ tip: Bp, dir: d.map((x) => x / L), hl });
        } else segs.push(...A, ...Bp);
      } else if (sh.kind === 'line' || sh.kind === 'ray') {
        const A = W(sh.a), Bp = W(sh.b), d = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]], L = Math.hypot(...d) || 1, k = 40 * S / L;
        const s0 = sh.kind === 'ray' ? A : [A[0] - d[0] * k, A[1] - d[1] * k, A[2] - d[2] * k];
        segs.push(...s0, A[0] + d[0] * k, A[1] + d[1] * k, A[2] + d[2] * k);
      } else if (sh.kind === 'sphere') {
        const c = W(sh.c), sx = 2 * S / (b.xmax - b.xmin), sy = 2 * S / (b.ymax - b.ymin), sz = 2 * S / (b.zmax - b.zmin);
        const mesh = new T.Mesh(new T.SphereGeometry(1, 48, 32), this.surfMat(st));
        mesh.position.set(c[0], c[1], c[2]); mesh.scale.set(sh.r * sx, sh.r * sy, sh.r * sz);
        this.plots.add(mesh);
      } else if (sh.kind === 'circle') {
        const loop = [];
        for (let k = 0; k <= 96; k++) { const a = k / 96 * 2 * Math.PI; loop.push(...W([sh.c[0] + sh.r * Math.cos(a), sh.c[1] + sh.r * Math.sin(a), sh.c[2] || 0])); }
        const l = this.polyline(loop, st.color, st.width); if (l) this.plots.add(l);
      } else if (sh.kind === 'polygon' && sh.pts.length >= 3) {
        const P = sh.pts.map(W), pos = [];
        for (let k = 1; k + 1 < P.length; k++) pos.push(...P[0], ...P[k], ...P[k + 1]);
        const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
        this.plots.add(new T.Mesh(g, this.surfMat(st, Math.max(0.25, st.fill + 0.2))));
        const ol = []; P.concat([P[0]]).forEach((w) => ol.push(...w));
        const l = this.polyline(ol, st.color, st.width); if (l) this.plots.add(l);
      }
    }
    if (segs.length) { const s = this.segments(segs, st.color, st.width + 0.5, true, { opacity: st.opacity }); if (s) this.plots.add(s); }
    if (heads.length) {
      const geo = new T.ConeGeometry(1, 1, 16); geo.translate(0, -0.5, 0);
      const mesh = new T.InstancedMesh(geo, new T.MeshPhongMaterial({ color: col, shininess: 40, clippingPlanes: this.clip }), heads.length);
      const m = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), v = new T.Vector3(), sc = new T.Vector3(), ps = new T.Vector3();
      heads.forEach((h, k) => {
        q.setFromUnitVectors(up, v.set(...h.dir));
        sc.set(h.hl * 0.36, h.hl, h.hl * 0.36); ps.set(...h.tip);
        m.compose(ps, q, sc); mesh.setMatrixAt(k, m);
      });
      this.plots.add(mesh);
    }
    void span;
  }
  snapshot() { this._render(); return this.renderer.domElement.toDataURL('image/png'); }
}
G.Graph3D = Graph3D;
})(window);
