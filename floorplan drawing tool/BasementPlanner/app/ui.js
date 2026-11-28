/* Basement Planner - editor UI (tools, panels, persistence, printing). Needs core.js. */
(function () {
'use strict';
const PB = window.PB;
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const D = PB.dist;
const fmt = (v, den) => PB.fmtFtIn(v, den || 8);
function h(tag, attrs) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = !!v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (let i = 2; i < arguments.length; i++) {
    [].concat(arguments[i]).forEach(c => { if (c == null || c === false) return; e.append(c.nodeType ? c : document.createTextNode(c)); });
  }
  return e;
}

/* ================= state ================= */
const S = {
  P: null, img: null, file: null,
  z: 2, vx: 40, vy: 40,
  tool: 'select', symKind: null, placeRot: 0,
  status: 'new',
  sel: new Set(), hover: null,
  vis: { furn: true, existing: true, new: true, demo: true, struct: true, elec: true, plumb: true, mech: true, room: true, dim: true, text: true, bg: true },
  snap: { grid: true, size: 6, obj: true, ortho: true },
  mouse: { sx: 0, sy: 0, w: [0, 0], snap: null },
  draft: null, drag: null, spaceDown: false, clip: null, pasteN: 0,
  o: { wallT: 4.5, just: 'C', doorW: 32, doorKind: 'swing', doorFlipSide: false, doorFlipHinge: false, winW: 36, winH: 48, sill: 44, egress: false, ltype: 'beam', textH: 0.13, boxLabel: '', stairW: 36, tread: 10 },
  hist: [], hi: -1, dirty: false, saveTimer: 0, tab: 'props', bgOpacity: 0.45, view: 'draw'
};
const cv = $('#cv'), ctx = cv.getContext('2d');
let dpr = 1, raf = 0;
const isVis = it => S.vis[it.status] && S.vis[PB.itemCat(it)];
const selItems = () => S.P.items.filter(i => S.sel.has(i.id));
const byId = id => S.P.items.find(i => i.id === id);
const toW = (sx, sy) => [(sx - S.vx) / S.z, (sy - S.vy) / S.z];
const clone = o => JSON.parse(JSON.stringify(o));

/* ================= server API (optional) ================= */
const API = {
  ok: false,
  async ping() { try { const r = await fetch('/api/ping', { cache: 'no-store' }); this.ok = r.ok; } catch (e) { this.ok = false; } return this.ok; },
  async list() { const r = await fetch('/api/projects', { cache: 'no-store' }); if (!r.ok) throw new Error('list'); return r.json(); },
  async load(n) { const r = await fetch('/api/projects/' + encodeURIComponent(n), { cache: 'no-store' }); if (!r.ok) throw new Error('load'); return r.json(); },
  async save(n, txt) {
    const r = await fetch('/api/projects/' + encodeURIComponent(n), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Planner': '1' }, body: txt });
    if (!r.ok) throw new Error('save ' + r.status);
  }
};

/* ================= toast / modal ================= */
let toastT = 0;
function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 2600);
}
let modalDismiss = null;   // called when a modal is closed without its OK button (Cancel, Esc, backdrop)
function closeModal(dismissed) {
  const m = $('#modal'); m.hidden = true; m.innerHTML = '';
  const f = modalDismiss; modalDismiss = null; if (dismissed && f) f();
}
function modal(title, body, buttons, opts) {
  const m = $('#modal'); m.innerHTML = ''; m.hidden = false; modalDismiss = (opts && opts.onDismiss) || null;
  const foot = h('footer', null, (buttons || [{ label: 'Close' }]).map(b => h('button', { class: 'btn' + (b.primary ? ' primary' : ''), onclick: () => { if (!b.fn) closeModal(true); else if (b.fn() !== false) closeModal(); } }, b.label)));
  const dlg = h('div', { class: 'dlg', style: opts && opts.wide ? 'width:min(900px,94vw)' : '' }, h('header', null, title), h('div', { class: 'body' }, body), foot);
  m.append(dlg);
  m.onmousedown = e => { if (e.target === m) closeModal(true); };
  return dlg;
}
/* small form dialog: fields -> callback(values) */
function ask(title, fields, cb, okLabel, intro, onDismiss) {
  const inputs = {};
  const body = h('div', null, intro ? h('p', { class: 'note' }, intro) : null, fields.map(f => {
    let inp;
    if (f.type === 'textarea') inp = h('textarea', { value: f.value || '' });
    else if (f.type === 'select') inp = h('select', null, f.opts.map(o => h('option', { value: o[0] }, o[1])));
    else if (f.type === 'check') inp = h('input', { type: 'checkbox', checked: !!f.value });
    else inp = h('input', { type: 'text', value: f.value == null ? '' : f.value, list: f.list ? 'dl_' + f.key : null });
    if (f.type === 'select') inp.value = f.value;
    inputs[f.key] = inp;
    const extra = f.list ? h('datalist', { id: 'dl_' + f.key }, f.list.map(x => h('option', { value: x }))) : null;
    return h('div', { class: 'field' }, h('label', null, f.label), h('div', null, inp, extra, f.hint ? h('div', { class: 'note' }, f.hint) : null));
  }));
  const submit = () => {
    const v = {}; for (const k in inputs) v[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
    return cb(v);
  };
  modal(title, body, [{ label: 'Cancel' }, { label: okLabel || 'OK', primary: true, fn: submit }], { onDismiss });
  const first = Object.values(inputs)[0];
  if (first) { setTimeout(() => { first.focus(); if (first.select) first.select(); }, 30); }
  body.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); if (submit() !== false) closeModal(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeModal(true); }
  });
}

/* ================= history ================= */
/* Background images are big data URLs, so history stores an index into this list instead of the image itself. */
const BG_SRCS = [];
function bgSrcId(src) { if (!src) return -1; let i = BG_SRCS.indexOf(src); if (i < 0) { BG_SRCS.push(src); i = BG_SRCS.length - 1; } return i; }
function loadBgImage(src) {
  S.img = null; if (!src) return;
  const im = new Image(); im.onload = () => { if (S.P.bg && S.P.bg.src === src) { S.img = im; requestDraw(); } }; im.onerror = () => toast('Could not load the floor plan image.');
  im.src = src;
}
function snapshot() {
  const P = S.P;
  return JSON.stringify({ items: P.items, nextId: P.nextId, meta: P.meta, bg: P.bg ? { x: P.bg.x, y: P.bg.y, scale: P.bg.scale, opacity: P.bg.opacity, show: P.bg.show, sid: bgSrcId(P.bg.src) } : null });
}
function commit() {
  S.hist.splice(S.hi + 1); S.hist.push(snapshot()); if (S.hist.length > 150) S.hist.shift(); S.hi = S.hist.length - 1;
  markDirty(); updateUndoButtons(); updateBanner();
}
function restore(str) {
  const d = JSON.parse(str), P = S.P;
  P.items = d.items; P.nextId = d.nextId; P.meta = d.meta;
  if (!d.bg) { P.bg = null; S.img = null; }
  else {
    const src = d.bg.sid >= 0 ? BG_SRCS[d.bg.sid] : null, changed = !P.bg || P.bg.src !== src;
    P.bg = { src, x: d.bg.x, y: d.bg.y, scale: d.bg.scale, opacity: d.bg.opacity, show: d.bg.show };
    if (d.bg.opacity != null) S.bgOpacity = d.bg.opacity;
    if (changed) loadBgImage(src);
  }
  S.sel = new Set([...S.sel].filter(id => byId(id)));
  S.draft = null; closeFloat(); renderPanel(); updateBanner(); markDirty(); requestDraw();
}
function undo() { if (S.hi > 0) { S.hi--; restore(S.hist[S.hi]); updateUndoButtons(); } }
function redo() { if (S.hi < S.hist.length - 1) { S.hi++; restore(S.hist[S.hi]); updateUndoButtons(); } }
function updateUndoButtons() { $('#btnUndo').disabled = S.hi <= 0; $('#btnRedo').disabled = S.hi >= S.hist.length - 1; }

/* ================= project load / save ================= */
function migrate(P) {
  P.meta = Object.assign(PB.newProject().meta, P.meta || {});
  P.items = P.items || [];
  P.nextId = P.nextId || (P.items.reduce((m, i) => Math.max(m, i.id || 0), 0) + 1);
  return P;
}
/* file = the projects\<file>.json this project was opened from, or null for a project that has never been saved
   (new, example, imported). A null file gets a fresh name on first save that does not collide with an existing one,
   so autosave never overwrites a different project. */
function setProject(P, file) {
  S.P = migrate(P); S.sel = new Set(); S.draft = null; S.img = null; S.file = file || null;
  if (P.bg && P.bg.src) { S.bgOpacity = P.bg.opacity == null ? 0.45 : P.bg.opacity; loadBgImage(P.bg.src); }
  S.hist = []; S.hi = -1; S.hist.push(snapshot()); S.hi = 0; S.dirty = false;
  setTool('select'); fitView(); renderPanel(); updateBanner(); updateUndoButtons(); syncTitle(); requestDraw();
  const fw = $('#fieldFrame').contentWindow; if (fw && fw.FM) fw.FM.reload();   // Measure view shows this project's field data
  if (S.view === 'materials' && window.PBMat) PBMat.render();
  if (S.view === '3d' && window.PB3D) PB3D.rebuild();
}

