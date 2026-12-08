/* Desmos+ app: state, expression list UI, sliders, persistence, undo, AI orchestration. */
(function () {
'use strict';
const E = window.Engine;
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const h = (tag, attrs, ...kids) => {
  const el = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
};
const COLORS = ['#c74440', '#2d70b3', '#388c46', '#6042a6', '#fa7e19', '#000000'];
const MORE_COLORS = ['#e05297', '#14a3b8', '#8c564b', '#7f7f7f', '#a3a31a', '#1f3a93', '#00a86b'];
const LS_STATE = 'desmosplus.state.v1', LS_AI = 'desmosplus.ai.v1', LS_UI = 'desmosplus.ui.v1';
const clone = (o) => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------------ state
const DEFAULT_SETTINGS = { grid: true, minor: true, axes: true, numbers: true, degrees: false, autoRotate: false, quality: 1 };
function defaultState() {
  const s = { mode: '2d', nextId: 1, colorIdx: 0, seed: 0, settings: clone(DEFAULT_SETTINGS), docs: { '2d': { items: [] }, '3d': { items: [] } }, views: { '2d': null, '3d': null } };
  const add = (m, text, extra) => s.docs[m].items.push(Object.assign({ id: 'e' + s.nextId++, type: 'expr', text, color: COLORS[s.colorIdx++ % COLORS.length] }, extra || {}));
  s.docs['2d'].items.push({ id: 'e' + s.nextId++, type: 'note', text: 'Type math below like Desmos, or describe what you want in the AI box above (set your model in ⚙ Settings).' });
  add('2d', 'y = a sin(b x)');
  add('2d', 'a = 2', { slider: { min: -5, max: 5, step: 0 } });
  add('2d', 'b = 1', { slider: { min: 0, max: 5, step: 0 } });
  add('2d', 'x^2 + y^2 < 9', { color: '#388c46' });
  s.colorIdx = 0;
  add('3d', 'z = a cos(sqrt(x^2 + y^2))');
  add('3d', 'a = 3', { slider: { min: -6, max: 6, step: 0 } });
  add('3d', 'P = (4, 4, 6)');
  add('3d', 'vector((0, 0, 0), P)');
  return s;
}
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_STATE));
    if (!s || !s.docs) return null;
    s.settings = Object.assign(clone(DEFAULT_SETTINGS), s.settings || {});
    s.views = s.views || { '2d': null, '3d': null };
    return s;
  } catch (e) { return null; }
}
let state = loadState() || defaultState();
let aiCfg = Object.assign({ provider: 'anthropic', baseUrl: '', apiKey: '', model: 'claude-haiku-5-5', temperature: 0.2, maxTokens: 3000, jsonMode: true }, (() => { try { return JSON.parse(localStorage.getItem(LS_AI)) || {}; } catch (e) { return {}; } })());
let ui = Object.assign({ panelW: 400 }, (() => { try { return JSON.parse(localStorage.getItem(LS_UI)) || {}; } catch (e) { return {}; } })());

const doc = () => state.docs[state.mode];
const items = () => doc().items;
const findItem = (id) => items().find((it) => it.id === id);
const nextColor = () => COLORS[(state.colorIdx++) % COLORS.length];
const newId = () => 'e' + state.nextId++;
const newExpr = (text, extra) => Object.assign({ id: newId(), type: 'expr', text: text || '', color: nextColor() }, extra || {});

let model = null, selectedId = null, focusedId = null;
let g2 = null, g3 = null;
const rowEls = new Map();

// ------------------------------------------------------------------ persistence & undo
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    storeViews();
    try { localStorage.setItem(LS_STATE, JSON.stringify(state)); } catch (e) { console.warn(e); }
  }, 250);
}
const snap = () => JSON.stringify({ mode: state.mode, docs: state.docs });
let lastSnap = snap(), undoStack = [], redoStack = [], commitT = 0;
function commit(delay) {
  clearTimeout(commitT);
  const run = () => {
    const s = snap();
    if (s !== lastSnap) { undoStack.push(lastSnap); if (undoStack.length > 200) undoStack.shift(); lastSnap = s; redoStack = []; }
    save(); updateUndoBtns();
  };
  if (delay) commitT = setTimeout(run, delay); else run();
}
function restoreSnap(s) {
  const o = JSON.parse(s);
  const modeChanged = o.mode !== state.mode;
  if (modeChanged) storeViews();
  state.docs = o.docs; state.mode = o.mode;
  if (modeChanged) applyMode();
  renderList(); rebuild(); save(); updateUndoBtns();
}
function undo() { if (playing.size) { playing.clear(); clearTimeout(commitT); } else commit(); if (!undoStack.length) return; redoStack.push(lastSnap); lastSnap = undoStack.pop(); restoreSnap(lastSnap); }
function redo() { playing.clear(); if (!redoStack.length) return; undoStack.push(lastSnap); lastSnap = redoStack.pop(); restoreSnap(lastSnap); }
function updateUndoBtns() { $('#btn-undo').disabled = !undoStack.length; $('#btn-redo').disabled = !redoStack.length; $('#btn-undo').style.opacity = undoStack.length ? 1 : 0.4; $('#btn-redo').style.opacity = redoStack.length ? 1 : 0.4; }

function storeViews() {
  if (g2) state.views['2d'] = g2.bounds();
  if (g3) state.views['3d'] = { box: Object.assign({}, g3.box), cam: g3.camera.position.toArray() };
}

// ------------------------------------------------------------------ model
let rebuildQueued = false, rebuildInteractive = false;
function scheduleRebuild(interactive) {
  rebuildInteractive = rebuildInteractive || !!interactive;
  if (rebuildQueued) return;
  rebuildQueued = true;
  requestAnimationFrame(() => { rebuildQueued = false; const i = rebuildInteractive; rebuildInteractive = false; rebuild(i); });
}
function rebuild(interactive) {
  try { model = E.buildModel(items(), { mode: state.mode, degrees: state.settings.degrees, seed: state.seed }); }
  catch (e) { console.error(e); return; }
  updateRows();
  if (state.mode === '2d') { g2.selectedId = selectedId; g2.setModel(model, items(), state.settings); }
  else if (g3) g3.setModel(model, items(), state.settings, interactive);
}

// ------------------------------------------------------------------ list rendering
function ensureTrailingEmpty() {
  const its = items();
  while (its.length > 1 && its[its.length - 1].type === 'expr' && !its[its.length - 1].text.trim() && its[its.length - 2].type === 'expr' && !its[its.length - 2].text.trim()) its.pop();
  const last = its[its.length - 1];
  if (!last || last.type !== 'expr' || last.text.trim()) its.push(newExpr(''));
}
function renderList() {
  ensureTrailingEmpty();
  const list = $('#list');
  const keep = new Set(items().map((it) => it.id));
  for (const [id, el] of rowEls) if (!keep.has(id)) { el.remove(); rowEls.delete(id); }
  items().forEach((it, i) => {
    let el = rowEls.get(it.id);
    if (!el || el._type !== it.type) { if (el) el.remove(); el = makeRow(it); rowEls.set(it.id, el); }
    if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
  });
}
function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }

