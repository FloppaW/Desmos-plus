/* Desmos+ math engine: tokenizer, parser, compiler, model builder.
   Plain script (no modules) so index.html works when opened straight from disk. */
(function (G) {
'use strict';

// ---------------------------------------------------------------- values
class MathError extends Error { constructor(m) { super(m); this.name = 'MathError'; } }
const err = (m) => { throw new MathError(m); };
class Pt { constructor(c) { this.c = c; } }
class Shape { constructor(kind, o) { this.kind = kind; Object.assign(this, o); } }
const isList = Array.isArray;

let DEG = false;
const RAD = Math.PI / 180;
const tr = (x) => (DEG ? x * RAD : x);
const itr = (x) => (DEG ? x / RAD : x);

function num(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Pt) err('Expected a number but got a point');
  if (isList(v)) err('Expected a number but got a list');
  if (v instanceof Shape) err('Expected a number but got a ' + v.kind);
  if (v === undefined) err('Value is undefined here');
  err('Expected a number');
}
function pt(v, what) {
  if (v instanceof Pt) return v;
  err((what || 'Argument') + ' must be a point like (1, 2)');
}

// ---------------------------------------------------------------- arithmetic
function pow(a, b) {
  if (a < 0 && !Number.isInteger(b) && isFinite(b)) {
    for (let q = 3; q <= 99; q += 2) {
      const p = b * q, rp = Math.round(p);
      if (Math.abs(p - rp) < 1e-9) { const r = Math.pow(-a, b); return rp % 2 === 0 ? r : -r; }
    }
    return NaN;
  }
  return Math.pow(a, b);
}
const SC = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '^': pow };
function bin(op, a, b) {
  if (typeof a === 'number' && typeof b === 'number') return SC[op](a, b);
  if (isList(a) || isList(b)) {
    if (isList(a) && isList(b)) {
      const n = Math.min(a.length, b.length), r = new Array(n);
      for (let i = 0; i < n; i++) r[i] = bin(op, a[i], b[i]);
      return r;
    }
    if (isList(a)) return a.map((x) => bin(op, x, b));
    return b.map((x) => bin(op, a, x));
  }
  if (typeof a === 'boolean') a = a ? 1 : 0;
  if (typeof b === 'boolean') b = b ? 1 : 0;
  if (typeof a === 'number' && typeof b === 'number') return SC[op](a, b);
  if (a instanceof Pt || b instanceof Pt) return ptOp(op, a, b);
  if (a === undefined || b === undefined) err('Value is undefined here');
  err(`Can't use ${op} with a ${a instanceof Shape ? a.kind : typeof a}`);
}
function ptOp(op, a, b) {
  const A = a instanceof Pt, B = b instanceof Pt;
  if (A && B) {
    if (a.c.length !== b.c.length) err('Points have different dimensions');
    if (op === '+') return new Pt(a.c.map((x, i) => x + b.c[i]));
    if (op === '-') return new Pt(a.c.map((x, i) => x - b.c[i]));
    if (op === '*') return dotP(a, b);
    err(`Can't use ${op} between two points`);
  }
  if (A && typeof b === 'number') {
    if (op === '*') return new Pt(a.c.map((x) => x * b));
    if (op === '/') return new Pt(a.c.map((x) => x / b));
  }
  if (B && typeof a === 'number' && op === '*') return new Pt(b.c.map((x) => x * a));
  err(`Can't use ${op} between a point and a number`);
}
function neg(a) {
  if (typeof a === 'number') return -a;
  if (isList(a)) return a.map(neg);
  if (a instanceof Pt) return new Pt(a.c.map((x) => -x));
  return -num(a);
}
function dotP(a, b) { let s = 0; for (let i = 0; i < a.c.length; i++) s += a.c[i] * (b.c[i] || 0); return s; }
function mag(a) { return Math.sqrt(dotP(a, a)); }
const CMP = {
  '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b,
  '=': (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)),
};
function cmp(op, a, b) {
  if (isList(a) || isList(b)) {
    if (isList(a) && isList(b)) { const n = Math.min(a.length, b.length), r = []; for (let i = 0; i < n; i++) r.push(cmp(op, a[i], b[i])); return r; }
    if (isList(a)) return a.map((x) => cmp(op, x, b));
    return b.map((x) => cmp(op, a, x));
  }
  return CMP[op](num(a), num(b));
}
const truthy = (c) => c === true || (typeof c === 'number' && c !== 0 && c === c);

// broadcasting helpers
function map1(f) { const g = (v) => (typeof v === 'number' ? f(v) : isList(v) ? v.map(g) : f(num(v))); return g; }
function bcN(f) { // numeric n-ary with broadcasting
  const g = (...a) => {
    let L = -1;
    for (const x of a) if (isList(x)) L = L < 0 ? x.length : Math.min(L, x.length);
    if (L < 0) return f(...a.map(num));
    const r = new Array(L);
    for (let i = 0; i < L; i++) r[i] = g(...a.map((x) => (isList(x) ? x[i] : x)));
    return r;
  };
  return g;
}
function bcV(f) { // raw values (points stay points), lists broadcast
  const g = (...a) => {
    let L = -1;
    for (const x of a) if (isList(x)) L = L < 0 ? x.length : Math.min(L, x.length);
    if (L < 0) return f(...a);
    const r = new Array(L);
    for (let i = 0; i < L; i++) r[i] = g(...a.map((x) => (isList(x) ? x[i] : x)));
    return r;
  };
  return g;
}
function mkTuple(vals) {
  let L = -1;
  for (const v of vals) if (isList(v)) L = L < 0 ? v.length : Math.min(L, v.length);
  if (L < 0) {
    if (vals.length > 3) err('Points can have 2 or 3 coordinates');
    return new Pt(vals.map(num));
  }
  const r = new Array(L);
  for (let i = 0; i < L; i++) r[i] = mkTuple(vals.map((v) => (isList(v) ? v[i] : v)));
  return r;
}
function absV(v) {
  if (typeof v === 'number') return Math.abs(v);
  if (isList(v)) return v.map(absV);
  if (v instanceof Pt) return mag(v);
  return Math.abs(num(v));
}