/* ================= views: Measure / Draw / Materials ================= */
function setView(v) {
  S.view = v; document.body.dataset.view = v;
  $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('#measureView').hidden = v !== 'measure'; $('#materialsView').hidden = v !== 'materials'; $('#view3dView').hidden = v !== '3d';
  if (v === 'measure') { const f = $('#fieldFrame'); if (!f.getAttribute('src')) f.src = 'field.html'; }
  if (v === 'materials' && window.PBMat) PBMat.render();
  if (v === '3d' && window.PB3D) PB3D.show();   // the module script sets PB3D when it loads, and shows itself if this view is already open
  if (v === 'draw') { resize(); requestDraw(); }
}
/* the Measure view (field.html in an iframe) reads and writes its data here, so it is saved in the project */
const fieldBridge = {
  get: () => S.P && S.P.field ? clone(S.P.field) : null,
  set(data, calc, quiet) { if (!S.P) return; S.P.field = data; S.P.fieldCalc = calc; if (!quiet) markDirty(); }
};
function applyFieldDialog() {
  const calc = S.P.fieldCalc;
  const anything = calc && ((calc.walls || []).some(w => w.meas != null) || (calc.features || []).some(f => f.x != null && f.y != null) || (calc.heights || []).length || Object.values(calc.ins || {}).some(s => s && s.n > 0));
  if (!anything) { toast('Nothing is measured yet: enter some walls, features, heights or insulation readings in the Measure view first.', 4500); return; }
  const build = PB.wallBuild ? PB.wallBuild(Object.assign(PB.matDefaults(S.P), (S.P.mat && S.P.mat.opts) || {})) : null;
  const prev = PB.fieldToLayout(clone(S.P), calc, { walls: true, features: true, ceiling: true, furring: true, image: true, build });
  const fewWalls = prev.measuredWalls < 3;   // rebuilding from listing estimates would overwrite hand-traced walls
  const body = h('div', null,
    h('p', { class: 'note' }, 'Uses the measured (concrete-corrected) numbers. Anything not measured yet keeps the plan estimate. Undo (Ctrl+Z) reverses the whole update.'),
    h('ul', { class: 'plain' }, prev.summary.map(t => h('li', null, t))),
    prev.warnings.length ? h('div', { class: 'note', style: 'color:#8a1c12' }, prev.warnings.map(t => h('div', null, '⚠ ' + t))) : null,
    fewWalls ? h('div', { class: 'note', style: 'color:#8a1c12' }, '⚠ Only ' + prev.measuredWalls + ' wall length(s) measured, so rebuilding the foundation would mostly use the listing-picture estimates and could overwrite walls you traced by hand. That box starts unticked.') : null);
  const opts = {};
  [['walls', 'Rebuild the foundation walls from the measured lengths'], ['features', 'Move the furnace, water heater, column, panel, radon pipe and windows to their measured spots'],
   ['ceiling', 'Set the default ceiling height from the lowest measured ceiling'], ['furring', 'Set the furring depth (insulation + 3 1/2" stud + 1/2" drywall) and redraw furring walls'],
   ['image', 'Line the background picture up with the Measure view calibration']].forEach(([k, t]) => {
    const c = h('input', { type: 'checkbox', checked: !(k === 'walls' && fewWalls) }); opts[k] = c; body.append(h('div', { class: 'layerrow' }, c, h('span', null, t)));
  });
  modal('Update drawing from measurements', body, [{ label: 'Cancel' }, { label: 'Update drawing', primary: true, fn: () => {
    const o = {}; for (const k in opts) o[k] = opts[k].checked;
    o.build = build; const r = PB.fieldToLayout(S.P, calc, o);
    if (r.bgImg && S.P.bg) Object.assign(S.P.bg, r.bgImg);
    S.sel.clear(); commit(); setView('draw'); fitView(); renderPanel(); updateBanner(); requestDraw();
    toast('Drawing updated: ' + (r.done.join(', ') || 'nothing changed') + '. Check room outlines against the new walls.', 6000);
  } }], { wide: true });
}
function fileName() {
  const n = String(S.P.meta.name || '').replace(/[^A-Za-z0-9 _\-.]/g, '').trim().replace(/^[^A-Za-z0-9]+/, '').slice(0, 58).trim();
  return n || 'project';
}
let filePick = null;
function saveTarget() {
  if (S.file) return Promise.resolve(S.file);
  if (!filePick) filePick = (async () => {
    const base = fileName(); let taken = new Set();
    try { taken = new Set((await API.list()).map(p => p.name.toLowerCase())); } catch (e) { throw new Error('could not list projects'); }
    let name = base;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = base.slice(0, 64 - String(k).length - 1).trim() + ' ' + k;
    S.file = name; return name;
  })().finally(() => { filePick = null; });
  return filePick;
}
function markDirty() {
  S.dirty = true; $('#saveState').textContent = 'Unsaved changes…';
  clearTimeout(S.saveTimer); S.saveTimer = setTimeout(autosave, 2500);
}
async function autosave() {
  const P = S.P, txt = JSON.stringify(P);
  try { localStorage.setItem('pb.autosave', txt); localStorage.setItem('pb.autosave.file', S.file || ''); } catch (e) { /* too big or blocked: ignore */ }
  if (API.ok) {
    try {
      const f = await saveTarget(); if (S.P !== P) return;   // project was switched while picking a name
      await API.save(f, txt); S.dirty = false;
      try { localStorage.setItem('pb.autosave.file', f); } catch (e) { /* ignore */ }
      $('#saveState').textContent = 'Saved ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' → projects\\' + f + '.json';
    }
    catch (e) { $('#saveState').textContent = 'Could not save to disk (' + e.message + ')'; }
  } else $('#saveState').textContent = 'Server not running - only autosaved in this browser';
}
function saveNow() { clearTimeout(S.saveTimer); autosave().then(() => toast(API.ok ? 'Saved to the projects folder' : 'Server is not running - use File > Download project file')); }
function exportFile() {
  const blob = new Blob([JSON.stringify(S.P)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: fileName() + '.json' }); document.body.append(a); a.click(); a.remove();
}
function pickFile(accept, cb) {
  const i = $('#fileIn'); i.accept = accept; i.value = '';
  i.onchange = () => { if (i.files[0]) cb(i.files[0]); };
  i.click();
}
function importFile() {
  pickFile('.json,application/json', f => { const r = new FileReader(); r.onload = () => { try { setProject(JSON.parse(r.result)); toast('Project loaded'); } catch (e) { toast('That file is not a Basement Planner project.'); } }; r.readAsText(f); });
}
function replaceBg() {
  pickFile('image/*', f => {
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        const old = S.P.bg, scale = old ? old.scale : 480 / im.naturalWidth;
        S.P.bg = { src: r.result, x: old ? old.x : 0, y: old ? old.y : 0, scale, opacity: S.bgOpacity, show: true };
        S.img = im; S.P.meta.scaleVerified = false; commit(); updateBanner(); requestDraw(); renderPanel();
        toast('Image loaded. Use "Set scale" to calibrate it against a known dimension.', 4500);
      };
      im.src = r.result;
    };
    r.readAsDataURL(f);
  });
}
async function openDialog() {
  let list = [];
  if (API.ok) { try { list = await API.list(); } catch (e) { /* ignore */ } }
  const body = h('div', null,
    API.ok ? (list.length ? list.map(p => h('button', { class: 'proj', onclick: async () => { try { setProject(await API.load(p.name), p.name); closeModal(); toast('Opened "' + p.name + '"'); } catch (e) { toast('Could not open that project'); } } },
      h('span', null, p.name), h('small', null, new Date(p.modified).toLocaleString()))) : h('p', { class: 'note' }, 'No saved projects yet.'))
      : h('p', { class: 'note' }, 'The local server is not running, so saved projects cannot be listed. Start it with Start-BasementPlanner.cmd, or load a project file instead.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { closeModal(); importFile(); } }, 'Load a project file (.json)…')));
  modal('Open project', body, [{ label: 'Close' }]);
}
async function loadExample(file) {
  file = file || 'layout-1';
  if (!confirm('Load this example layout? Your current project stays in the projects folder; edits to the example are saved as a new project file.')) return;
  try { const r = await fetch('layouts/' + file + '.json'); if (!r.ok) throw 0; setProject(await r.json()); toast('Example layout loaded - it is only an example, not for submittal.', 4500); } catch (e) { toast('Could not load the example file.'); }
}
async function newBlank() {
  if (!confirm('Start a new blank project? Your current project stays in the projects folder.')) return;
  const P = PB.newProject(); P.meta.name = 'New Project'; setProject(P);
}

/* ================= view ================= */
function resize() {
  const r = $('#stage').getBoundingClientRect(); dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); requestDraw();
}
function fitView() {
  const P = S.P; let b = PB.planBounds(P, () => true);
  if (!b && P.bg && S.img) b = { x0: P.bg.x, y0: P.bg.y, x1: P.bg.x + S.img.naturalWidth * P.bg.scale, y1: P.bg.y + S.img.naturalHeight * P.bg.scale };
  if (!b && P.bg) b = { x0: 0, y0: 0, x1: 500, y1: 380 };
  if (!b) b = { x0: 0, y0: 0, x1: 480, y1: 360 };
  const W = cv.clientWidth || 800, H = cv.clientHeight || 600, m = 50;
  S.z = clamp(Math.min((W - 2 * m) / Math.max(1, b.x1 - b.x0), (H - 2 * m) / Math.max(1, b.y1 - b.y0)), 0.2, 30);
  S.vx = W / 2 - (b.x0 + b.x1) / 2 * S.z; S.vy = H / 2 - (b.y0 + b.y1) / 2 * S.z; requestDraw();
}
function zoomAt(sx, sy, f) {
  const w = toW(sx, sy), nz = clamp(S.z * f, 0.15, 40);
  S.vx = sx - w[0] * nz; S.vy = sy - w[1] * nz; S.z = nz; requestDraw();
}
function requestDraw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

/* ================= drawing ================= */
function drawGrid(c) {
  const z = S.z, W = cv.clientWidth, H = cv.clientHeight;
  let step = 1; for (const s of [1, 3, 6, 12, 36, 120]) { step = s; if (s * z >= 14) break; }
  const x0 = -S.vx / z, y0 = -S.vy / z, x1 = (W - S.vx) / z, y1 = (H - S.vy) / z;
  if ((x1 - x0) / step > 400) return;
  c.lineWidth = 1 / z;
  const line = (major) => { c.strokeStyle = major ? '#dde2ea' : '#eef1f5'; c.stroke(); };
  c.beginPath(); for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) if (Math.round(x) % 12) { c.moveTo(x, y0); c.lineTo(x, y1); }
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) if (Math.round(y) % 12) { c.moveTo(x0, y); c.lineTo(x1, y); } line(false);
  const ms = Math.max(12, step); c.beginPath();
  for (let x = Math.ceil(x0 / ms) * ms; x <= x1; x += ms) { c.moveTo(x, y0); c.lineTo(x, y1); }
  for (let y = Math.ceil(y0 / ms) * ms; y <= y1; y += ms) { c.moveTo(x0, y); c.lineTo(x1, y); } line(true);
}
function renderOpts(extra) {
  return Object.assign({ z: S.z, K: 48, pw: n => n / S.z, mode: it => isVis(it) ? 'full' : null, bw: false, bgc: '#fff', rooms: true,
    bg: { img: S.img, show: S.vis.bg, opacity: S.bgOpacity } }, extra || {});
}
function draw() {
  if (!S.P) return;
  const c = ctx, z = S.z;
  c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  c.setTransform(dpr * z, 0, 0, dpr * z, dpr * S.vx, dpr * S.vy);
  if (S.snap.grid || true) drawGrid(c);
  PB.render(c, S.P, renderOpts());
  drawOverlays(c);
  c.setTransform(1, 0, 0, 1, 0, 0);
  $('#zoomLbl').textContent = Math.round(z / 2 * 100) + '%';
}
function label(c, txt, x, y, px, col) { PB.drawText(c, txt, x, y, (px || 12) / S.z, { color: col || '#0a3d91', halo: '#fff', bold: true }); }
function strokeShape(c, it, col, w, fillCol, wallPolys) {
  const sh = it.type === 'wall' && wallPolys && wallPolys.get(it) ? { poly: wallPolys.get(it) } : PB.itemShape(it); c.save(); c.strokeStyle = col; c.lineWidth = w / S.z; c.lineJoin = 'round';
  if (sh.poly && sh.poly.length) { c.beginPath(); sh.poly.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); if (fillCol) { c.fillStyle = fillCol; c.fill(); } c.stroke(); }
  else if (sh.line) { c.beginPath(); sh.line.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke(); if (sh.extra) { c.setLineDash([4 / S.z, 3 / S.z]); sh.extra.forEach(e => { c.beginPath(); c.moveTo(e[0][0], e[0][1]); c.lineTo(e[1][0], e[1][1]); c.stroke(); }); } }
  c.restore();
}
function handlesOf(it) {
  switch (it.type) {
    case 'wall': return [{ id: 'a', p: it.a }, { id: 'b', p: it.b }];
    case 'dim': { const g = PB.dimGeom(it); return [{ id: 'p1', p: it.p1 }, { id: 'p2', p: it.p2 }, { id: 'off', p: [(g.q1[0] + g.q2[0]) / 2, (g.q1[1] + g.q2[1]) / 2], mid: true }]; }
    case 'line': return it.pts.map((p, i) => ({ id: 'v' + i, p }));
    case 'room': { const hs = it.pts.map((p, i) => ({ id: 'v' + i, p })); hs.push({ id: 'lp', p: it.lp || PB.polyCentroid(it.pts), mid: true }); return hs; }
  }
  return [];
}
function handleAt(sp) {
  if (S.sel.size !== 1) return null;
  const it = selItems()[0]; if (!it) return null;
  for (const hd of handlesOf(it)) {
    const sx = hd.p[0] * S.z + S.vx, sy = hd.p[1] * S.z + S.vy;
    if (Math.abs(sx - sp[0]) <= 7 && Math.abs(sy - sp[1]) <= 7) return { it, hd };
  }
  return null;
}
function drawOverlays(c) {
  const z = S.z, px = 1 / z;
  const wp = PB.wallJoins(S.P.items.filter(i => i.type === 'wall' && isVis(i))).polys;   // same joined outline as drawn
  // hover
  if (S.tool === 'select' && S.hover && !S.sel.has(S.hover.id) && !S.drag) strokeShape(c, S.hover, '#7aa7f7', 1.5, null, wp);
  // selection
  selItems().forEach(it => strokeShape(c, it, '#ff8f00', 2, it.type === 'wall' ? 'rgba(255,143,0,0.18)' : null, wp));
  if (S.sel.size === 1 && S.tool === 'select') {
    const it = selItems()[0];
    if (it) handlesOf(it).forEach(hd => { c.fillStyle = hd.mid ? '#fff' : '#fff'; c.strokeStyle = '#ff8f00'; c.lineWidth = 1.6 * px; const r = 4.5 * px; if (hd.mid) { c.beginPath(); c.arc(hd.p[0], hd.p[1], r, 0, PB.TAU); c.fill(); c.stroke(); } else { c.fillRect(hd.p[0] - r, hd.p[1] - r, 2 * r, 2 * r); c.strokeRect(hd.p[0] - r, hd.p[1] - r, 2 * r, 2 * r); } });
  }
  // marquee
  if (S.drag && S.drag.type === 'marquee') {
    const a = toW(S.drag.s0[0], S.drag.s0[1]), b = toW(S.drag.s1[0], S.drag.s1[1]);
    c.save(); c.fillStyle = S.drag.s1[0] < S.drag.s0[0] ? 'rgba(46,160,67,0.10)' : 'rgba(11,87,208,0.10)'; c.strokeStyle = S.drag.s1[0] < S.drag.s0[0] ? '#2ea043' : '#0b57d0'; c.lineWidth = px;
    c.setLineDash(S.drag.s1[0] < S.drag.s0[0] ? [5 * px, 4 * px] : []); c.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); c.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); c.restore();
  }
  drawToolPreview(c);
  // snap marker
  const m = S.mouse;
  if (m.snap && m.inside && !S.drag && !['select', 'pan'].includes(S.tool) && !(S.tool === 'door' || S.tool === 'window')) {
    const p = m.snap.p, k = m.snap.kind; c.save(); c.lineWidth = 1.8 * px; c.strokeStyle = '#12a150'; const r = 6 * px;
    if (k === 'end' || k === 'corner') c.strokeRect(p[0] - r, p[1] - r, 2 * r, 2 * r);
    else if (k === 'mid') { c.beginPath(); c.moveTo(p[0], p[1] - r); c.lineTo(p[0] + r, p[1] + r); c.lineTo(p[0] - r, p[1] + r); c.closePath(); c.stroke(); }
    else if (k === 'center') { c.beginPath(); c.arc(p[0], p[1], r, 0, PB.TAU); c.stroke(); }
    else if (k === 'edge') { c.beginPath(); c.moveTo(p[0] - r, p[1]); c.lineTo(p[0], p[1] - r); c.lineTo(p[0] + r, p[1]); c.lineTo(p[0], p[1] + r); c.closePath(); c.stroke(); }
    else { c.strokeStyle = '#6b7280'; c.beginPath(); c.moveTo(p[0] - 4 * px, p[1]); c.lineTo(p[0] + 4 * px, p[1]); c.moveTo(p[0], p[1] - 4 * px); c.lineTo(p[0], p[1] + 4 * px); c.stroke(); }
    const names = { end: 'Endpoint', corner: 'Corner', mid: 'Midpoint', center: 'Center', edge: 'On wall face' };
    if (names[k]) label(c, names[k], p[0] + 10 * px, p[1] - 12 * px, 11, '#0b6b36');
    c.restore();
  }
}
function tmpRender(c, items, alpha) {
  c.save(); c.globalAlpha = alpha || 0.75;
  PB.render(c, { items, bg: null, nextId: 0 }, renderOpts({ bg: null, rooms: false })); c.restore();
}
function wallPath(ref, t, just, closed) {
  const off = just === 'L' ? t / 2 : just === 'R' ? -t / 2 : 0;
  if (!off) return ref.map(p => [p[0], p[1]]);
  if (closed && ref.length >= 4 && D(ref[0], ref[ref.length - 1]) < 0.5) {
    const n = ref.length, ext = [ref[n - 2]].concat(ref, [ref[1]]);
    return PB.offsetChain(ext, off).slice(1, n + 1);
  }
  return PB.offsetChain(ref, off);
}
function chainItems(pts, st) {
  const path = wallPath(pts, S.o.wallT, S.o.just, false), out = [];
  for (let i = 0; i < path.length - 1; i++) if (D(path[i], path[i + 1]) > 0.5) out.push({ id: -1 - i, type: 'wall', status: st, a: path[i], b: path[i + 1], t: S.o.wallT });
  return out;
}
function segLabel(c, a, b, extra) {
  const L = D(a, b); if (L < 0.5) return;
  const ang = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI * 10) / 10;
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  label(c, fmt(L, 4) + (extra || '') + (Math.abs(ang) % 90 > 0.05 ? '  ' + ang + '°' : ''), mid[0], mid[1] - 16 / S.z, 13);
}
function drawToolPreview(c) {
  const t = S.tool, m = S.mouse, px = 1 / S.z, d = S.draft;
  if (!m.inside || S.drag) return;
  const cur = m.snap ? m.snap.p : m.w;
  if ((t === 'wall' || t === 'line' || t === 'room') && d && d.pts.length) {
    const pts = d.pts.concat([cur]);
    c.save(); c.strokeStyle = '#00a3c4'; c.lineWidth = 1.2 * px; c.setLineDash([5 * px, 4 * px]);
    c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); if (t === 'room' && pts.length > 2) c.lineTo(pts[0][0], pts[0][1]); c.stroke(); c.restore();
    if (t === 'wall') tmpRender(c, chainItems(pts, S.status));
    if (t === 'line') tmpRender(c, [{ id: -1, type: 'line', status: S.status, ltype: S.o.ltype, pts, bw: null, label: '' }]);
    if (t === 'room') {
      const poly = pts; const area = Math.abs(PB.polyArea(poly)) / 144;
      if (poly.length >= 3) { c.save(); c.fillStyle = 'rgba(255,214,102,0.25)'; c.beginPath(); poly.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); c.fill(); c.restore(); label(c, Math.round(area) + ' SF', ...PB.polyCentroid(poly), 14); }
    }
    segLabel(c, pts[pts.length - 2], pts[pts.length - 1]);
    pts.slice(0, -1).forEach(p => { c.fillStyle = '#00a3c4'; c.fillRect(p[0] - 3 * px, p[1] - 3 * px, 6 * px, 6 * px); });
  } else if (t === 'dim' && d) {
    if (d.stage === 1) { c.save(); c.strokeStyle = '#00a3c4'; c.lineWidth = 1.2 * px; c.setLineDash([5 * px, 4 * px]); c.beginPath(); c.moveTo(d.p1[0], d.p1[1]); c.lineTo(cur[0], cur[1]); c.stroke(); c.restore(); segLabel(c, d.p1, cur); }
    if (d.stage === 2) tmpRender(c, [{ id: -1, type: 'dim', status: S.status, p1: d.p1, p2: d.p2, off: dimOffset(cur) }]);
  } else if ((t === 'box' || t === 'stair') && d && d.p1) {
    const a = d.p1, b = cur; const w = Math.abs(b[0] - a[0]), hh = Math.abs(b[1] - a[1]); if (w > 0.5 && hh > 0.5) tmpRender(c, [rectItem(t, a, b, true)]);
    if (w > 0.5 && hh > 0.5) label(c, fmt(w, 4) + ' x ' + fmt(hh, 4), (a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 14 * px, 13);
  } else if (t === 'place' && S.symKind && m.inside) {
    const it = placeItem(); if (it) tmpRender(c, [it], 0.8);
  } else if ((t === 'door' || t === 'window') && m.inside) {
    const g = ghostOpening(); if (g) {
      strokeShape(c, g.host.wall, '#00a3c4', 2); tmpRender(c, [g.item], 0.9);
      const L = D(g.host.wall.a, g.host.wall.b);
      label(c, fmt(g.item.s - g.item.w / 2, 4) + ' from start  |  ' + fmt(L - g.item.s - g.item.w / 2, 4) + ' from end', g.item.x, g.item.y - (g.item.t / 2 + 26 / S.z), 12);
    }
  } else if (t === 'calib' && d && d.p1) {
    c.save(); c.strokeStyle = '#e8590c'; c.lineWidth = 2 * px; c.beginPath(); c.moveTo(d.p1[0], d.p1[1]); c.lineTo(cur[0], cur[1]); c.stroke(); c.restore();
    c.fillStyle = '#e8590c'; c.beginPath(); c.arc(d.p1[0], d.p1[1], 4 * px, 0, PB.TAU); c.fill();
  } else if (t === 'calib' && m.inside) { label(c, 'Click the first end of something you can measure', cur[0] + 12 * px, cur[1] - 12 * px, 12, '#e8590c'); }
}

