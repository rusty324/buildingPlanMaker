/* Basement Planner - apply field measurements (Measure view) to the drawing. No DOM, runs in Node too.
   Field frame: origin = corner A (SW interior concrete corner of the left lobe), x east, y north, inches.
   Drawing (world) frame: inches, +x right, +y down. world = A_w + (x, -y). */
(function (G) {
'use strict';
const PB = G.PB || (typeof require !== 'undefined' ? require('./core.js') : null);
const W_NAMES = {
  left: 'Left wall (A up to NW corner)', lobeS: 'Lobe south wall (A to B)', lobeE: 'Lobe east wall (B up to stair box)',
  stairRun: 'Stair run, bottom step to top', northL: 'North wall, left section', jog: 'North jog (step toward top wall)',
  northR: 'North wall, right section', east: 'East wall', southR: 'South wall, right section', overall: 'Overall width (left wall to east wall)'
};
const r2 = v => Math.round(v * 100) / 100;

/* Offset a closed polygon: every edge moves by d along the normal that points away from the polygon (d<0 = inward). */
function offsetPoly(pts, d) {
  const n = pts.length, lines = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], L = PB.dist(a, b) || 1e-9, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    let nr = [-u[1], u[0]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (PB.pointInPoly([mid[0] + nr[0] * 0.5, mid[1] + nr[1] * 0.5], pts)) nr = [-nr[0], -nr[1]];   // nr now points outward
    lines.push({ p: [a[0] + nr[0] * d, a[1] + nr[1] * d], u });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const L1 = lines[(i + n - 1) % n], L2 = lines[i], c = L1.u[0] * L2.u[1] - L1.u[1] * L2.u[0];
    if (Math.abs(c) < 1e-9) { out.push(L2.p.slice()); continue; }
    const t = ((L2.p[0] - L1.p[0]) * L2.u[1] - (L2.p[1] - L1.p[1]) * L2.u[0]) / c;
    out.push([L1.p[0] + L1.u[0] * t, L1.p[1] + L1.u[1] * t]);
  }
  return out;
}

/* Foundation outline (interior concrete faces) in the field frame, from measured lengths, falling back to the plan corners. */
function fieldOutline(calc) {
  const C = {}; (calc.corners || []).forEach(k => { C[k[0]] = [k[1], k[2]]; });
  const wl = {}; (calc.walls || []).forEach(w => { wl[w.name] = w; });
  const m = key => { const w = wl[W_NAMES[key]]; return w && w.conc != null ? w.conc : null; };
  const used = [], est = [], warnings = [];
  const pick = (key, plan) => { const v = m(key); if (v != null) { used.push(key); return v; } est.push(key); return plan; };
  const yL = pick('left', C.L ? C.L[1] : 292.6);
  const xB = pick('lobeS', C.B ? C.B[0] : 188.8);
  const xK = pick('northL', C.K ? C.K[0] : 199.1);
  const jog = pick('jog', C.J && C.K ? C.J[1] - C.K[1] : 20.6);
  const east = pick('east', C.I && C.H ? C.I[1] - C.H[1] : 212.4);
  const nr = m('northR'), ow = m('overall');
  let W;
  if (ow != null) {
    W = ow; used.push('overall');
    if (nr != null) { const d = xK + nr - ow; if (Math.abs(d) > 0.5) warnings.push('North wall left + right = ' + PB.fmtFtIn(xK + nr, 8) + ' but the overall width is ' + PB.fmtFtIn(ow, 8) + ' (' + (d > 0 ? '+' : '') + r2(d) + '"). Using the overall width; re-measure if that is more than about 1".'); used.push('northR'); }
  } else if (nr != null) { W = xK + nr; used.push('northR'); }
  else { W = C.I ? C.I[0] : 422.6; est.push('overall'); }
  const yS = yL + jog - east;                    // south wall line (right section), interior face
  if (yS <= 0) warnings.push('Left wall + jog - east wall comes out at ' + r2(yS) + '": the south wall line would be south of corner A. Check those three lengths.');
  const lobeE = m('lobeE'); if (lobeE != null && lobeE > yS + 1) warnings.push('Lobe east wall (' + r2(lobeE) + '") is longer than the distance to the south wall line (' + r2(yS) + '").');
  const sr = m('southR'); if (sr != null && (sr > W - xB)) warnings.push('South wall right section (' + r2(sr) + '") is longer than the space between the lobe and the east wall (' + r2(W - xB) + '").');
  const pts = [[0, 0], [xB, 0], [xB, yS], [W, yS], [W, yL + jog], [xK, yL + jog], [xK, yL], [0, yL]];
  return { pts, used, est, warnings, W, yL, jog };
}

function interiorSW(P) {   // interior face corner of the existing foundation that is furthest south-west (= field corner A)
  const lp = PB.foundationLoop(P); if (!lp) return null;
  const t = lp.walls.reduce((s, w) => s + w.t, 0) / lp.walls.length;
  const inner = offsetPoly(lp.pts, -t / 2);
  let best = null; inner.forEach(p => { if (!best || p[0] - p[1] < best[0] - best[1]) best = p; });
  return { p: best, t };
}

function fieldToLayout(P, calc, o) {
  o = o || {};
  const R = { summary: [], warnings: [], done: [], scaleVerified: false, bgImg: null };
  const out = fieldOutline(calc); R.warnings.push(...out.warnings);
  const sw = interiorSW(P), cal = calc.cal || { ox: 148, oy: 775, ipp: 0.429 };
  let Aw, t = 10;
  if (sw) { Aw = sw.p; t = Math.round(sw.t * 4) / 4; }
  else if (P.bg) Aw = [P.bg.x + cal.ox * P.bg.scale, P.bg.y + cal.oy * P.bg.scale];
  else Aw = [24, 24 + out.yL + out.jog];
  const toW = (x, y) => [Aw[0] + x, Aw[1] - y];
  const fmt = v => PB.fmtFtIn(v, 8);
  const lab = k => W_NAMES[k].replace(/ \(.*\)$/, '').toLowerCase();

  // ---- foundation walls
  const inner = out.pts.map(p => toW(p[0], p[1])), center = offsetPoly(inner, t / 2);
  R.summary.push('Foundation: ' + center.length + ' concrete walls, ' + t + '" thick. Measured: ' + (out.used.map(lab).join(', ') || 'none') + '. Plan estimate: ' + (out.est.map(lab).join(', ') || 'none') + '. Overall width ' + fmt(out.W) + '.');
  if (out.used.length >= 3) R.scaleVerified = true;
  R.measuredWalls = out.used.length;
  let newWalls = [];
  if (o.walls) {
    const lp = PB.foundationLoop(P);
    const old = lp ? lp.walls.slice() : P.items.filter(i => i.type === 'wall' && i.status === 'existing' && i.t >= 8 && !i.furr);
    const taken = new Set();
    for (let i = 0; i < center.length; i++) {
      let a = center[i], b = center[(i + 1) % center.length];
      const L = PB.dist(a, b), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let best = null, bd = 72;
      old.forEach(w => {
        if (taken.has(w)) return;
        const wl = PB.dist(w.a, w.b) || 1e-9, wu = [(w.b[0] - w.a[0]) / wl, (w.b[1] - w.a[1]) / wl];
        if (Math.abs(wu[0] * u[0] + wu[1] * u[1]) < 0.9) return;
        const d = PB.dist(mid, [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]); if (d < bd) { bd = d; best = w; }
      });
      if (best) {
        taken.add(best);
        const bu = [best.b[0] - best.a[0], best.b[1] - best.a[1]]; if (bu[0] * u[0] + bu[1] * u[1] < 0) { const s = a; a = b; b = s; }   // keep the wall's direction so hosted windows stay on the same side
        best.a = a.slice(); best.b = b.slice(); best.t = t; best.fm = 'foundation'; newWalls.push(best);
      } else {
        const w = { id: PB.nextId(P), type: 'wall', status: 'existing', a: a.slice(), b: b.slice(), t, fm: 'foundation' };
        P.items.push(w); newWalls.push(w);
      }
    }
    const gone = old.filter(w => !taken.has(w));
    if (gone.length) {
      const ids = new Set(gone.map(w => w.id));
      P.items = P.items.filter(i => !ids.has(i.id));
      P.items.forEach(it => { if ((it.type === 'door' || it.type === 'window') && ids.has(it.wid)) hostOn(it, [it.x, it.y], newWalls); });
    }
    PB.syncHosted(P); R.done.push('foundation walls');
  } else newWalls = PB.foundationLoop(P) ? PB.foundationLoop(P).walls : [];

  // ---- features
  const F = (calc.features || []).filter(f => f.x != null && f.y != null);
  const placed = [], skipped = [];
  const furn = {};
  F.forEach(f => {
    const n = f.name || '', p = toW(f.x, f.y), sz = f.size;
    if (/furnace/i.test(n)) { if (/\bNE\b/.test(n)) furn.ne = p; else furn.sw = p; return; }   // case-sensitive: "corner" contains "ne"
    if (/window/i.test(n)) { if (o.features) placeWindow(P, f, p, newWalls.length ? newWalls : P.items.filter(i => i.type === 'wall')); placed.push(n); return; }
    let kind = null, w = null, d = null, dx = 0;
    if (/radon/i.test(n)) kind = 'radon';
    else if (/column|post|lally/i.test(n)) { kind = 'post'; if (sz) w = d = sz; }
    else if (/sub ?panel/i.test(n)) kind = 'subpanel';
    else if (/panel/i.test(n)) kind = 'panel';
    else if (/water heater/i.test(n)) { kind = 'wh'; if (sz) w = d = sz; }
    if (!kind) { skipped.push(n); return; }
    if (o.features) {
      const it = symFor(P, kind, p, n);
      if (w) { it.w = w; it.d = d; }
      if (/left edge/i.test(n)) dx = (it.w || PB.SYMBOLS[kind].w) / 2;   // measured to the left edge of the box
      it.x = p[0] + dx; it.y = p[1]; it.fm = n;
    }
    placed.push(n);
  });
  if (furn.sw || furn.ne) {
    if (o.features) {
      const it = symFor(P, 'furnace', furn.sw || furn.ne, 'Furnace');
      if (furn.sw && furn.ne) { it.x = (furn.sw[0] + furn.ne[0]) / 2; it.y = (furn.sw[1] + furn.ne[1]) / 2; it.w = Math.abs(furn.ne[0] - furn.sw[0]) || it.w; it.d = Math.abs(furn.ne[1] - furn.sw[1]) || it.d; it.rot = 0; }
      else { const c = furn.sw || furn.ne, s = furn.sw ? 1 : -1; it.x = c[0] + s * (it.w || 24) / 2; it.y = c[1] - s * (it.d || 30) / 2; }
      it.fm = 'Furnace';
    }
    placed.push(furn.sw && furn.ne ? 'Furnace (both corners)' : 'Furnace (one corner; size kept)');
  }
  // stair run / width from measurements (position is not moved)
  const run = (calc.walls || []).find(w => w.name === W_NAMES.stairRun), sf = (calc.features || []).find(f => /stair/i.test(f.name || ''));
  const st = P.items.find(i => i.type === 'stair');
  if (st && ((run && run.meas != null) || (sf && sf.size))) {
    if (o.features) { if (run && run.meas != null) st.run = run.meas; if (sf && sf.size) st.w = sf.size; }
    placed.push('Stairs (run/width; position unchanged)');
  }
  const unmeasured = (calc.features || []).filter(f => f.x == null || f.y == null).map(f => f.name);
  R.summary.push('Features placed at measured spots: ' + (placed.join(', ') || 'none') + '.' + (unmeasured.length ? ' Not measured yet (left where drawn): ' + unmeasured.join(', ') + '.' : ''));
  if (skipped.length) R.warnings.push('No drawing symbol for: ' + skipped.join(', ') + ' (add them by hand).');
  if (o.features && placed.length) R.done.push('features');

  // ---- ceiling height
  const ceils = (calc.heights || []).filter(h => h.item === 'Ceiling').map(h => h.h);
  if (ceils.length) {
    const fin = Math.min(...ceils) - 0.5;      // measured to the joists; 1/2" drywall ceiling below that
    R.summary.push('Ceiling: lowest measured ' + fmt(Math.min(...ceils)) + ' to the joists, so ' + fmt(fin) + ' finished with a 1/2" drywall ceiling.');
    if (o.ceiling) {
      const prev = P.meta.ceiling == null ? 96 : P.meta.ceiling; P.meta.ceiling = fin;
      P.items.forEach(r => { if (r.type === 'room' && (r.ceil === prev || r.ceil == null)) r.ceil = fin; });
      R.done.push('ceiling height');
    }
  } else R.summary.push('Ceiling: no "Ceiling" height measured yet; default left at ' + fmt(P.meta.ceiling == null ? 96 : P.meta.ceiling) + '.');

  // ---- furring depth
  const ins = calc.ins || {}, sides = ['W', 'S', 'E', 'N'].map(k => ins[k] && ins[k].used).filter(v => v != null);
  const B = o.build;   // planned wall build-up from the Materials view (foam, gap, stud), if any
  if (B && !B.keepBlanket) {
    const Fd = Math.ceil((B.ci + B.gap + B.stud + 0.5) * 4) / 4;
    R.summary.push('Furring: ' + (B.ci ? fmt(B.ci) + ' foam + ' : '') + (B.gap ? fmt(B.gap) + ' gap + ' : '') + fmt(B.stud) + ' stud + 1/2" drywall = ' + fmt(Fd) + ' from concrete to finished face (wall build-up chosen in Materials; the old blanket comes off).');
    if (o.furring) { PB.applyFurring(P, Fd); R.done.push('furring walls'); }
  } else if (sides.length) {
    const st = B ? B.stud : 3.5, avg = sides.reduce((a, b) => a + b, 0) / sides.length, Fd = Math.ceil((avg + st + 0.5) * 4) / 4;
    R.summary.push('Furring: insulation kept, averages ' + fmt(avg) + ', + ' + fmt(st) + ' stud + 1/2" drywall = ' + fmt(Fd) + ' from concrete to finished face.');
    if (o.furring) { PB.applyFurring(P, Fd); R.done.push('furring walls'); }
  }

  // ---- background picture
  if (P.bg && cal && cal.ipp) {
    R.bgImg = { scale: cal.ipp, x: Aw[0] - cal.ox * cal.ipp, y: Aw[1] - cal.oy * cal.ipp };
    if (o.image) { Object.assign(P.bg, R.bgImg); R.done.push('background picture'); }
  }
  if (o.walls && R.scaleVerified) P.meta.scaleVerified = true;
  PB.syncHosted(P);
  return R;
}

function hostOn(it, p, walls) {
  let best = null, bd = Infinity;
  walls.forEach(w => { const pr = PB.segProj(p, w.a, w.b); if (pr.d < bd) { bd = pr.d; best = { w, pr }; } });
  if (!best) { it.wid = null; return; }
  it.wid = best.w.id; it.s = best.pr.t * PB.dist(best.w.a, best.w.b);
}
/* Only ever move the item this feature placed before (fm tag), or an EXISTING item nobody has claimed yet -
   never something the user drew as new work. */
function symFor(P, kind, p, key) {
  const mine = P.items.find(i => i.type === 'sym' && i.kind === kind && i.fm === key);
  if (mine) return mine;
  let best = null, bd = Infinity;
  P.items.forEach(i => { if (i.type === 'sym' && i.kind === kind && i.status === 'existing' && !i.fm) { const d = PB.dist([i.x, i.y], p); if (d < bd) { bd = d; best = i; } } });
  if (best) return best;
  const def = PB.SYMBOLS[kind], it = { id: PB.nextId(P), type: 'sym', kind, status: 'existing', x: p[0], y: p[1], rot: 0, w: def.w, d: def.d };
  P.items.push(it); return it;
}
function placeWindow(P, f, p, walls) {
  let win = P.items.find(i => i.type === 'window' && i.fm === f.name) || null, bd = 72;
  if (!win) P.items.forEach(i => { if (i.type === 'window' && i.status === 'existing' && !i.fm) { const d = PB.dist([i.x, i.y], p); if (d < bd) { bd = d; win = i; } } });
  if (!win) {
    let m = 0; P.items.forEach(i => { const mm = i.tag && /^W(\d+)$/.exec(i.tag); if (mm) m = Math.max(m, +mm[1]); });
    win = { id: PB.nextId(P), type: 'window', status: 'existing', w: f.size || 36, ht: 48, sill: 44, tag: 'W' + (m + 1), x: p[0], y: p[1], rot: 0, t: 10 };
    P.items.push(win);
  }
  if (f.size) win.w = f.size;
  hostOn(win, p, walls); win.fm = f.name;
}

Object.assign(PB, { fieldToLayout, fieldOutline, offsetPoly });
if (typeof module !== 'undefined' && module.exports) module.exports = PB;
})(typeof window !== 'undefined' ? window : globalThis);