// special functions
const LG = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
function gamma(z) {
  if (Number.isInteger(z) && z <= 0) return NaN;
  if (Number.isInteger(z) && z > 0 && z < 171) { let r = 1; for (let i = 2; i < z; i++) r *= i; return r; }
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  z -= 1; let x = LG[0]; const t = z + 7.5;
  for (let i = 1; i < 9; i++) x += LG[i] / (z + i);
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
const gcd2 = (a, b) => { a = Math.abs(Math.round(a)); b = Math.abs(Math.round(b)); while (b) [a, b] = [b, a % b]; return a; };
function nCr(n, k) { if (k < 0 || k > n) return 0; k = Math.min(k, n - k); let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return Math.round(r); }
function nPr(n, k) { if (k < 0 || k > n) return 0; let r = 1; for (let i = 0; i < k; i++) r *= n - i; return r; }

// seeded random
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
let GLOBAL_SEED = 0;

// ---------------------------------------------------------------- builtins
const B = Object.create(null);
function def(names, min, max, f, extra) { for (const n of names.split(' ')) B[n] = Object.assign({ min, max, f }, extra || {}); }
function s1(names, f) { const g = map1(f); def(names, 1, 1, (a) => g(a[0]), { f1: g }); }
function n2(names, f) { const g = bcN(f); def(names, 2, 2, (a) => g(a[0], a[1])); }
const listArg = (a) => (a.length === 1 && isList(a[0]) ? a[0] : a);
const nums = (L) => L.map(num);

s1('sin', (x) => Math.sin(tr(x))); s1('cos', (x) => Math.cos(tr(x))); s1('tan', (x) => Math.tan(tr(x)));
s1('sec', (x) => 1 / Math.cos(tr(x))); s1('csc', (x) => 1 / Math.sin(tr(x))); s1('cot', (x) => 1 / Math.tan(tr(x)));
s1('arcsin asin', (x) => itr(Math.asin(x))); s1('arccos acos', (x) => itr(Math.acos(x)));
s1('arcsec', (x) => itr(Math.acos(1 / x))); s1('arccsc', (x) => itr(Math.asin(1 / x))); s1('arccot', (x) => itr(Math.atan(1 / x)));
{ const a1 = map1((x) => itr(Math.atan(x))), a2 = bcN((y, x) => itr(Math.atan2(y, x)));
  def('arctan atan', 1, 2, (a) => (a.length === 2 ? a2(a[0], a[1]) : a1(a[0])));
  def('atan2', 2, 2, (a) => a2(a[0], a[1])); }
s1('sinh', Math.sinh); s1('cosh', Math.cosh); s1('tanh', Math.tanh);
s1('sech', (x) => 1 / Math.cosh(x)); s1('csch', (x) => 1 / Math.sinh(x)); s1('coth', (x) => 1 / Math.tanh(x));
s1('arcsinh asinh', Math.asinh); s1('arccosh acosh', Math.acosh); s1('arctanh atanh', Math.atanh);
s1('sqrt', Math.sqrt); s1('cbrt', Math.cbrt); n2('nthroot', (x, n) => pow(x, 1 / n));
s1('exp', Math.exp); s1('ln', Math.log); s1('log2', Math.log2); s1('log10', Math.log10);
{ const l1 = map1(Math.log10), l2 = bcN((x, b) => Math.log(x) / Math.log(b)); def('log', 1, 2, (a) => (a.length === 1 ? l1(a[0]) : l2(a[0], a[1]))); }
def('abs', 1, 1, (a) => absV(a[0]), { f1: absV });
s1('sign sgn', Math.sign); s1('floor', Math.floor); s1('ceil', Math.ceil); s1('trunc', Math.trunc);
s1('frac', (x) => x - Math.floor(x));
{ const r1 = map1(Math.round), r2 = bcN((x, n) => { const p = Math.pow(10, n); return Math.round(x * p) / p; });
  def('round', 1, 2, (a) => (a.length === 1 ? r1(a[0]) : r2(a[0], a[1]))); }
n2('mod', (a, b) => ((a % b) + b) % b);
s1('gamma', gamma); s1('factorial', (x) => gamma(x + 1));
n2('nCr choose', nCr); n2('nPr', nPr);
def('clamp', 3, 3, (a) => bcN((x, lo, hi) => Math.min(hi, Math.max(lo, x)))(a[0], a[1], a[2]));
def('lerp', 3, 3, (a) => bcV((p, q, t) => bin('+', p, bin('*', bin('-', q, p), t)))(a[0], a[1], a[2]));
def('hypot', 1, Infinity, (a) => Math.hypot(...nums(listArg(a))));
def('min', 1, Infinity, (a) => (a.length === 1 && isList(a[0]) ? Math.min(...nums(a[0])) : bcN(Math.min)(...a)));
def('max', 1, Infinity, (a) => (a.length === 1 && isList(a[0]) ? Math.max(...nums(a[0])) : bcN(Math.max)(...a)));
def('gcd', 1, Infinity, (a) => nums(listArg(a)).reduce(gcd2));
def('lcm', 1, Infinity, (a) => nums(listArg(a)).reduce((x, y) => Math.abs(x * y) / gcd2(x, y)));

// lists
const total = (L) => { let s = 0; for (const v of L) s += num(v); return s; };
def('length count', 1, 1, (a) => (isList(a[0]) ? a[0].length : 1));
def('total', 1, Infinity, (a) => { const L = listArg(a); return L.length && L[0] instanceof Pt ? L.reduce((p, q) => bin('+', p, q)) : total(L); });
def('mean', 1, Infinity, (a) => { const L = listArg(a); return L.length && L[0] instanceof Pt ? bin('/', L.reduce((p, q) => bin('+', p, q)), L.length) : total(L) / L.length; });
def('median', 1, Infinity, (a) => { const L = nums(listArg(a)).sort((x, y) => x - y); const n = L.length; return n % 2 ? L[(n - 1) / 2] : (L[n / 2 - 1] + L[n / 2]) / 2; });
function variance(L, pop) { L = nums(L); const m = total(L) / L.length; let s = 0; for (const v of L) s += (v - m) ** 2; return s / (L.length - (pop ? 0 : 1)); }
def('var variance', 1, Infinity, (a) => variance(listArg(a), false));
def('varp', 1, Infinity, (a) => variance(listArg(a), true));
def('stdev stddev', 1, Infinity, (a) => Math.sqrt(variance(listArg(a), false)));
def('stdevp', 1, Infinity, (a) => Math.sqrt(variance(listArg(a), true)));
def('sort', 1, 2, (a) => {
  const L = isList(a[0]) ? a[0] : [a[0]];
  const K = a[1] ? nums(a[1]) : nums(L);
  return L.map((v, i) => [K[i], v]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
});
def('reverse', 1, 1, (a) => (isList(a[0]) ? a[0].slice().reverse() : a[0]));
def('unique', 1, 1, (a) => { const seen = new Set(); return a[0].filter((v) => { const k = v instanceof Pt ? v.c.join(',') : String(v); if (seen.has(k)) return false; seen.add(k); return true; }); });
def('join', 1, Infinity, (a) => [].concat(...a.map((x) => (isList(x) ? x : [x]))));
def('linspace', 3, 3, (a) => { const [p, q, n] = nums(a); const k = Math.max(1, Math.min(10000, Math.round(n))); if (k === 1) return [p]; return Array.from({ length: k }, (_, i) => p + (q - p) * i / (k - 1)); });
def('repeat', 2, 2, (a) => Array.from({ length: Math.max(0, Math.min(10000, Math.round(num(a[1])))) }, () => a[0]));
// random: meta = {rng(seedValueOrUndefined)}
def('random', 0, 2, (a, m) => {
  if (a.length && isList(a[0])) {
    const L = a[0], r = m.rng(a[2]); const n = a.length > 1 ? Math.round(num(a[1])) : 0;
    if (!n) return L[Math.floor(r() * L.length)];
    return Array.from({ length: Math.min(n, 10000) }, () => L[Math.floor(r() * L.length)]);
  }
  const r = m.rng(a[1]);
  if (!a.length) return r();
  const n = Math.max(0, Math.min(10000, Math.round(num(a[0]))));
  return Array.from({ length: n }, () => r());
}, { rnd: true });
def('randint', 2, 4, (a, m) => {
  const lo = Math.ceil(num(a[0])), hi = Math.floor(num(a[1])), r = m.rng(a[3]);
  const one = () => lo + Math.floor(r() * (hi - lo + 1));
  if (a.length < 3) return one();
  return Array.from({ length: Math.max(0, Math.min(10000, Math.round(num(a[2])))) }, one);
}, { rnd: true });
def('shuffle', 1, 2, (a, m) => { const L = a[0].slice(), r = m.rng(a[1]); for (let i = L.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [L[i], L[j]] = [L[j], L[i]]; } return L; }, { rnd: true });

// points / vectors
def('point', 2, 3, (a) => mkTuple(a));
def('dist distance', 2, 2, (a) => bcV((p, q) => mag(bin('-', pt(p), pt(q))))(a[0], a[1]));
def('midpoint', 2, 2, (a) => bcV((p, q) => bin('/', bin('+', pt(p), pt(q)), 2))(a[0], a[1]));
def('dot', 2, 2, (a) => bcV((p, q) => dotP(pt(p), pt(q)))(a[0], a[1]));
def('cross', 2, 2, (a) => bcV((p, q) => {
  const u = pt(p).c, v = pt(q).c;
  if (u.length === 2 && v.length === 2) return u[0] * v[1] - u[1] * v[0];
  const [a1, a2, a3] = [u[0], u[1], u[2] || 0], [b1, b2, b3] = [v[0], v[1], v[2] || 0];
  return new Pt([a2 * b3 - a3 * b2, a3 * b1 - a1 * b3, a1 * b2 - a2 * b1]);
})(a[0], a[1]));
def('norm mag magnitude', 1, 1, (a) => bcV((p) => mag(pt(p)))(a[0]));
def('unit normalize', 1, 1, (a) => bcV((p) => { const m = mag(pt(p)); return new Pt(p.c.map((x) => x / m)); })(a[0]));
def('angle', 2, 2, (a) => bcV((p, q) => itr(Math.acos(Math.max(-1, Math.min(1, dotP(pt(p), pt(q)) / (mag(p) * mag(q)))))))(a[0], a[1]));
def('proj', 2, 2, (a) => bcV((p, q) => bin('*', q, dotP(pt(p), pt(q)) / dotP(q, q)))(a[0], a[1]));
def('rotate', 2, 3, (a) => bcV((p, th, c) => {
  p = pt(p); const t = tr(num(th)); const C = c ? pt(c).c : [0, 0];
  const x = p.c[0] - C[0], y = p.c[1] - C[1];
  return new Pt([C[0] + x * Math.cos(t) - y * Math.sin(t), C[1] + x * Math.sin(t) + y * Math.cos(t)]);
})(a[0], a[1], a[2]));
// shapes
const zeroLike = (p) => new Pt(pt(p).c.map(() => 0));
const mkVec = (p, q) => { p = pt(p, 'vector start'); q = pt(q, 'vector end'); return new Shape('vector', { a: p.c, b: q.c }); };
def('vector', 1, 2, (a) => (a.length === 1 ? bcV((q) => mkVec(zeroLike(q), q))(a[0]) : bcV(mkVec)(a[0], a[1])));
def('segment', 2, 2, (a) => bcV((p, q) => new Shape('segment', { a: pt(p).c, b: pt(q).c }))(a[0], a[1]));
def('line', 2, 2, (a) => bcV((p, q) => new Shape('line', { a: pt(p).c, b: pt(q).c }))(a[0], a[1]));
def('ray', 2, 2, (a) => bcV((p, q) => new Shape('ray', { a: pt(p).c, b: pt(q).c }))(a[0], a[1]));
def('circle', 2, 2, (a) => bcV((c, r) => new Shape('circle', { c: pt(c).c, r: num(r) }))(a[0], a[1]));
def('sphere', 2, 2, (a) => bcV((c, r) => new Shape('sphere', { c: pt(c).c, r: num(r) }))(a[0], a[1]));
const mkPoly = (P) => new Shape('polygon', { pts: P.map((p) => pt(p, 'polygon vertex').c) });
def('polygon', 1, Infinity, (a) => {
  if (a.length === 1) { if (!isList(a[0])) err('polygon needs a list of points'); return mkPoly(a[0]); }
  return bcV((...P) => mkPoly(P))(...a);
});
def('triangle', 3, 3, (a) => bcV((p, q, r) => mkPoly([p, q, r]))(a[0], a[1], a[2]));

const SPECIAL = new Set(['sum', 'prod', 'int', 'integral', 'diff', 'derivative']);
const CONST = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, infinity: Infinity, inf: Infinity };
const GREEK_NAMES = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'theta', 'iota', 'kappa', 'lambda', 'rho', 'sigma', 'phi', 'psi', 'omega', 'Delta', 'Sigma', 'Omega', 'Phi', 'Gamma', 'Lambda', 'Theta'];
const INVERSE = { sin: 'arcsin', cos: 'arccos', tan: 'arctan', sec: 'arcsec', csc: 'arccsc', cot: 'arccot', sinh: 'arcsinh', cosh: 'arccosh', tanh: 'arctanh' };
const BASE_KNOWN = new Set([...Object.keys(B), ...SPECIAL, ...Object.keys(CONST), ...GREEK_NAMES, 'for']);
const PV2 = new Set(['x', 'y', 't', 'r', 'theta']);
const PV3 = new Set(['x', 'y', 'z', 't', 'u', 'v', 'r', 'theta', 'rho', 'phi']);
const RESERVED3 = new Set(['x', 'y', 'z', 'r', 'theta', 'rho', 'phi', 't', 'u', 'v']);
const RESERVED2 = new Set(['x', 'y', 'r', 'theta', 't']);
let RESERVED = RESERVED2;