/* ================= tools ================= */
const ICON = {
  select: '<path d="M6 3l12 8.5-5.2 1.2L16 19l-2.5 1.2-3.2-6.4L6 17z"/>',
  pan: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
  wall: '<rect x="3" y="9" width="18" height="6"/><path d="M8 9l-3 6M13 9l-3 6M18 9l-3 6"/>',
  door: '<path d="M5 20V5"/><path d="M5 5a15 15 0 0115 15"/><path d="M3 20h5M16 20h5"/>',
  window: '<rect x="3" y="9" width="18" height="6"/><path d="M3 12h18"/>',
  room: '<path d="M4 7l9-3 7 5-2 9-13-1z"/>',
  dim: '<path d="M4 6v12M20 6v12M4 12h16M4 12l3-2M4 12l3 2M20 12l-3-2M20 12l-3 2"/>',
  text: '<path d="M6 6h12M12 6v13M9 19h6"/>',
  line: '<path d="M4 18L20 6" stroke-dasharray="3 2.5"/>',
  stair: '<rect x="3" y="6" width="18" height="12"/><path d="M7.5 6v12M12 6v12M16.5 6v12"/>',
  box: '<rect x="5" y="7" width="14" height="10"/>',
  calib: '<path d="M3 16L16 3l5 5L8 21z"/><path d="M7 12l2 2M10 9l2 2M13 6l2 2"/>'
};
const TOOLS = [
  ['select', 'Select', 'V'], ['pan', 'Pan', 'H'], ['wall', 'Wall', 'W'], ['door', 'Door', 'D'], ['window', 'Window', 'N'], ['room', 'Room', 'A'],
  ['dim', 'Dimension', 'M'], ['text', 'Text', 'T'], ['line', 'Line/run', 'L'], ['stair', 'Stairs', 'S'], ['box', 'Box', 'B'], ['calib', 'Set scale', 'K']
];
const HINTS = {
  select: 'Click to select - drag to move - drag handles to stretch - Shift adds to selection - Del deletes - R rotates - double-click a room/text to rename.',
  pan: 'Drag to pan. (You can also hold Space, or use the middle mouse button, in any tool.) Mouse wheel zooms.',
  wall: 'Click to start, click each corner, Enter or double-click to finish, Esc cancels. Type a length (e.g. 12\'6") then Enter. Shift flips Ortho.',
  door: 'Hover over a wall and click to place. F flips the hinge side, Shift+F flips the swing side. Drag it later to slide along the wall.',
  window: 'Hover over a wall and click to place. Drag it later to slide along the wall. Tick "Egress" to track the clear opening size.',
  room: 'Click the room corners (snap to wall faces), Enter or click the first point to close. You will be asked for a name; the area is calculated for you.',
  dim: 'Click the first point, click the second point, then move to set the offset and click. Snaps to wall faces and corners.',
  text: 'Click where the note should go.',
  line: 'Click points, Enter/double-click to finish. Use for beams/soffits above, ducts, supply/drain lines, circuits.',
  stair: 'Click two opposite corners of the stair (long side = run). Edit riser count, width and direction in Properties.',
  box: 'Click two opposite corners. Good for cabinets, furniture, closets, equipment.',
  calib: 'Click the two ends of something you know the real length of (e.g. a wall measured with a tape), then type the real length.',
  place: 'Click to place. R rotates. Fixtures like toilets and vanities snap flush to a wall face. Esc stops placing.'
};
function buildTools() {
  const g = $('#tools');
  TOOLS.forEach(([id, name, key]) => {
    const b = h('button', { class: 'tool', 'data-tool': id, title: name + ' (' + key + ')', onclick: () => setTool(id) });
    b.innerHTML = '<kbd>' + key + '</kbd><svg viewBox="0 0 24 24">' + ICON[id] + '</svg><span>' + name + '</span>';
    g.append(b);
  });
}
function setTool(t, kind) {
  S.draft = null; S.drag = null; closeFloat();
  if (t === 'place' && kind) { S.symKind = kind; S.placeRot = 0; }
  S.tool = t;
  $$('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  $$('.libitem').forEach(b => b.classList.toggle('on', t === 'place' && b.dataset.kind === S.symKind));
  cv.style.cursor = t === 'select' ? 'default' : t === 'pan' ? 'grab' : 'crosshair';
  renderOptbar(); $('#hint').textContent = HINTS[t] || ''; requestDraw();
}
const WALL_PRESETS = [[4.5, '4 1/2" - 2x4 stud + drywall'], [6.5, '6 1/2" - 2x6 stud + drywall'], [3.5, '3 1/2" - 2x4 framing only'], [8, '8" - CMU / block'], [10, '10" - poured concrete'], [12, '12" - thick concrete']];
function sel(opts, val, fn) { const s = h('select', { onchange: e => fn(e.target.value) }, opts.map(o => h('option', { value: o[0] }, o[1]))); s.value = String(val); return s; }
function segmini(opts, val, fn) { const d = h('div', { class: 'segmini' }); opts.forEach(o => d.append(h('button', { class: String(o[0]) === String(val) ? 'on' : '', onclick: () => { fn(o[0]); renderOptbar(); } }, o[1]))); return d; }
function renderOptbar() {
  const ob = $('#optbar'); ob.innerHTML = ''; const t = S.tool, o = S.o;
  const add = (...n) => n.forEach(x => ob.append(x));
  const L = (txt, el) => h('label', null, txt, el);
  if (t === 'wall') {
    const presetVal = WALL_PRESETS.some(p => p[0] === o.wallT) ? o.wallT : 'custom';
    const s = sel(WALL_PRESETS.concat([['custom', 'Custom...']]), presetVal, v => { if (v === 'custom') { ask('Wall thickness', [{ key: 't', label: 'Thickness', value: fmt(o.wallT) }], r => { const x = PB.parseLen(r.t); if (!x || x < 1) { toast('Could not read that'); return false; } o.wallT = x; renderOptbar(); }); } else { o.wallT = parseFloat(v); renderOptbar(); } });
    add(L('Thickness', s), L('The line you click is the wall\'s', segmini([['L', 'Left face'], ['C', 'Center'], ['R', 'Right face']], o.just, v => { o.just = v; })), h('span', { class: 'tip' }, 'Tip: choose a face, then click along the existing foundation wall so framing lands exactly where you expect.'));
  } else if (t === 'door') {
    add(L('Width', sel([24, 28, 30, 32, 36, 48, 60, 72].map(v => [v, fmt(v)]), o.doorW, v => { o.doorW = +v; if (+v >= 48 && o.doorKind === 'swing') o.doorKind = +v >= 60 ? 'double' : 'bifold'; renderOptbar(); })),
      L('Type', sel([['swing', 'Swing'], ['double', 'Double swing'], ['bifold', 'Bifold'], ['pocket', 'Pocket'], ['slide', 'Sliding'], ['opening', 'Cased opening']], o.doorKind, v => { o.doorKind = v; })),
      h('button', { class: 'btn', onclick: () => { o.doorFlipHinge = !o.doorFlipHinge; requestDraw(); } }, 'Flip hinge (F)'), h('button', { class: 'btn', onclick: () => { o.doorFlipSide = !o.doorFlipSide; requestDraw(); } }, 'Flip swing side (Shift+F)'));
  } else if (t === 'window') {
    add(L('Width', sel([24, 30, 36, 48, 60, 72].map(v => [v, fmt(v)]), o.winW, v => { o.winW = +v; })), L('Height', sel([24, 30, 36, 48, 60].map(v => [v, fmt(v)]), o.winH, v => { o.winH = +v; })),
      L('Sill height', sel([[24, '2\'-0"'], [36, '3\'-0"'], [44, '3\'-8" (max for egress)'], [60, '5\'-0"'], [78, '6\'-6" (high)']], o.sill, v => { o.sill = +v; })),
      L('', h('span', null, h('input', { type: 'checkbox', checked: o.egress, onchange: e => { o.egress = e.target.checked; } }), ' Egress window')));
  } else if (t === 'place') {
    const d = PB.SYMBOLS[S.symKind]; add(h('b', null, d ? d.name : ''), h('span', { class: 'tip' }, d && d.back ? 'Snaps flush against a wall face. ' : '', 'R rotates 90°. Esc stops placing.'));
  } else if (t === 'line') {
    add(L('Type', sel(Object.keys(PB.LINE_TYPES).map(k => [k, PB.LINE_TYPES[k].name]), o.ltype, v => { o.ltype = v; })));
  } else if (t === 'room') {
    const m = S.P.meta, cur = () => (m.ceiling == null ? 96 : m.ceiling);
    add(L('Ceiling height', h('input', { value: fmt(cur()), style: 'width:80px', onchange: e => { const v = PB.parseLen(e.target.value); if (v != null && v >= 0) { m.ceiling = v; commit(); } else e.target.value = fmt(cur()); } })), h('span', { class: 'tip' }, 'Shown on the plan under the room name. Use 0 to hide.'));
  } else if (t === 'text') {
    add(L('Size', sel([[0.1, 'Small'], [0.13, 'Normal'], [0.18, 'Large'], [0.25, 'Heading']], o.textH, v => { o.textH = +v; })));
  } else if (t === 'stair') {
    add(L('Width', h('input', { value: fmt(o.stairW), style: 'width:80px', onchange: e => { const v = PB.parseLen(e.target.value); if (v) o.stairW = v; } })), L('Tread depth', h('input', { value: fmt(o.tread), style: 'width:80px', onchange: e => { const v = PB.parseLen(e.target.value); if (v) o.tread = v; } })));
  } else if (t === 'box') {
    add(L('Label', h('input', { value: o.boxLabel, placeholder: 'e.g. CABINET', onchange: e => { o.boxLabel = e.target.value; } })));
  } else {
    add(h('span', { class: 'tip' }, HINTS[t] || ''));
  }
  const st = h('span', { class: 'tip', style: 'margin-left:auto' }, 'Drawing as: ', h('b', null, { existing: 'EXISTING', new: 'NEW', demo: 'DEMOLISH' }[S.status]));
  if (['wall', 'door', 'window', 'place', 'line', 'room', 'dim', 'text', 'stair', 'box'].includes(t)) ob.append(st);
}
function buildLib() {
  const lib = $('#lib'); lib.innerHTML = '';
  PB.GROUPS.forEach(g => {
    const grid = h('div', { class: 'libgrid' });
    Object.keys(PB.SYMBOLS).filter(k => PB.SYMBOLS[k].group === g).forEach(k => {
      const d = PB.SYMBOLS[k], cvs = h('canvas', { width: 112, height: 76 });
      grid.append(h('button', { class: 'libitem', 'data-kind': k, 'data-name': d.name.toLowerCase() + ' ' + g.toLowerCase(), title: d.name, onclick: () => setTool('place', k) }, cvs, d.name));
      const c = cvs.getContext('2d'), sc = Math.min(100 / d.w, 64 / d.d, 3.2);
      c.save(); c.translate(56, 38); c.scale(sc, sc);
      PB.render(c, { items: [{ id: 0, type: 'sym', kind: k, status: 'new', x: 0, y: 0, rot: 0, w: d.w, d: d.d }], bg: null }, { z: sc, K: 70 / sc, pw: n => n * 1.5 / sc, mode: () => 'full', bw: false, bgc: '#fff', rooms: false });
      c.restore();
    });
    lib.append(h('h4', { 'data-group': g }, g), grid);
  });
  $('#libSearch').oninput = e => {
    const q = e.target.value.trim().toLowerCase();
    $$('.libitem', lib).forEach(b => { b.style.display = !q || b.dataset.name.includes(q) ? '' : 'none'; });
    $$('.libgrid', lib).forEach(g => { const any = $$('.libitem', g).some(b => b.style.display !== 'none'); g.style.display = any ? '' : 'none'; g.previousSibling.style.display = any ? '' : 'none'; });
  };
}

/* ---- snapping helpers ---- */
function snapOpts(e, from, extra) {
  const ortho = S.snap.ortho !== !!(e && e.shiftKey);
  return Object.assign({ z: S.z, grid: S.snap.grid ? S.snap.size : 0, tolPx: 10, from: from || null, ortho: !!from && ortho, free: !!(e && e.altKey), canSnap: isVis, objects: S.snap.obj }, extra || {});
}
function computeSnap(e) {
  const t = S.tool, d = S.draft; let from = null, extra = {};
  if ((t === 'wall' || t === 'line' || t === 'room') && d && d.pts.length) from = d.pts[d.pts.length - 1];
  else if (t === 'dim' && d && d.stage === 1) from = d.p1;
  if (t === 'dim' && d && d.stage === 2) { S.mouse.snap = { p: S.mouse.w, kind: 'free' }; return; }
  if (t === 'place' && S.symKind && PB.SYMBOLS[S.symKind].back) extra.edgeOnly = true;
  S.mouse.snap = PB.snapPoint(S.P, S.mouse.w, snapOpts(e, from, extra));
  if ((t === 'wall' || t === 'line' || t === 'room') && d && d.pts.length >= (t === 'room' ? 3 : 2)) {
    const f = d.pts[0], sx = (S.mouse.w[0] - f[0]) * S.z, sy = (S.mouse.w[1] - f[1]) * S.z;
    if (Math.hypot(sx, sy) <= 10) S.mouse.snap = { p: f.slice(), kind: 'end' };
  }
}
function dimOffset(p) {
  const d = S.draft, g = PB.dimGeom({ p1: d.p1, p2: d.p2, off: 0 });
  return Math.round(((p[0] - d.p1[0]) * g.n[0] + (p[1] - d.p1[1]) * g.n[1]));
}
function rectItem(kind, a, b, temp) {
  const w = Math.abs(b[0] - a[0]), hh = Math.abs(b[1] - a[1]), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  if (kind === 'box') return { id: temp ? -1 : PB.nextId(S.P), type: 'box', status: S.status, x: cx, y: cy, w, d: hh, rot: 0, label: S.o.boxLabel };
  const alongX = w >= hh, run = alongX ? w : hh, wid = alongX ? hh : w;
  return { id: temp ? -1 : PB.nextId(S.P), type: 'stair', status: S.status, x: cx, y: cy, rot: alongX ? 0 : Math.PI / 2, run, w: wid, n: Math.max(3, Math.round(run / S.o.tread)) };
}
function placeItem() {
  const def = PB.SYMBOLS[S.symKind]; if (!def) return null; const sn = S.mouse.snap; if (!sn) return null;
  const it = { id: -1, type: 'sym', kind: S.symKind, status: S.status, x: sn.p[0], y: sn.p[1], rot: S.placeRot, w: def.w, d: def.d };
  if (def.back && sn.kind === 'edge' && sn.nrm) {
    it.rot = Math.atan2(-sn.nrm[0], sn.nrm[1]); it.x = sn.p[0] + sn.nrm[0] * def.d / 2; it.y = sn.p[1] + sn.nrm[1] * def.d / 2;
  }
  return it;
}
function hostAt(p, w) {
  let best = null, bd = Infinity;
  for (const wl of S.P.items) {
    if (wl.type !== 'wall' || !isVis(wl) || wl.status === 'demo' && S.status !== 'demo') continue;
    const pr = PB.segProj(p, wl.a, wl.b), lim = wl.t / 2 + 16 / S.z;
    if (pr.d <= lim && pr.d < bd) { bd = pr.d; best = { wall: wl, pr }; }
  }
  if (!best) return null;
  const wl = best.wall, L = D(wl.a, wl.b), u = [(wl.b[0] - wl.a[0]) / L, (wl.b[1] - wl.a[1]) / L], n = [-u[1], u[0]];
  let s = Math.round(best.pr.t * L); s = L > w ? clamp(s, w / 2, L - w / 2) : L / 2;
  if (L > w && S.snap.grid && S.snap.size >= 3 && !S.mouse.alt) { const left = Math.round((s - w / 2) / S.snap.size) * S.snap.size; s = clamp(left + w / 2, w / 2, Math.max(w / 2, L - w / 2)); }
  const side = ((p[0] - best.pr.q[0]) * n[0] + (p[1] - best.pr.q[1]) * n[1]) >= 0 ? 1 : -1;
  return { wall: wl, s, side };
}
function nextTag(prefix) {
  let m = 0; S.P.items.forEach(i => { const mm = i.tag && i.tag.match(new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$')); if (mm) m = Math.max(m, +mm[1]); }); return prefix + (m + 1);
}
function ghostOpening() {
  const isDoor = S.tool === 'door', w = isDoor ? S.o.doorW : S.o.winW, host = hostAt(S.mouse.w, w); if (!host) return null;
  const wl = host.wall, item = { id: -1, type: isDoor ? 'door' : 'window', status: S.status, wid: wl.id, s: host.s, w, t: wl.t, x: 0, y: 0, rot: 0, side: host.side * (S.o.doorFlipSide ? -1 : 1), flip: S.o.doorFlipHinge ? 1 : 0, kind: S.o.doorKind, tag: '', egress: S.o.egress, ht: S.o.winH, sill: S.o.sill };
  const L = D(wl.a, wl.b), u = [(wl.b[0] - wl.a[0]) / L, (wl.b[1] - wl.a[1]) / L];
  item.x = wl.a[0] + u[0] * host.s; item.y = wl.a[1] + u[1] * host.s; item.rot = Math.atan2(u[1], u[0]);
  return { host, item };
}

/* ================= editing operations ================= */
function addItems(items, msg) { items.forEach(i => { if (i.id == null || i.id < 0) i.id = PB.nextId(S.P); S.P.items.push(i); }); PB.syncHosted(S.P); commit(msg); renderPanel(); requestDraw(); }
function deleteSel() {
  if (!S.sel.size) return;
  const ids = new Set(S.sel); let extra = 0;
  S.P.items.forEach(i => { if ((i.type === 'door' || i.type === 'window') && i.wid != null && ids.has(i.wid) && !ids.has(i.id)) { ids.add(i.id); extra++; } });
  S.P.items = S.P.items.filter(i => !ids.has(i.id)); S.sel.clear(); commit(); renderPanel(); requestDraw();
  toast('Deleted ' + ids.size + ' item' + (ids.size > 1 ? 's' : '') + (extra ? ' (including ' + extra + ' door/window on deleted walls)' : '') + '. Ctrl+Z undoes.');
}
function moveItem(it, o, dx, dy) {
  switch (it.type) {
    case 'wall': it.a = [o.a[0] + dx, o.a[1] + dy]; it.b = [o.b[0] + dx, o.b[1] + dy]; break;
    case 'door': case 'window': if (it.wid == null) { it.x = o.x + dx; it.y = o.y + dy; } break;
    case 'sym': case 'box': case 'stair': case 'text': it.x = o.x + dx; it.y = o.y + dy; break;
    case 'room': it.pts = o.pts.map(p => [p[0] + dx, p[1] + dy]); if (o.lp) it.lp = [o.lp[0] + dx, o.lp[1] + dy]; break;
    case 'dim': it.p1 = [o.p1[0] + dx, o.p1[1] + dy]; it.p2 = [o.p2[0] + dx, o.p2[1] + dy]; break;
    case 'line': it.pts = o.pts.map(p => [p[0] + dx, p[1] + dy]); break;
  }
}
function anchorOf(it) {
  switch (it.type) { case 'wall': return it.a.slice(); case 'room': return it.pts[0].slice(); case 'dim': return it.p1.slice(); case 'line': return it.pts[0].slice(); }
  return [it.x, it.y];
}
function nudge(dx, dy) {
  if (!S.sel.size) return;
  selItems().forEach(it => { const o = clone(it); moveItem(it, o, dx, dy); });
  PB.syncHosted(S.P); commit(); renderPanel(); requestDraw();
}
function rotateSel(ang) {
  let n = 0; selItems().forEach(it => { if (['sym', 'box', 'stair', 'text'].includes(it.type)) { it.rot = (it.rot || 0) + ang; n++; } });
  if (!n) { toast('Rotate works on fixtures, boxes, stairs and text.'); return; }
  commit(); renderPanel(); requestDraw();
}
function setStatusSel(st) {
  const items = selItems(); if (!items.length) return;
  items.forEach(i => { i.status = st; }); commit(); renderPanel(); requestDraw();
  toast(items.length + ' item' + (items.length > 1 ? 's' : '') + ' set to ' + st.toUpperCase());
}
function copySel() {
  if (!S.sel.size) return; S.clip = clone(selItems()); S.pasteN = 0; toast('Copied ' + S.clip.length + ' item(s)');
}
function pasteClip(offset) {
  if (!S.clip || !S.clip.length) return;
  S.pasteN++; const off = (offset == null ? 12 : offset) * S.pasteN, map = {}, items = clone(S.clip);
  items.forEach(i => { map[i.id] = PB.nextId(S.P); });
  items.forEach(i => {
    const old = i.id; i.id = map[old];
    if ((i.type === 'door' || i.type === 'window')) { if (i.wid != null && map[i.wid] != null) i.wid = map[i.wid]; else { i.wid = null; } }
    moveItem(i, clone(i), off, off);   // also moves unhosted doors/windows (wid is null by now)
    if (i.tag) i.tag = nextTag(i.tag.replace(/\d+$/, ''));
    S.P.items.push(i);                  // push now so the next pasted door/window gets the next tag number
  });
  PB.syncHosted(S.P);
  S.sel = new Set(items.map(i => i.id)); commit(); renderPanel(); requestDraw();
}
function scaleDrawing(f, items) {
  const P = S.P; const sc = p => [p[0] * f, p[1] * f];
  if (P.bg) { P.bg.scale *= f; P.bg.x *= f; P.bg.y *= f; }
  if (!items) return;
  P.items.forEach(i => {
    switch (i.type) {
      case 'wall': i.a = sc(i.a); i.b = sc(i.b); i.t *= f; break;
      case 'door': case 'window': i.x *= f; i.y *= f; if (i.s != null) i.s *= f; i.t *= f; break;
      case 'sym': case 'box': case 'stair': case 'text': i.x *= f; i.y *= f; break;
      case 'room': i.pts = i.pts.map(sc); if (i.lp) i.lp = sc(i.lp); break;
      case 'dim': i.p1 = sc(i.p1); i.p2 = sc(i.p2); i.off *= f; break;
      case 'line': i.pts = i.pts.map(sc); break;
    }
    if (i.type === 'stair') { i.run *= f; i.w *= f; }
  });
  PB.syncHosted(P);
}

/* ================= pointer input ================= */
const sp = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function hitAt(wp) { return PB.hitTest(S.P, wp, 6 / S.z, isVis); }
function onDown(e) {
  if (e.button === 2) { if (S.draft) { cancelDraft(); } else if (S.tool !== 'select') setTool('select'); return; }
  cv.focus && cv.focus();
  const s = sp(e), w = toW(s[0], s[1]); S.mouse.sx = s[0]; S.mouse.sy = s[1]; S.mouse.w = w; S.mouse.alt = e.altKey; computeSnap(e);
  if (e.button === 1 || S.spaceDown || S.tool === 'pan') { S.drag = { type: 'pan', s0: s, vx: S.vx, vy: S.vy }; cv.style.cursor = 'grabbing'; e.preventDefault(); return; }
  if (e.button !== 0) return;
  const t = S.tool;
  if (t === 'select') return downSelect(e, s, w);
  if (t === 'wall' || t === 'line' || t === 'room') return downPoly(e);
  if (t === 'door' || t === 'window') return downOpening();
  if (t === 'place') { const it = placeItem(); if (it) { addItems([it], 'Place ' + PB.SYMBOLS[it.kind].name); } return; }
  if (t === 'dim') return downDim();
  if (t === 'text') { const p = S.mouse.snap.p; ask('Add text', [{ key: 'txt', label: 'Text', type: 'textarea', value: '' }], v => { if (!v.txt.trim()) return false; addItems([{ type: 'text', status: S.status, x: p[0], y: p[1], txt: v.txt, h: S.o.textH, rot: 0 }], 'Add text'); }, 'Add'); return; }
  if (t === 'box' || t === 'stair') {
    const p = S.mouse.snap.p;
    if (!S.draft) { S.draft = { p1: p }; return; }
    if (Math.abs(p[0] - S.draft.p1[0]) < 2 || Math.abs(p[1] - S.draft.p1[1]) < 2) { toast('Too small - click the opposite corner'); return; }
    const it = rectItem(t, S.draft.p1, p, false); S.draft = null; addItems([it], 'Add ' + t); return;
  }
  if (t === 'calib') return downCalib();
}
function downSelect(e, s, w) {
  const hh = handleAt(s);
  if (hh) { startHandle(hh); return; }
  const it = hitAt(w);
  if (it) {
    if (e.shiftKey) { if (S.sel.has(it.id)) S.sel.delete(it.id); else S.sel.add(it.id); }
    else if (!S.sel.has(it.id)) S.sel = new Set([it.id]);
    renderPanel();
    if (!S.sel.has(it.id)) { requestDraw(); return; }
    const orig = new Map(); selItems().forEach(i => orig.set(i.id, clone(i)));
    S.drag = { type: 'move', start: w, hit: it.id, anchor0: anchorOf(it), orig, moved: false };
  } else {
    if (!e.shiftKey) { S.sel.clear(); renderPanel(); }
    S.drag = { type: 'marquee', s0: s, s1: s, add: e.shiftKey };
  }
  requestDraw();
}
function startHandle(hh) {
  const it = hh.it, orig = clone(it), conn = [];
  if (it.type === 'wall' && (hh.hd.id === 'a' || hh.hd.id === 'b')) {
    const p0 = it[hh.hd.id];
    S.P.items.forEach(o => { if (o.type === 'wall' && o !== it) { if (D(o.a, p0) < 1.5) conn.push([o, 'a']); if (D(o.b, p0) < 1.5) conn.push([o, 'b']); } });
  }
  S.drag = { type: 'handle', it, hid: hh.hd.id, orig, conn, moved: false };
}
function downPoly(e) {
  const t = S.tool; if (!S.draft) S.draft = { pts: [] }; const d = S.draft, p = S.mouse.snap.p;
  const last = d.pts[d.pts.length - 1];
  if (last && D(p, last) < 0.5) { if (e.detail >= 2) finishPoly(false); return; }
  if (d.pts.length >= 3 && D(p, d.pts[0]) < 0.5 + 4 / S.z) { if (t === 'room') { finishPoly(false); } else { d.pts.push(d.pts[0].slice()); finishPoly(true); } return; }
  d.pts.push(p.slice());
}
function finishPoly(closed) {
  const t = S.tool, d = S.draft; if (!d) return;
  const pts = d.pts; S.draft = null; closeFloat();
  if (t === 'wall') {
    if (pts.length < 2) { requestDraw(); return; }
    const path = wallPath(pts, S.o.wallT, S.o.just, closed), items = [];
    for (let i = 0; i < path.length - 1; i++) if (D(path[i], path[i + 1]) > 0.5) items.push({ type: 'wall', status: S.status, a: path[i], b: path[i + 1], t: S.o.wallT });
    if (items.length) addItems(items, 'Draw wall'); else requestDraw();
  } else if (t === 'line') {
    if (pts.length < 2) { requestDraw(); return; }
    addItems([{ type: 'line', status: S.status, ltype: S.o.ltype, pts, bw: null, label: '' }], 'Draw line');
  } else if (t === 'room') {
    if (pts.length < 3) { requestDraw(); return; }
    const area = Math.abs(PB.polyArea(pts)) / 144;
    ask('New room (' + Math.round(area) + ' SF)', [{ key: 'name', label: 'Room name', value: '', list: ['Bedroom', 'Bathroom', 'Family room', 'Storage', 'Mechanical', 'Laundry', 'Office', 'Wet bar', 'Closet', 'Hall'], hint: 'Leave blank for an unnamed area.' }],
      v => { addItems([{ type: 'room', status: S.status, pts, name: v.name.trim(), ceil: S.P.meta.ceiling == null ? 96 : S.P.meta.ceiling, lp: null }], 'Add room'); }, 'Add room', null,
      () => { if (S.tool === 'room' && !S.draft) { S.draft = { pts }; toast('Room not added. Press Enter to name it, or Esc to discard the outline.', 4000); requestDraw(); } });
  }
}
function cancelDraft() { S.draft = null; closeFloat(); requestDraw(); }
function downOpening() {
  const g = ghostOpening(); if (!g) { toast('Hover over a wall to place it.'); return; }
  const it = g.item; it.id = PB.nextId(S.P); it.tag = nextTag(it.type === 'door' ? 'D' : 'W');
  S.P.items.push(it); PB.syncHosted(S.P); commit(); renderPanel(); requestDraw();
}
function downDim() {
  const p = S.mouse.snap.p, d = S.draft;
  if (!d) { S.draft = { stage: 1, p1: p }; return; }
  if (d.stage === 1) { if (D(p, d.p1) < 1) return; d.p2 = p; d.stage = 2; return; }
  if (d.stage === 2) { const off = dimOffset(S.mouse.w); S.draft = null; addItems([{ type: 'dim', status: S.status, p1: d.p1, p2: d.p2, off: off || 24, txt: '' }], 'Add dimension'); }
}
function downCalib() {
  const p = S.mouse.snap.p, d = S.draft;
  if (!d) { S.draft = { p1: p }; return; }
  if (D(p, d.p1) < 2) return;
  const a = d.p1, b = p, cur = D(a, b); S.draft = null;
  const allExisting = S.P.items.every(i => i.status === 'existing');
  ask('Set scale', [
    { key: 'len', label: 'Real distance between the two points', value: '', hint: 'Currently measures ' + fmt(cur, 8) + '. Type what a tape measure says, e.g. 35\'3" or 423.' },
    { key: 'items', label: 'Also rescale what I\'ve drawn', type: 'check', value: allExisting, hint: 'Tick this if you traced walls from the picture before calibrating (their positions and wall thickness scale with the picture). Door/window/fixture sizes are never changed.' }
  ], v => {
    const real = PB.parseLen(v.len); if (!real || real < 6) { toast('Could not read that length'); return false; }
    const f = real / cur; scaleDrawing(f, v.items); S.P.meta.scaleVerified = true; commit(); fitView(); renderPanel(); updateBanner();
    toast('Scale set (picture scaled by ' + f.toFixed(4) + ').', 3500);
  }, 'Apply');
  setTool('select');
}
function onMove(e) {
  const s = sp(e), w = toW(s[0], s[1]); const m = S.mouse; m.sx = s[0]; m.sy = s[1]; m.w = w; m.inside = true; m.alt = e.altKey;
  $('#coord').textContent = fmt(w[0] / 1, 4) + ' , ' + fmt(w[1], 4);
  const dg = S.drag;
  if (dg) {
    if (dg.type === 'pan') { S.vx = dg.vx + (s[0] - dg.s0[0]); S.vy = dg.vy + (s[1] - dg.s0[1]); }
    else if (dg.type === 'marquee') { dg.s1 = s; }
    else if (dg.type === 'move') dragMove(e, w);
    else if (dg.type === 'handle') dragHandle(e, w);
    requestDraw(); return;
  }
  computeSnap(e);
  if (S.tool === 'select') {
    const hh = handleAt(s); const it = hh ? null : hitAt(w);
    const nh = it || null; if ((nh && nh.id) !== (S.hover && S.hover.id)) { S.hover = nh; }
    cv.style.cursor = hh ? 'pointer' : it ? 'move' : 'default';
  }
  requestDraw();
}
function dragMove(e, w) {
  const dg = S.drag, hit = byId(dg.hit); if (!hit) return;
  let dx = w[0] - dg.start[0], dy = w[1] - dg.start[1];
  if (!dg.moved && Math.hypot(dx, dy) * S.z < 4) return;
  dg.moved = true;
  const single = S.sel.size === 1 ? selItems()[0] : null;
  if (single && (single.type === 'door' || single.type === 'window')) {
    const host = hostAt(w, single.w);
    if (host) { single.wid = host.wall.id; single.s = host.s; PB.syncHosted(S.P); }
    return;
  }
  const raw = [dg.anchor0[0] + dx, dg.anchor0[1] + dy];
  const sn = PB.snapPoint(S.P, raw, { z: S.z, grid: S.snap.grid ? S.snap.size : 0, tolPx: 10, free: e.altKey, exclude: S.sel, canSnap: isVis, objects: S.snap.obj });
  dx = sn.p[0] - dg.anchor0[0]; dy = sn.p[1] - dg.anchor0[1];
  S.P.items.forEach(it => { if (S.sel.has(it.id)) moveItem(it, dg.orig.get(it.id), dx, dy); });
  PB.syncHosted(S.P);
}
function dragHandle(e, w) {
  const dg = S.drag, it = dg.it, id = dg.hid; dg.moved = true;
  const exclude = new Set([it.id]);
  if (it.type === 'dim' && id === 'off') { const g = PB.dimGeom(it); it.off = Math.round((w[0] - it.p1[0]) * g.n[0] + (w[1] - it.p1[1]) * g.n[1]); return; }
  if (it.type === 'room' && id === 'lp') { it.lp = w.slice(); return; }
  let from = null;
  if (it.type === 'wall') from = id === 'a' ? it.b : it.a;
  else if (it.type === 'dim') from = id === 'p1' ? it.p2 : it.p1;
  const sn = PB.snapPoint(S.P, w, snapOpts(e, from, { exclude: it.type === 'wall' ? new Set([it.id, ...dg.conn.map(c => c[0].id)]) : exclude, ortho: !!from && (S.snap.ortho !== e.shiftKey) && it.type === 'wall' }));
  const p = sn.p;
  if (it.type === 'wall') { it[id] = p; dg.conn.forEach(([o, end]) => { o[end] = p.slice(); }); PB.syncHosted(S.P); }
  else if (it.type === 'dim') it[id] = p;
  else if (it.type === 'line' || it.type === 'room') { const i = +id.slice(1); it.pts[i] = p; }
}
function onUp(e) {
  const dg = S.drag; if (!dg) return; S.drag = null;
  if (dg.type === 'pan') cv.style.cursor = S.tool === 'pan' ? 'grab' : S.tool === 'select' ? 'default' : 'crosshair';
  else if (dg.type === 'move') { if (dg.moved) { commit(); renderPanel(); } }
  else if (dg.type === 'handle') { if (dg.moved) { commit(); renderPanel(); } }
  else if (dg.type === 'marquee') {
    const a = toW(dg.s0[0], dg.s0[1]), b = toW(dg.s1[0], dg.s1[1]);
    if (Math.abs(dg.s1[0] - dg.s0[0]) + Math.abs(dg.s1[1] - dg.s0[1]) > 5) {
      const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]), crossing = dg.s1[0] < dg.s0[0];
      S.P.items.forEach(it => {
        if (!isVis(it)) return; const bb = PB.itemBounds(it); if (!bb) return;
        const inside = bb.x0 >= x0 && bb.x1 <= x1 && bb.y0 >= y0 && bb.y1 <= y1, touch = bb.x1 >= x0 && bb.x0 <= x1 && bb.y1 >= y0 && bb.y0 <= y1;
        if (crossing ? touch : inside) S.sel.add(it.id);
      });
      renderPanel();
    }
  }
  requestDraw();
}
function onDbl(e) {
  if (S.tool !== 'select') return;
  const it = hitAt(toW(...sp(e)));
  if (!it) return;
  S.sel = new Set([it.id]); renderPanel(); setTab('props');
  const f = $('#tabBody input[type=text], #tabBody textarea'); if (f) { f.focus(); f.select && f.select(); }
}
function onWheel(e) {
  e.preventDefault(); const s = sp(e);
  if (e.ctrlKey || !e.shiftKey) zoomAt(s[0], s[1], Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
  else { S.vx -= e.deltaY; requestDraw(); }
}

/* ---- typed length ---- */
let floatCb = null;
function openFloat(labelTxt, initial, cb) {
  const b = $('#floatBox'), i = $('#floatIn'); $('#floatLabel').textContent = labelTxt; b.hidden = false; i.value = initial || ''; floatCb = cb; i.focus();
}
function closeFloat() { $('#floatBox').hidden = true; floatCb = null; if (document.activeElement === $('#floatIn')) $('#floatIn').blur(); }
function onFloatKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFloat(); }
  else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const v = PB.parseLen($('#floatIn').value); if (v == null || v <= 0) { toast('Could not read that length. Try 12\'6" or 150'); return; } const cb = floatCb; closeFloat(); cb && cb(v); }
  else e.stopPropagation();
}
function typedLength(len) {
  const d = S.draft; if (!d || !d.pts || !d.pts.length) return;
  const last = d.pts[d.pts.length - 1], cur = S.mouse.snap ? S.mouse.snap.p : S.mouse.w;
  let dx = cur[0] - last[0], dy = cur[1] - last[1], L = Math.hypot(dx, dy);
  if (L < 0.01) { dx = 1; dy = 0; L = 1; }
  if (S.snap.ortho) { if (Math.abs(dx) >= Math.abs(dy)) { dy = 0; dx = Math.sign(dx) || 1; } else { dx = 0; dy = Math.sign(dy) || 1; } L = 1; }
  d.pts.push([last[0] + dx / L * len, last[1] + dy / L * len]); requestDraw();
}