function makeRow(it) {
  const row = h('div', { class: 'row ' + it.type, 'data-id': it.id });
  row._type = it.type;
  const gutter = h('div', { class: 'gutter', draggable: 'true' }, h('span', { class: 'idx' }), it.type === 'expr' || it.type === 'table' ? h('button', { class: 'swatch', title: 'Click: show/hide · Right-click: style' }) : h('span', { class: 'swatch none' }));
  const body = h('div', { class: 'body' });
  const btns = h('div', { class: 'row-btns' },
    h('button', { title: 'Delete', onclick: () => removeItem(it.id) }, '✕'),
    it.type !== 'note' ? h('button', { title: 'Style', class: 'style-btn', onclick: (e) => openStyle(it.id, e.currentTarget) }, '⋯') : null);
  row.append(gutter, body, btns);
  row._ext = {};
  // drag reorder
  gutter.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-desmosplus', it.id); e.dataTransfer.effectAllowed = 'move'; });
  row.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-desmosplus')) { e.preventDefault(); row.classList.add('drag-over'); } });
  row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
  row.addEventListener('drop', (e) => {
    row.classList.remove('drag-over');
    const src = e.dataTransfer.getData('text/x-desmosplus'); if (!src || src === it.id) return;
    e.preventDefault();
    const its = items(), from = its.findIndex((x) => x.id === src);
    const [m] = its.splice(from, 1); its.splice(its.findIndex((x) => x.id === it.id), 0, m);
    renderList(); rebuild(); commit();
  });
  const sw = $('.swatch', gutter);
  if (sw && !sw.classList.contains('none')) {
    sw.addEventListener('click', () => { const x = findItem(it.id); if (!x) return; x.hidden = !x.hidden; rebuild(); commit(); });
    sw.addEventListener('contextmenu', (e) => { e.preventDefault(); openStyle(it.id, sw); });
  }
  row.addEventListener('mousedown', () => select(it.id));

  if (it.type === 'expr') {
    const math = h('div', { class: 'math' });
    const ta = h('textarea', { class: 'input', rows: 1, spellcheck: 'false', placeholder: '' });
    ta.value = it.text;
    const extras = h('div', { class: 'extras' });
    body.append(math, ta, extras);
    row._math = math; row._ta = ta; row._extras = extras;
    math.addEventListener('click', () => { focusRow(it.id, true); });
    ta.addEventListener('focus', () => { focusedId = it.id; row.classList.add('focused'); select(it.id); showEditor(row, true); });
    ta.addEventListener('blur', () => { row.classList.remove('focused'); if (focusedId === it.id) focusedId = null; setTimeout(() => updateRow(it.id), 0); commit(); });
    ta.addEventListener('input', () => { const x = findItem(it.id); if (!x) return; x.text = ta.value; autoGrow(ta); if (x === items()[items().length - 1] && x.text.trim()) { items().push(newExpr('')); renderList(); } scheduleRebuild(); commit(600); });
    ta.addEventListener('keydown', (e) => onRowKey(e, it.id, ta));
    ta.addEventListener('paste', () => setTimeout(() => autoGrow(ta), 0));
  } else if (it.type === 'note') {
    const ta = h('textarea', { class: 'input', rows: 1, spellcheck: 'true', placeholder: 'Note' });
    ta.value = it.text;
    body.append(ta); row._ta = ta;
    ta.addEventListener('input', () => { const x = findItem(it.id); if (x) { x.text = ta.value; autoGrow(ta); commit(600); } });
    ta.addEventListener('keydown', (e) => onRowKey(e, it.id, ta, true));
    ta.addEventListener('focus', () => { focusedId = it.id; row.classList.add('focused'); });
    ta.addEventListener('blur', () => { row.classList.remove('focused'); commit(); });
    requestAnimationFrame(() => autoGrow(ta));
  } else if (it.type === 'table') {
    const box = h('div', {}); body.append(box); row._tbl = box;
    const extras = h('div', { class: 'extras' }); body.append(extras); row._extras = extras;
    buildTable(it, box);
  }
  return row;
}
function showEditor(row, on) {
  if (!row._ta || !row._math) return;
  row._ta.style.display = on ? '' : 'none';
  row._math.style.display = on ? 'none' : '';
  if (on) autoGrow(row._ta);
}
function focusRow(id, atEnd) {
  const row = rowEls.get(id); if (!row || !row._ta) return;
  showEditor(row, true);
  row._ta.focus();
  if (atEnd) { const n = row._ta.value.length; row._ta.setSelectionRange(n, n); }
  row.scrollIntoView({ block: 'nearest' });
}
function select(id) {
  if (selectedId === id) return;
  selectedId = id;
  for (const [rid, el] of rowEls) el.classList.toggle('selected', rid === id);
  if (g2) { g2.selectedId = id; g2.request(false); }
}
function onRowKey(e, id, ta, isNote) {
  const its = items(), i = its.findIndex((x) => x.id === id);
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const nx = its[i + 1];
    if (nx && nx.type === 'expr' && !nx.text.trim()) { focusRow(nx.id); return; }
    const it = newExpr('');
    its.splice(i + 1, 0, it); renderList(); focusRow(it.id); commit();
  } else if (e.key === 'Backspace' && ta.value === '' && its.length > 1) {
    e.preventDefault();
    const prev = its[i - 1];
    removeItem(id, true);
    if (prev) focusRow(prev.id, true);
  } else if (e.key === 'ArrowUp' && !ta.value.slice(0, ta.selectionStart).includes('\n')) {
    const prev = its[i - 1]; if (prev && rowEls.get(prev.id)._ta) { e.preventDefault(); focusRow(prev.id, true); }
  } else if (e.key === 'ArrowDown' && !ta.value.slice(ta.selectionEnd).includes('\n')) {
    const nx = its[i + 1]; if (nx && rowEls.get(nx.id)._ta) { e.preventDefault(); focusRow(nx.id, true); }
  } else if (e.key === 'Escape') ta.blur();
  void isNote;
}
function removeItem(id, noFocus) {
  const its = items(), i = its.findIndex((x) => x.id === id);
  if (i < 0) return;
  its.splice(i, 1);
  if (selectedId === id) select(null);
  renderList(); rebuild(); commit();
  void noFocus;
}
function addItem(type, after) {
  const its = items();
  let it;
  if (type === 'note') it = { id: newId(), type: 'note', text: '' };
  else if (type === 'table') it = { id: newId(), type: 'table', color: nextColor(), columns: [{ name: 'x_1', values: ['', '', ''] }, { name: 'y_1', values: ['', '', ''] }] };
  else it = newExpr('');
  let at = after ? its.findIndex((x) => x.id === after) + 1 : its.length;
  if (!after && its.length && its[its.length - 1].type === 'expr' && !its[its.length - 1].text.trim() && type !== 'expr') at = its.length - 1;
  its.splice(at, 0, it);
  renderList(); rebuild(); commit();
  if (type !== 'table') setTimeout(() => focusRow(it.id), 0);
  return it;
}