// ---------------------------------------------------------------- normalize
const GREEK = { 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ζ': 'zeta', 'θ': 'theta', 'ι': 'iota', 'κ': 'kappa', 'λ': 'lambda', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma', 'τ': 'tau', 'φ': 'phi', 'ϕ': 'phi', 'ψ': 'psi', 'ω': 'omega', 'Δ': 'Delta', 'Σ': 'Sigma', 'Ω': 'Omega', 'Φ': 'Phi', 'Γ': 'Gamma', 'Λ': 'Lambda', 'Θ': 'Theta' };
function readGroup(s, i) { // s[i] === '{' → [content, endIndex]
  let d = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') d++;
    else if (s[j] === '}') { d--; if (d === 0) return [s.slice(i + 1, j), j + 1]; }
  }
  return [s.slice(i + 1), s.length];
}
function fromLatex(s) {
  s = s.replace(/\\left\s*\\\{|\\\{/g, '\u0001').replace(/\\right\s*\\\}|\\\}/g, '\u0002');
  s = s.replace(/\\left\s*\||\\right\s*\|/g, '|').replace(/\\left\s*([(\[])/g, '$1').replace(/\\right\s*([)\]])/g, '$1').replace(/\\left\.|\\right\./g, '');
  s = s.replace(/\\(?:operatorname|mathrm|text|mathit|mathbf)\s*\{([^{}]*)\}/g, '$1');
  for (let guard = 0; guard < 200; guard++) {
    const m = /\\[dt]?frac\s*\{|\\sqrt\s*(\[[^\]]*\])?\s*\{/.exec(s);
    if (!m) break;
    if (m[0].includes('frac')) {
      const [a, j] = readGroup(s, m.index + m[0].length - 1);
      let k = j; while (s[k] === ' ') k++;
      const [b, j2] = s[k] === '{' ? readGroup(s, k) : [s[k] || '', k + 1];
      s = s.slice(0, m.index) + `((${a})/(${b}))` + s.slice(j2);
    } else {
      const [a, j] = readGroup(s, m.index + m[0].length - 1);
      const n = m[1] ? m[1].slice(1, -1) : null;
      s = s.slice(0, m.index) + (n ? `nthroot(${a},${n})` : `sqrt(${a})`) + s.slice(j);
    }
  }
  s = s.replace(/\\cdot|\\times/g, '*').replace(/\\leq?(?![a-z])/g, '<=').replace(/\\geq?(?![a-z])/g, '>=')
    .replace(/\\lt/g, '<').replace(/\\gt/g, '>').replace(/\\[lc]?dots/g, '...').replace(/\\infty/g, 'infinity')
    .replace(/\\[,;:! ]/g, ' ').replace(/\\([A-Za-z]+)/g, '$1');
  for (let guard = 0; guard < 50; guard++) {
    const t = s.replace(/\^\{([^{}]*)\}/g, '^($1)').replace(/_\{([A-Za-z0-9]*)\}/g, '_$1');
    if (t === s) break; s = t;
  }
  s = s.replace(/\{/g, '(').replace(/\}/g, ')').replace(/\u0001/g, '{').replace(/\u0002/g, '}');
  return s;
}
function normalize(s) {
  s = String(s || '');
  s = s.replace(/[−–—]/g, '-').replace(/[·×∙⋅]/g, '*').replace(/≤/g, '<=').replace(/≥/g, '>=')
    .replace(/…/g, '...').replace(/√/g, 'sqrt').replace(/²/g, '^2').replace(/³/g, '^3').replace(/∞/g, 'infinity').replace(/[′’]/g, "'");
  s = s.replace(/[α-ωΑ-Ωϕ]/g, (ch) => GREEK[ch] || ch);
  if (s.includes('\\')) s = fromLatex(s);
  s = s.replace(/\*\*/g, '^').replace(/==/g, '=');
  return s.trim();
}

// ---------------------------------------------------------------- tokenizer
function tokenize(s, known) {
  const T = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    const rest = s.slice(i);
    let m = /^(\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (m) { T.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue; }
    m = /^d\/d(theta|phi|rho|[A-Za-z])(?![A-Za-z0-9_])/.exec(rest);
    if (m) { T.push({ t: 'deriv', v: m[1] }); i += m[0].length; continue; }
    if (/[A-Za-z]/.test(ch)) {
      const run = /^[A-Za-z][A-Za-z0-9]*/.exec(rest)[0];
      i += run.length;
      const pieces = [];
      let j = 0;
      while (j < run.length) {
        if (/\d/.test(run[j])) { const d = /^\d+/.exec(run.slice(j))[0]; pieces.push({ t: 'num', v: parseFloat(d) }); j += d.length; continue; }
        let best = null;
        for (let L = run.length - j; L >= 2; L--) { const c = run.substr(j, L); if (known.has(c)) { best = c; break; } }
        if (!best) best = run[j];
        pieces.push({ t: 'id', v: best });
        j += best.length;
      }
      if (s[i] === '_') {
        const sm = /^_(\{[A-Za-z0-9]+\}|[A-Za-z0-9]+)/.exec(s.slice(i));
        if (sm) {
          const last = pieces[pieces.length - 1];
          if (last.t !== 'id') err('Bad subscript');
          last.v += '_' + sm[1].replace(/[{}]/g, '');
          i += sm[0].length;
        }
      }
      T.push(...pieces);
      while (s[i] === "'") { T.push({ t: 'prime' }); i++; }
      continue;
    }
    if (rest.startsWith('...')) { T.push({ t: 'op', v: '...' }); i += 3; continue; }
    const two = rest.slice(0, 2);
    if (two === '<=' || two === '>=') { T.push({ t: 'op', v: two }); i += 2; continue; }
    if (ch === '.' && /[A-Za-z]/.test(s[i + 1] || '')) { T.push({ t: 'dot' }); i++; continue; }
    if ('+-*/^()[]{},:=<>~|!'.includes(ch)) { T.push({ t: 'op', v: ch }); i++; continue; }
    err(`Unexpected character "${ch}"`);
  }
  return T;
}

// ---------------------------------------------------------------- parser
const RELS = new Set(['=', '<', '>', '<=', '>=']);
function describe(t) { if (!t) return 'end'; if (t.t === 'num') return String(t.v); if (t.t === 'id') return t.v; if (t.t === 'op') return t.v; if (t.t === 'deriv') return 'd/d' + t.v; return t.t; }
class Parser {
  constructor(T, funcs) { this.T = T; this.i = 0; this.funcs = funcs; this.abs = 0; }
  peek(k = 0) { return this.T[this.i + k]; }
  isOp(v, k = 0) { const t = this.T[this.i + k]; return !!t && t.t === 'op' && t.v === v; }
  isId(v) { const t = this.T[this.i]; return !!t && t.t === 'id' && t.v === v; }
  expect(v) {
    if (!this.isOp(v)) err(`Expected "${v}" but found ${describe(this.peek())}`);
    this.i++;
  }
  statement() {
    if (!this.T.length) return null;
    const terms = [this.add()], rels = [];
    for (;;) {
      const t = this.peek();
      if (t && t.t === 'op' && (RELS.has(t.v) || t.v === '~')) { this.i++; rels.push(t.v); terms.push(this.add()); } else break;
    }
    if (this.isId('for')) {
      if (rels.length) err('"for" can only be used on a list or point expression');
      this.i++;
      terms[0] = { type: 'comp', body: terms[0], binds: this.binds() };
    }
    if (this.i < this.T.length) err(`Unexpected ${describe(this.peek())}`);
    return { terms, rels };
  }
  binds() {
    const b = [];
    do {
      const t = this.T[this.i++];
      if (!t || t.t !== 'id') err('Expected a variable name after "for"');
      this.expect('=');
      b.push({ name: t.v, list: this.add() });
    } while (this.isOp(',') && ++this.i);
    return b;
  }
  cmp() {
    const a = this.add();
    const t = this.peek();
    if (!(t && t.t === 'op' && RELS.has(t.v))) return a;
    const terms = [a], ops = [];
    for (;;) {
      const u = this.peek();
      if (u && u.t === 'op' && RELS.has(u.v)) { this.i++; ops.push(u.v); terms.push(this.add()); } else break;
    }
    return { type: 'cmp', ops, terms };
  }
  add() {
    let a = this.mul();
    while (this.isOp('+') || this.isOp('-')) { const op = this.T[this.i++].v; a = { type: 'bin', op, a, b: this.mul() }; }
    return a;
  }
  canImplicit() {
    const t = this.peek();
    if (!t) return false;
    if (t.t === 'num' || t.t === 'deriv') return true;
    if (t.t === 'id') return t.v !== 'for';
    if (t.t === 'op') { if (t.v === '(' || t.v === '{') return true; if (t.v === '|') return this.abs === 0; }
    return false;
  }
  mul() {
    let a = this.unary();
    for (;;) {
      if (this.isOp('*') || this.isOp('/')) { const op = this.T[this.i++].v; a = { type: 'bin', op, a, b: this.unary() }; continue; }
      if (this.canImplicit()) { a = { type: 'bin', op: '*', a, b: this.pow(), imp: true }; continue; }
      return a;
    }
  }
  unary() {
    if (this.isOp('-')) { this.i++; return { type: 'neg', a: this.unary() }; }
    if (this.isOp('+')) { this.i++; return this.unary(); }
    return this.pow();
  }
  pow() {
    const base = this.postfix();
    if (this.isOp('^')) { this.i++; return { type: 'bin', op: '^', a: base, b: this.unary() }; }
    return base;
  }
  postfix() {
    let a = this.primary();
    for (;;) {
      if (this.isOp('!')) { this.i++; a = { type: 'fact', a }; continue; }
      if (this.isOp('[') && a.type !== 'num') {
        this.i++;
        const save = this.abs; this.abs = 0;
        let idx = this.cmp();
        if (this.isOp('...')) { this.i++; idx = { type: 'range', start: idx, second: null, end: this.add() }; }
        this.expect(']'); this.abs = save;
        a = { type: 'index', a, idx };
        continue;
      }
      const t = this.peek();
      if (t && t.t === 'dot') {
        this.i++;
        const nm = this.T[this.i++];
        if (!nm || nm.t !== 'id') err('Expected .x, .y or .z');
        a = { type: 'member', a, name: nm.v };
        continue;
      }
      return a;
    }
  }
  implicitArg() {
    let a = this.pow();
    while (this.canImplicit()) {
      const t = this.peek();
      if (t.t === 'id' && (B[t.v] || SPECIAL.has(t.v) || this.funcs.has(t.v))) break;
      a = { type: 'bin', op: '*', a, b: this.pow(), imp: true };
    }
    return a;
  }
  primary() {
    const t = this.T[this.i++];
    if (!t) err('Expression ends too early');
    if (t.t === 'num') return { type: 'num', v: t.v };
    if (t.t === 'deriv') return { type: 'deriv', v: t.v, a: this.implicitArg() };
    if (t.t === 'id') {
      let name = t.v;
      const isB = !!B[name] || SPECIAL.has(name), isU = this.funcs.has(name);
      if (isB || isU) {
        let primes = 0;
        while (this.peek() && this.peek().t === 'prime') { primes++; this.i++; }
        let pw = null;
        if (isB && this.isOp('^')) { this.i++; pw = this.primary(); }
        if (pw && ((pw.type === 'neg' && pw.a.type === 'num' && pw.a.v === 1)) && INVERSE[name]) { name = INVERSE[name]; pw = null; }
        let args;
        if (this.isOp('(')) {
          this.i++;
          const save = this.abs; this.abs = 0;
          args = [];
          if (!this.isOp(')')) { do { args.push(this.cmp()); } while (this.isOp(',') && ++this.i); }
          this.expect(')'); this.abs = save;
        } else if (isB && this.canImplicit()) {
          args = [this.implicitArg()];
        } else err(`${name} needs parentheses, like ${name}(x)`);
        let node = { type: 'call', name, args, primes };
        if (pw) node = { type: 'bin', op: '^', a: node, b: pw };
        return node;
      }
      if (name === 'for') err('Unexpected "for"');
      return { type: 'id', name };
    }
    if (t.t === 'op') {
      if (t.v === '(') {
        const save = this.abs; this.abs = 0;
        const first = this.cmp();
        if (this.isOp(',')) {
          const items = [first];
          while (this.isOp(',')) { this.i++; items.push(this.cmp()); }
          this.expect(')'); this.abs = save;
          return { type: 'tuple', items };
        }
        this.expect(')'); this.abs = save;
        return Object.assign({}, first, { paren: true });
      }
      if (t.v === '[') return this.list();
      if (t.v === '{') return this.piece();
      if (t.v === '|') { this.abs++; const a = this.add(); this.expect('|'); this.abs--; return { type: 'abs', a }; }
    }
    err(`Unexpected ${describe(t)}`);
  }
  list() {
    const save = this.abs; this.abs = 0;
    try {
      if (this.isOp(']')) { this.i++; return { type: 'list', items: [] }; }
      const items = [this.cmp()];
      if (this.isId('for')) { this.i++; const binds = this.binds(); this.expect(']'); return { type: 'comp', body: items[0], binds }; }
      while (this.isOp(',')) { this.i++; if (this.isOp('...')) break; items.push(this.cmp()); }
      if (this.isOp('...')) {
        this.i++; if (this.isOp(',')) this.i++;
        const end = this.add(); this.expect(']');
        if (items.length > 2) err('A range looks like [a...b] or [a, b...c]');
        return { type: 'range', start: items[0], second: items[1] || null, end };
      }
      this.expect(']');
      return { type: 'list', items };
    } finally { this.abs = save; }
  }
  piece() {
    const save = this.abs; this.abs = 0;
    const parts = [];
    if (this.isOp('}')) err('Empty braces');
    for (;;) {
      const c = this.cmp();
      if (this.isOp(':')) { this.i++; parts.push({ c, v: this.cmp() }); } else parts.push({ c, v: null });
      if (this.isOp(',')) { this.i++; continue; }
      this.expect('}'); break;
    }
    this.abs = save;
    if (parts.every((p) => !p.v)) return { type: 'piece', cases: [{ c: parts.length === 1 ? parts[0].c : { type: 'and', items: parts.map((p) => p.c) }, v: { type: 'num', v: 1 } }], els: null, restrict: true };
    let els = null;
    const cases = [];
    parts.forEach((p, k) => {
      if (p.v) cases.push(p);
      else if (k === parts.length - 1) els = p.c;
      else err('In {condition: value, ...} the default value must come last');
    });
    return { type: 'piece', cases, els };
  }
}

function kids(n) {
  switch (n.type) {
    case 'bin': return [n.a, n.b];
    case 'neg': case 'fact': case 'abs': case 'deriv': case 'member': return [n.a];
    case 'call': return n.args;
    case 'tuple': case 'list': case 'and': return n.items;
    case 'range': return [n.start, n.second, n.end].filter(Boolean);
    case 'comp': return [n.body, ...n.binds.map((b) => b.list)];
    case 'piece': return [...n.cases.flatMap((c) => [c.c, c.v]), ...(n.els ? [n.els] : [])];
    case 'cmp': return n.terms;
    case 'index': return [n.a, n.idx];
    default: return [];
  }
}
function isBigop(n) {
  if (n.type !== 'call' || !SPECIAL.has(n.name)) return false;
  if (n.name === 'diff' || n.name === 'derivative') return n.args.length === 2 && n.args[1].type === 'id';
  return n.args.length === 4 && n.args[1].type === 'id';
}
// free identifiers (ids) and user-called functions (calls)
function freeVars(n, bound, out) {
  out = out || { ids: new Set(), calls: new Set() };
  if (!n) return out;
  if (n.type === 'id') { if (!bound.has(n.name) && !(n.name in CONST)) out.ids.add(n.name); return out; }
  if (n.type === 'call') {
    if (isBigop(n)) {
      const v = n.args[1].name, b2 = new Set(bound); b2.add(v);
      freeVars(n.args[0], b2, out);
      for (let k = 2; k < n.args.length; k++) freeVars(n.args[k], bound, out);
      return out;
    }
    if (!B[n.name] && !SPECIAL.has(n.name)) out.calls.add(n.name);
    n.args.forEach((a) => freeVars(a, bound, out));
    return out;
  }
  if (n.type === 'comp') {
    n.binds.forEach((b) => freeVars(b.list, bound, out));
    const b2 = new Set(bound); n.binds.forEach((b) => b2.add(b.name));
    freeVars(n.body, b2, out);
    return out;
  }
  if (n.type === 'deriv' && !bound.has(n.v)) out.ids.add(n.v);
  for (const k of kids(n)) freeVars(k, bound, out);
  return out;
}

// ---------------------------------------------------------------- compiler
const H5 = (x) => 1e-3 * Math.max(1, Math.abs(x));
function deriv5(g, x0, order) {
  const h = H5(x0);
  if (order === 2) {
    const a = g(x0 + h), b = g(x0), c = g(x0 - h);
    return bin('/', bin('+', bin('-', a, bin('*', 2, b)), c), h * h);
  }
  const f2 = g(x0 + 2 * h), f1 = g(x0 + h), m1 = g(x0 - h), m2 = g(x0 - 2 * h);
  if (typeof f2 === 'number' && typeof f1 === 'number' && typeof m1 === 'number' && typeof m2 === 'number') return (-f2 + 8 * f1 - 8 * m1 + m2) / (12 * h);
  return bin('/', bin('+', bin('-', bin('*', 8, f1), bin('*', 8, m1)), bin('-', m2, f2)), 12 * h);
}
let CALL_DEPTH = 0;

function compile(n, C) {
  switch (n.type) {
    case 'num': { const v = n.v; return () => v; }
    case 'id': {
      const name = n.name;
      if (C.subst && C.subst.has(name)) { const s = C.subst.get(name); return (env) => env[s]; }
      if (C.bound.has(name)) return (env) => { const v = env[name]; if (v === undefined) err(`${name} isn't defined here`); return v; };
      if (name in CONST) { const v = CONST[name]; return () => v; }
      const sc = C.scope;
      if (sc.vals.has(name)) return (env) => sc.getVal(name, env);
      if (sc.funcs.has(name) || B[name]) err(`${name} is a function; write ${name}(…)`);
      err(`"${name}" is not defined`);
    }
    case 'bin': {
      const a = compile(n.a, C), b = compile(n.b, C), op = n.op, f = SC[op];
      return (env) => { const x = a(env), y = b(env); return (typeof x === 'number' && typeof y === 'number') ? f(x, y) : bin(op, x, y); };
    }
    case 'neg': { const a = compile(n.a, C); return (env) => { const x = a(env); return typeof x === 'number' ? -x : neg(x); }; }
    case 'fact': { const a = compile(n.a, C), g = map1((x) => gamma(x + 1)); return (env) => g(a(env)); }
    case 'abs': { const a = compile(n.a, C); return (env) => { const x = a(env); return typeof x === 'number' ? Math.abs(x) : absV(x); }; }
    case 'tuple': { const it = n.items.map((k) => compile(k, C)); return (env) => mkTuple(it.map((f) => f(env))); }
    case 'list': {
      const it = n.items.map((k) => compile(k, C));
      return (env) => { const r = []; for (const f of it) { const v = f(env); if (isList(v)) r.push(...v); else r.push(v); } return r; };
    }
    case 'range': {
      const s = compile(n.start, C), e = compile(n.end, C), s2 = n.second ? compile(n.second, C) : null;
      return (env) => {
        const a = num(s(env)), b = num(e(env));
        let step = s2 ? num(s2(env)) - a : (b >= a ? 1 : -1);
        if (!step || !isFinite(step)) err('Range step must be non-zero');
        const cnt = Math.floor((b - a) / step + 1e-9) + 1;
        if (cnt > 10000) err('Ranges are limited to 10000 elements');
        const r = [];
        for (let k = 0; k < cnt; k++) r.push(+(a + k * step).toPrecision(12));
        return r;
      };
    }
    case 'comp': {
      const lists = n.binds.map((b) => compile(b.list, C));
      const names = n.binds.map((b) => b.name);
      const b2 = new Set(C.bound); names.forEach((x) => b2.add(x));
      const body = compile(n.body, Object.assign({}, C, { bound: b2 }));
      return (env) => {
        const Ls = lists.map((f) => { const v = f(env); return isList(v) ? v : [v]; });
        const out = [];
        const e2 = Object.create(env);
        const rec = (k) => {
          if (k === names.length) { const v = body(e2); if (isList(v)) out.push(...v); else out.push(v); if (out.length > 20000) err('List too long'); return; }
          for (const v of Ls[k]) { e2[names[k]] = v; rec(k + 1); }
        };
        rec(0);
        return out;
      };
    }
    case 'piece': {
      const cs = n.cases.map((c) => ({ c: compile(c.c, C), v: compile(c.v, C) }));
      const els = n.els ? compile(n.els, C) : null;
      return (env) => {
        for (let k = 0; k < cs.length; k++) {
          const cv = cs[k].c(env);
          if (isList(cv)) return pieceList(cs, els, env);
          if (truthy(cv)) return cs[k].v(env);
        }
        return els ? els(env) : NaN;
      };
    }
    case 'and': {
      const it = n.items.map((k) => compile(k, C));
      return (env) => {
        let acc = true;
        for (const f of it) {
          const v = f(env);
          if (isList(v) || isList(acc)) acc = bcV((p, q) => truthy(p) && truthy(q))(acc, v);
          else acc = acc && truthy(v);
        }
        return acc;
      };
    }
    case 'cmp': {
      const ts = n.terms.map((k) => compile(k, C)), ops = n.ops;
      return (env) => {
        const vals = ts.map((f) => f(env));
        let acc = true;
        for (let k = 0; k < ops.length; k++) {
          const c = cmp(ops[k], vals[k], vals[k + 1]);
          acc = (isList(c) || isList(acc)) ? bcV((p, q) => truthy(p) && truthy(q))(acc, c) : acc && c;
        }
        return acc;
      };
    }
    case 'index': {
      const a = compile(n.a, C), ix = compile(n.idx, C);
      return (env) => {
        const L = a(env), I = ix(env);
        if (L instanceof Pt) { const k = Math.round(num(I)); return L.c[k - 1] ?? NaN; }
        if (!isList(L)) err('Only lists can be indexed with [ ]');
        if (isList(I)) {
          if (I.length && typeof I[0] === 'boolean') return L.filter((_, k) => I[k]);
          return I.map((k) => L[Math.round(num(k)) - 1] ?? NaN);
        }
        if (typeof I === 'boolean') return I ? L : [];
        return L[Math.round(num(I)) - 1] ?? NaN;
      };
    }
    case 'member': {
      const a = compile(n.a, C), nm = n.name;
      const k = { x: 0, y: 1, z: 2 }[nm];
      if (nm === 'length' || nm === 'count') return (env) => { const v = a(env); return isList(v) ? v.length : 1; };
      if (k === undefined) err(`Unknown property .${nm} (use .x, .y or .z)`);
      const g = (v) => { if (isList(v)) return v.map(g); if (v instanceof Pt) return v.c[k] ?? NaN; if (v instanceof Shape && v.kind === 'vector') return (v.b[k] - v.a[k]); err(`.${nm} needs a point`); };
      return (env) => g(a(env));
    }
    case 'deriv': {
      const v = n.v, b2 = new Set(C.bound); b2.add(v);
      const body = compile(n.a, Object.assign({}, C, { bound: b2 }));
      return (env) => {
        const x0 = env[v];
        if (typeof x0 !== 'number') err(`d/d${v} needs ${v} to be a variable here`);
        const e2 = Object.create(env);
        return deriv5((xx) => { e2[v] = xx; return body(e2); }, x0, 1);
      };
    }
    case 'call': return compileCall(n, C);
  }
  err('Cannot evaluate this expression');
}
function pieceList(cs, els, env) {
  const conds = cs.map((c) => c.c(env)), vals = cs.map((c) => c.v(env)), ev = els ? els(env) : NaN;
  let L = Infinity;
  for (const c of conds) if (isList(c)) L = Math.min(L, c.length);
  const out = [];
  for (let i = 0; i < L; i++) {
    let r = isList(ev) ? ev[i] : ev;
    for (let k = 0; k < conds.length; k++) {
      const c = isList(conds[k]) ? conds[k][i] : conds[k];
      if (truthy(c)) { r = isList(vals[k]) ? vals[k][i] : vals[k]; break; }
    }
    out.push(r);
  }
  return out;
}
function compileCall(n, C) {
  const name = n.name;
  if (isBigop(n)) {
    const v = n.args[1].name, b2 = new Set(C.bound); b2.add(v);
    const body = compile(n.args[0], Object.assign({}, C, { bound: b2 }));
    if (name === 'diff' || name === 'derivative') {
      return (env) => {
        const x0 = env[v]; if (typeof x0 !== 'number') err(`${name} needs ${v} to be a variable here`);
        const e2 = Object.create(env);
        return deriv5((xx) => { e2[v] = xx; return body(e2); }, x0, 1);
      };
    }
    const lo = compile(n.args[2], C), hi = compile(n.args[3], C);
    if (name === 'sum' || name === 'prod') {
      const isSum = name === 'sum';
      return (env) => {
        const a = Math.round(num(lo(env))), b = Math.round(num(hi(env)));
        if (b - a > 1e5) err('Sum/product range too large');
        let acc = isSum ? 0 : 1;
        const e2 = Object.create(env);
        for (let k = a; k <= b; k++) { e2[v] = k; acc = bin(isSum ? '+' : '*', acc, body(e2)); }
        return acc;
      };
    }
    return (env) => { // Simpson integral
      const a = num(lo(env)), b = num(hi(env));
      if (!isFinite(a) || !isFinite(b)) err('Integral bounds must be finite');
      const N = 200, h = (b - a) / N, e2 = Object.create(env);
      const f = (x) => { e2[v] = x; return num(body(e2)); };
      let s = f(a) + f(b);
      for (let k = 1; k < N; k++) s += (k % 2 ? 4 : 2) * f(a + k * h);
      return s * h / 3;
    };
  }
  if ((name === 'sum' || name === 'prod') && !isBigop(n)) {
    const args = n.args.map((k) => compile(k, C));
    return (env) => {
      const L = listArg(args.map((f) => f(env)));
      if (name === 'prod') { let p = 1; for (const x of L) p *= num(x); return p; }
      return L.length && L[0] instanceof Pt ? L.reduce((p, q) => bin('+', p, q)) : total(L);
    };
  }
  if (SPECIAL.has(name)) err(`${name}(expression, variable, from, to) needs 4 arguments` + (name.startsWith('d') ? '' : ''));
  const args = n.args.map((k) => compile(k, C));
  const sc = C.scope;
  let call;
  if (sc.funcs.has(name)) {
    const F = sc.funcs.get(name);
    if (args.length !== F.params.length) err(`${name} takes ${F.params.length} argument${F.params.length === 1 ? '' : 's'}`);
    call = (vals, env) => {
      if (!F.fn) F.fn = compile(F.body, { scope: sc, bound: new Set([...sc.PV, ...F.params]), exprId: F.id, rnd: { n: 0 } });
      if (++CALL_DEPTH > 200) { CALL_DEPTH = 0; err('Too much recursion'); }
      const e2 = Object.create(env);
      for (let k = 0; k < vals.length; k++) e2[F.params[k]] = vals[k];
      try { return F.fn(e2); } finally { CALL_DEPTH--; }
    };
  } else if (B[name]) {
    const D = B[name];
    if (args.length < D.min || args.length > D.max) err(`${name} takes ${D.min === D.max ? D.min : D.min + (D.max === Infinity ? '+' : '–' + D.max)} argument${D.max === 1 ? '' : 's'}`);
    if (D.rnd) {
      const idx = C.rnd.n++, eid = C.exprId;
      const meta = { rng: (seed) => mulberry(hashStr(seed === undefined ? `${eid}|${idx}|${GLOBAL_SEED}` : `s${num(seed)}|${GLOBAL_SEED}`)) };
      call = (vals) => D.f(vals, meta);
    } else if (D.f1 && args.length === 1 && !n.primes) {
      const a0 = args[0], f1 = D.f1;
      return (env) => f1(a0(env));
    } else call = (vals) => D.f(vals);
  } else err(`Unknown function ${name}`);
  if (n.primes) {
    const order = n.primes;
    if (order > 2) err('Only first and second derivatives (f\', f\'\') are supported');
    return (env) => {
      const vals = args.map((f) => f(env));
      const x0 = num(vals[0]);
      return deriv5((xx) => { const v2 = vals.slice(); v2[0] = xx; return call(v2, env); }, x0, order);
    };
  }
  if (args.length === 1) { const a0 = args[0]; return (env) => call([a0(env)], env); }
  return (env) => call(args.map((f) => f(env)), env);
}

// ---------------------------------------------------------------- scope
class Scope {
  constructor(PV) { this.PV = PV; this.vals = new Map(); this.funcs = new Map(); this.depMemo = new Map(); }
  getVal(name, env) {
    const d = this.vals.get(name);
    if (d.fixed) return d.cache;
    if (d.dynamic === undefined) d.dynamic = this.deps(name).plot.size > 0;
    if (!d.fn) d.fn = compile(d.node, { scope: this, bound: this.PV, exprId: d.id, rnd: { n: 0 } });
    if (d.dynamic) return d.fn(env);
    if (d.state === 2) { if (d.err) throw d.err; return d.cache; }
    if (d.state === 1) err(`Circular definition involving ${name}`);
    d.state = 1;
    try { d.cache = d.fn(EMPTY); d.state = 2; return d.cache; } catch (e) { d.err = e; d.state = 2; throw e; }
  }
  // transitive dependencies → {plot: Set of plot vars, missing: Set}
  deps(name, stack) {
    if (this.depMemo.has(name)) return this.depMemo.get(name);
    stack = stack || new Set();
    const res = { plot: new Set(), missing: new Set() };
    if (stack.has(name)) return res;
    stack.add(name);
    let fv;
    if (this.vals.has(name)) { const d = this.vals.get(name); if (d.fixed) { this.depMemo.set(name, res); return res; } fv = freeVars(d.node, new Set()); }
    else if (this.funcs.has(name)) { const F = this.funcs.get(name); fv = freeVars(F.body, new Set(F.params)); }
    else return res;
    this.collect(fv, res, stack);
    stack.delete(name);
    this.depMemo.set(name, res);
    return res;
  }
  collect(fv, res, stack) {
    for (const id of fv.ids) {
      if (this.vals.has(id)) { const r = this.deps(id, stack); r.plot.forEach((x) => res.plot.add(x)); r.missing.forEach((x) => res.missing.add(x)); }
      else if (this.PV.has(id)) res.plot.add(id);
      else if (!this.funcs.has(id) && !B[id]) res.missing.add(id);
    }
    for (const c of fv.calls) {
      if (this.funcs.has(c)) { const r = this.deps(c, stack); r.plot.forEach((x) => res.plot.add(x)); r.missing.forEach((x) => res.missing.add(x)); }
      else res.missing.add(c);
    }
    return res;
  }
  depsOf(node, bound) { return this.collect(freeVars(node, bound || new Set()), { plot: new Set(), missing: new Set() }, new Set()); }
}
const EMPTY = Object.freeze(Object.create(null));

// ---------------------------------------------------------------- formatting
function fmt(v, digits) {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (isNaN(v)) return 'undefined';
    if (!isFinite(v)) return v > 0 ? '∞' : '-∞';
    if (Math.abs(v) < 1e-12) return '0';
    const a = Math.abs(v);
    if (a >= 1e7 || a < 1e-5) return v.toExponential(3).replace(/\.?0+e/, 'e');
    return String(parseFloat(v.toPrecision(digits || 7)));
  }
  if (v instanceof Pt) return '(' + v.c.map((x) => fmt(x, digits)).join(', ') + ')';
  if (isList(v)) return '[' + (v.length > 10 ? v.slice(0, 10).map((x) => fmt(x, digits)).join(', ') + ', … (' + v.length + ')' : v.map((x) => fmt(x, digits)).join(', ')) + ']';
  if (v instanceof Shape) return v.kind;
  return String(v);
}