/* ================= keyboard ================= */
function onKey(e) {
  const tag = e.target.tagName, typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (!$('#modal').hidden) { if (e.key === 'Escape') closeModal(true); return; }
  if (S.view !== 'draw') { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); } return; }   // drawing shortcuts only in the Draw view
  if (typing) { if (e.key === 'Escape') e.target.blur(); return; }
  const k = e.key, K = k.length === 1 ? k.toLowerCase() : k, ctrl = e.ctrlKey || e.metaKey;
  if (k === ' ') { S.spaceDown = true; e.preventDefault(); return; }
  if (ctrl) {
    if (K === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (K === 'y') { e.preventDefault(); redo(); }
    else if (K === 's') { e.preventDefault(); saveNow(); }
    else if (K === 'c') { copySel(); }
    else if (K === 'v') { e.preventDefault(); pasteClip(); }
    else if (K === 'd') { e.preventDefault(); copySel(); pasteClip(); }
    else if (K === 'a') { e.preventDefault(); S.sel = new Set(S.P.items.filter(isVis).map(i => i.id)); renderPanel(); requestDraw(); }
    return;
  }
  const drafting = S.draft && S.draft.pts && S.draft.pts.length;
  if (k === 'Escape') { if (S.draft) cancelDraft(); else if (S.sel.size) { S.sel.clear(); renderPanel(); requestDraw(); } else setTool('select'); return; }
  if (k === 'Enter') { if (drafting && ['wall', 'line', 'room'].includes(S.tool)) finishPoly(false); return; }
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteSel(); return; }
  if (k.startsWith('Arrow')) {
    e.preventDefault(); const step = e.shiftKey ? 12 : (S.snap.grid ? Math.min(S.snap.size, 3) : 1);
    nudge(k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0, k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0); return;
  }
  if (drafting && ['wall', 'line', 'room'].includes(S.tool) && /^[0-9'"\-.\/]$/.test(k)) {
    e.preventDefault(); openFloat('Length:', k, typedLength); return;
  }
  const map = { v: 'select', h: 'pan', w: 'wall', d: 'door', n: 'window', a: 'room', m: 'dim', t: 'text', l: 'line', s: 'stair', b: 'box', k: 'calib' };
  if (K === 'f') {
    const items = selItems().filter(i => i.type === 'door');
    if (S.tool === 'door') { if (e.shiftKey) S.o.doorFlipSide = !S.o.doorFlipSide; else S.o.doorFlipHinge = !S.o.doorFlipHinge; requestDraw(); }
    else if (items.length) { items.forEach(i => { if (e.shiftKey) i.side = -(i.side || 1); else i.flip = i.flip ? 0 : 1; }); commit(); renderPanel(); requestDraw(); }
    return;
  }
  if (K === 'r') { if (S.tool === 'place') { S.placeRot += (e.shiftKey ? -1 : 1) * Math.PI / 2; requestDraw(); } else rotateSel((e.shiftKey ? -1 : 1) * Math.PI / 2); return; }
  if (K === 'g') { toggleSnap('grid'); return; }
  if (K === 'o') { toggleSnap('ortho'); return; }
  if (K === 'q') { toggleSnap('obj'); return; }
  if (k === '0' || k === 'Home') { fitView(); return; }
  if (k === '1' || k === '2' || k === '3') {
    const st = ['existing', 'new', 'demo'][+k - 1]; setStatus(st); if (S.tool === 'select' && S.sel.size) setStatusSel(st); return;
  }
  if (k === '?') { helpDialog(); return; }
  if (map[K]) { setTool(map[K]); return; }
}
function onKeyUp(e) { if (e.key === ' ') S.spaceDown = false; }
function toggleSnap(which) {
  S.snap[which] = !S.snap[which]; syncSnapUI(); requestDraw();
}
function syncSnapUI() { $('#tgGrid').classList.toggle('on', S.snap.grid); $('#tgObj').classList.toggle('on', S.snap.obj); $('#tgOrtho').classList.toggle('on', S.snap.ortho); }
function setStatus(st) { S.status = st; $$('#statusSeg button').forEach(b => b.classList.toggle('on', b.dataset.st === st)); renderOptbar(); }