// ------------------------------------------------------------------ row updates
function updateRows() {
  let n = 0;
  for (const it of items()) { n++; const row = rowEls.get(it.id); if (row) { $('.idx', row).textContent = n; updateRow(it.id); } }
}
const KIND_DOMAINS = {
  param2: [['tMin', 'tMax', 't', '0', '1']],
  pcurve: [['tMin', 'tMax', 't', '0', '1']],
  polar: [['thetaMin', 'thetaMax', 'θ', '0', '2pi']],
  psurf: [['uMin', 'uMax', 'u', '0', '1'], ['vMin', 'vMax', 'v', '0', '1']],
};
function updateRow(id) {
  const it = findItem(id), row = rowEls.get(id);
  if (!it || !row || !model) return;
  const res = model.byId.get(id) || {};
  const sw = $('.swatch', row);
  if (sw && !sw.classList.contains('none')) {
    sw.style.setProperty('--c', it.color || '#888');
    sw.classList.toggle('off', !!it.hidden || !(res.plots && res.plots.length));
    sw.style.opacity = res.plots && res.plots.length ? 1 : 0.35;
  }
  row.classList.toggle('empty-row', it.type === 'expr' && !it.text.trim());
  if (it.type === 'note') { if (row._ta.value !== it.text) row._ta.value = it.text; return; }
  if (it.type === 'table') { updateExtras(row, it, res); return; }
  const ta = row._ta, editing = document.activeElement === ta;
  if (!editing && ta.value !== it.text) { ta.value = it.text; }
  const text = it.text.trim();
  const canRender = text && !editing && window.katex && res.latex && !(res.error && res.kind === 'error');
  if (canRender) {
    if (row._latex !== res.latex) {
      row._latex = res.latex;
      try { window.katex.render('\\displaystyle ' + res.latex, row._math, { throwOnError: false, displayMode: false }); row._math.classList.remove('raw'); }
      catch (e) { row._math.textContent = it.text; row._math.classList.add('raw'); }
    }
    showEditor(row, false);
  } else if (!editing) {
    if (text && !window.katex) { row._math.textContent = it.text; row._math.classList.add('raw'); row._latex = null; showEditor(row, false); }
    else showEditor(row, true);
  }
  updateExtras(row, it, res);
}
function ext(row, key, make) { // keyed child of extras (kept stable across updates)
  let el = row._ext[key];
  if (make === null) { if (el) { el.remove(); delete row._ext[key]; } return null; }
  if (!el) { el = make(); row._ext[key] = el; row._extras.append(el); }
  return el;
}
function updateExtras(row, it, res) {
  // slider
  if (res.slider && it.type === 'expr') {
    const s = it.slider || (it.slider = autoSliderRange(res.slider.value));
    if (res.slider.value < s.min) s.min = niceFloor(res.slider.value); if (res.slider.value > s.max) s.max = niceCeil(res.slider.value);
    const box = ext(row, 'slider', () => makeSlider(it.id));
    box.style.setProperty('--c', it.color);
    const r = $('input[type=range]', box);
    r.min = s.min; r.max = s.max; r.step = s.step > 0 ? s.step : (s.max - s.min) / 1000 || 0.001;
    if (document.activeElement !== r) r.value = res.slider.value;
    const [mn, mx] = $$('.lim', box);
    if (document.activeElement !== mn) mn.value = E.fmt(s.min);
    if (document.activeElement !== mx) mx.value = E.fmt(s.max);
    $('.play', box).classList.toggle('on', playing.has(it.id));
    $('.play', box).textContent = playing.has(it.id) ? '❚❚' : '▶';
  } else ext(row, 'slider', null);
  // missing variables
  if (res.missing && res.missing.length) {
    const box = ext(row, 'missing', () => h('div', { class: 'chips' }));
    const key = res.missing.join(',');
    if (box._key !== key) {
      box._key = key; box.innerHTML = '';
      box.append('add slider:', ...res.missing.map((nm) => h('button', { onclick: () => addSliders(it.id, [nm]) }, nm)));
      if (res.missing.length > 1) box.append(h('button', { onclick: () => addSliders(it.id, res.missing) }, 'all'));
    }
  } else ext(row, 'missing', null);
  // error
  const errText = res.error && !(res.missing && res.missing.length) ? res.error : (it.type === 'table' && res.error) || null;
  if (errText && !(focusedId === it.id && /ends too early|Expected/.test(errText) && it.text.trim().length < 2)) {
    const box = ext(row, 'error', () => h('div', { class: 'error' }));
    box.textContent = errText;
  } else ext(row, 'error', null);
  // value
  let vtxt = null;
  if (!res.error && res.value !== null && res.value !== undefined && !res.slider) {
    const v = res.value;
    if (Array.isArray(v) && v.length && v[0] instanceof E.Shape) vtxt = `${v.length} ${v[0].kind}s`;
    else if (v instanceof E.Shape) vtxt = null;
    else if (!(v instanceof E.Pt && /^\s*([A-Za-z][A-Za-z0-9_]*\s*=\s*)?\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*(,\s*-?[\d.]+\s*)?\)\s*$/.test(it.text))) vtxt = '= ' + E.fmt(v);
  }
  if (vtxt) { const box = ext(row, 'value', () => h('div', { class: 'value' })); box.textContent = vtxt; box.title = vtxt; }
  else ext(row, 'value', null);
  // regression
  if (res.reg) {
    const box = ext(row, 'reg', () => h('div', { class: 'reg' }));
    box.textContent = res.reg.params.map((p) => `${p.name} = ${E.fmt(p.value, 6)}`).join('   ') + `   R² = ${E.fmt(res.reg.r2, 5)}`;
  } else ext(row, 'reg', null);
  // domain
  const ptype = !res.error && res.plots && res.plots[0] && res.plots[0].type;
  const doms = KIND_DOMAINS[ptype];
  if (doms) {
    const key = ptype;
    const box = ext(row, 'domain', () => h('div', { class: 'domain' }));
    if (box._key !== key) {
      box._key = key; box.innerHTML = '';
      for (const [a, b, sym, da, db] of doms) {
        const inp = (k, d) => {
          const el = h('input', { value: (it.domain && it.domain[k]) || d, title: 'Any expression, e.g. 2pi' });
          el.addEventListener('change', () => { const x = findItem(it.id); x.domain = x.domain || {}; x.domain[k] = el.value; rebuild(); commit(); });
          return el;
        };
        box.append(h('span', {}, inp(a, da), ` ≤ ${sym} ≤ `, inp(b, db)), ' ');
      }
    }
  } else ext(row, 'domain', null);
}
function niceCeil(v) { if (v <= 0) return -niceFloor(-v); const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }
function niceFloor(v) { return v >= 0 ? 0 : -niceCeil(-v); }
function autoSliderRange(v) { const m = Math.max(10, niceCeil(Math.abs(v) || 1)); return { min: v >= 0 && v <= 10 ? -10 : -m, max: m, step: 0 }; }
function fmtSlider(v, s) {
  if (s.step > 0) { const d = Math.max(0, Math.ceil(-Math.log10(s.step) - 1e-9)); return String(+v.toFixed(Math.min(10, d))); }
  const span = Math.abs(s.max - s.min) || 1, d = Math.max(0, Math.ceil(-Math.log10(span / 1000)));
  return String(+v.toFixed(Math.min(10, d)));
}
function setSliderValue(id, v) {
  const it = findItem(id); if (!it) return;
  const s = it.slider || (it.slider = autoSliderRange(v));
  const m = /^(\s*[^=]+?=\s*)/.exec(it.text);
  it.text = (m ? m[1] : '') + fmtSlider(v, s);
  const row = rowEls.get(id);
  if (row && row._ta && document.activeElement !== row._ta) row._ta.value = it.text;
}
function makeSlider(id) {
  const range = h('input', { type: 'range' });
  const mn = h('input', { class: 'lim', title: 'min' }), mx = h('input', { class: 'lim', title: 'max' });
  const play = h('button', { class: 'play', title: 'Play / pause' }, '▶');
  range.addEventListener('input', () => { setSliderValue(id, parseFloat(range.value)); scheduleRebuild(true); });
  range.addEventListener('change', () => { rebuild(false); commit(); });
  const lim = (el, key) => el.addEventListener('change', () => {
    const it = findItem(id); if (!it) return;
    const v = model ? model.evalText(el.value, NaN) : parseFloat(el.value);
    if (isFinite(v)) { it.slider[key] = v; rebuild(); commit(); } else el.value = E.fmt(it.slider[key]);
  });
  lim(mn, 'min'); lim(mx, 'max');
  play.addEventListener('click', () => togglePlay(id));
  const stepBtn = h('button', { class: 'play', title: 'Step size (0 = smooth)', onclick: () => {
    const it = findItem(id); const v = prompt('Slider step (0 for smooth):', it.slider.step || 0);
    if (v !== null && isFinite(parseFloat(v))) { it.slider.step = Math.max(0, parseFloat(v)); rebuild(); commit(); }
  } }, '⋮');
  return h('div', { class: 'slider-box' }, play, mn, range, mx, stepBtn);
}
function addSliders(afterId, names) {
  const its = items();
  let at = its.findIndex((x) => x.id === afterId);
  for (const nm of names) its.splice(++at, 0, newExpr(`${nm} = 1`, { slider: { min: -10, max: 10, step: 0 } }));
  renderList(); rebuild(); commit();
}

// ------------------------------------------------------------------ slider animation
const playing = new Map(); // id -> dir
let animT = 0;
function togglePlay(id) {
  if (playing.has(id)) playing.delete(id); else playing.set(id, 1);
  updateRow(id);
  if (playing.size && !animT) { animT = performance.now(); requestAnimationFrame(animStep); }
}
function animStep(now) {
  if (!playing.size) { animT = 0; rebuild(false); commit(); return; }
  const dt = Math.min(0.1, (now - animT) / 1000); animT = now;
  for (const [id, dir] of playing) {
    const it = findItem(id);
    const res = model && model.byId.get(id);
    if (!it || !res || !res.slider) { playing.delete(id); continue; }
    const s = it.slider, span = s.max - s.min;
    let v = res.slider.value + dir * span * dt / 5 * (s.speed || 1);
    if (s.step > 0) v = s.min + Math.round((v - s.min) / s.step) * s.step;
    if (v > s.max) { if (s.bounce) { v = s.max; playing.set(id, -1); } else v = s.min; }
    if (v < s.min) { if (s.bounce) { v = s.min; playing.set(id, 1); } else v = s.max; }
    if (s.step > 0 && v === res.slider.value) v += dir * s.step;
    setSliderValue(id, v);
  }
  rebuild(true);
  requestAnimationFrame(animStep);
}