// ---------------------------------------------------------------- LaTeX output
const TEX_FN = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'sinh', 'cosh', 'tanh', 'arcsin', 'arccos', 'arctan', 'ln', 'log', 'exp', 'min', 'max', 'gcd']);
function texId(name) {
  const [base, sub] = name.split('_');
  let b = GREEK_NAMES.includes(base) || base === 'pi' || base === 'tau' ? '\\' + base : base.length > 1 ? `\\operatorname{${base}}` : base;
  if (base === 'infinity' || base === 'inf') b = '\\infty';
  return sub ? `${b}_{${sub}}` : b;
}
function toTex(n) {
  if (!n) return '';
  const P = (s) => `\\left(${s}\\right)`;
  const w = (k, s) => (k.paren ? P(s) : s);
  let s;
  switch (n.type) {
    case 'num': s = fmt(n.v, 12).replace('e', '\\times10^{') + (fmt(n.v, 12).includes('e') ? '}' : ''); break;
    case 'id': s = texId(n.name); break;
    case 'bin':
      if (n.op === '/') { s = `\\frac{${toTex(Object.assign({}, n.a, { paren: false }))}}{${toTex(Object.assign({}, n.b, { paren: false }))}}`; break; }
      if (n.op === '^') {
        const base = toTex(n.a);
        const needP = !n.a.paren && (n.a.type === 'bin' || n.a.type === 'neg' || (n.a.type === 'num' && n.a.v < 0));
        s = `${needP ? P(base) : base}^{${toTex(Object.assign({}, n.b, { paren: false }))}}`; break;
      }
      if (n.op === '*') {
        const A = toTex(n.a), Bt = toTex(n.b);
        const useDot = !n.imp || (n.b.type === 'num' && !n.b.paren) || /^[0-9.]/.test(Bt);
        const wrapA = (n.a.type === 'bin' && (n.a.op === '+' || n.a.op === '-') && !n.a.paren) ? P(A) : A;
        const wrapB = (n.b.type === 'bin' && (n.b.op === '+' || n.b.op === '-') && !n.b.paren) ? P(Bt) : Bt;
        s = useDot ? `${wrapA}\\cdot ${wrapB}` : n.a.type === 'member' || (n.a.type === 'id' && n.a.name.length > 1 && n.b.type === 'id') ? `${wrapA}\\,${wrapB}` : `${wrapA}${wrapB}`; break;
      }
      s = `${toTex(n.a)}${n.op}${toTex(n.b)}`; break;
    case 'neg': s = '-' + toTex(n.a); break;
    case 'fact': s = toTex(n.a) + '!'; break;
    case 'abs': s = `\\left|${toTex(n.a)}\\right|`; break;
    case 'tuple': s = P(n.items.map(toTex).join(',')); break;
    case 'list': s = `\\left[${n.items.map(toTex).join(',')}\\right]`; break;
    case 'range': s = `\\left[${toTex(n.start)}${n.second ? ',' + toTex(n.second) : ''}...${toTex(n.end)}\\right]`; break;
    case 'comp': s = `\\left[${toTex(n.body)}\\ \\operatorname{for}\\ ${n.binds.map((b) => texId(b.name) + '=' + toTex(b.list)).join(',')}\\right]`; break;
    case 'piece':
      s = `\\left\\{${n.cases.map((c) => (n.restrict ? toTex(c.c) : toTex(c.c) + ':' + toTex(c.v))).join(',')}${n.els ? ',' + toTex(n.els) : ''}\\right\\}`; break;
    case 'and': s = n.items.map(toTex).join(','); break;
    case 'cmp': s = n.terms.map((t, k) => (k ? texRel(n.ops[k - 1]) : '') + toTex(t)).join(''); break;
    case 'index': s = `${toTex(n.a)}\\left[${toTex(n.idx)}\\right]`; break;
    case 'member': s = `${toTex(n.a)}.${n.name}`; break;
    case 'deriv': s = `\\frac{d}{d${texId(n.v)}}${toTex(n.a)}`; break;
    case 'call': {
      const nm = n.name, primes = "'".repeat(n.primes || 0);
      if (nm === 'sqrt' && n.args.length === 1) { s = `\\sqrt{${toTex(Object.assign({}, n.args[0], { paren: false }))}}`; break; }
      if (nm === 'nthroot' && n.args.length === 2) { s = `\\sqrt[${toTex(n.args[1])}]{${toTex(n.args[0])}}`; break; }
      if (nm === 'abs' && n.args.length === 1) { s = `\\left|${toTex(n.args[0])}\\right|`; break; }
      if (isBigop(n) && (nm === 'sum' || nm === 'prod')) { s = `\\${nm}_{${texId(n.args[1].name)}=${toTex(n.args[2])}}^{${toTex(n.args[3])}}${toTex(n.args[0])}`; break; }
      if (isBigop(n) && (nm === 'int' || nm === 'integral')) { s = `\\int_{${toTex(n.args[2])}}^{${toTex(n.args[3])}}${toTex(n.args[0])}\\,d${texId(n.args[1].name)}`; break; }
      const head = TEX_FN.has(nm) ? '\\' + nm : nm.length > 1 ? `\\operatorname{${nm}}` : nm;
      s = `${head}${primes}${P(n.args.map((a) => toTex(Object.assign({}, a, { paren: false }))).join(','))}`; break;
    }
    default: s = '';
  }
  return w(n, s);
}
const texRel = (r) => ({ '<=': '\\le ', '>=': '\\ge ', '~': '\\sim ', '<': '<', '>': '>', '=': '=' }[r] || r);
function stmtTex(st) { return st.terms.map((t, k) => (k ? texRel(st.rels[k - 1]) : '') + toTex(t)).join(''); }