/* ================= right panel ================= */
function setTab(t) { S.tab = t; $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); renderPanel(); }
function renderPanel() { const b = $('#tabBody'); if (!b) return; const keep = b.scrollTop; b.innerHTML = ''; ({ props: panelProps, layers: panelLayers, project: panelProject, checks: panelChecks })[S.tab](b); b.scrollTop = keep; }
function fld(label, input, hint) { return h('div', { class: 'field' }, h('label', null, label), h('div', null, input, hint ? h('div', { class: 'note' }, hint) : null)); }
function lenIn(get, set, den) {
  const i = h('input', { type: 'text', value: fmt(get(), den || 8) });
  i.addEventListener('change', () => { const v = PB.parseLen(i.value); if (v == null || v < 0) { toast('Could not read that length. Try 12\'6" or 150 (inches).'); i.value = fmt(get(), den || 8); return; } set(v); PB.syncHosted(S.P); commit(); renderPanel(); requestDraw(); });
  return i;
}
function txtIn(get, set, opts) {
  const i = h(opts && opts.area ? 'textarea' : 'input', Object.assign({ type: 'text', value: get() }, opts && opts.list ? { list: opts.list } : {}));
  i.addEventListener('change', () => { set(i.value); commit(); renderPanel(); requestDraw(); }); return i;
}
function numIn(get, set) { const i = h('input', { type: 'text', value: get() }); i.addEventListener('change', () => { const v = parseFloat(i.value); if (isNaN(v)) { i.value = get(); return; } set(v); commit(); renderPanel(); requestDraw(); }); return i; }
function selIn(opts, get, set) { const s = h('select', { onchange: e => { set(e.target.value); commit(); renderPanel(); requestDraw(); } }, opts.map(o => h('option', { value: o[0] }, o[1]))); s.value = String(get()); return s; }
function chk(get, set, txt) { return h('label', null, h('input', { type: 'checkbox', checked: get(), onchange: e => { set(e.target.checked); commit(); renderPanel(); requestDraw(); } }), ' ' + (txt || '')); }
function btn(txt, fn, cls) { return h('button', { class: 'btn ' + (cls || ''), onclick: fn }, txt); }
const TYPE_NAMES = { wall: 'Wall', door: 'Door', window: 'Window', sym: 'Fixture', stair: 'Stairs', box: 'Box', line: 'Line / run', room: 'Room', dim: 'Dimension', text: 'Text' };
function panelProps(b) {
  const items = selItems();
  if (!items.length) {
    const P = S.P, n = P.items.length;
    b.append(h('p', { class: 'note' }, n ? 'Nothing selected. Click an item on the drawing to edit it, or pick a tool on the left.' : 'The drawing is empty. Start with the Wall tool, or load a floor plan image from File > Replace floor plan image.'),
      h('div', { class: 'sec' }, 'Quick start'),
      h('ul', { class: 'plain' },
        h('li', null, h('b', null, 'Set scale first'), ' (tool K) so dimensions are real.'),
        h('li', null, 'Draw ', h('b', null, 'Existing'), ' items first, then switch "Draw as" to ', h('b', null, 'New'), ' (key 2) for the finished-basement work.'),
        h('li', null, 'Select an existing wall and press ', h('b', null, '3'), ' to mark it for demolition.'),
        h('li', null, 'Print / PDF builds the sheet set with title block, legend and schedules.')),
      btn('Show full help', helpDialog));
    return;
  }
  const sec = txt => h('div', { class: 'sec' }, txt);
  if (items.length > 1) {
    const types = {}; items.forEach(i => { types[i.type] = (types[i.type] || 0) + 1; });
    b.append(h('h3', { style: 'margin:0 0 6px' }, items.length + ' items selected'), h('div', { class: 'note' }, Object.keys(types).map(k => types[k] + ' ' + TYPE_NAMES[k].toLowerCase()).join(', ')));
  } else b.append(h('h3', { style: 'margin:0 0 6px' }, TYPE_NAMES[items[0].type] + (items[0].type === 'sym' ? ' - ' + (PB.SYMBOLS[items[0].kind] || {}).name : '')));
  // status
  const cur = items.every(i => i.status === items[0].status) ? items[0].status : null;
  b.append(fld('Status', h('div', { class: 'segmini' }, [['existing', 'Existing'], ['new', 'New'], ['demo', 'Demolish']].map(([v, l]) => h('button', { class: cur === v ? 'on' : '', onclick: () => setStatusSel(v) }, l)))));
  b.append(h('div', { class: 'row' }, btn('Duplicate', () => { copySel(); pasteClip(); }), btn('Rotate 90° (R)', () => rotateSel(Math.PI / 2)), btn('Delete', deleteSel)));
  if (items.length > 1) return;
  const it = items[0];
  b.append(sec('Details'));
  const A = (...n) => n.forEach(x => b.append(x));
  switch (it.type) {
    case 'wall':
      A(fld('Thickness', lenIn(() => it.t, v => { it.t = Math.max(1, v); })),
        fld('Length', lenIn(() => D(it.a, it.b), v => { const L = D(it.a, it.b) || 1; it.b = [it.a[0] + (it.b[0] - it.a[0]) / L * v, it.a[1] + (it.b[1] - it.a[1]) / L * v]; }), 'Changes the end point. Walls sharing that corner do not follow - drag the end handle for that.'));
      break;
    case 'door':
      A(fld('Tag', txtIn(() => it.tag || '', v => { it.tag = v; })), fld('Width', lenIn(() => it.w, v => { it.w = Math.max(6, v); })),
        fld('Type', selIn([['swing', 'Swing'], ['double', 'Double swing'], ['bifold', 'Bifold'], ['pocket', 'Pocket'], ['slide', 'Sliding'], ['opening', 'Cased opening']], () => it.kind || 'swing', v => { it.kind = v; })),
        fld('From wall start', lenIn(() => (it.s || 0) - it.w / 2, v => { it.s = v + it.w / 2; }), 'Distance from the start of its wall to the near edge.'),
        h('div', { class: 'row' }, btn('Flip hinge (F)', () => { it.flip = it.flip ? 0 : 1; commit(); requestDraw(); }), btn('Flip swing (Shift+F)', () => { it.side = -(it.side || 1); commit(); requestDraw(); })));
      break;
    case 'window': {
      A(fld('Tag', txtIn(() => it.tag || '', v => { it.tag = v; })), fld('Width', lenIn(() => it.w, v => { it.w = Math.max(6, v); })), fld('Height', lenIn(() => it.ht || 0, v => { it.ht = v; })),
        fld('Sill height', lenIn(() => it.sill == null ? 44 : it.sill, v => { it.sill = v; }), 'Floor to bottom of opening.'),
        fld('From wall start', lenIn(() => (it.s || 0) - it.w / 2, v => { it.s = v + it.w / 2; })), fld('', chk(() => !!it.egress, v => { it.egress = v; }, 'Egress (emergency escape) window')));
      if (it.egress) {
        const ec = PB.egressCheck(it);
        A(fld('Net clear width', lenIn(() => it.cw || 0, v => { it.cw = v; }), 'Open the sash fully and measure the actual opening (manufacturer\'s "net clear opening" figure).'), fld('Net clear height', lenIn(() => it.ch || 0, v => { it.ch = v; })),
          h('div', { class: 'note' }, h('span', { class: 'pill ' + (ec.ok === true ? 'ok' : ec.ok === false ? 'bad' : 'na') }, ec.ok === true ? 'Meets typical IRC R310 sizes' : ec.ok === false ? 'Check' : 'Incomplete'), ' ', ec.area ? ec.area.toFixed(2) + ' sf. ' : '', ec.issues.join('; ')));
      }
      break;
    }
    case 'sym': {
      const def = PB.SYMBOLS[it.kind];
      A(fld('Note / label', txtIn(() => it.label || '', v => { it.label = v; }), 'Optional text shown under the symbol.'), fld('Rotation (deg)', numIn(() => Math.round((it.rot || 0) * 180 / Math.PI * 10) / 10, v => { it.rot = v * Math.PI / 180; })));
      if (def.w > 12 || def.d > 12) A(fld('Width', lenIn(() => it.w, v => { it.w = Math.max(1, v); })), fld('Depth', lenIn(() => it.d, v => { it.d = Math.max(1, v); })));
      break;
    }
    case 'stair':
      A(fld('Width', lenIn(() => it.w, v => { it.w = v; })), fld('Run (length)', lenIn(() => it.run, v => { it.run = v; })), fld('Treads shown', numIn(() => it.n, v => { it.n = Math.max(2, Math.round(v)); })),
        fld('Rotation (deg)', numIn(() => Math.round((it.rot || 0) * 180 / Math.PI), v => { it.rot = v * Math.PI / 180; })), h('div', { class: 'row' }, btn('Arrow shows: ' + (it.down ? 'DOWN (descent)' : 'UP (ascent)') + ' - click to switch', () => { it.down = !it.down; commit(); requestDraw(); })), h('div', { class: 'row' }, btn('Reverse "UP" direction', () => { it.rot = (it.rot || 0) + Math.PI; commit(); requestDraw(); })),
        h('div', { class: 'note' }, 'Tread depth: ' + fmt(it.run / it.n, 8) + '. Typical IRC limits are max 7 3/4" riser and min 10" tread - verify with your county.'));
      break;
    case 'box':
      A(fld('Label', txtIn(() => it.label || '', v => { it.label = v; })), fld('Width', lenIn(() => it.w, v => { it.w = Math.max(1, v); })), fld('Depth', lenIn(() => it.d, v => { it.d = Math.max(1, v); })), fld('Rotation (deg)', numIn(() => Math.round((it.rot || 0) * 180 / Math.PI), v => { it.rot = v * Math.PI / 180; })));
      break;
    case 'line':
      A(fld('Type', selIn(Object.keys(PB.LINE_TYPES).map(k => [k, PB.LINE_TYPES[k].name]), () => it.ltype, v => { it.ltype = v; })), fld('Label', txtIn(() => it.label || '', v => { it.label = v; }), 'Blank = default label for the type.'));
      if (PB.LINE_TYPES[it.ltype].box) A(fld('Width', lenIn(() => it.bw != null ? it.bw : PB.LINE_TYPES[it.ltype].bw, v => { it.bw = v; })));
      break;
    case 'room': {
      const area = Math.abs(PB.polyArea(it.pts)) / 144;
      A(fld('Name', txtIn(() => it.name || '', v => { it.name = v; }, { list: 'roomnames' })), h('datalist', { id: 'roomnames' }, ['Bedroom', 'Bathroom', 'Family room', 'Storage', 'Mechanical', 'Laundry', 'Office', 'Wet bar', 'Closet', 'Hall'].map(x => h('option', { value: x }))),
        fld('Finished?', selIn([['auto', 'Auto (by name)'], ['1', 'Finished'], ['0', 'Unfinished']], () => it.fin == null ? 'auto' : (it.fin ? '1' : '0'), v => { it.fin = v === 'auto' ? null : v === '1'; }), 'Counts toward the finished / unfinished square footage the county asks for.'),
        fld('Ceiling height', lenIn(() => it.ceil || 0, v => { it.ceil = v; }), '0 hides it.'), fld('Area', h('div', { class: 'ro' }, area.toFixed(1) + ' sf (measured from the outline you clicked)')),
        h('div', { class: 'row' }, btn('Reset label position', () => { it.lp = null; commit(); requestDraw(); })), h('div', { class: 'note' }, 'Drag the white circle handle to move the label. Drag corner handles to reshape.'));
      break;
    }
    case 'dim':
      A(fld('Measured', h('div', { class: 'ro' }, fmt(PB.dimGeom(it).L, 8))), fld('Offset', lenIn(() => Math.abs(it.off || 0), v => { it.off = (it.off || 0) < 0 ? -v : v; })), h('div', { class: 'row' }, btn('Flip side', () => { it.off = -(it.off || 0); commit(); requestDraw(); })),
        fld('Text override', txtIn(() => it.txt || '', v => { it.txt = v; }), 'Blank = automatic.'));
      break;
    case 'text':
      A(fld('Text', txtIn(() => it.txt || '', v => { it.txt = v; }, { area: true })), fld('Size', selIn([[0.1, 'Small'], [0.13, 'Normal'], [0.18, 'Large'], [0.25, 'Heading']], () => it.h || 0.13, v => { it.h = +v; })), fld('Rotation (deg)', numIn(() => Math.round((it.rot || 0) * 180 / Math.PI), v => { it.rot = v * Math.PI / 180; })), fld('', chk(() => !!it.bold, v => { it.bold = v; }, 'Bold')));
      break;
  }
}
const LAYER_ROWS = [['existing', 'Existing'], ['new', 'New'], ['demo', 'Demolition'], null, ['struct', 'Walls, doors, windows, stairs, beams'], ['room', 'Rooms'], ['plumb', 'Plumbing'], ['mech', 'HVAC / mechanical'], ['elec', 'Electrical & alarms'], ['dim', 'Dimensions'], ['text', 'Notes / text'], ['furn', 'Furniture (example only)']];
function panelLayers(b) {
  const cb = (k, txt) => h('div', { class: 'layerrow' }, h('input', { type: 'checkbox', checked: S.vis[k], onchange: e => { S.vis[k] = e.target.checked; requestDraw(); } }), h('label', null, txt));
  b.append(h('div', { class: 'sec', style: 'margin-top:0' }, 'Show / hide'), h('div', { class: 'note' }, 'Hidden items are not drawn on screen and cannot be selected. (Printing always uses the sheet rules, not these checkboxes.)'),
    ...LAYER_ROWS.map(r => r ? cb(r[0], r[1]) : h('hr')), cb('bg', 'Background floor plan image'));   // spread: Element.append would stringify an array
  if (S.P.bg) b.append(fld('Image opacity', h('input', { type: 'range', min: 5, max: 100, value: Math.round(S.bgOpacity * 100), oninput: e => { S.bgOpacity = e.target.value / 100; S.P.bg.opacity = S.bgOpacity; requestDraw(); }, onchange: () => commit() })));
  b.append(h('div', { class: 'sec' }, 'Quick views'), h('div', { class: 'row' },
    btn('Everything', () => view({})), btn('Existing only', () => view({ new: false })), btn('Proposed', () => view({ demo: false })), btn('Electrical', () => view({ plumb: false, mech: false, dim: false })), btn('Plumbing / HVAC', () => view({ elec: false, dim: false }))));
  function view(off) { Object.keys(S.vis).forEach(k => { if (k !== 'bg') S.vis[k] = off[k] !== false; }); S.sel.clear(); renderPanel(); requestDraw(); }
}
function panelProject(b) {
  const m = S.P.meta, f = (label, key, ph, area) => fld(label, txtIn(() => m[key] || '', v => { m[key] = v; if (key === 'name') syncTitle(); }, { area }), ph);
  b.append(h('div', { class: 'sec', style: 'margin-top:0' }, 'Title block'), f('Project name', 'name'), f('Address', 'address'), f('Parcel / PIN', 'parcel'), f('Owner', 'owner'), f('Drawn by', 'designer'), f('Contractor', 'contractor'), f('Date', 'date', 'e.g. ' + new Date().toLocaleDateString()),
    fld('Ceiling height', lenIn(() => (m.ceiling == null ? 96 : m.ceiling), v => { m.ceiling = v; }), 'Default for new rooms (same setting as the Room tool). 0 = not shown.'),
    fld('North arrow (deg)', numIn(() => m.north || 0, v => { m.north = v; }), '0 = up, 90 = pointing right. Rotates the arrow only.'),
    fld('Furring depth', lenIn(() => m.furring || 0, v => { m.furring = Math.max(0, v); }), 'Concrete face to finished wall face: studs + drywall + any insulation or gap. Typically 4 1/2" - 5" with a small gap, about 7 1/2" if you keep 3 1/2" hanging blanket insulation and set 2x4 studs against it. Measure yours.'),
    h('div', { class: 'row' }, btn('Add / update furring walls', () => { const n = PB.applyFurring(S.P, m.furring || 0); commit(); requestDraw(); renderPanel(); toast(n ? n + ' furring wall pieces drawn along the concrete (open at windows, stairs, panel, radon pipe). Draw rooms to the finished face.' : 'Enter a furring depth first (or the foundation walls are not a closed loop).'); }), btn('Remove furring', () => { PB.applyFurring(S.P, 0); commit(); requestDraw(); renderPanel(); })),
    fld('', chk(() => !!m.septic, v => { m.septic = v; }, 'Property is on a septic system'), 'Douglas County wants septic noted on the plans; a new bedroom also needs Health Department approval.'),
    h('div', { class: 'sec' }, 'General notes (prints on sheet G1.0)'), fld('', txtIn(() => m.notes || '', v => { m.notes = v; }, { area: true })),
    h('div', { class: 'sec' }, 'Scale & image'),
    h('div', { class: 'note' }, m.scaleVerified ? 'Scale was calibrated by you.' : 'Scale is an ESTIMATE until you calibrate it. Prints are stamped "DRAFT - SCALE NOT FIELD-VERIFIED" until then.'),
    h('div', { class: 'row' }, btn('Set scale…', () => setTool('calib')), btn('Replace image…', replaceBg), btn('Fit view', fitView)));
}
function countyChecks() {
  const P = S.P, R = [], add = (lvl, txt) => R.push({ lvl, txt });
  const live = P.items.filter(i => i.status !== 'demo');
  const rooms = live.filter(i => i.type === 'room' && i.pts.length >= 3), syms = (k) => live.filter(i => i.type === 'sym' && k.includes(i.kind));
  const nonHab = /bath|toilet|closet|mech|storage|laundry|hall|crawl|utility|furnace|stair|unfinish|wet bar/i;
  const roomArea = r => Math.abs(PB.polyArea(r.pts)) / 144;
  const bbox = r => { const xs = r.pts.map(p => p[0]), ys = r.pts.map(p => p[1]); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; };
  // --- what the county wants shown on the plans (guide p.2)
  const has = (k) => live.some(i => i.type === 'sym' && i.kind === k);
  add(has('furnace') ? 'ok' : 'bad', 'Furnace location shown' + (has('furnace') ? '' : ' (place "Furnace / air handler")'));
  add(has('wh') ? 'ok' : 'bad', 'Water heater location shown' + (has('wh') ? '' : ' (place "Water heater")'));
  add(live.some(i => i.type === 'stair') ? 'ok' : 'bad', 'Stairs shown');
  const wins = live.filter(i => i.type === 'window'), noSize = wins.filter(w => !w.ht);
  add(wins.length && !noSize.length ? 'ok' : 'warn', wins.length ? (noSize.length ? noSize.length + ' window(s) missing a height - the guide wants all existing windows shown WITH sizes' : 'All windows have sizes (check them against the schedule on G1.0)') : 'No windows drawn - existing windows must be shown with sizes');
  add(has('panel') || has('subpanel') ? 'ok' : 'warn', 'Electrical panel location ' + (has('panel') || has('subpanel') ? 'shown' : 'not shown (the county sample shows it)'));
  const tt = PB.areaTotals(P);
  add(rooms.length ? 'info' : 'bad', rooms.length ? 'Totals: ' + Math.round(tt.fin) + ' SF finished, ' + Math.round(tt.unf) + ' SF unfinished (prints on A2.0 and G1.0). Every room/space must be labeled, including unfinished ones.' : 'No rooms labeled yet - label every room and unfinished area');
  for (let i = 0; i < rooms.length; i++) for (let j = 0; j < rooms.length; j++) if (i !== j) { const c = PB.polyCentroid(rooms[i].pts); if (PB.pointInPoly(c, rooms[j].pts) && rooms[i].status === 'new' && rooms[j].status === 'existing') { add('warn', '"' + (rooms[i].name || 'room') + '" sits inside existing room "' + (rooms[j].name || 'room') + '" - totals double-count unless you mark the old room Demolish or reshape it to the remaining unfinished area'); } }
  add(S.P.meta.scaleVerified ? 'ok' : 'bad', S.P.meta.scaleVerified ? 'Scale calibrated' : 'Scale not calibrated against a field measurement');
  add('info', 'Septic: ' + (P.meta.septic ? 'flagged ON - prints on G1.0.' : 'not flagged (Project tab).') + ' The guide wants septic noted on the drawings and requires Douglas County Health Department approval if you add a bedroom.');
  // --- rooms (guide p.5)
  rooms.forEach(r => {
    const nm = r.name || '(unnamed)', a = roomArea(r), bb = bbox(r), mn = Math.min(bb[0], bb[1]), isBed = /bed/i.test(nm), hab = isBed || (!nonHab.test(nm) && PB.roomFinished(r) && !!r.name);
    if (hab) {
      if (a < 70) add('bad', nm + ': ' + Math.round(a) + ' SF - habitable rooms must be at least 70 SF');
      if (mn < 84) add('bad', nm + ': narrowest side ' + fmt(mn, 2) + ' - must be at least 7\'-0" in any horizontal dimension (bounding-box estimate)');
      if (!r.ceil) add('warn', nm + ': ceiling height not entered (7\'-0" min; nothing lower than 6\'-4" under beams/ducts)'); else if (r.ceil < 84) add('bad', nm + ': ceiling ' + fmt(r.ceil, 2) + ' < 7\'-0"');
    } else if (/bath|toilet|laundry/i.test(nm)) { if (r.ceil && r.ceil < 80) add('bad', nm + ': ceiling ' + fmt(r.ceil, 2) + ' < 6\'-8"'); }
    if (isBed) {
      const eg = live.filter(w => w.type === 'window' && w.egress && (PB.pointInPoly([w.x, w.y], r.pts) || PB.polyDist([w.x, w.y], r.pts) <= (w.t || 10) / 2 + (S.P.meta.furring || 0) + 6))   // window sits on the concrete; the room is drawn to the finished face;
      add(eg.length ? 'ok' : 'bad', nm + ': ' + (eg.length ? 'egress window ' + eg.map(w => w.tag || '').join(' ') + ' in this bedroom' : 'no emergency egress window in this bedroom (window or door to outside required in every basement bedroom)'));
      const sm = syms(['smoke', 'smokeco']).filter(s => PB.pointInPoly([s.x, s.y], r.pts));
      add(sm.length ? 'ok' : 'bad', nm + ': ' + (sm.length ? 'smoke alarm inside' : 'needs a smoke alarm inside the bedroom'));
      const doors = live.filter(d => d.type === 'door' && PB.polyDist([d.x, d.y], r.pts) <= 18), cos = syms(['co', 'smokeco']);
      const ref = doors.length ? doors.map(d => [d.x, d.y]) : [PB.polyCentroid(r.pts)];
      const near = cos.some(c => ref.some(p => D([c.x, c.y], p) <= 180));
      add(near ? 'ok' : 'bad', nm + ': ' + (near ? 'CO alarm within 15\' of the bedroom entrance' : 'needs a CO alarm within 15\' of the bedroom entrance (or a combo smoke/CO unit)'));
    }
  });
  // --- smoke alarm clearances (guide p.6)
  const sm = syms(['smoke', 'smokeco']), vents = syms(['supply', 'returng', 'fan']);
  sm.forEach(s => { const v = vents.find(v => D([s.x, s.y], [v.x, v.y]) < 36); if (v) add('bad', 'A smoke alarm is within 36" of a ' + PB.SYMBOLS[v.kind].name.toLowerCase() + ' (min 36")'); });
  // --- egress windows (guide p.8-10)
  live.filter(i => i.type === 'window' && i.egress).forEach(w => { const c = PB.egressCheck(w); add(c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'warn', (w.tag || 'Egress window') + ': ' + (c.area ? c.area.toFixed(2) + ' SF net clear. ' : '') + (c.note || c.issues.join('; ') || 'meets 5.7 SF / 24" x 20" / 44" sill')); });
  syms(['well']).forEach(w => { const a = w.w * w.d / 144, mn = Math.min(w.w, w.d), probs = []; if (a < 9) probs.push(a.toFixed(1) + ' SF < 9 SF'); if (mn < 36) probs.push('projection/width ' + fmt(mn, 2) + ' < 36"'); add(probs.length ? 'warn' : 'ok', 'Window well ' + fmt(w.w, 2) + ' x ' + fmt(w.d, 2) + (probs.length ? ': ' + probs.join(', ') + ' (a pre-existing well with a 24" projection is accepted if all other egress conditions are met). Ladder required if deeper than 44".' : ' meets 9 SF / 36". Ladder required if deeper than 44".')); });
  // --- panelboards (guide p.22)
  const ignore = ['outlet', 'gfci', 'outlet240', 'switch1', 'switch3', 'dimmer', 'light', 'recessed', 'smoke', 'co', 'smokeco', 'supply', 'returng', 'exhaust', 'fan', 'drain'];
  live.filter(i => i.type === 'sym' && (i.kind === 'panel' || i.kind === 'subpanel')).forEach(pn => {
    const nm = pn.label || PB.SYMBOLS[pn.kind].name;
    const badRoom = rooms.find(r => /bath|toilet|closet/i.test(r.name || '') && (PB.pointInPoly([pn.x, pn.y], r.pts) || PB.polyDist([pn.x, pn.y], r.pts) < 8));
    if (badRoom) add('bad', nm + ' is in "' + badRoom.name + '" - panelboards are not allowed in bathrooms, toilet rooms or clothes closets');
    const r = pn.rot || 0, f = [-Math.sin(r), Math.cos(r)], c = [pn.x + f[0] * (pn.d / 2 + 18), pn.y + f[1] * (pn.d / 2 + 18)], tall = Math.abs(Math.cos(r)) > 0.5;
    const sw = tall ? 30 : 36, sh = tall ? 36 : 30, ws = { x0: c[0] - sw / 2, x1: c[0] + sw / 2, y0: c[1] - sh / 2, y1: c[1] + sh / 2 };
    const hit = live.filter(i => i !== pn && ['box', 'sym', 'wall', 'stair'].includes(i.type) && !i.furr && !(i.type === 'sym' && ignore.includes(i.kind))).filter(i => { const bb = PB.itemBounds(i); return bb && bb.x1 > ws.x0 + 0.5 && bb.x0 < ws.x1 - 0.5 && bb.y1 > ws.y0 + 0.5 && bb.y0 < ws.y1 - 0.5; });
    add(hit.length ? 'bad' : 'ok', nm + ': ' + (hit.length ? 'something is inside the 30" x 36" working space in front of it (' + hit.map(i => i.label || i.type).join(', ') + ')' : '30" x 36" working space in front is clear') + '. Also needs 6\'-6" headroom, a light, a door that opens 90° and no storage there; not over stair steps.');
  });
  // --- stairs (guide p.5)
  live.filter(i => i.type === 'stair').forEach(st => { const t = st.run / Math.max(1, st.n); add(t >= 10 ? 'ok' : 'bad', 'Stair tread ~' + fmt(t, 8) + ' (min 10" with nosing / 11" without; max riser 7 3/4" - measure the real risers; headroom 6\'-8"; handrail 34"-38")'); });
  return R;
}
function panelChecks(b) {
  const add = (...n) => n.forEach(x => b.append(x));
  add(h('div', { class: 'note', style: 'margin-top:0' }, 'Checked against the Douglas County Basement Finish Requirement Guide (6/30/2023: 2021 IRC, 2018 IECC, 2023 NEC). These are automatic checks of what you drew - a reminder aid, not an approval. The county reviewer decides.'));
  const order = { bad: 0, warn: 1, ok: 2, info: 3 }, R = countyChecks().sort((a, c) => order[a.lvl] - order[c.lvl]);
  const nb = R.filter(r => r.lvl === 'bad').length, nw = R.filter(r => r.lvl === 'warn').length;
  add(h('div', { class: 'sec' }, 'Automatic checks - ' + nb + ' problem' + (nb === 1 ? '' : 's') + ', ' + nw + ' warning' + (nw === 1 ? '' : 's')));
  R.forEach(r => add(h('div', { class: 'checkrow' }, h('span', { class: 'pill ' + (r.lvl === 'ok' ? 'ok' : r.lvl === 'bad' ? 'bad' : 'na') }, { ok: 'OK', bad: 'FIX', warn: 'CHECK', info: 'INFO' }[r.lvl]), h('span', null, r.txt))));
  const sec = (title, items) => h('details', { style: 'margin-top:8px' }, h('summary', { style: 'cursor:pointer;font-weight:600' }, title), h('ul', { class: 'plain' }, items.map(t => h('li', null, t))));
  add(h('div', { class: 'sec' }, 'Manual checks (I cannot see these in a 2D drawing)'),
    sec('Mechanical / appliances (guide p.18-20)', ['30" x 30" clear floor space at the front/control side of the furnace and water heater; any door at least 6" from the appliance when closed.', 'Door to the furnace room at least 24" wide and big enough to remove the largest appliance.', 'Access to the mechanical room cannot be from, or take combustion air from, a bedroom, bathroom, storage closet or toilet room.', 'Extra return air required when finishing: at least 100 sq in.', 'Unfinished mechanical room: a light and a GFCI outlet.', 'Fuel-burning appliances (non-direct-vent): two permanent openings to outside, one within 12" of the top and one within 12" of the bottom; 1 sq in per 2,000 BTU/h horizontal or per 4,000 BTU/h vertical (total input of all appliances in the room).', 'Mechanical room with outside combustion air: walls/ceiling R-15/19, gasketed door, R-8 duct insulation, R-3 water pipes.', 'Dryer exhaust 35\' max (less 2\'-6" per 45° and 5\' per 90°), to outside with backdraft damper, no screen.']),
    sec('Plumbing (guide p.20-21)', ['21" clear in front of sinks and toilets; 24" in front of a shower opening; 15" from toilet centerline to the wall or next fixture on each side.', 'Shower at least 30" x 30", hinged doors open outward, safety glazing, scald-resistant valve (120°F max).', 'Under-slab plumbing suspended 3" above ground; inspected before concrete/floor sheathing.', 'Trap sizes: shower 2", tub 1 1/2", lavatory 1 1/4", floor drain 2", washer standpipe 2".', 'Bath fan 50 CFM, 4" duct to outdoors, unless there is a 1.5 sq ft operable window.']),
    sec('Electrical (guide p.22-25)', ['Panel: 30" wide (or panel width) x 36" deep clear workspace, 6\'-6" high, never storage; not in a closet, bathroom or over stair steps; a light; door opens 90°+.', 'AFCI breakers on habitable-room circuits, lighting, receptacles and smoke-alarm circuits; GFCI in bathrooms (no AFCI required there).', 'Bathroom: dedicated 20 A circuit (receptacles, lights, fan only); receptacle within 36" of each sink.', 'Receptacles: none more than 6\' from one along the wall line; any wall 2\' or longer; hallways over 10\' get one; tamper-resistant.', 'Each unfinished area: a GFCI receptacle. Within 25\' of HVAC equipment: a GFCI receptacle.', 'A switched light in every room, hall, stairway, storage area and near HVAC equipment; stair switches at top and bottom (6+ risers).', 'No receptacles or lights inside the 3\' x 8\' zone around a tub/shower (wet-rated light allowed over a shower).']),
    sec('Framing / construction (guide p.11-17)', ['Non-bearing walls on the slab: allow 3" of slab movement at the top or bottom of the wall.', 'Fire blocking at ceiling/floor and every 10\' vertically and horizontally, at soffits and drop ceilings, beside stair stringers, around pipes and ducts.', 'Draftstopping when the ceiling is not tight to the joists: no concealed space over 1,000 SF.', 'Hallways at least 36" wide finished.', 'Under-stair closet: 1/2" gypsum on all enclosed surfaces.', 'Insulation: R-15 continuous or R-19 batt on basement walls, vapor retarder on the warm side. Existing builder insulation of R-11 continuous may be accepted.', 'Notching/drilling joists: notch under 1/6 depth and never in the middle third; holes under 1/3 depth and 2" from the edges.']),
    sec('Inspections in order (guide p.3-4)', ['Underground plumbing → electrical slab (if any) → rough electric → rough frame (not before rough electric) → gas line → insulation → shower pan → drywall → final electric → final building.']));
}
function updateBanner() {
  const bn = $('#banner'); if (!S.P) return;
  if (S.P.meta.scaleVerified || !S.P.bg) { bn.hidden = true; return; }
  bn.hidden = false; bn.innerHTML = '';
  bn.append(h('span', null, '⚠ The scale of the picture is an estimate. Measure something real in the basement (a wall, the full length) and calibrate before you rely on any dimension.'), h('button', { onclick: () => setTool('calib') }, 'Set scale…'));
}
function syncTitle() { document.title = (S.P && S.P.meta.name ? S.P.meta.name + ' - ' : '') + 'Basement Planner'; }