// ------------------------------------------------------------------ tables
function buildTable(it, box) {
  box.innerHTML = '';
  const tbl = h('table', { class: 'tbl' });
  const nrows = Math.max(...it.columns.map((c) => c.values.length), 0);
  const head = h('tr', {}, ...it.columns.map((c, ci) => {
    const inp = h('input', { value: c.name });
    inp.addEventListener('change', () => { c.name = inp.value.trim() || c.name; rebuild(); commit(); });
    return h('th', {}, inp);
  }));
  tbl.append(head);
  for (let r = 0; r < nrows + 1; r++) {
    tbl.append(h('tr', {}, ...it.columns.map((c, ci) => {
      const inp = h('input', { value: c.values[r] ?? '' });
      inp.addEventListener('input', () => {
        while (c.values.length <= r) c.values.push('');
        c.values[r] = inp.value;
        if (r === nrows && inp.value.trim()) { it.columns.forEach((cc) => { while (cc.values.length <= r) cc.values.push(''); }); const sel = [r, ci]; buildTable(it, box); const el = box.querySelectorAll('tr')[sel[0] + 1].children[sel[1]].firstChild; el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        scheduleRebuild(); commit(600);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); const nx = box.querySelectorAll('tr')[r + 2]; if (nx) nx.children[ci].firstChild.focus(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); const pv = box.querySelectorAll('tr')[r]; if (pv && r > 0) pv.children[ci].firstChild.focus(); }
      });
      return h('td', {}, inp);
    })));
  }
  box.append(tbl, h('div', { class: 'tbl-btns' },
    h('button', { onclick: () => { const n = it.columns.length; it.columns.push({ name: `${n === 2 && state.mode === '3d' ? 'z' : 'y'}_${n}`, values: Array(nrows).fill('') }); buildTable(it, box); rebuild(); commit(); } }, '+ column'),
    it.columns.length > 2 ? h('button', { onclick: () => { it.columns.pop(); buildTable(it, box); rebuild(); commit(); } }, '− column') : null,
    h('label', { style: { fontSize: '12px', display: 'flex', gap: '4px', alignItems: 'center' } }, (() => { const c = h('input', { type: 'checkbox' }); c.checked = !!it.lines; c.addEventListener('change', () => { it.lines = c.checked; rebuild(); commit(); }); return c; })(), 'connect points')));
}

// ------------------------------------------------------------------ style popover
function openStyle(id, anchor) {
  const it = findItem(id); if (!it) return;
  it.style = it.style || {};
  const pop = $('#popover');
  pop.innerHTML = '';
  const st = it.style;
  const upd = () => { rebuild(); commit(300); };
  const colors = h('div', { class: 'colors' }, ...COLORS.concat(MORE_COLORS).map((c) => h('button', { style: { background: c }, class: it.color === c ? 'on' : '', onclick: (e) => { it.color = c; $$('.colors button', pop).forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); upd(); } })));
  const custom = h('input', { type: 'color', value: it.color || '#000000' });
  custom.addEventListener('input', () => { it.color = custom.value; upd(); });
  colors.append(custom);
  const range = (label, key, min, max, step, def) => {
    const r = h('input', { type: 'range', min, max, step });
    r.value = st[key] ?? def;
    r.addEventListener('input', () => { st[key] = parseFloat(r.value); upd(); });
    return h('div', { class: 'pop-row' }, h('span', {}, label), r);
  };
  const seg = (label, key, opts, def) => h('div', { class: 'pop-row' }, h('span', {}, label), h('div', { class: 'seg2' }, ...opts.map((o) => h('button', { class: (st[key] || def) === o ? 'on' : '', onclick: (e) => { st[key] = o; $$('button', e.currentTarget.parentElement).forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); upd(); } }, o))));
  const lbl = h('input', { type: 'checkbox' }); lbl.checked = !!st.label; lbl.addEventListener('change', () => { st.label = lbl.checked; upd(); });
  const hid = h('input', { type: 'checkbox' }); hid.checked = !!it.hidden; hid.addEventListener('change', () => { it.hidden = hid.checked; upd(); });
  pop.append(...[h('h5', {}, 'Color'), colors, h('h5', {}, 'Lines & fills'),
    seg('Line', 'dash', ['solid', 'dashed', 'dotted'], 'solid'),
    range('Thickness', 'width', 1, 8, 0.5, 2.5), range('Opacity', 'opacity', 0.1, 1, 0.05, 1), range('Fill', 'fill', 0, 1, 0.05, 0.3),
    state.mode === '3d' ? range('Surface', 'surfOpacity', 0.15, 1, 0.05, 0.88) : null,
    h('h5', {}, 'Points'), range('Size', 'point', 2, 12, 0.5, 5),
    h('div', { class: 'pop-row' }, h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, lbl, 'Show coordinates label')),
    h('div', { class: 'pop-row' }, h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, hid, 'Hidden'))].filter(Boolean));
  if (it.slider) {
    const b = h('input', { type: 'checkbox' }); b.checked = !!it.slider.bounce; b.addEventListener('change', () => { it.slider.bounce = b.checked; commit(); });
    pop.append(h('h5', {}, 'Slider animation'), range('Speed', '_speed', 0.1, 4, 0.1, it.slider.speed || 1),
      h('div', { class: 'pop-row' }, h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, b, 'Bounce back and forth')));
    const sp = pop.querySelectorAll('input[type=range]'); const last = sp[sp.length - 1];
    last.addEventListener('input', () => { it.slider.speed = parseFloat(last.value); delete st._speed; commit(300); });
  }
  pop.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const top = Math.min(window.innerHeight - pop.offsetHeight - 10, r.top);
  pop.style.left = Math.min(window.innerWidth - pop.offsetWidth - 10, r.right + 8) + 'px';
  pop.style.top = Math.max(10, top) + 'px';
}
document.addEventListener('mousedown', (e) => {
  const pop = $('#popover');
  if (!pop.classList.contains('hidden') && !pop.contains(e.target) && !e.target.closest('.style-btn') && !e.target.closest('.swatch')) pop.classList.add('hidden');
  for (const m of $$('.menu.open')) if (!m.parentElement.contains(e.target)) m.classList.remove('open');
});

// ------------------------------------------------------------------ point dragging (2D)
const NUMRE = /^-?(\d+\.?\d*|\.\d+)$/;
function dragInfo(id) {
  if (state.mode !== '2d') return null;
  const it = findItem(id); if (!it || it.type !== 'expr') return null;
  const t = E.normalize(it.text);
  const m = /^\s*((?:[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)?)\s*=\s*)?\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)\s*$/.exec(t);
  if (!m) return null;
  const comp = (s) => {
    if (NUMRE.test(s)) return { lit: true };
    const sl = items().find((x) => { const r = model && model.byId.get(x.id); return r && r.slider && r.defName === s; });
    return sl ? { slider: sl.id } : null;
  };
  const a = comp(m[2]), b = comp(m[3]);
  if (!a && !b) return null;
  return { prefix: m[1] || '', a, b, sa: m[2], sb: m[3] };
}
function onDragPoint(id, x, y) {
  const info = dragInfo(id); if (!info) return;
  const it = findItem(id);
  const val = (c, v, orig) => (c && c.lit ? E.fmt(v, 8) : orig);
  if ((info.a && info.a.lit) || (info.b && info.b.lit)) it.text = `${info.prefix}(${val(info.a, x, info.sa)}, ${val(info.b, y, info.sb)})`;
  for (const [c, v] of [[info.a, x], [info.b, y]]) if (c && c.slider) {
    const sl = findItem(c.slider); const s = sl.slider || (sl.slider = autoSliderRange(v));
    if (v > s.max) s.max = niceCeil(v); if (v < s.min) s.min = niceFloor(v);
    setSliderValue(c.slider, s.step > 0 ? Math.round(v / s.step) * s.step : v);
  }
  const row = rowEls.get(id); if (row && row._ta) row._ta.value = it.text;
  scheduleRebuild(true);
}