// ---------------------------------------------------------------- prescan & parse
const PLOTLETTERS = /^[xyztruv]+$/;
function prescan(text) {
  const m = /^\s*([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)?)\s*(\(([^()]*)\))?\s*=(?![=<>])/.exec(text);
  if (!m) return null;
  const name = m[1], base = name.split('_')[0];
  if (B[name] || SPECIAL.has(name) || name in CONST) return null;
  if (m[2]) {
    const params = m[3].split(',').map((p) => p.trim());
    if (!params.every((p) => /^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)?$/.test(p))) return null;
    if (RESERVED.has(name)) return null;
    return { name, func: true, params };
  }
  if (RESERVED.has(name)) return null;
  if (base.length > 1 && PLOTLETTERS.test(base)) return null; // "xy = 1" is an equation, not a definition
  return { name, func: false };
}
const PARSE_CACHE = new Map();
function parse(text, known, funcs) {
  const key = text + '\u0000' + [...known].join(',') + '\u0000' + [...funcs].join(',');
  if (PARSE_CACHE.has(key)) { const r = PARSE_CACHE.get(key); if (r.e) throw r.e; return r.st; }
  try {
    const st = new Parser(tokenize(text, known), funcs).statement();
    if (PARSE_CACHE.size > 3000) PARSE_CACHE.clear();
    PARSE_CACHE.set(key, { st });
    return st;
  } catch (e) { PARSE_CACHE.set(key, { e }); throw e; }
}