/* ================= print ================= */
function printDialog() {
  const m = S.P.meta; const sheetChecks = {}, hasPlan = S.P.items.length > 0;
  const body = h('div', null,
    h('p', { class: 'note' }, 'Builds a set of sheets from your drawing: existing/demolition plan, proposed plan, electrical, plumbing/HVAC and notes/schedules. The background picture is never printed - only what you drew. Then choose "Save as PDF" (or your printer) in the browser print dialog.'),
    h('div', { class: 'field' }, h('label', null, 'Sheets'), h('div', null, PB.SHEETS.map(s => { const c = h('input', { type: 'checkbox', checked: true }); sheetChecks[s.key] = c; return h('div', { class: 'layerrow' }, c, h('span', null, s.no + '  ' + s.title.replace('\n', ' '))); }))),
    fld('Paper size', (() => { const s = h('select', null, Object.keys(PB.PAPERS).map(k => h('option', { value: k }, PB.PAPERS[k].name))); s.value = m.paper || 'tabloid'; s.id = 'prPaper'; return s; })(), 'Ask your county what size they accept. 11x17 and 24x36 are common; Letter is fine for small jobs.'),
    fld('Color', (() => { const s = h('select', { id: 'prColor' }, h('option', { value: 'bw' }, 'Black & white (recommended for submittal)'), h('option', { value: 'color' }, 'Color')); s.value = m.bw === false ? 'color' : 'bw'; return s; })()),
    h('p', { class: 'note' }, S.P.meta.scaleVerified ? '' : '⚠ Scale is not calibrated yet; sheets will be stamped DRAFT.'));
  modal('Print / PDF', body, [{ label: 'Cancel' }, { label: 'Download PNGs', fn: () => { generate(false); return true; } }, { label: 'Build sheets and print', primary: true, fn: () => { generate(true); return true; } }], { wide: false });
  function generate(print) {
    const keys = PB.SHEETS.filter(s => sheetChecks[s.key].checked); if (!keys.length) { toast('Pick at least one sheet'); return; }
    m.paper = $('#prPaper').value; m.bw = $('#prColor').value === 'bw'; markDirty();
    const paper = PB.PAPERS[m.paper], root = $('#printRoot'); root.innerHTML = '';
    toast('Building sheets…', 8000);
    setTimeout(() => {
      const imgs = []; let pending = keys.length;
      keys.forEach((sh, idx) => {
        const cvs = PB.renderSheet(S.P, sh, { paper, bw: m.bw, bgSize: S.img ? [S.img.naturalWidth, S.img.naturalHeight] : null }, (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; });
        sh.__s = cvs.pbScale;
        cvs.toBlob(blob => {
          const url = URL.createObjectURL(blob);
          if (print) { const im = new Image(); im.style.width = paper.w + 'in'; im.style.height = paper.h + 'in'; im.src = url; imgs[idx] = im; im.onload = done; }
          else { const a = h('a', { href: url, download: fileName() + '_' + sh.no + '.png' }); document.body.append(a); a.click(); a.remove(); done(); }
        }, 'image/png');
      });
      function done() {
        if (--pending > 0) return;
        $('#toast').hidden = true;
        const small = keys.filter(k => k.plan && k.__s && k.__s < 0.25);
        if (small.length) toast('Heads up: ' + small.map(k => k.no).join(', ') + ' printed smaller than the 1/4" = 1\' scale Douglas County asks for. Choose a larger paper size.', 9000);
        if (!print) return;
        imgs.forEach(im => root.append(im));
        let st = $('#pageStyle'); if (!st) { st = h('style', { id: 'pageStyle' }); document.head.append(st); }
        st.textContent = '@page{size:' + paper.w + 'in ' + paper.h + 'in;margin:0}';
        setTimeout(() => window.print(), 150);
      }
    }, 60);
  }
}
window.addEventListener('afterprint', () => { $('#printRoot').innerHTML = ''; });