// ------------------------------------------------------------------ modes & views
function applyMode() {
  $$('#mode-seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
  const is3 = state.mode === '3d';
  $('#view2d').classList.toggle('hidden', is3); $('#view3d').classList.toggle('hidden', !is3);
  $$('.only3d').forEach((b) => b.classList.toggle('hidden', !is3));
  if (is3 && !g3) {
    try {
      g3 = new window.Graph3D($('#view3d'), { onView: save });
      const v = state.views['3d'];
      if (v) { if (v.box) Object.assign(g3.box, v.box); if (v.cam) g3.camera.position.fromArray(v.cam); g3.buildFrame(); }
    } catch (e) { console.error(e); toast('3D needs WebGL, which is not available here.'); }
  }
  if (is3 && g3) { g3.resize(); }
  if (!is3) g2.resize();
  $('#btn-rotate').classList.toggle('on', !!state.settings.autoRotate);
}
function setMode(m) {
  if (m === state.mode) return;
  storeViews();
  state.mode = m; selectedId = null; playing.clear();
  applyMode(); renderList(); rebuild(); commit();
}

// ------------------------------------------------------------------ AI
let aiHistory = [], aiAbort = null;
function aiContext() {
  const L = [`MODE: ${state.mode.toUpperCase()}`];
  const f = (v) => E.fmt(v, 4);
  if (state.mode === '2d') { const b = g2.bounds(); L.push(`VIEW: x ${f(b.xmin)}..${f(b.xmax)}, y ${f(b.ymin)}..${f(b.ymax)}`); }
  else if (g3) { const b = g3.box; L.push(`VIEW: x ${f(b.xmin)}..${f(b.xmax)}, y ${f(b.ymin)}..${f(b.ymax)}, z ${f(b.zmin)}..${f(b.zmax)}`); }
  const sel = selectedId && findItem(selectedId);
  if (sel && (sel.type !== 'expr' || sel.text.trim())) L.push(`SELECTED: ${sel.id}`);
  L.push('EXPRESSIONS (id | text | info):');
  let any = false;
  for (const it of items()) {
    const res = (model && model.byId.get(it.id)) || {};
    if (it.type === 'expr') {
      if (!it.text.trim()) continue;
      any = true;
      const info = [];
      if (res.error) info.push('ERROR: ' + res.error);
      else {
        if (res.slider) info.push(`slider ${E.fmt(it.slider ? it.slider.min : -10)}..${E.fmt(it.slider ? it.slider.max : 10)}`);
        if (res.value !== null && res.value !== undefined) { const v = res.value; info.push(Array.isArray(v) && v[0] instanceof E.Shape ? `${v.length} ${v[0].kind}s` : '= ' + E.fmt(v).slice(0, 160)); }
        else if (res.kind) info.push(res.kind);
      }
      if (it.hidden) info.push('hidden');
      info.push(it.color);
      L.push(`${it.id} | ${it.text} | ${info.join('; ')}`);
    } else if (it.type === 'note') { if (it.text.trim()) { any = true; L.push(`${it.id} | note: ${it.text.slice(0, 200)}`); } }
    else if (it.type === 'table') { any = true; L.push(`${it.id} | table: ` + it.columns.map((c) => `${c.name}=[${c.values.filter((v) => String(v).trim() !== '').slice(0, 30).join(', ')}]`).join('; ')); }
  }
  if (!any) L.push('(empty)');
  return L.join('\n');
}
function applyActions(actions) {
  const docs = clone(state.docs);
  let mode = state.mode;
  const added = [], touched = [], views = {}, animate = [];
  const resolve = (id) => { const m = /^\$(\d+)$/.exec(String(id || '')); return m ? (added[+m[1] - 1] || {}).id : id; };
  const its = () => docs[mode].items;
  const insertPos = () => { const L = its(); let at = L.length; while (at > 0 && L[at - 1].type === 'expr' && !L[at - 1].text.trim()) at--; return at; };
  const applyFields = (it, a) => {
    if (typeof a.text === 'string') it.text = a.text;
    if (a.color && /^#[0-9a-f]{3,8}$/i.test(a.color)) it.color = a.color;
    if (typeof a.hidden === 'boolean') it.hidden = a.hidden;
    if (a.slider && typeof a.slider === 'object') it.slider = Object.assign({ min: -10, max: 10, step: 0 }, it.slider || {}, a.slider);
    if (a.domain && typeof a.domain === 'object') { it.domain = Object.assign(it.domain || {}, {}); for (const k in a.domain) it.domain[k] = String(a.domain[k]); }
    if (a.style && typeof a.style === 'object') it.style = Object.assign(it.style || {}, a.style);
  };
  for (const a of actions || []) {
    if (!a || typeof a !== 'object') continue;
    const op = String(a.op || '').toLowerCase();
    if (op === 'add' || op === 'note' || op === 'table') {
      let it;
      if (op === 'note') it = { id: newId(), type: 'note', text: String(a.text || '') };
      else if (op === 'table') it = { id: newId(), type: 'table', color: a.color || nextColor(), columns: (a.columns || []).map((c) => ({ name: String(c.name || 'x_1'), values: (c.values || []).map((v) => String(v)) })) };
      else { it = { id: newId(), type: 'expr', text: '', color: nextColor() }; applyFields(it, a); }
      const after = resolve(a.after);
      const L = its(), ai = after ? L.findIndex((x) => x.id === after) : -1;
      L.splice(ai >= 0 ? ai + 1 : insertPos(), 0, it);
      added.push(it); touched.push({ mode, id: it.id });
    } else if (op === 'edit' || op === 'update') {
      const it = its().find((x) => x.id === resolve(a.id));
      if (it) { applyFields(it, a); touched.push({ mode, id: it.id }); }
    } else if (op === 'delete' || op === 'remove') {
      const L = its(), i = L.findIndex((x) => x.id === resolve(a.id));
      if (i >= 0) L.splice(i, 1);
    } else if (op === 'clear') {
      docs[mode].items = [];
    } else if (op === 'view') {
      views[mode] = a;
    } else if (op === 'mode') {
      if (a.mode === '2d' || a.mode === '3d') mode = a.mode;
    } else if (op === 'animate' || op === 'play') {
      animate.push({ mode, id: resolve(a.id) });
    }
  }
  return { docs, mode, touched, views, animate, added };
}
function validate(draft) {
  const errs = [];
  for (const m of ['2d', '3d']) {
    const t = draft.touched.filter((x) => x.mode === m);
    if (!t.length) continue;
    const md = E.buildModel(draft.docs[m].items, { mode: m, degrees: state.settings.degrees, seed: state.seed });
    for (const { id } of t) {
      const r = md.byId.get(id), it = draft.docs[m].items.find((x) => x.id === id);
      if (r && r.error && it) errs.push(`${id} "${it.text || it.type}" → ${r.error}`);
    }
  }
  return errs;
}
function aiStatus(html, cls) {
  const el = $('#ai-status');
  el.className = cls || '';
  el.innerHTML = html;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function runAI(prompt) {
  if (!prompt.trim()) return;
  const preset = window.AI.PRESETS[aiCfg.provider] || {};
  if (!aiCfg.apiKey && !preset.noKey) { openSettings('ai'); toast('Add an API key first'); return; }
  commit();
  const send = $('#ai-send'), input = $('#ai-input');
  aiAbort = new AbortController();
  send.classList.add('stop'); send.textContent = '■'; send.title = 'Stop';
  aiStatus(`<span class="spin"></span>Thinking with <b>${esc(aiCfg.model || preset.model || '')}</b>…`);
  const system = window.AI.systemPrompt();
  const userMsg = `${aiContext()}\n\nREQUEST: ${prompt}`;
  const msgs = aiHistory.slice(-8).concat([{ role: 'user', content: userMsg }]);
  let totalMs = 0, tokens = 0, plan = null, draft = null, errs = [];
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const out = await window.AI.complete(aiCfg, system, msgs, aiAbort.signal);
      totalMs += out.ms;
      if (out.usage) tokens += (out.usage.input_tokens || out.usage.prompt_tokens || 0) + (out.usage.output_tokens || out.usage.completion_tokens || 0);
      try { plan = window.AI.extractJSON(out.text); }
      catch (e) {
        if (attempt === 2) throw e;
        msgs.push({ role: 'assistant', content: out.text }, { role: 'user', content: 'That was not valid JSON. Reply again with ONLY the JSON object.' });
        continue;
      }
      draft = applyActions(plan.actions);
      errs = validate(draft);
      if (!errs.length) break;
      if (attempt < 2) {
        aiStatus(`<span class="spin"></span>Fixing ${errs.length} expression${errs.length > 1 ? 's' : ''}…`);
        msgs.push({ role: 'assistant', content: out.text }, { role: 'user', content: `These expressions failed in Desmos+:\n${errs.join('\n')}\nReturn the complete corrected JSON for the original request (it replaces your previous reply entirely; the expression list is unchanged from before your previous reply).` });
      }
    }
    // commit the draft
    const prevMode = state.mode;
    state.docs = draft.docs;
    if (draft.mode !== prevMode) { storeViews(); state.mode = draft.mode; applyMode(); }
    // auto-add sliders for anything still missing
    let m0 = E.buildModel(items(), { mode: state.mode, degrees: state.settings.degrees, seed: state.seed });
    const missing = new Set();
    for (const t of draft.touched) if (t.mode === state.mode) { const r = m0.byId.get(t.id); if (r && r.missing) r.missing.forEach((n) => missing.add(n)); }
    if (missing.size) { const L = items(); let at = L.length; while (at > 0 && L[at - 1].type === 'expr' && !L[at - 1].text.trim()) at--; L.splice(at, 0, ...[...missing].map((n) => newExpr(`${n} = 1`, { slider: { min: -10, max: 10, step: 0 } }))); }
    renderList(); rebuild();
    const v = draft.views[state.mode];
    if (v) {
      if (state.mode === '2d' && [v.xmin, v.xmax, v.ymin, v.ymax].every(isFinite) && v.xmax > v.xmin && v.ymax > v.ymin) g2.setBounds(v);
      if (state.mode === '3d' && g3) { const b = {}; for (const k of ['xmin', 'xmax', 'ymin', 'ymax', 'zmin', 'zmax']) if (isFinite(v[k])) b[k] = v[k]; g3.setBox(b); }
    }
    for (const a of draft.animate) if (a.mode === state.mode && a.id && !playing.has(a.id)) togglePlay(a.id);
    if (draft.added.length) { const last = draft.added[draft.added.length - 1]; if (findItem(last.id)) select(last.id); }
    commit();
    aiHistory.push({ role: 'user', content: userMsg }, { role: 'assistant', content: JSON.stringify(plan) });
    aiHistory = aiHistory.slice(-8);
    input.value = ''; autoGrowAI();
    const n = (plan.actions || []).length;
    aiStatus(`${esc(plan.message || (n ? 'Done.' : ''))}${errs.length ? `<div class="error" style="margin-top:4px">${esc(errs.length)} expression(s) still have errors.</div>` : ''}<div class="meta"><span>${esc(aiCfg.model || preset.model)} · ${(totalMs / 1000).toFixed(1)}s${tokens ? ' · ' + tokens + ' tok' : ''}</span>${n ? '<button id="ai-undo">Undo</button>' : ''}<button id="ai-close">Dismiss</button></div>`);
    const ub = $('#ai-undo'); if (ub) ub.onclick = () => { undo(); aiStatus('Undone.<div class="meta"><button id="ai-close">Dismiss</button></div>'); $('#ai-close').onclick = () => $('#ai-status').classList.add('hidden'); };
    $('#ai-close').onclick = () => $('#ai-status').classList.add('hidden');
  } catch (e) {
    if (e.name === 'AbortError') aiStatus('Stopped.', '');
    else aiStatus(esc(e.message || String(e)) + (/Failed to fetch|NetworkError|CORS/i.test(e.message) ? '<br><span class="muted">Network/CORS error: check the base URL, your connection, or (for Ollama) set OLLAMA_ORIGINS=*.</span>' : ''), 'err');
  } finally {
    send.classList.remove('stop'); send.textContent = '➤'; send.title = 'Send (Enter)'; aiAbort = null;
  }
}
function autoGrowAI() { const t = $('#ai-input'); t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; }

// ------------------------------------------------------------------ settings modal
function openSettings(tab) {
  $('#modal-bg').classList.remove('hidden');
  showTab(tab || 'ai');
  const sel = $('#ai-provider');
  if (!sel.options.length) for (const [k, p] of Object.entries(window.AI.PRESETS)) sel.append(h('option', { value: k }, p.label));
  sel.value = aiCfg.provider;
  fillAIFields();
  for (const k of ['grid', 'minor', 'axes', 'numbers', 'degrees']) $('#set-' + k).checked = !!state.settings[k];
  $('#set-rotate').checked = !!state.settings.autoRotate;
  $('#set-quality').value = state.settings.quality || 1;
  fillRanges();
}
function fillAIFields() {
  const p = window.AI.PRESETS[aiCfg.provider] || {};
  $('#ai-base').value = aiCfg.baseUrl || p.baseUrl || '';
  $('#ai-key').value = aiCfg.apiKey || '';
  $('#ai-key').placeholder = p.noKey ? '(not needed)' : 'paste your API key';
  $('#ai-model').value = aiCfg.model || p.model || '';
  $('#ai-temp').value = aiCfg.temperature ?? 0.2;
  $('#ai-maxtok').value = aiCfg.maxTokens || 3000;
  $('#ai-jsonmode').checked = aiCfg.jsonMode !== false;
}
function readAIFields() {
  const p = window.AI.PRESETS[$('#ai-provider').value] || {};
  aiCfg.provider = $('#ai-provider').value;
  const base = $('#ai-base').value.trim();
  aiCfg.baseUrl = base && base !== p.baseUrl ? base : '';
  aiCfg.apiKey = $('#ai-key').value.trim();
  aiCfg.model = $('#ai-model').value.trim();
  aiCfg.temperature = parseFloat($('#ai-temp').value); if (!isFinite(aiCfg.temperature)) aiCfg.temperature = 0.2;
  aiCfg.maxTokens = parseInt($('#ai-maxtok').value, 10) || 3000;
  aiCfg.jsonMode = $('#ai-jsonmode').checked;
  localStorage.setItem(LS_AI, JSON.stringify(aiCfg));
  updateAIPlaceholder();
}
function fillRanges() {
  const box = $('#range-inputs'); box.innerHTML = '';
  const b = state.mode === '2d' ? g2.bounds() : (g3 ? g3.box : { xmin: -10, xmax: 10, ymin: -10, ymax: 10, zmin: -10, zmax: 10 });
  const keys = state.mode === '2d' ? ['xmin', 'xmax', 'ymin', 'ymax'] : ['xmin', 'xmax', 'ymin', 'ymax', 'zmin', 'zmax'];
  for (const k of keys) box.append(h('label', {}, k, h('input', { 'data-k': k, value: E.fmt(b[k], 6) })));
  $('#range-square').classList.toggle('hidden', state.mode !== '2d');
}
function showTab(t) {
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $$('.tab').forEach((d) => d.classList.toggle('hidden', d.dataset.tab !== t));
}
function updateAIPlaceholder() {
  const p = window.AI.PRESETS[aiCfg.provider] || {};
  const ready = aiCfg.apiKey || p.noKey;
  $('#ai-input').placeholder = ready ? 'Describe what to graph… e.g. “50 vectors in the first quadrant”' : 'AI: click ⚙ to add an API key, then describe what to graph…';
}

// ------------------------------------------------------------------ examples, files
const EXAMPLES = [
  { name: 'Sliders & curves', mode: '2d', items: [['y = a sin(b x + c)'], ['a = 2', { slider: { min: -5, max: 5, step: 0 } }], ['b = 1', { slider: { min: 0, max: 5, step: 0 } }], ['c = 0', { slider: { min: -3.1416, max: 3.1416, step: 0 } }], ['y = a cos(b x + c) {-3 < x < 3}', { style: { dash: 'dashed' } }]] },
  { name: 'Vectors & dot product', mode: '2d', items: [['v = (3, 4)'], ['w = (-2, 3)'], ['vector(v)'], ['vector(w)'], ['vector(v, v + w)', { style: { dash: 'dashed' } }], ['vector(v + w)'], ['dot(v, w)'], ['angle(v, w)']] },
  { name: 'Implicit & inequalities', mode: '2d', items: [['x^2/16 + y^2/9 = 1'], ['y > x^2 - 4 {y < 4}'], ['sin(x y) = cos(x)'], ['1 < x^2 + y^2 < 4']] },
  { name: 'Parametric & polar', mode: '2d', items: [['(3cos(t) + cos(5t), 3sin(t) - sin(5t))', { domain: { tMin: '0', tMax: '2pi' } }], ['r = 2 + 2cos(5theta)'], ['r = theta/3', { domain: { thetaMin: '0', thetaMax: '6pi' } }]] },
  { name: 'Lists & random', mode: '2d', items: [['L = [1...30]'], ['(L/3, sqrt(L))'], ['P = (10random(200, 1) - 5, 10random(200, 2) - 5)', { style: { point: 3 } }], ['y = [1, 2, 3] sin(x)']] },
  { name: 'Calculus', mode: '2d', items: [['f(x) = x^3 - 3x'], ["f'(x)", { style: { dash: 'dashed' } }], ['F(x) = int(f(t), t, 0, x)'], ['a = 1', { slider: { min: -3, max: 3, step: 0 } }], ["y = f'(a)(x - a) + f(a)"], ['(a, f(a))']] },
  { name: '3D surfaces', mode: '3d', items: [['z = a sin(x) cos(y)'], ['a = 3', { slider: { min: -5, max: 5, step: 0 } }], ['x^2 + y^2 + z^2 = 36', { style: { surfOpacity: 0.35 } }]] },
  { name: '3D curves & vectors', mode: '3d', items: [['(4cos(t), 4sin(t), t/2)', { domain: { tMin: '-6pi', tMax: '6pi' } }], ['w = (3, 4, 5)'], ['vector(w)'], ['w.x x + w.y y + w.z z = 0', { style: { surfOpacity: 0.45 } }], ['rho = 2 + sin(3theta) sin(2phi)']] },
];
function loadExample(ex) {
  storeViews();
  state.mode = ex.mode;
  state.colorIdx = 0;
  state.docs[ex.mode].items = ex.items.map(([t, extra]) => newExpr(t, extra));
  playing.clear(); applyMode(); renderList(); rebuild();
  if (ex.mode === '2d') g2.home(); else if (g3) g3.home();
  commit();
}
function download(name, href) { const a = h('a', { href, download: name }); document.body.append(a); a.click(); a.remove(); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2600); }