// ---------------------------------------------------------------- regression (Levenberg–Marquardt)
function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function fitLM(resid, p0) {
  let p = p0.slice(), lam = 1e-3;
  const sse = (r) => r.reduce((s, x) => s + x * x, 0);
  let r = resid(p), cur = sse(r);
  if (!isFinite(cur)) err('Regression model is undefined at the starting values');
  for (let it = 0; it < 200; it++) {
    const J = p.map((_, j) => { const h = 1e-6 * Math.max(1, Math.abs(p[j])); const q = p.slice(); q[j] += h; const r2 = resid(q); return r2.map((x, i) => (x - r[i]) / h); });
    const n = p.length, JTJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J[a].reduce((s, x, i) => s + x * J[b][i], 0)));
    const JTr = J.map((col) => col.reduce((s, x, i) => s + x * r[i], 0));
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const A = JTJ.map((row, a) => row.map((v, b) => v + (a === b ? lam * (v || 1) : 0)));
      const d = solveLinear(A, JTr.map((x) => -x));
      if (!d) { lam *= 10; continue; }
      const q = p.map((x, j) => x + d[j]), rq = resid(q), s = sse(rq);
      if (isFinite(s) && s < cur) { const done = cur - s < 1e-14 * (1 + cur); p = q; r = rq; cur = s; lam = Math.max(lam / 10, 1e-12); improved = true; if (done) return { p, sse: cur }; break; }
      lam *= 10;
    }
    if (!improved) break;
  }
  return { p, sse: cur };
}

// ---------------------------------------------------------------- model building
function evalConstText(text, scope, known, funcs, fallback) {
  try {
    const st = parse(normalize(text), known, funcs);
    if (!st || st.rels.length) return fallback;
    const f = compile(st.terms[0], { scope, bound: new Set(), exprId: 'dom', rnd: { n: 0 } });
    const v = num(f(EMPTY));
    return isFinite(v) ? v : fallback;
  } catch (e) { return fallback; }
}
function geomOf(v, out) {
  out = out || { points: [], shapes: [] };
  if (v instanceof Pt) { if (v.c.every(isFinite)) out.points.push(v.c); }
  else if (isList(v)) v.forEach((x) => geomOf(x, out));
  else if (v instanceof Shape) out.shapes.push(v);
  return out;
}
function setSub(a, b) { for (const x of a) if (!b.has(x)) return false; return true; }