/* ================= help ================= */
function helpDialog() {
  const row = (k, t) => h('tr', null, h('td', { style: 'padding:2px 10px 2px 0;white-space:nowrap' }, h('kbd', null, k)), h('td', null, t));
  modal('How this works', h('div', null,
    h('p', null, h('b', null, 'Three views (top left): '), '1 Measure = tape the existing basement, then "Update drawing from measurements". 2 Draw = this plan editor. 3 Materials = shopping list taken off the drawing, with a rigid-foam calculator. 3D view = orbit the model and check soffit headroom.'),
    h('h3', null, 'The workflow that fits a permit set'),
    h('ol', { class: 'plain' },
      h('li', null, h('b', null, 'Calibrate. '), 'Press K, click both ends of something you can tape-measure (e.g. the long interior wall), type the real length. Until you do, the scale is only an estimate.'),
      h('li', null, h('b', null, 'Draw what exists. '), 'With "Draw as: Existing" (key 1) trace walls, windows, stairs, panel, furnace, water heater, posts, beams. The starter file already has the outer walls, stair and two windows traced from your listing image - check them against reality.'),
      h('li', null, h('b', null, 'Mark what goes. '), 'Select an existing wall/fixture and press 3 (Demolish). It prints dashed on the demolition sheet and disappears from the proposed plan.'),
      h('li', null, h('b', null, 'Draw what is new. '), 'Press 2, then walls, doors, windows, rooms, fixtures (left library), dimensions, notes.'),
      h('li', null, h('b', null, 'Print / PDF. '), 'Builds sheets A1.0 (existing & demo), A2.0 (proposed), E1.0 (electrical), M1.0 (plumbing & HVAC), G1.0 (notes & schedules).')),
    h('h3', null, 'Shortcuts'),
    h('table', null,
      row('V H', 'Select / Pan (Space or middle mouse also pans, wheel zooms)'), row('W D N A', 'Wall, Door, Window, Room (Area)'), row('M T L S B', 'Dimension (Measure), Text, Line/run, Stairs, Box'),
      row('1 2 3', 'Draw as Existing / New / Demolish (also changes the selection)'), row('R / F', 'Rotate 90° / flip door hinge (Shift+F flips swing)'), row('G O Q', 'Toggle grid snap / ortho / object snap'),
      row('Shift', 'While drawing: invert Ortho.  Alt: no snapping'), row('Enter', 'Finish a wall/line/room.  Esc cancels'), row('0', 'Fit drawing in window'),
      row('Ctrl+Z / Y', 'Undo / redo'), row('Ctrl+C / V / D', 'Copy / paste / duplicate'), row('Del', 'Delete selection (walls take their doors/windows with them)'), row('Arrows', 'Nudge selection (Shift = 1 ft)'), row('Ctrl+S', 'Save now (also autosaves)')),
    h('h3', null, 'Typing exact lengths'),
    h('p', { class: 'note' }, 'While drawing a wall, line or room, just start typing a number: ', h('code', null, '12\'6"'), ', ', h('code', null, '12-6 1/2'), ' or ', h('code', null, '150'), ' (a bare number means inches). Press Enter and the next point goes that far in the direction of your cursor.'),
    h('h3', null, 'Good to know'),
    h('ul', { class: 'plain' },
      h('li', null, 'A wall is stored by its centre-line and thickness. Pick "Left / Center / Right face" in the Wall options to draw along a face instead (handy for framing against a foundation wall).'),
      h('li', null, 'Doors and windows ride on their wall: move or stretch the wall and they follow.'),
      h('li', null, 'Projects autosave to the projects folder next to the launcher while the server window is running. File > Download project file makes a portable copy.'),
      h('li', null, 'The Checks tab compares your drawing to the Douglas County Basement Finish Requirement Guide (6/30/2023). It catches some things automatically and lists the rest as manual checks - it is not an approval; the county reviewer decides.'))
  ), [{ label: 'Got it', primary: true }], { wide: true });
}