function helpHTML() {
  return `
<h3>Typing math</h3>
<table>
<tr><td><code>y = x^2 - 3</code></td><td>explicit curve (also <code>x = f(y)</code>, or just <code>x^2</code>)</td></tr>
<tr><td><code>x^2 + y^2 = 9</code></td><td>implicit curve; <code>y &gt; sin(x)</code> shades a region; <code>1 &lt; x^2+y^2 &lt; 4</code></td></tr>
<tr><td><code>a = 2</code></td><td>a plain number becomes a slider (▶ to animate)</td></tr>
<tr><td><code>f(x) = a x^2</code></td><td>function definition — then <code>f(3)</code>, <code>f'(x)</code>, <code>d/dx f(x)</code></td></tr>
<tr><td><code>(cos(t), sin(t))</code></td><td>parametric (edit the t range under the expression)</td></tr>
<tr><td><code>r = 1 + cos(theta)</code></td><td>polar</td></tr>
<tr><td><code>P = (1, 2)</code></td><td>point — drag it on the graph; use <code>P.x</code>, <code>P.y</code></td></tr>
<tr><td><code>L = [1...10]</code></td><td>lists, ranges <code>[0, 0.5...5]</code>, <code>L[2]</code>, <code>L[L&gt;3]</code>, <code>(L, L^2)</code></td></tr>
<tr><td><code>[(i, i^2) for i = [1...5]]</code></td><td>list comprehension</td></tr>
<tr><td><code>{x &lt; 0: -x, x^2}</code></td><td>piecewise; <code>y = x {0 &lt; x &lt; 2}</code> restricts the domain</td></tr>
<tr><td><code>vector(A, B)</code></td><td>arrow; also <code>segment</code>, <code>line</code>, <code>ray</code>, <code>polygon</code>, <code>circle(C, r)</code>, <code>sphere(C, r)</code></td></tr>
<tr><td><code>dot cross norm unit angle proj rotate</code></td><td>vector helpers</td></tr>
<tr><td><code>random(50, 1)</code></td><td>50 seeded random numbers in [0,1); <code>randint(1, 6, 10, 2)</code></td></tr>
<tr><td><code>sum(k^2, k, 1, 10)</code></td><td>also <code>prod</code>, <code>int(x^2, x, 0, 3)</code></td></tr>
<tr><td><code>y_1 ~ m x_1 + b</code></td><td>regression on table columns</td></tr>
</table>
<h3>3D</h3>
<table>
<tr><td><code>z = sin(x) cos(y)</code></td><td>surface (also <code>x = f(y,z)</code>, <code>y = f(x,z)</code>)</td></tr>
<tr><td><code>x^2 + y^2 + z^2 = 9</code></td><td>implicit surface; planes like <code>x + 2y - z = 3</code></td></tr>
<tr><td><code>r = 2</code>, <code>rho = 3</code></td><td>cylindrical r(θ, z) and spherical ρ(θ, φ)</td></tr>
<tr><td><code>(cos(t), sin(t), t/4)</code></td><td>space curve; <code>(u, v, u v)</code> parametric surface</td></tr>
</table>
<h3>AI box</h3>
<p>Describe ideas in words: “50 vectors all in the first quadrant”, “equation of all vectors perpendicular to this vector”, “tangent line to f at a with a slider”, “shade the region between sin and cos from 0 to π”. Click an expression first to make it “this”. Every AI change is one undo step.</p>
<h3>Keys</h3>
<p><code>Enter</code> new line · <code>Backspace</code> on empty deletes · <code>↑ ↓</code> move · <code>Ctrl+Z / Ctrl+Y</code> undo/redo (outside text boxes) · <code>Ctrl+K</code> focus the AI box · Scroll to zoom, <code>Shift</code>/<code>Alt</code>+scroll zooms one axis.</p>`;
}