function buildModel(items, opts) {
  opts = opts || {};
  DEG = !!opts.degrees;
  GLOBAL_SEED = opts.seed || 0;
  const mode = opts.mode === '3d' ? '3d' : '2d';
  const PV = mode === '3d' ? PV3 : PV2;
  RESERVED = mode === '3d' ? RESERVED3 : RESERVED2;
  const scope = new Scope(PV);
  const results = [];
  const byId = new Map();
  // phase 0: names
  const funcs = new Set(), userNames = new Set();
  const pre = new Map();
  for (const it of items) {
    if (it.type === 'expr') {
      const t = normalize(it.text);
      const p = prescan(t);
      pre.set(it.id, { text: t, p });
      if (p) { userNames.add(p.name); if (p.func) funcs.add(p.name); }
    } else if (it.type === 'table') {
      for (const col of it.columns || []) { const nm = normalize(col.name); if (/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)?$/.test(nm) && !RESERVED.has(nm)) userNames.add(nm); }
    }
  }
  const known = new Set(BASE_KNOWN);
  for (const nme of userNames) { const base = nme.split('_')[0]; if (base.length > 1) known.add(base); if (nme.length > 1) known.add(nme.split('_')[0]); }
  // phase 1: parse + register
  const defOwner = new Map();
  for (const it of items) {
    const res = { id: it.id, type: it.type, kind: 'empty', error: null, missing: [], plots: [], value: null, slider: null };
    results.push(res); byId.set(it.id, res);
    if (it.type === 'table') {
      res.kind = 'table';
      const cols = it.columns || [];
      cols.forEach((col, ci) => {
        const nm = normalize(col.name);
        const vals = (col.values || []).map((c) => (String(c).trim() === '' ? NaN : evalConstText(c, scope, known, funcs, NaN)));
        while (vals.length && isNaN(vals[vals.length - 1])) vals.pop();
        col._vals = vals;
        if (/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)?$/.test(nm) && !RESERVED.has(nm)) {
          if (scope.vals.has(nm)) res.error = `${nm} is defined more than once`;
          else scope.vals.set(nm, { fixed: true, cache: vals, id: it.id });
        }
      });
      continue;
    }
    if (it.type !== 'expr') { res.kind = it.type; continue; }
    const { text, p } = pre.get(it.id);
    if (!text) continue;
    let st;
    try { st = parse(text, known, funcs); } catch (e) { res.error = e.message; res.kind = 'error'; continue; }
    if (!st) continue;
    res.st = st;
    try { res.latex = stmtTex(st); } catch (e) { res.latex = null; }
    if (p && st.rels.length === 1 && st.rels[0] === '=') {
      const L = st.terms[0];
      if (!p.func && L.type === 'id' && L.name === p.name) {
        if (defOwner.has(p.name)) { res.error = `${p.name} is defined more than once`; const o = byId.get(defOwner.get(p.name)); if (o && !o.error) o.error = res.error; continue; }
        defOwner.set(p.name, it.id);
        scope.vals.set(p.name, { node: st.terms[1], id: it.id, state: 0 });
        res.defName = p.name; res.kind = 'def';
      } else if (p.func && L.type === 'call' && L.name === p.name && L.args.every((a) => a.type === 'id')) {
        if (defOwner.has(p.name)) { res.error = `${p.name} is defined more than once`; continue; }
        defOwner.set(p.name, it.id);
        scope.funcs.set(p.name, { params: L.args.map((a) => a.name), body: st.terms[1], id: it.id });
        res.defName = p.name; res.kind = 'funcdef';
      }
    }
  }
  // phase 2: regressions
  for (const it of items) {
    const res = byId.get(it.id);
    if (!res.st || res.error || res.st.rels.length !== 1 || res.st.rels[0] !== '~') continue;
    res.kind = 'regression';
    try { doRegression(res, scope); } catch (e) { res.error = e.message; }
  }
  // phase 3: classify
  for (const it of items) {
    const res = byId.get(it.id);
    if (!res.st || res.error || res.kind === 'regression') continue;
    try { classify(res, it, scope, mode, known, funcs); }
    catch (e) { res.error = e instanceof MathError ? e.message : 'Internal error: ' + e.message; if (!(e instanceof MathError)) console.error(e); }
  }
  // table plots
  for (const it of items) {
    if (it.type !== 'table') continue;
    const res = byId.get(it.id), cols = it.columns || [];
    if (cols.length < 2) continue;
    const X = cols[0]._vals || [];
    for (let c = 1; c < cols.length; c++) {
      const Y = cols[c]._vals || [], pts = [];
      if (mode === '3d' && cols.length >= 3) {
        if (c > 1) break;
        const Z = cols[2]._vals || [];
        for (let i = 0; i < Math.min(X.length, Y.length, Z.length); i++) if (isFinite(X[i]) && isFinite(Y[i]) && isFinite(Z[i])) pts.push([X[i], Y[i], Z[i]]);
      } else for (let i = 0; i < Math.min(X.length, Y.length); i++) if (isFinite(X[i]) && isFinite(Y[i])) pts.push([X[i], Y[i]]);
      res.plots.push({ type: 'geom', points: pts, shapes: [], col: c, connect: !!(it.lines) });
    }
  }
  return { results, byId, scope, mode, known, funcs, evalText: (t, fb) => evalConstText(t, scope, known, funcs, fb) };
}

function doRegression(res, scope) {
  const [Ln, Rn] = res.st.terms;
  const Lf = compile(Ln, { scope, bound: new Set(), exprId: res.id, rnd: { n: 0 } });
  const Lv = Lf(EMPTY);
  if (!isList(Lv)) err('The left side of ~ should be a list (e.g. a table column y_1)');
  const fv = freeVars(Rn, new Set());
  const params = [...fv.ids].filter((nm) => !scope.vals.has(nm) && !scope.PV.has(nm));
  if (!params.length) err('The model needs at least one unknown parameter (e.g. y_1 ~ m x_1 + b)');
  const lists = [...fv.ids].filter((nm) => scope.vals.has(nm) && (() => { try { return isList(scope.getVal(nm, EMPTY)); } catch (e) { return false; } })());
  const Rf = compile(Rn, { scope, bound: new Set(params), exprId: res.id, rnd: { n: 0 } });
  const env = Object.create(null);
  const resid = (p) => {
    params.forEach((nm, i) => { env[nm] = p[i]; });
    const Rv = Rf(env);
    return Lv.map((y, i) => num(y) - num(isList(Rv) ? Rv[i] : Rv));
  };
  const fit = fitLM(resid, params.map(() => 1));
  const ys = Lv.map(num), mean = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sst = ys.reduce((s, y) => s + (y - mean) ** 2, 0);
  res.reg = { params: params.map((nm, i) => ({ name: nm, value: fit.p[i] })), r2: sst > 0 ? 1 - fit.sse / sst : NaN };
  params.forEach((nm, i) => { if (!scope.vals.has(nm)) scope.vals.set(nm, { fixed: true, cache: fit.p[i], id: res.id }); });
  if (lists.length === 1 && scope.PV.has('x')) {
    const f = compile(Rn, { scope, bound: new Set(['x']), subst: new Map([[lists[0], 'x']]), exprId: res.id, rnd: { n: 0 } });
    const e = Object.create(null);
    res.plots.push({ type: 'curve2', axis: 'x', f: (x) => { e.x = x; return f(e); }, count: null });
  }
}

function probe(fn, samples) {
  let ok = null, firstErr = null;
  for (const s of samples) {
    try { const v = fn(...s); if (ok === null) ok = { v }; if (!(typeof v === 'number' && isNaN(v))) { ok = { v }; break; } }
    catch (e) { if (!firstErr) firstErr = e; }
  }
  if (!ok && firstErr) throw firstErr;
  return ok ? ok.v : NaN;
}
const SAMPLES1 = [[0.31], [1.7], [-2.3], [0], [5.1], [-7.7]];
const SAMPLES2 = [[0.31, 0.47], [1.7, -0.9], [-2.3, 2.1], [0, 0], [3.3, 4.4]];
const SAMPLES3 = [[0.31, 0.47, 0.13], [1.7, -0.9, 2.2], [-2.3, 2.1, -1.4], [0, 0, 0]];
function listCount(v) { return isList(v) ? v.length : null; }
function splitCount(f, count) { // turn list-valued f into per-index functions
  if (count === null) return [f];
  return Array.from({ length: count }, (_, k) => (...a) => { const v = f(...a); return isList(v) ? v[k] : v; });
}