/* ================= init ================= */
function bind() {
  cv.addEventListener('mousedown', onDown); window.addEventListener('mousemove', e => { if (S.drag || e.target === cv) onMove(e); }); window.addEventListener('mouseup', onUp);
  cv.addEventListener('mouseleave', () => { S.mouse.inside = false; requestDraw(); }); cv.addEventListener('mouseenter', () => { S.mouse.inside = true; });
  cv.addEventListener('dblclick', onDbl); cv.addEventListener('wheel', onWheel, { passive: false }); cv.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKeyUp); window.addEventListener('resize', resize);
  $('#floatIn').addEventListener('keydown', onFloatKey);
  $$('#statusSeg button').forEach(b => b.onclick = () => { setStatus(b.dataset.st); if (S.tool === 'select' && S.sel.size) setStatusSel(b.dataset.st); });
  $$('#tabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));
  $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo; $('#btnPrint').onclick = printDialog; $('#btnHelp').onclick = helpDialog;
  $('#zIn').onclick = () => zoomAt(cv.clientWidth / 2, cv.clientHeight / 2, 1.25); $('#zOut').onclick = () => zoomAt(cv.clientWidth / 2, cv.clientHeight / 2, 0.8); $('#zFit').onclick = fitView;
  $$('#viewSeg button').forEach(b => b.onclick = () => setView(b.dataset.view)); $('#btnApplyField').onclick = applyFieldDialog;
  $('#tgGrid').onclick = () => toggleSnap('grid'); $('#tgObj').onclick = () => toggleSnap('obj'); $('#tgOrtho').onclick = () => toggleSnap('ortho');
  $('#gridSize').onchange = e => { S.snap.size = +e.target.value; requestDraw(); };
  const fm = $('#fileMenu'); $('#btnFile').onclick = e => { e.stopPropagation(); fm.hidden = !fm.hidden; }; document.addEventListener('click', () => { fm.hidden = true; });
  $$('#fileMenu button').forEach(b => b.onclick = () => ({ new: newBlank, open: openDialog, save: saveNow, export: exportFile, import: importFile, bgimg: replaceBg, example: loadExample })[b.dataset.act](b.dataset.file));
  window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });   // dirty is cleared only by a successful disk save
}
async function init() {
  buildTools(); buildLib(); bind(); syncSnapUI(); document.body.dataset.view = 'draw'; resize(); setTool('select');
  await API.ping();
  let loaded = false;
  if (API.ok) { try { const list = await API.list(); if (list.length) { setProject(await API.load(list[0].name), list[0].name); toast('Opened "' + list[0].name + '" (most recent). File > Open lists the others.', 4000); loaded = true; } } catch (e) { /* fall through */ } }
  if (!loaded) { try { const ls = localStorage.getItem('pb.autosave'); if (ls) { setProject(JSON.parse(ls), localStorage.getItem('pb.autosave.file') || null); loaded = true; } } catch (e) { /* ignore */ } }
  if (!loaded) { try { const r = await fetch('default-project.json'); setProject(await r.json()); loaded = true; if (API.ok) { markDirty(); } } catch (e) { setProject(PB.newProject()); } }
  $('#saveState').textContent = API.ok ? 'Autosave to projects folder: on' : 'Server not running - autosaving in this browser only';
  let seen = false; try { seen = localStorage.getItem('pb.seenHelp'); } catch (e) { /* ignore */ }
  if (!seen) { try { localStorage.setItem('pb.seenHelp', '1'); } catch (e) { /* ignore */ } helpDialog(); }
}
window.PBApp = { S, API, setTool, commit, undo, redo, fitView, deleteSel, helpDialog, printDialog, setView, markDirty, toast, modal, h, fileName, field: fieldBridge };
init();
})();