// ------------------------------------------------------------------ wiring
function init() {
  document.documentElement.style.setProperty('--panel-w', (ui.panelW || 400) + 'px');
  if (ui.panelHidden) document.body.classList.add('panel-hidden');
  g2 = new window.Graph2D($('#canvas2d'), {
    onSelect: (id) => { select(id); if (id) { const row = rowEls.get(id); if (row) row.scrollIntoView({ block: 'nearest' }); } },
    canDrag: (id) => !!dragInfo(id),
    onDragPoint, onDragEnd: () => { rebuild(false); commit(); },
    onView: save,
  });
  const v2 = state.views['2d'];
  if (v2 && isFinite(v2.xmin)) g2.setBounds(v2); else g2.home();

  $$('#mode-seg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#btn-undo').onclick = undo; $('#btn-redo').onclick = redo;
  $('#btn-panel').onclick = () => { document.body.classList.toggle('panel-hidden'); ui.panelHidden = document.body.classList.contains('panel-hidden'); localStorage.setItem(LS_UI, JSON.stringify(ui)); };
  $('#btn-zoom-in').onclick = () => (state.mode === '2d' ? g2.zoom(1.5) : g3 && g3.zoom(1.25));
  $('#btn-zoom-out').onclick = () => (state.mode === '2d' ? g2.zoom(1 / 1.5) : g3 && g3.zoom(1 / 1.25));
  $('#btn-home').onclick = () => (state.mode === '2d' ? g2.home() : g3 && g3.home());
  $('#btn-rotate').onclick = () => { state.settings.autoRotate = !state.settings.autoRotate; $('#btn-rotate').classList.toggle('on', state.settings.autoRotate); if (g3) g3.settings.autoRotate = state.settings.autoRotate; save(); };
  $('#btn-reseed').onclick = () => { state.seed = (state.seed || 0) + 1; rebuild(); save(); toast('Re-randomized'); };
  $('#btn-collapse-all').onclick = () => { const its = items().filter((i) => i.type !== 'note'); const allHidden = its.every((i) => i.hidden); its.forEach((i) => { i.hidden = !allHidden; }); rebuild(); commit(); };
  // menus
  const toggleMenu = (btn, menu) => { $(btn).onclick = (e) => { e.stopPropagation(); $$('.menu.open').forEach((m) => m !== $(menu) && m.classList.remove('open')); $(menu).classList.toggle('open'); }; };
  toggleMenu('#btn-file', '#menu-file'); toggleMenu('#btn-add', '#menu-add');
  $$('#menu-add button').forEach((b) => b.addEventListener('click', () => { $('#menu-add').classList.remove('open'); addItem(b.dataset.add); }));
  const exBox = $('#examples');
  EXAMPLES.forEach((ex) => exBox.append(h('button', { onclick: () => { $('#menu-file').classList.remove('open'); loadExample(ex); } }, `${ex.name} (${ex.mode.toUpperCase()})`)));
  $$('#menu-file [data-act]').forEach((b) => b.addEventListener('click', () => {
    $('#menu-file').classList.remove('open');
    const act = b.dataset.act;
    if (act === 'new') { doc().items = []; playing.clear(); aiHistory = []; renderList(); rebuild(); commit(); toast('New graph (Undo brings the old one back)'); }
    if (act === 'open') $('#file-input').click();
    if (act === 'save') { storeViews(); const blob = new Blob([JSON.stringify({ app: 'desmosplus', version: 1, mode: state.mode, docs: state.docs, views: state.views, settings: state.settings }, null, 1)], { type: 'application/json' }); download(`graph-${new Date().toISOString().slice(0, 10)}.json`, URL.createObjectURL(blob)); }
    if (act === 'png') download(`graph-${state.mode}.png`, state.mode === '2d' ? g2.snapshot() : g3.snapshot());
  }));
  $('#file-input').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const o = JSON.parse(await f.text());
      if (!o.docs) throw new Error('Not a Desmos+ file');
      storeViews();
      state.docs = o.docs; state.mode = o.mode || '2d';
      if (o.settings) state.settings = Object.assign(clone(DEFAULT_SETTINGS), o.settings);
      let mx = 0; for (const m of ['2d', '3d']) for (const it of (state.docs[m] && state.docs[m].items) || []) { const n = parseInt(String(it.id).slice(1), 10); if (n > mx) mx = n; }
      state.nextId = Math.max(state.nextId, mx + 1);
      applyMode(); renderList(); rebuild();
      if (o.views && o.views['2d'] && state.mode === '2d') g2.setBounds(o.views['2d']);
      commit(); toast('Opened ' + f.name);
    } catch (err) { toast('Could not open: ' + err.message); }
    e.target.value = '';
  });
  // settings
  $('#btn-settings').onclick = () => openSettings('ai');
  $('#btn-help').onclick = () => openSettings('help');
  $('#help-body').innerHTML = helpHTML();
  $('#modal-close').onclick = () => { readAIFields(); $('#modal-bg').classList.add('hidden'); };
  $('#modal-bg').addEventListener('mousedown', (e) => { if (e.target.id === 'modal-bg') { readAIFields(); $('#modal-bg').classList.add('hidden'); } });
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#ai-provider').addEventListener('change', () => {
    const p = window.AI.PRESETS[$('#ai-provider').value];
    aiCfg.provider = $('#ai-provider').value; aiCfg.baseUrl = ''; aiCfg.model = p.model || '';
    $('#ai-models').innerHTML = '';
    fillAIFields();
  });
  for (const id of ['ai-base', 'ai-key', 'ai-model', 'ai-temp', 'ai-maxtok', 'ai-jsonmode']) $('#' + id).addEventListener('change', readAIFields);
  $('#ai-fetch').onclick = async () => {
    readAIFields();
    const out = $('#ai-test-out'); out.textContent = 'Fetching models…';
    try { const ms = await window.AI.listModels(aiCfg); $('#ai-models').innerHTML = ''; ms.forEach((m) => $('#ai-models').append(h('option', { value: m }))); out.textContent = `${ms.length} models — click the Model box to pick one.`; $('#ai-model').focus(); }
    catch (e) { out.textContent = 'Could not list models: ' + e.message; }
  };
  $('#ai-test').onclick = async () => {
    readAIFields();
    const out = $('#ai-test-out'); out.textContent = 'Testing…';
    try { const r = await window.AI.complete(Object.assign({}, aiCfg, { maxTokens: 50, jsonMode: false }), 'Reply with the single word: ok', [{ role: 'user', content: 'ping' }]); out.textContent = `✓ Works (${(r.ms / 1000).toFixed(1)}s): ${r.text.slice(0, 60)}`; }
    catch (e) { out.textContent = '✗ ' + e.message; }
  };
  const setFlag = (k, key) => $('#set-' + k).addEventListener('change', (e) => { state.settings[key || k] = e.target.checked; if (g3) g3.settings.autoRotate = state.settings.autoRotate; $('#btn-rotate').classList.toggle('on', !!state.settings.autoRotate); if (g3) g3.buildFrame(); rebuild(); save(); });
  ['grid', 'minor', 'axes', 'numbers', 'degrees'].forEach((k) => setFlag(k)); setFlag('rotate', 'autoRotate');
  $('#set-quality').addEventListener('change', (e) => { state.settings.quality = parseFloat(e.target.value); rebuild(); save(); });
  $('#range-apply').onclick = () => {
    const b = {}; $$('#range-inputs input').forEach((i) => { b[i.dataset.k] = model ? model.evalText(i.value, NaN) : parseFloat(i.value); });
    if (Object.values(b).some((v) => !isFinite(v))) { toast('Invalid range'); return; }
    if (state.mode === '2d') { if (b.xmax > b.xmin && b.ymax > b.ymin) g2.setBounds(b, true); } else if (g3) g3.setBox(b);
    save();
  };
  $('#range-square').onclick = () => { const v = g2.view; v.ky = v.kx; g2.request(false); fillRanges(); save(); };
  // AI box
  const ai = $('#ai-input');
  ai.addEventListener('input', autoGrowAI);
  ai.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!aiAbort) runAI(ai.value); } });
  $('#ai-send').onclick = () => { if (aiAbort) aiAbort.abort(); else runAI(ai.value); };
  updateAIPlaceholder();
  // resizer
  const rz = $('#resizer');
  rz.addEventListener('pointerdown', (e) => {
    rz.setPointerCapture(e.pointerId);
    const move = (ev) => { const w = Math.max(260, Math.min(window.innerWidth * 0.7, ev.clientX)); document.documentElement.style.setProperty('--panel-w', w + 'px'); ui.panelW = w; };
    const up = () => { rz.removeEventListener('pointermove', move); rz.removeEventListener('pointerup', up); localStorage.setItem(LS_UI, JSON.stringify(ui)); };
    rz.addEventListener('pointermove', move); rz.addEventListener('pointerup', up);
  });
  // keyboard
  document.addEventListener('keydown', (e) => {
    const inText = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#ai-input').focus(); return; }
    if (inText) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    else if (e.key === 'Delete' && selectedId) removeItem(selectedId);
  });
  window.addEventListener('beforeunload', () => { storeViews(); try { localStorage.setItem(LS_STATE, JSON.stringify(state)); } catch (e) { /* ignore */ } });

  applyMode();
  renderList();
  rebuild();
  updateUndoBtns();
  requestAnimationFrame(() => $$('.row .input').forEach(autoGrow));
  // test hook
  window.DesmosPlus = { state: () => state, items, rebuild, runAI, aiContext, applyActions, validate, setMode, g2: () => g2, g3: () => g3, model: () => model, select, loadExample, EXAMPLES, renderList, commit };
}
init();
})();