function classify(res, it, scope, mode, known, funcs) {
  const st = res.st;
  const dom = it.domain || {};
  const D = (key, fb) => (dom[key] !== undefined && dom[key] !== '' ? evalConstText(String(dom[key]), scope, known, funcs, fb) : fb);
  const mk = (node, bound) => compile(node, { scope, bound: bound || scope.PV, exprId: it.id, rnd: { n: 0 } });
  const env = Object.create(null);

  if (res.kind === 'def' || res.kind === 'funcdef') {
    const nm = res.defName;
    const dp = scope.deps(nm);
    if (dp.missing.size) { res.missing = [...dp.missing]; res.error = `Undefined: ${res.missing.join(', ')}`; return; }
    if (res.kind === 'funcdef') {
      const F = scope.funcs.get(nm);
      const fn = mk(F.body, new Set([...scope.PV, ...F.params]));
      if (mode === '2d' && F.params.length === 1 && setSub(dp.plot, new Set(['x']))) {
        const p = F.params[0];
        const f = (x) => { env[p] = x; return fn(env); };
        const v = probe(f, SAMPLES1);
        if (typeof v === 'number' || typeof v === 'boolean' || (isList(v) && typeof v[0] === 'number')) res.plots.push({ type: 'curve2', axis: 'x', f, count: listCount(v) });
      } else if (mode === '3d' && F.params.length === 2 && dp.plot.size === 0) {
        const [p, q] = F.params;
        const f = (a, b) => { env[p] = a; env[q] = b; return fn(env); };
        const v = probe(f, SAMPLES2);
        if (typeof v === 'number') res.plots.push({ type: 'surf', axis: 'z', f });
      }
      return;
    }
    const d = scope.vals.get(nm);
    const rhs = st.terms[1];
    if (dp.plot.size === 0) {
      const v = scope.getVal(nm, EMPTY);
      res.value = v;
      const lit = rhs.type === 'num' ? rhs.v : (rhs.type === 'neg' && rhs.a.type === 'num' ? -rhs.a.v : null);
      if (lit !== null) res.slider = { value: lit };
      const g = geomOf(v);
      if (g.points.length || g.shapes.length) res.plots.push(Object.assign({ type: 'geom' }, g));
      return;
    }
    void d;
    return classifyBare(res, it, scope, mode, rhs, dp, mk, D, env);
  }

  const terms = st.terms, rels = st.rels;
  const dps = terms.map((t) => scope.depsOf(t));
  const missing = new Set(); dps.forEach((d) => d.missing.forEach((x) => missing.add(x)));
  if (missing.size) { res.missing = [...missing]; res.error = `Undefined: ${res.missing.join(', ')}`; res.kind = 'missing'; return; }
  const U = new Set(); dps.forEach((d) => d.plot.forEach((x) => U.add(x)));

  if (!rels.length) return classifyBare(res, it, scope, mode, terms[0], dps[0], mk, D, env);

  const isId = (n, nm) => n.type === 'id' && n.name === nm && !n.paren;
  const only = (d, set) => setSub(d.plot, new Set(set));
  if (rels.length === 1 && rels[0] === '=') {
    let [L, R] = terms, [dL, dR] = dps;
    const tryExplicit = (lhs, vars, cb) => {
      if (isId(L, lhs) && only(dR, vars)) return cb(R);
      if (isId(R, lhs) && only(dL, vars)) return cb(L);
      return false;
    };
    if (mode === '2d') {
      if (tryExplicit('y', ['x'], (E) => { const f0 = mk(E); const f = (x) => { env.x = x; return f0(env); }; const v = probe(f, SAMPLES1); checkNum(v); res.plots.push({ type: 'curve2', axis: 'x', f, count: listCount(v) }); res.kind = 'explicit'; return true; })) return;
      if (tryExplicit('x', ['y'], (E) => { const f0 = mk(E); const f = (y) => { env.y = y; return f0(env); }; const v = probe(f, SAMPLES1); checkNum(v); res.plots.push({ type: 'curve2', axis: 'y', f, count: listCount(v) }); res.kind = 'explicit'; return true; })) return;
      if (tryExplicit('r', ['theta'], (E) => {
        const f0 = mk(E); const f = (th) => { env.theta = th; return f0(env); }; const v = probe(f, SAMPLES1); checkNum(v);
        res.plots.push({ type: 'polar', f, count: listCount(v), min: D('thetaMin', 0), max: D('thetaMax', DEG ? 360 : 2 * Math.PI), deg: DEG }); res.kind = 'polar'; return true;
      })) return;
    } else {
      const s3 = (lhs, a, b, axis) => tryExplicit(lhs, [a, b], (E) => {
        const f0 = mk(E); const f = (p, q) => { env[a] = p; env[b] = q; return f0(env); };
        const v = probe(f, SAMPLES2); checkNum(v);
        splitCount(f, listCount(v)).forEach((g) => res.plots.push({ type: 'surf', axis, f: g }));
        res.kind = 'surface'; return true;
      });
      if (s3('z', 'x', 'y', 'z') || s3('x', 'y', 'z', 'x') || s3('y', 'x', 'z', 'y')) return;
      if (tryExplicit('r', ['theta', 'z'], (E) => {
        const f0 = mk(E); const f = (th, z) => { env.theta = th; env.z = z; return f0(env); }; checkNum(probe(f, SAMPLES2));
        res.plots.push({ type: 'cyl', f, deg: DEG }); res.kind = 'surface'; return true;
      })) return;
      if (tryExplicit('rho', ['theta', 'phi'], (E) => {
        const f0 = mk(E); const f = (th, ph) => { env.theta = th; env.phi = ph; return f0(env); }; checkNum(probe(f, SAMPLES2));
        res.plots.push({ type: 'sph', f, deg: DEG }); res.kind = 'surface'; return true;
      })) return;
    }
  }
  // implicit (equations & inequalities)
  const allowed = mode === '2d' ? ['x', 'y', 'r', 'theta'] : ['x', 'y', 'z', 'r', 'theta', 'rho', 'phi'];
  if (!setSub(U, new Set(allowed))) err(`Can't graph a relation in ${[...U].join(', ')}` + (U.has('t') ? ' (t is for parametric points like (cos t, sin t))' : ''));
  if (U.size === 0) {
    // constant relation: just show truth value
    const fs = terms.map((t) => mk(t));
    let ok = true;
    for (let k = 0; k < rels.length; k++) { if (rels[k] === '~') continue; const c = cmp(rels[k], fs[k](EMPTY), fs[k + 1](EMPTY)); ok = ok && (isList(c) ? c.every(Boolean) : c); }
    res.value = ok; res.kind = 'value';
    return;
  }
  const fs = terms.map((t) => mk(t));
  const usePolar = U.has('r') || U.has('theta') || U.has('rho') || U.has('phi');
  const setEnv = mode === '2d'
    ? (x, y) => { env.x = x; env.y = y; if (usePolar) { env.r = Math.hypot(x, y); let th = Math.atan2(y, x); if (th < 0) th += 2 * Math.PI; env.theta = itr(th); } }
    : (x, y, z) => { env.x = x; env.y = y; env.z = z; if (usePolar) { env.r = Math.hypot(x, y); let th = Math.atan2(y, x); if (th < 0) th += 2 * Math.PI; env.theta = itr(th); env.rho = Math.hypot(x, y, z); env.phi = itr(Math.acos(z / (env.rho || 1))); } };
  const conds = [];
  for (let k = 0; k < rels.length; k++) {
    const a = fs[k], b = fs[k + 1];
    const F = mode === '2d' ? (x, y) => { setEnv(x, y); return bin('-', a(env), b(env)); } : (x, y, z) => { setEnv(x, y, z); return bin('-', a(env), b(env)); };
    const v = probe(F, mode === '2d' ? SAMPLES2 : SAMPLES3);
    if (!(typeof v === 'number' || (isList(v) && typeof v[0] === 'number'))) err('Both sides of a relation must be numbers');
    conds.push({ op: rels[k], fns: splitCount(F, listCount(v)) });
  }
  const isEq = rels.every((r) => r === '=');
  if (isEq) {
    for (const c of conds) for (const F of c.fns) res.plots.push({ type: mode === '2d' ? 'implicit2' : 'implicit3', conds: [{ op: '=', F }] });
  } else {
    if (rels.includes('=')) err('Mixing = with < or > is not supported');
    const n = Math.max(...conds.map((c) => c.fns.length));
    for (let k = 0; k < n; k++) res.plots.push({ type: mode === '2d' ? 'implicit2' : 'implicit3', conds: conds.map((c) => ({ op: c.op, F: c.fns[Math.min(k, c.fns.length - 1)] })) });
  }
  res.kind = isEq ? 'implicit' : 'inequality';
}
function checkNum(v) {
  if (typeof v === 'number' || typeof v === 'boolean') return;
  if (isList(v) && (v.length === 0 || typeof v[0] === 'number')) return;
  if (v instanceof Pt) err('This side should be a number, not a point');
  if (v instanceof Shape) err('This side should be a number, not a ' + v.kind);
}

function classifyBare(res, it, scope, mode, node, dp, mk, D, env) {
  const U = dp.plot;
  if (U.size === 0) {
    const f = mk(node, new Set());
    const v = f(EMPTY);
    res.value = v;
    const g = geomOf(v);
    if (g.points.length || g.shapes.length) { res.plots.push(Object.assign({ type: 'geom' }, g)); res.kind = 'geom'; }
    else res.kind = 'value';
    return;
  }
  const f0 = mk(node);
  if (mode === '2d') {
    if (setSub(U, new Set(['x']))) {
      const f = (x) => { env.x = x; return f0(env); };
      const v = probe(f, SAMPLES1);
      if (typeof v === 'number' || (isList(v) && typeof v[0] === 'number')) { res.plots.push({ type: 'curve2', axis: 'x', f, count: listCount(v) }); res.kind = 'explicit'; return; }
    }
    if (setSub(U, new Set(['t']))) {
      const f = (t) => { env.t = t; return f0(env); };
      const v = probe(f, [[0.37], [0.5], [0.1], [0.9]]);
      if (v instanceof Pt || (isList(v) && v[0] instanceof Pt)) {
        res.plots.push({ type: 'param2', f, count: listCount(v), tmin: D('tMin', 0), tmax: D('tMax', 1) }); res.kind = 'parametric'; return;
      }
      err('An expression in t should give a point, e.g. (cos t, sin t)');
    }
  } else {
    if (setSub(U, new Set(['x', 'y']))) {
      const f = (x, y) => { env.x = x; env.y = y; return f0(env); };
      const v = probe(f, SAMPLES2);
      if (typeof v === 'number' || (isList(v) && typeof v[0] === 'number')) { splitCount(f, listCount(v)).forEach((g) => res.plots.push({ type: 'surf', axis: 'z', f: g })); res.kind = 'surface'; return; }
    }
    if (setSub(U, new Set(['t']))) {
      const f = (t) => { env.t = t; return f0(env); };
      const v = probe(f, [[0.37], [0.5], [0.1]]);
      if (v instanceof Pt || (isList(v) && v[0] instanceof Pt)) {
        splitCount(f, listCount(v)).forEach((g) => res.plots.push({ type: 'pcurve', f: g, tmin: D('tMin', 0), tmax: D('tMax', 1) })); res.kind = 'parametric'; return;
      }
      err('An expression in t should give a point, e.g. (cos t, sin t, t)');
    }
    if (setSub(U, new Set(['u', 'v']))) {
      const f = (u, v) => { env.u = u; env.v = v; return f0(env); };
      const val = probe(f, [[0.37, 0.41], [0.5, 0.5], [0.1, 0.8]]);
      if (val instanceof Pt || (isList(val) && val[0] instanceof Pt)) {
        splitCount(f, listCount(val)).forEach((g) => res.plots.push({ type: 'psurf', f: g, umin: D('uMin', 0), umax: D('uMax', 1), vmin: D('vMin', 0), vmax: D('vMax', 1) })); res.kind = 'parametric'; return;
      }
      err('An expression in u and v should give a 3D point');
    }
  }
  err(`Can't graph an expression in ${[...U].join(', ')}`);
}

G.Engine = { normalize, tokenize, parse, buildModel, toTex, stmtTex, fmt, Pt, Shape, MathError, prescan, BUILTINS: B, CONST, isList, BASE_KNOWN };
})(typeof window !== 'undefined' ? window : globalThis);
