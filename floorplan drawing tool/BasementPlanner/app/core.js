/* Basement Planner - core: units, geometry, symbol library, renderer, sheet composer.
   World units = inches. +x right, +y down (same as the image). No DOM access in here
   except via the canvas/context objects that are passed in, so it also runs in tests. */
(function (G) {
'use strict';
const TAU = Math.PI * 2;
const PB = {};

/* ============================ units ============================ */
function gcd(a, b) { return b ? gcd(b, a % b) : a; }

function fmtFtIn(inches, denom) {
  denom = denom || 4;
  if (!isFinite(inches)) return '';
  const neg = inches < 0;
  const units = Math.round(Math.abs(inches) * denom);
  const whole = Math.floor(units / denom);
  const fr = units % denom;
  const ft = Math.floor(whole / 12);
  const inn = whole % 12;
  let frs = '';
  if (fr) { const g = gcd(fr, denom); frs = (fr / g) + '/' + (denom / g); }
  let inStr = inn ? (frs ? inn + ' ' + frs : String(inn)) : (frs || '0');
  let out;
  if (ft > 0) out = ft + "'-" + inStr + '"';
  else out = inStr + '"';
  return (neg ? '-' : '') + out;
}

function parseLen(s) {
  if (s == null) return null;
  s = String(s).trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"').replace(/\s+/g, ' ');
  if (!s) return null;
  function inchPart(t) {
    t = t.trim().replace(/"$/, '').replace(/(inches|inch|in)$/, '').trim();
    if (t === '') return 0;
    let m = t.match(/^(\d+(?:\.\d+)?)\s+(\d+)\s*\/\s*(\d+)$/);
    if (m) return parseFloat(m[1]) + (+m[2]) / (+m[3]);
    m = t.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (m) return (+m[1]) / (+m[2]);
    if (/^\d+(?:\.\d+)?$/.test(t)) return parseFloat(t);
    return NaN;
  }
  const q = s.indexOf("'");
  if (q >= 0) {
    const ft = s.slice(0, q).trim();
    if (!/^\d+(?:\.\d+)?$/.test(ft)) return null;
    const i = inchPart(s.slice(q + 1).replace(/^\s*-\s*/, ''));   // accept 12'-6" (the format fmtFtIn writes)
    return isNaN(i) ? null : parseFloat(ft) * 12 + i;
  }
  let m = s.match(/^(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)$/);
  if (m) return parseFloat(m[1]) * 12;
  m = s.match(/^(\d+)-(.+)$/);
  if (m) { const i = inchPart(m[2]); if (!isNaN(i)) return +m[1] * 12 + i; }
  const v = inchPart(s);
  return isNaN(v) ? null : v;
}

/* ============================ geometry ============================ */
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segProj(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const q = [a[0] + dx * t, a[1] + dy * t];
  return { q, t, d: dist(p, q) };
}
function pointInPoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polyArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}
function polyCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f; cx += (pts[j][0] + pts[i][0]) * f; cy += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return pts.length ? [pts[0][0], pts[0][1]] : [0, 0];
  return [cx / (3 * a), cy / (3 * a)];
}
function rotPt(x, y, ang) { const c = Math.cos(ang), s = Math.sin(ang); return [x * c - y * s, x * s + y * c]; }
function rectPts(cx, cy, w, d, rot) {
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(p => {
    const r = rotPt(p[0], p[1], rot || 0); return [cx + r[0], cy + r[1]];
  });
}
/* Offset an open polyline sideways by `off` (+ = right-hand side of travel on screen) with mitred corners. */
function offsetChain(pts, off) {
  const n = pts.length, out = [];
  if (n < 2 || !off) return pts.map(p => [p[0], p[1]]);
  const U = [];
  for (let i = 0; i < n - 1; i++) {
    const L = dist(pts[i], pts[i + 1]) || 1e-9;
    U.push([(pts[i + 1][0] - pts[i][0]) / L, (pts[i + 1][1] - pts[i][1]) / L]);
  }
  for (let i = 0; i < n; i++) {
    let nx, ny;
    if (i === 0) { nx = -U[0][1]; ny = U[0][0]; out.push([pts[i][0] + nx * off, pts[i][1] + ny * off]); continue; }
    if (i === n - 1) { const u = U[n - 2]; nx = -u[1]; ny = u[0]; out.push([pts[i][0] + nx * off, pts[i][1] + ny * off]); continue; }
    const a = U[i - 1], b = U[i];
    const n0 = [-a[1], a[0]], n1 = [-b[1], b[0]];
    const dot = n0[0] * n1[0] + n0[1] * n1[1];
    if (1 + dot < 0.12) out.push([pts[i][0] + n0[0] * off, pts[i][1] + n0[1] * off]);
    else {
      const k = off / (1 + dot);
      out.push([pts[i][0] + (n0[0] + n1[0]) * k, pts[i][1] + (n0[1] + n1[1]) * k]);
    }
  }
  return out;
}

/* ============================ item model ============================ */
const STATUS = ['existing', 'new', 'demo'];
const LINE_TYPES = {
  beam:    { name: 'Beam above (dashed)', cat: 'struct', dash: 'long', bw: 6, label: 'BEAM ABOVE', box: true },
  soffit:  { name: 'Soffit / bulkhead',   cat: 'struct', dash: 'long', bw: 12, label: 'SOFFIT', box: true },
  duct:    { name: 'HVAC duct',           cat: 'mech',   dash: 'none', bw: 8, label: 'DUCT', box: true },
  water:   { name: 'Water supply line',   cat: 'plumb',  dash: 'dotdash', bw: 0, label: '' },
  drain:   { name: 'Drain / waste line',  cat: 'plumb',  dash: 'long', bw: 0, label: '' },
  circuit: { name: 'Electrical circuit / conduit', cat: 'elec', dash: 'short', bw: 0, label: '' },
  dashed:  { name: 'Hidden / overhead (dashed)', cat: 'struct', dash: 'long', bw: 0, label: '' },
  solid:   { name: 'Line (solid)',        cat: 'struct', dash: 'none', bw: 0, label: '' }
};
const TYPECAT = { wall: 'struct', door: 'struct', window: 'struct', stair: 'struct', box: 'struct', room: 'room', dim: 'dim', text: 'text' };

function itemCat(it) {
  if (it.furn) return 'furn';
  if (it.type === 'sym') return (SYMBOLS[it.kind] || {}).cat || 'struct';
  if (it.type === 'line') return (LINE_TYPES[it.ltype] || LINE_TYPES.solid).cat;
  return TYPECAT[it.type] || 'struct';
}

/* ============================ symbol library ============================ */
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r);
  c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r);
  c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r);
  c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r); c.closePath();
}
function drawText(c, str, x, y, h, op) {
  op = op || {};
  const lines = String(str).split('\n');
  const F = 100, lh = F * 1.2;
  c.save();
  c.translate(x, y);
  if (c.getTransform) { const m = c.getTransform(), a = Math.atan2(m.b, m.a); if (Math.abs(a) > 1e-6) c.rotate(-a); }   // keep labels upright inside rotated symbols
  if (op.rot) c.rotate(op.rot);
  c.scale(h / F, h / F);
  c.font = (op.bold ? 'bold ' : '') + F + 'px Arial, Helvetica, sans-serif';
  c.textAlign = op.align || 'center';
  c.textBaseline = 'middle';
  let y0 = 0;
  if (op.base === 'top') y0 = lh / 2;
  else if (op.base === 'bottom') y0 = -(lines.length - 1) * lh - lh / 2;
  else y0 = -(lines.length - 1) * lh / 2;
  c.fillStyle = op.color || '#000';
  for (let i = 0; i < lines.length; i++) {
    const yy = y0 + i * lh;
    if (op.halo) { c.lineWidth = F * 0.24; c.strokeStyle = op.halo; c.lineJoin = 'round'; c.strokeText(lines[i], 0, yy); }
    c.fillText(lines[i], 0, yy);
  }
  c.restore();
}
function textWidth(c, str, h) {
  c.save(); c.font = '100px Arial, Helvetica, sans-serif';
  let w = 0; String(str).split('\n').forEach(l => { w = Math.max(w, c.measureText(l).width); });
  c.restore(); return w * h / 100;
}
function wrapLines(c, str, h, maxW) {
  const out = [];
  String(str).split('\n').forEach(par => {
    const words = par.split(/\s+/); let line = '';
    words.forEach(w => {
      const t = line ? line + ' ' + w : w;
      if (line && textWidth(c, t, h) > maxW) { out.push(line); line = w; } else line = t;
    });
    out.push(line);
  });
  return out;
}

const dr = o => Math.max(4, o.K * 0.07);       // electrical device radius
const th = o => o.K * 0.085;                    // text height inside symbols
function lbox(label, filled) {
  return (c, o, w, d) => {
    c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke();
    if (label) drawText(c, label, 0, 0, Math.min(th(o) * 1.15, d * 0.55, (w * 0.9) / (label.length * 0.62)), { color: o.col });
  };
}
function devText(label, rMul, tMul) {
  return (c, o) => {
    const r = dr(o) * rMul; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke();
    drawText(c, label, 0, 0, r * tMul, { color: o.col, bold: true });
  };
}
function S(group, name, cat, w, d, draw, extra) { return Object.assign({ group, name, cat, w, d, draw }, extra || {}); }

const SYMBOLS = {
  // ---- electrical
  outlet:   S('Electrical', 'Duplex receptacle', 'elec', 10, 10, (c, o) => { const r = dr(o); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); c.beginPath(); c.moveTo(-r * 1.6, 0); c.lineTo(r * 1.6, 0); c.stroke(); }),
  gfci:     S('Electrical', 'GFCI receptacle', 'elec', 10, 10, (c, o) => { const r = dr(o); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); c.beginPath(); c.moveTo(-r * 1.6, 0); c.lineTo(r * 1.6, 0); c.stroke(); drawText(c, 'GFCI', 0, r * 2.1, th(o) * 0.9, { color: o.col }); }),
  outlet240:S('Electrical', '240V receptacle', 'elec', 10, 10, (c, o) => { const r = dr(o); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); c.beginPath(); c.moveTo(-r * 1.6, 0); c.lineTo(r * 1.6, 0); c.stroke(); drawText(c, '240V', 0, r * 2.1, th(o) * 0.9, { color: o.col }); }),
  switch1:  S('Electrical', 'Switch', 'elec', 10, 10, (c, o) => { const r = dr(o); drawText(c, 'S', 0, 0, r * 2.6, { color: o.col, bold: true, halo: '#fff' }); }),
  switch3:  S('Electrical', '3-way switch', 'elec', 10, 10, (c, o) => { const r = dr(o); drawText(c, 'S3', 0, 0, r * 2.4, { color: o.col, bold: true, halo: '#fff' }); }),
  dimmer:   S('Electrical', 'Dimmer switch', 'elec', 10, 10, (c, o) => { const r = dr(o); drawText(c, 'SD', 0, 0, r * 2.4, { color: o.col, bold: true, halo: '#fff' }); }),
  light:    S('Electrical', 'Ceiling light', 'elec', 14, 14, (c, o) => { const r = dr(o) * 1.4; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); const k = r * Math.SQRT1_2; c.beginPath(); c.moveTo(-k, -k); c.lineTo(k, k); c.moveTo(-k, k); c.lineTo(k, -k); c.stroke(); }),
  recessed: S('Electrical', 'Recessed light', 'elec', 10, 10, (c, o) => { const r = dr(o) * 1.1; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); c.beginPath(); c.arc(0, 0, r * 0.45, 0, TAU); c.stroke(); }),
  fan:      S('Electrical', 'Ceiling fan', 'elec', 36, 36, (c, o) => { const r = Math.max(dr(o) * 2.6, 9); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); c.beginPath(); c.arc(0, 0, r * 0.2, 0, TAU); c.stroke(); for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + Math.PI / 4; c.beginPath(); c.moveTo(Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); c.stroke(); } }),
  junction: S('Electrical', 'Junction box', 'elec', 10, 10, devText('J', 1.2, 1.5)),
  panel:    S('Electrical', 'Main electrical panel', 'elec', 20, 6, lbox('EP'), { plan: true }),
  subpanel: S('Electrical', 'Sub-panel', 'elec', 16, 6, lbox('SP'), { plan: true }),
  // ---- life safety
  smoke:    S('Life safety', 'Smoke alarm', 'elec', 14, 14, devText('SD', 1.6, 1.15), { plan: true }),
  co:       S('Life safety', 'CO alarm', 'elec', 14, 14, devText('CO', 1.6, 1.15), { plan: true }),
  smokeco:  S('Life safety', 'Smoke + CO alarm', 'elec', 18, 18, devText('SD/CO', 2.1, 0.6), { plan: true }),
  // ---- plumbing
  toilet:   S('Plumbing', 'Toilet', 'plumb', 20, 29, (c, o, w, d) => { const tk = Math.min(8, d * 0.28); c.beginPath(); c.rect(-w / 2, -d / 2, w, tk); c.fill(); c.stroke(); c.beginPath(); c.ellipse(0, -d / 2 + tk + (d - tk) / 2 - 0.5, w * 0.38, (d - tk) / 2, 0, 0, TAU); c.fill(); c.stroke(); }, { plan: true }),
  sink:     S('Plumbing', 'Lavatory sink', 'plumb', 20, 18, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); c.ellipse(0, d * 0.06, w * 0.34, d * 0.3, 0, 0, TAU); c.stroke(); c.beginPath(); c.arc(0, -d * 0.36, 1, 0, TAU); c.stroke(); }, { plan: true }),
  vanity:   S('Plumbing', 'Vanity + sink', 'plumb', 30, 21, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); c.ellipse(0, d * 0.04, Math.min(w * 0.3, 10), d * 0.3, 0, 0, TAU); c.stroke(); c.beginPath(); c.arc(0, -d * 0.36, 1, 0, TAU); c.stroke(); }, { plan: true }),
  shower:   S('Plumbing', 'Shower', 'plumb', 36, 36, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.save(); c.lineWidth = c.lineWidth * 0.5; c.beginPath(); c.moveTo(-w / 2, -d / 2); c.lineTo(w / 2, d / 2); c.moveTo(w / 2, -d / 2); c.lineTo(-w / 2, d / 2); c.stroke(); c.restore(); c.beginPath(); c.arc(0, 0, 2.5, 0, TAU); c.fill(); c.stroke(); }, { plan: true }),
  tub:      S('Plumbing', 'Bathtub', 'plumb', 60, 30, (c, o, w, d) => { c.beginPath(); rr(c, -w / 2, -d / 2, w, d, 4); c.fill(); c.stroke(); c.beginPath(); rr(c, -w / 2 + 3, -d / 2 + 3, w - 6, d - 6, Math.min(12, d / 3)); c.stroke(); c.beginPath(); c.arc(-w / 2 + 8, 0, 1.6, 0, TAU); c.stroke(); }, { plan: true }),
  drain:    S('Plumbing', 'Floor drain', 'plumb', 8, 8, (c, o, w) => { const r = Math.max(w / 2, 3); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); const k = r * Math.SQRT1_2; c.beginPath(); c.moveTo(-k, -k); c.lineTo(k, k); c.moveTo(-k, k); c.lineTo(k, -k); c.stroke(); }),
  wh:       S('Plumbing', 'Water heater', 'plumb', 22, 22, (c, o, w) => { c.beginPath(); c.arc(0, 0, w / 2, 0, TAU); c.fill(); c.stroke(); drawText(c, 'WH', 0, 0, Math.min(th(o) * 1.4, w * 0.4), { color: o.col, bold: true }); }, { plan: true }),
  sump:     S('Plumbing', 'Sump pit / pump', 'plumb', 18, 18, (c, o, w) => { c.beginPath(); c.arc(0, 0, w / 2, 0, TAU); c.fill(); c.stroke(); drawText(c, 'SUMP', 0, 0, Math.min(th(o), w * 0.28), { color: o.col }); }, { plan: true }),
  washer:   S('Plumbing', 'Washer', 'plumb', 27, 27, lbox('W'), { plan: true }),
  dryer:    S('Plumbing', 'Dryer', 'plumb', 27, 30, lbox('D'), { plan: true }),
  wetbar:   S('Plumbing', 'Wet bar sink', 'plumb', 18, 18, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); rr(c, -w / 2 + 2.5, -d / 2 + 2.5, w - 5, d - 5, 2); c.stroke(); c.beginPath(); c.arc(0, -d / 2 + 5.5, 1, 0, TAU); c.stroke(); }, { plan: true }),
  // ---- mechanical
  furnace:  S('HVAC', 'Furnace / air handler', 'mech', 24, 30, lbox('FURN'), { plan: true }),
  supply:   S('HVAC', 'Supply register', 'mech', 10, 10, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); c.moveTo(-w / 2, -d / 2); c.lineTo(w / 2, d / 2); c.moveTo(w / 2, -d / 2); c.lineTo(-w / 2, d / 2); c.stroke(); }),
  returng:  S('HVAC', 'Return grille', 'mech', 16, 8, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); for (let i = 1; i < 4; i++) { const y = -d / 2 + d * i / 4; c.moveTo(-w / 2, y); c.lineTo(w / 2, y); } c.stroke(); }),
  exhaust:  S('HVAC', 'Exhaust fan', 'mech', 12, 12, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); c.arc(0, 0, w * 0.36, 0, TAU); c.stroke(); for (let i = 0; i < 3; i++) { const a = i * TAU / 3; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * w * 0.36, Math.sin(a) * w * 0.36); c.stroke(); } }),
  dehum:    S('HVAC', 'Dehumidifier', 'mech', 18, 14, lbox('DH')),
  radon:    S('HVAC', 'Radon vent pipe', 'mech', 6, 6, (c, o) => { const r = Math.max(3, dr(o) * 0.8); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.stroke(); drawText(c, 'R', 0, 0, r * 1.4, { color: o.col, bold: true }); }),
  // ---- structure
  post:     S('Structure', 'Post / lally column', 'struct', 4, 4, (c, o, w) => { const r = Math.max(w / 2, 2); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fillStyle = o.col; c.fill(); c.stroke(); }, { plan: true }),
  column:   S('Structure', 'Column / pier (square)', 'struct', 8, 8, (c, o, w, d) => { c.beginPath(); c.rect(-w / 2, -d / 2, w, d); c.fill(); c.stroke(); c.beginPath(); c.moveTo(-w / 2, -d / 2); c.lineTo(w / 2, d / 2); c.moveTo(w / 2, -d / 2); c.lineTo(-w / 2, d / 2); c.stroke(); }, { plan: true }),
  well:     S('Structure', 'Egress window well', 'struct', 48, 36, (c, o, w, d) => { c.beginPath(); c.moveTo(-w / 2, -d / 2); c.ellipse(0, -d / 2, w / 2, d, 0, Math.PI, 0, true); c.closePath(); c.fill(); c.stroke(); drawText(c, 'WELL', 0, -d * 0.25, Math.min(th(o), w * 0.18), { color: o.col }); }, { plan: true })
};
Object.keys(SYMBOLS).forEach(k => { SYMBOLS[k].key = k; });
['toilet', 'sink', 'vanity', 'tub', 'washer', 'dryer', 'furnace', 'panel', 'subpanel', 'wetbar', 'dehum'].forEach(k => { SYMBOLS[k].back = true; });
const GROUPS = ['Electrical', 'Life safety', 'Plumbing', 'HVAC', 'Structure'];

/* ============================ project ============================ */
function newProject() {
  return {
    v: 1, nextId: 1, items: [],
    bg: null,
    meta: {
      name: 'Basement Finish', address: '', parcel: '', owner: '', designer: '', contractor: '',
      date: '', ceiling: 96, north: 0, scaleVerified: false, paper: 'tabloid', bw: true,
      septic: false, notes: '1. ALL DIMENSIONS TO BE FIELD VERIFIED PRIOR TO CONSTRUCTION.\n2. ALL WORK SHALL COMPLY WITH THE 2021 IRC, 2018 IECC AND 2023 NEC AS ADOPTED BY DOUGLAS COUNTY.\n3. (EDIT: add insulation, fire-blocking, smoke/CO alarm, egress and ceiling-height notes here.)'
    }
  };
}
function nextId(P) { return P.nextId++; }

/* hosted openings follow their wall */
function syncHosted(P) {
  const byId = {};
  P.items.forEach(i => { if (i.type === 'wall') byId[i.id] = i; });
  P.items.forEach(it => {
    if ((it.type !== 'door' && it.type !== 'window') || it.wid == null) return;
    const w = byId[it.wid];
    if (!w) { it.wid = null; return; }
    const L = dist(w.a, w.b); if (L < 1e-6) return;
    const u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
    let s = it.s;
    if (L > it.w) s = Math.max(it.w / 2, Math.min(L - it.w / 2, s)); else s = L / 2;
    it.s = s; it.x = w.a[0] + u[0] * s; it.y = w.a[1] + u[1] * s; it.rot = Math.atan2(u[1], u[0]); it.t = w.t;
  });
}

function wallPoly(w, extA, extB) {
  const L = dist(w.a, w.b) || 1e-9, u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L], n = [-u[1], u[0]], h = w.t / 2;
  const ax = w.a[0] - (extA ? u[0] * h : 0), ay = w.a[1] - (extA ? u[1] * h : 0);
  const bx = w.b[0] + (extB ? u[0] * h : 0), by = w.b[1] + (extB ? u[1] * h : 0);
  return [[ax + n[0] * h, ay + n[1] * h], [bx + n[0] * h, by + n[1] * h], [bx - n[0] * h, by - n[1] * h], [ax - n[0] * h, ay - n[1] * h]];
}
/* Joined wall outlines. Walls whose endpoints meet (within JOIN_TOL) are mitred: each pair of neighbouring
   walls around the joint (sorted by direction) shares one corner, the intersection of their facing faces.
   A free end that stops on or inside another wall's body is trimmed to that wall's near face (T-junction).
   Returns { polys: Map(wall -> [a+n, b+n, b-n, a-n]), corners: [[x,y],...] } - the corners are the visible
   outline corners, used for snapping. */
const JOIN_TOL = 1.5;
function lineX(p1, u1, p2, u2) {
  const c = u1[0] * u2[1] - u1[1] * u2[0]; if (Math.abs(c) < 1e-6) return null;
  const s = ((p2[0] - p1[0]) * u2[1] - (p2[1] - p1[1]) * u2[0]) / c;
  return [p1[0] + u1[0] * s, p1[1] + u1[1] * s];
}
function wallJoins(walls) {
  const info = new Map(), corners = [];
  walls.forEach(w => {
    const L = dist(w.a, w.b) || 1e-9, u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
    info.set(w, { u, n: [-u[1], u[0]], h: w.t / 2, ends: {} });
  });
  // group endpoints into joints
  const joints = [];
  walls.forEach(w => ['a', 'b'].forEach(end => {
    const p = w[end]; let J = joints.find(j => dist(j.p, p) < JOIN_TOL);
    if (!J) { J = { p, list: [] }; joints.push(J); }
    const I = info.get(w), u = end === 'a' ? I.u : [-I.u[0], -I.u[1]];     // direction pointing away from the joint
    J.list.push({ w, end, p, u, n: [-u[1], u[0]], h: I.h, ang: Math.atan2(u[1], u[0]) });
  }));
  joints.forEach(J => {
    const L = J.list;
    if (L.length < 2) return;
    L.sort((x, y) => x.ang - y.ang);
    for (let i = 0; i < L.length; i++) {
      const A = L[i], B = L[(i + 1) % L.length];
      const pa = [A.p[0] + A.n[0] * A.h, A.p[1] + A.n[1] * A.h], pb = [B.p[0] - B.n[0] * B.h, B.p[1] - B.n[1] * B.h];
      let c = lineX(pa, A.u, pb, B.u);
      if (c && dist(c, J.p) > 4 * Math.max(A.h, B.h) + 1) c = null;       // very sharp angle: do not spike out
      if (c) { A.plus = c; B.minus = c; if (L.length > 1 && dist(pa, pb) > 1e-6) corners.push(c); }
      else { A.plus = A.plus || pa; B.minus = B.minus || pb; }
    }
    L.forEach(e => { info.get(e.w).ends[e.end] = e; });
  });
  // free ends that run into another wall's body: trim to its near face
  walls.forEach(w => ['a', 'b'].forEach(end => {
    const I = info.get(w); if (I.ends[end]) return;
    const p = w[end], other = w[end === 'a' ? 'b' : 'a'], u = end === 'a' ? I.u : [-I.u[0], -I.u[1]], n = [-u[1], u[0]];
    let e = null;
    for (const v of walls) {
      if (v === w) continue;
      const V = info.get(v), pr = segProj(p, v.a, v.b);
      if (pr.t <= 0 || pr.t >= 1 || pr.d > V.h + 0.5) continue;
      const side = ((other[0] - v.a[0]) * V.n[0] + (other[1] - v.a[1]) * V.n[1]) >= 0 ? 1 : -1;
      const fp = [v.a[0] + V.n[0] * V.h * side, v.a[1] + V.n[1] * V.h * side];
      const cp = lineX([p[0] + n[0] * I.h, p[1] + n[1] * I.h], u, fp, V.u), cm = lineX([p[0] - n[0] * I.h, p[1] - n[1] * I.h], u, fp, V.u);
      if (cp && cm && dist(cp, p) < 4 * (I.h + V.h) + 1) { e = { plus: cp, minus: cm }; break; }
    }
    if (!e) e = { plus: [p[0] + n[0] * I.h, p[1] + n[1] * I.h], minus: [p[0] - n[0] * I.h, p[1] - n[1] * I.h] };
    I.ends[end] = e; corners.push(e.plus, e.minus);
  }));
  const polys = new Map();
  walls.forEach(w => {
    const E = info.get(w).ends;
    // at end a the away-direction is the wall's own direction, at end b it is reversed (so + and - swap)
    polys.set(w, [E.a.plus, E.b.minus, E.b.plus, E.a.minus]);
  });
  const uniq = []; corners.forEach(c => { if (!uniq.some(q => dist(q, c) < 0.05)) uniq.push(c); });
  return { polys, corners: uniq };
}
function dimGeom(it) {
  const x1 = it.p1[0], y1 = it.p1[1], x2 = it.p2[0], y2 = it.p2[1];
  const L = Math.hypot(x2 - x1, y2 - y1) || 1e-9, u = [(x2 - x1) / L, (y2 - y1) / L], n = [-u[1], u[0]], off = it.off || 0;
  return { L, u, n, q1: [x1 + n[0] * off, y1 + n[1] * off], q2: [x2 + n[0] * off, y2 + n[1] * off], ang: Math.atan2(u[1], u[0]) };
}
function textBox(it) {
  const h = (it.h || 0.13) * 48, lines = String(it.txt || '').split('\n');
  const w = Math.max(1, ...lines.map(l => l.length)) * h * 0.58, d = lines.length * h * 1.2;
  return { w, d, h };
}
/* geometry used for hit-testing, selection outline and bounds */
function itemShape(it) {
  switch (it.type) {
    case 'wall': return { poly: wallPoly(it, false, false) };
    case 'door': return { poly: rectPts(it.x, it.y, it.w, (it.t || 4.5) + 8, it.rot) };
    case 'window': return { poly: rectPts(it.x, it.y, it.w, (it.t || 4.5) + 6, it.rot) };
    case 'sym': case 'box': return { poly: rectPts(it.x, it.y, it.w, it.d, it.rot) };
    case 'stair': return { poly: rectPts(it.x, it.y, it.run, it.w, it.rot) };
    case 'room': return { poly: it.pts, room: true };
    case 'dim': { const g = dimGeom(it); return { line: [g.q1, g.q2], tol: 5, extra: [[it.p1, g.q1], [it.p2, g.q2]] }; }
    case 'text': { const b = textBox(it); return { poly: rectPts(it.x, it.y, b.w, b.d, it.rot || 0), center: true }; }
    case 'line': return { line: it.pts, tol: (it.bw || 0) / 2 };
  }
  return { poly: [] };
}
function itemBounds(it) {
  const sh = itemShape(it); let pts = sh.poly || sh.line || [];
  if (sh.extra) pts = pts.concat(sh.extra[0], sh.extra[1]);
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pts.forEach(p => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
  return { x0, y0, x1, y1 };
}
function hitItem(it, p, tol, wallPolys) {
  const sh = it.type === 'wall' && wallPolys && wallPolys.get(it) ? { poly: wallPolys.get(it) } : itemShape(it);
  if (sh.poly) {
    if (!sh.poly.length) return false;
    if (pointInPoly(p, sh.poly)) return true;
    if (sh.room) return false;
    for (let i = 0; i < sh.poly.length; i++) if (segProj(p, sh.poly[i], sh.poly[(i + 1) % sh.poly.length]).d <= tol) return true;
    return false;
  }
  if (sh.line) {
    const t = tol + (sh.tol || 0);
    for (let i = 0; i < sh.line.length - 1; i++) if (segProj(p, sh.line[i], sh.line[i + 1]).d <= t) return true;
    if (sh.extra) for (const e of sh.extra) if (segProj(p, e[0], e[1]).d <= tol) return true;
  }
  return false;
}
const HIT_ORDER = ['text', 'dim', 'sym', 'door', 'window', 'wall', 'stair', 'box', 'line', 'room'];
function hitTest(P, p, tol, canPick) {
  const wp = wallJoins(P.items.filter(it => it.type === 'wall' && (!canPick || canPick(it)))).polys;
  for (const type of HIT_ORDER) {
    for (let i = P.items.length - 1; i >= 0; i--) {
      const it = P.items[i];
      if (it.type !== type || (canPick && !canPick(it))) continue;
      if (hitItem(it, p, tol, wp)) return it;
    }
  }
  return null;
}

/* ============================ snapping ============================ */
function snapPoint(P, raw, o) {
  // o: {z, grid, tolPx, from, ortho, free, exclude:Set, canSnap, objects}
  const tol = (o.tolPx || 10) / o.z;
  let best = null, bestD = tol;
  const consider = (pt, kind) => { const d = dist(raw, pt); if (d < bestD) { bestD = d; best = { p: [pt[0], pt[1]], kind }; } };
  if (o.objects !== false && !o.free) {
    let edge = null, edgeD = tol;
    const usable = it => !((o.exclude && o.exclude.has(it.id)) || (o.canSnap && !o.canSnap(it)));
    const WJ = wallJoins(P.items.filter(it => it.type === 'wall' && usable(it)));   // corners of the joined outline, not of each separate rectangle
    if (!o.edgeOnly) WJ.corners.forEach(q => consider(q, 'corner'));
    for (const it of P.items) {
      if (!usable(it)) continue;
      switch (it.type) {
        case 'wall': {
          if (!o.edgeOnly) {
            consider(it.a, 'end'); consider(it.b, 'end');
            consider([(it.a[0] + it.b[0]) / 2, (it.a[1] + it.b[1]) / 2], 'mid');
          }
          const poly = WJ.polys.get(it), L = dist(it.a, it.b) || 1e-9, nn = [-(it.b[1] - it.a[1]) / L, (it.b[0] - it.a[0]) / L];
          for (const k of [0, 2]) {                 // the two long faces (ends are not faces)
            const pr = segProj(raw, poly[k], poly[k + 1]);
            if (pr.d < edgeD) { edgeD = pr.d; edge = { p: pr.q, kind: 'edge', nrm: k === 0 ? nn : [-nn[0], -nn[1]] }; }
          }
          break;
        }
        case 'room': if (!o.edgeOnly) it.pts.forEach(q => consider(q, 'end')); break;
        case 'line': if (!o.edgeOnly) it.pts.forEach(q => consider(q, 'end')); break;
        case 'dim': if (!o.edgeOnly) { consider(it.p1, 'end'); consider(it.p2, 'end'); } break;
        case 'door': case 'window': case 'sym': case 'stair': case 'box': if (!o.edgeOnly) consider([it.x, it.y], 'center'); break;
      }
    }
    if (best) return best;
    if (edge) return edge;
  }
  let p = [raw[0], raw[1]], kind = 'free';
  if (o.free) return { p, kind };
  const g = o.grid || 0;
  if (o.from && o.ortho) {
    const dx = raw[0] - o.from[0], dy = raw[1] - o.from[1];
    const horiz = Math.abs(dx) >= Math.abs(dy);
    let len = horiz ? dx : dy;
    if (g) len = Math.round(len / g) * g;
    p = horiz ? [o.from[0] + len, o.from[1]] : [o.from[0], o.from[1] + len];
    kind = 'ortho';
  } else if (g) {
    p = [Math.round(raw[0] / g) * g, Math.round(raw[1] / g) * g]; kind = 'grid';
  }
  return { p, kind };
}

/* ============================ rendering ============================ */
function palette(o) {
  return o.bw ? {
    existing: '#555555', new: '#000000', demo: '#000000', ghost: '#bdbdbd',
    exFill: '#9b9b9b', exLine: '#000000', newFill: '#ffffff', newLine: '#000000', hatch: '#000000',
    demoLine: '#000000', demoFill: null, ghostFill: '#e6e6e6', ghostLine: '#c4c4c4',
    dim: '#000000', text: '#000000', room: '#000000', sym: '#000000'
  } : {
    existing: '#4a4a4a', new: '#0b57d0', demo: '#d93025', ghost: '#c3c7cd',
    exFill: '#767b82', exLine: '#1f2328', newFill: '#e3edff', newLine: '#0b57d0', hatch: '#0b57d0',
    demoLine: '#d93025', demoFill: 'rgba(217,48,37,0.07)', ghostFill: '#e9ebee', ghostLine: '#c3c7cd',
    dim: '#0b57d0', text: '#111', room: '#7a5c00', sym: '#111'
  };
}
function pathPoly(c, pts) { c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]); c.closePath(); }
/* One path for several polygons, all wound the same way so overlaps never cancel out. Filling or clipping
   them as one shape avoids the faint anti-aliasing seam where two separately filled walls meet. */
function pathPolys(c, list) {
  c.beginPath();
  list.forEach(pts => {
    const q = polyArea(pts) < 0 ? pts.slice().reverse() : pts;
    c.moveTo(q[0][0], q[0][1]); for (let i = 1; i < q.length; i++) c.lineTo(q[i][0], q[i][1]); c.closePath();
  });
}
function hatchPoly(c, pts, gap, lw, color) {   // pts: one polygon, or an array of polygons hatched as one pattern
  const list = Array.isArray(pts[0][0]) ? pts : [pts];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  list.forEach(l => l.forEach(p => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }));
  const W = x1 - x0, H = y1 - y0; gap = Math.max(gap, (W + H) / 1500, 0.3);
  c.save(); pathPolys(c, list); c.clip();
  c.beginPath();
  for (let k = -H; k <= W; k += gap) { c.moveTo(x0 + k, y0); c.lineTo(x0 + k + H, y1); }
  c.lineWidth = lw; c.strokeStyle = color; c.lineCap = 'butt'; c.stroke(); c.restore();
}
function dashFor(kind, K) {
  const u = K * 0.05;
  if (kind === 'long') return [u * 1.6, u * 0.9];
  if (kind === 'short') return [u * 0.6, u * 0.6];
  if (kind === 'dotdash') return [u * 1.4, u * 0.5, u * 0.25, u * 0.5];
  if (kind === 'demo') return [u * 1.0, u * 0.7];
  return [];
}

function render(c, P, o) {
  /* o: {z, K, pw(n), mode(it)->'full'|'ghost'|null, bw, bgc, bg:{img,show,opacity}, rooms:bool} */
  syncHosted(P);
  const pal = palette(o), K = o.K, pw = o.pw;
  const items = P.items.filter(it => o.mode(it));
  const ghost = it => o.mode(it) === 'ghost';
  const colOf = it => ghost(it) ? pal.ghost : (it.status === 'new' ? pal.new : it.status === 'demo' ? pal.demo : pal.existing);
  const lwOf = (it, n) => pw(n * (it.status === 'new' && !ghost(it) ? 1.35 : 1));
  const demoDash = it => (it.status === 'demo' && !ghost(it)) ? dashFor('demo', K) : [];

  c.save();
  // background image
  if (o.bg && o.bg.img && o.bg.show && P.bg) {
    const im = o.bg.img, b = P.bg;
    c.save(); c.globalAlpha = o.bg.opacity == null ? 0.5 : o.bg.opacity;
    c.drawImage(im, b.x, b.y, (im.naturalWidth || im.width) * b.scale, (im.naturalHeight || im.height) * b.scale);
    c.restore();
  }
  // room tint (screen only)
  if (o.rooms) items.filter(i => i.type === 'room' && !ghost(i)).forEach(r => {
    if (r.pts.length < 3) return; pathPoly(c, r.pts); c.fillStyle = 'rgba(255,214,102,0.13)'; c.fill();
  });

  // ---- walls
  const walls = items.filter(i => i.type === 'wall');
  const solid = walls.filter(w => w.status !== 'demo' || ghost(w));
  const polys = wallJoins(walls).polys;
  c.lineJoin = 'miter'; c.setLineDash([]);
  solid.forEach(w => { pathPoly(c, polys.get(w)); c.lineWidth = pw(1.5) * 2; c.strokeStyle = ghost(w) ? pal.ghostLine : (w.status === 'new' ? pal.newLine : pal.exLine); c.stroke(); });
  const fills = new Map();   // fill style -> wall outlines, each group filled as one shape
  solid.forEach(w => { const f = ghost(w) ? pal.ghostFill : (w.status === 'new' ? pal.newFill : pal.exFill); if (!fills.has(f)) fills.set(f, []); fills.get(f).push(polys.get(w)); });
  fills.forEach((list, f) => { pathPolys(c, list); c.fillStyle = f; c.fill(); });
  const hatched = solid.filter(w => w.status === 'new' && !ghost(w)).map(w => polys.get(w));
  if (hatched.length) hatchPoly(c, hatched, Math.max(K * 0.05, 2.2 / (o.z || 1)), pw(0.8), pal.hatch);
  walls.filter(w => w.status === 'demo' && !ghost(w)).forEach(w => {
    const pl = polys.get(w);
    if (pal.demoFill) { pathPoly(c, pl); c.fillStyle = pal.demoFill; c.fill(); }
    hatchPoly(c, pl, Math.max(K * 0.09, 4 / (o.z || 1)), pw(0.6), pal.demoLine);
    pathPoly(c, pl); c.setLineDash(dashFor('demo', K)); c.lineWidth = pw(1.4); c.strokeStyle = pal.demoLine; c.stroke(); c.setLineDash([]);
  });

  const post = [];   // labels are drawn last so no later fill (wells, boxes, fixtures) can hide them
  // ---- openings (cut out of walls, then draw)
  items.filter(i => i.type === 'door' || i.type === 'window').forEach(it => {
    const t = it.t || 4.5, w = it.w, col = colOf(it);
    c.save(); c.translate(it.x, it.y); c.rotate(it.rot || 0);
    c.fillStyle = o.bgc || '#fff'; c.fillRect(-w / 2, -t / 2 - pw(2.2), w, t + pw(2.2) * 2);
    c.strokeStyle = col; c.fillStyle = o.bgc || '#fff'; c.lineWidth = lwOf(it, 1.1); c.setLineDash(demoDash(it)); c.lineJoin = 'miter'; c.lineCap = 'butt';
    if (it.type === 'window') {
      c.beginPath(); c.moveTo(-w / 2, -t / 2); c.lineTo(-w / 2, t / 2); c.moveTo(w / 2, -t / 2); c.lineTo(w / 2, t / 2); c.stroke();
      c.lineWidth = lwOf(it, 0.9);
      c.beginPath(); c.rect(-w / 2, -t / 2, w, t); c.stroke();
      c.beginPath(); c.moveTo(-w / 2, -t / 6); c.lineTo(w / 2, -t / 6); c.moveTo(-w / 2, t / 6); c.lineTo(w / 2, t / 6); c.stroke();
    } else drawDoor(c, it, o, col, lwOf);
    c.restore();
    if (it.tag && !ghost(it)) {
      const side = it.type === 'door' ? -(it.side || 1) : -1;
      const off = t / 2 + K * 0.14, pos = rotPt(0, side * off, it.rot || 0), r = K * 0.085;
      post.push(() => { c.save(); c.setLineDash([]); c.beginPath(); c.arc(it.x + pos[0], it.y + pos[1], r, 0, TAU); c.fillStyle = '#fff'; c.fill(); c.lineWidth = pw(0.9); c.strokeStyle = col; c.stroke();
      drawText(c, it.tag, it.x + pos[0], it.y + pos[1], r * 1.15, { color: col, bold: true }); c.restore(); });
    }
  });

  // ---- stairs, boxes, lines, symbols
  items.forEach(it => {
    const col = colOf(it);
    if (it.type === 'stair') {
      c.save(); c.translate(it.x, it.y); c.rotate(it.rot || 0);
      const R = it.run, W = it.w, n = Math.max(2, it.n || 10);
      c.strokeStyle = col; c.fillStyle = o.bgc || '#fff'; c.lineWidth = lwOf(it, 1.1); c.setLineDash(demoDash(it));
      c.beginPath(); c.rect(-R / 2, -W / 2, R, W); c.fill(); c.stroke();
      c.lineWidth = lwOf(it, 0.7); c.beginPath();
      for (let i = 1; i < n; i++) { const x = -R / 2 + R * i / n; c.moveTo(x, -W / 2); c.lineTo(x, W / 2); }
      c.stroke();
      const sg = it.down ? -1 : 1, xe = sg * (R / 2 - R * 0.06), ah = Math.min(R * 0.06, K * 0.12);
      c.lineWidth = lwOf(it, 1); c.setLineDash([]); c.beginPath(); c.moveTo(-xe, 0); c.lineTo(xe, 0);
      c.moveTo(xe, 0); c.lineTo(xe - sg * ah * 1.6, -ah); c.moveTo(xe, 0); c.lineTo(xe - sg * ah * 1.6, ah); c.stroke();
      c.restore();
      if (!ghost(it)) { const lp = rotPt((it.down ? 1 : -1) * (R / 2 - R * 0.12), -W * 0.28, it.rot || 0); post.push(() => drawText(c, it.down ? 'DN' : 'UP', it.x + lp[0], it.y + lp[1], K * 0.09, { color: col, bold: true, rot: 0 })); }
    } else if (it.type === 'box') {
      c.save(); c.translate(it.x, it.y); c.rotate(it.rot || 0);
      c.strokeStyle = it.furn ? (o.bw ? '#666' : '#8a6d3b') : col; c.fillStyle = o.bgc || '#fff'; c.lineWidth = lwOf(it, it.furn ? 0.7 : 1.1); c.setLineDash(demoDash(it));
      c.beginPath(); c.rect(-it.w / 2, -it.d / 2, it.w, it.d); c.fill(); c.stroke(); c.restore();
      if (it.label && !ghost(it)) post.push(() => drawText(c, it.label, it.x, it.y, Math.min(K * 0.1, it.d * 0.5, it.w / (it.label.length * 0.62 || 1)), { color: col, rot: (it.rot || 0) % Math.PI === 0 ? 0 : (it.rot || 0) }));
    } else if (it.type === 'line') {
      const lt = LINE_TYPES[it.ltype] || LINE_TYPES.solid;
      c.save(); c.strokeStyle = col; c.lineWidth = lwOf(it, 1.1); c.lineJoin = 'round'; c.lineCap = 'butt';
      c.setLineDash(it.status === 'demo' && !ghost(it) ? dashFor('demo', K) : dashFor(lt.dash, K));
      const bw = it.bw != null ? it.bw : lt.bw;
      if (lt.box && bw > 0) {
        for (let i = 0; i < it.pts.length - 1; i++) {
          const a = it.pts[i], b = it.pts[i + 1], L = dist(a, b) || 1e-9, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1] * bw / 2, u[0] * bw / 2];
          c.beginPath(); c.moveTo(a[0] + n[0], a[1] + n[1]); c.lineTo(b[0] + n[0], b[1] + n[1]); c.lineTo(b[0] - n[0], b[1] - n[1]); c.lineTo(a[0] - n[0], a[1] - n[1]); c.closePath(); c.stroke();
          if (it.ltype === 'duct') { c.beginPath(); c.moveTo(a[0] + n[0], a[1] + n[1]); c.lineTo(b[0] - n[0], b[1] - n[1]); c.moveTo(a[0] - n[0], a[1] - n[1]); c.lineTo(b[0] + n[0], b[1] + n[1]); c.save(); c.lineWidth = lwOf(it, 0.5); c.stroke(); c.restore(); }
        }
      } else {
        c.beginPath(); it.pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.stroke();
      }
      c.restore();
      const lab = it.label != null && it.label !== '' ? it.label : lt.label;
      if (lab && !ghost(it) && it.pts.length > 1) {
        const a = it.pts[0], b = it.pts[1], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; let ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
        post.push(() => drawText(c, lab, mid[0], mid[1], K * 0.09, { color: col, rot: ang, halo: '#fff' }));
      }
    } else if (it.type === 'sym') {
      const def = SYMBOLS[it.kind]; if (!def) return;
      c.save(); c.translate(it.x, it.y); c.rotate(it.rot || 0);
      c.strokeStyle = col; c.fillStyle = ghost(it) ? '#f4f4f4' : (o.bgc || '#fff'); c.lineWidth = lwOf(it, 1.1); c.lineJoin = 'round'; c.setLineDash(demoDash(it));
      def.draw(c, Object.assign({}, o, { col }), it.w || def.w, it.d || def.d, it);
      c.restore();
      if (it.label && !ghost(it)) post.push(() => drawText(c, it.label, it.x, it.y + (it.d || def.d) / 2 + K * 0.08, K * 0.09, { color: col, halo: '#fff' }));
    }
  });

  // ---- dimensions
  items.filter(i => i.type === 'dim').forEach(it => {
    const col = ghost(it) ? pal.ghost : (o.bw ? '#000' : colOf(it)), g = dimGeom(it);
    const sgn = (it.off || 0) >= 0 ? 1 : -1, gap = K * 0.06, ext = K * 0.05, tk = K * 0.05;
    c.save(); c.strokeStyle = col; c.lineWidth = pw(0.9); c.setLineDash([]); c.lineCap = 'butt';
    c.beginPath();
    [[it.p1, g.q1], [it.p2, g.q2]].forEach(([p, q]) => {
      c.moveTo(p[0] + g.n[0] * gap * sgn, p[1] + g.n[1] * gap * sgn);
      c.lineTo(q[0] + g.n[0] * ext * sgn, q[1] + g.n[1] * ext * sgn);
    });
    c.moveTo(g.q1[0], g.q1[1]); c.lineTo(g.q2[0], g.q2[1]); c.stroke();
    c.lineWidth = pw(1.6); c.beginPath();
    [g.q1, g.q2].forEach(q => { c.moveTo(q[0] - (g.u[0] - g.n[0]) * tk, q[1] - (g.u[1] - g.n[1]) * tk); c.lineTo(q[0] + (g.u[0] - g.n[0]) * tk, q[1] + (g.u[1] - g.n[1]) * tk); });
    c.stroke(); c.restore();
    let ang = g.ang;   // keep text upright whichever way the dimension was drawn; vertical always reads bottom-to-top
    while (ang > Math.PI) ang -= TAU; while (ang <= -Math.PI) ang += TAU;
    if (ang > Math.PI / 2 - 1e-6) ang -= Math.PI; else if (ang < -Math.PI / 2 - 1e-6) ang += Math.PI;
    const mid = [(g.q1[0] + g.q2[0]) / 2, (g.q1[1] + g.q2[1]) / 2], up = rotPt(0, -1, ang), lift = K * 0.085;
    drawText(c, it.txt || fmtFtIn(g.L), mid[0] + up[0] * lift, mid[1] + up[1] * lift, K * 0.115, { color: col, rot: ang, halo: '#fff' });
  });

  // ---- rooms + free text
  items.forEach(it => {
    if (it.type === 'room' && it.pts.length >= 3) {
      const lp = it.lp || polyCentroid(it.pts), gh = ghost(it), col = gh ? pal.ghost : (o.bw ? '#000' : pal.room);
      const area = Math.abs(polyArea(it.pts)) / 144;
      let txt = String(it.name || '').toUpperCase();
      if (gh) { if (txt) drawText(c, txt, lp[0], lp[1], K * 0.13, { color: col }); return; }
      const sub = [Math.round(area) + ' SF' + (roomFinished(it) ? '' : ' UNFINISHED')]; if (it.ceil) sub.push("CLG HT " + fmtFtIn(it.ceil));
      if (txt) drawText(c, txt, lp[0], lp[1] - K * 0.09, K * 0.14, { color: col, bold: true, halo: '#fff' });
      drawText(c, sub.join('   '), lp[0], lp[1] + (txt ? K * 0.09 : 0), K * 0.1, { color: col, halo: '#fff' });
    } else if (it.type === 'text') {
      drawText(c, it.txt || '', it.x, it.y, (it.h || 0.13) * K, { color: ghost(it) ? pal.ghost : (o.bw ? '#000' : colOf(it)), rot: it.rot || 0, halo: '#fff', bold: !!it.bold });
    }
  });
  post.forEach(f => f());
  c.restore();
}

function drawDoor(c, it, o, col, lwOf) {
  const w = it.w, t = it.t || 4.5, side = it.side || 1, kind = it.kind || 'swing';
  const hs = it.flip ? 1 : -1;              // hinge end: -1 = left end of opening
  c.beginPath(); c.moveTo(-w / 2, -t / 2); c.lineTo(-w / 2, t / 2); c.moveTo(w / 2, -t / 2); c.lineTo(w / 2, t / 2); c.stroke();   // jambs
  const arc = (hx, ox, r) => {
    const sa = Math.atan2(0, ox - hx), ea = Math.atan2(side * r, 0);
    let df = ea - sa; while (df > Math.PI) df -= TAU; while (df <= -Math.PI) df += TAU;
    c.save(); c.lineWidth = lwOf(it, 0.6); const d0 = c.getLineDash(); c.setLineDash([]);
    c.beginPath(); c.arc(hx, 0, r, sa, ea, df < 0); c.stroke(); c.setLineDash(d0); c.restore();
  };
  if (kind === 'swing') {
    const hx = hs * w / 2, ox = -hx;
    c.beginPath(); c.moveTo(hx, 0); c.lineTo(hx, side * w); c.stroke(); arc(hx, ox, w);
  } else if (kind === 'double') {
    const r = w / 2;
    c.beginPath(); c.moveTo(-w / 2, 0); c.lineTo(-w / 2, side * r); c.moveTo(w / 2, 0); c.lineTo(w / 2, side * r); c.stroke();
    arc(-w / 2, 0, r); arc(w / 2, 0, r);
  } else if (kind === 'bifold') {
    const n = 4, seg = w / n, dep = seg * 0.45; c.beginPath(); c.moveTo(-w / 2, 0);
    for (let i = 1; i <= n; i++) c.lineTo(-w / 2 + seg * i, (i % 2 ? side * dep : 0)); c.stroke();
  } else if (kind === 'pocket') {
    c.beginPath(); c.moveTo(-w / 2, 0); c.lineTo(w / 2, 0); c.stroke();
    const px = hs < 0 ? -w / 2 - w : w / 2;           // pocket extends into the wall on the hinge side
    c.save(); c.setLineDash([w * 0.06, w * 0.05]); c.lineWidth = lwOf(it, 0.7);
    c.beginPath(); c.rect(px, -t * 0.3, w, t * 0.6); c.stroke(); c.restore();
  } else if (kind === 'slide') {
    c.beginPath(); c.moveTo(-w / 2, -t * 0.18); c.lineTo(w * 0.05, -t * 0.18); c.moveTo(-w * 0.05, t * 0.18); c.lineTo(w / 2, t * 0.18); c.stroke();
  }
  // 'opening': jambs only
}

/* ============================ sheets ============================ */
const SHEETS = [
  { key: 'exist', no: 'A1.0', title: 'EXISTING CONDITIONS &\nDEMOLITION PLAN', plan: true,
    filter: it => it.status !== 'new' ? 'full' : null },
  { key: 'prop', no: 'A2.0', title: 'PROPOSED\nFLOOR PLAN', plan: true,
    filter: it => { if (it.status === 'demo') return null; const c = itemCat(it); if (c === 'struct' || c === 'room' || c === 'dim' || c === 'text') return 'full'; return it.type === 'sym' && (SYMBOLS[it.kind] || {}).plan ? 'full' : null; } },
  { key: 'furn', no: 'A3.0', title: 'EXAMPLE FURNITURE LAYOUT\n(NOT FOR PERMIT)', plan: true,
    filter: it => { if (it.status === 'demo') return null; const c = itemCat(it); if (c === 'struct' || c === 'room' || c === 'furn' || c === 'text') return 'full'; return it.type === 'sym' && (SYMBOLS[it.kind] || {}).plan ? 'full' : null; } },
  { key: 'elec', no: 'E1.0', title: 'PROPOSED\nELECTRICAL PLAN', plan: true,
    filter: it => { if (it.status === 'demo') return null; const c = itemCat(it); if (c === 'elec') return 'full'; return (c === 'struct' || c === 'room') ? 'ghost' : null; } },
  { key: 'mech', no: 'M1.0', title: 'PROPOSED PLUMBING &\nMECHANICAL PLAN', plan: true,
    filter: it => { if (it.status === 'demo') return null; const c = itemCat(it); if (c === 'plumb' || c === 'mech') return 'full'; return (c === 'struct' || c === 'room') ? 'ghost' : null; } },
  { key: 'notes', no: 'G1.0', title: 'GENERAL NOTES &\nSCHEDULES', plan: false, filter: () => null }
];
const PAPERS = {
  letter:  { name: 'Letter 11x8.5 in',  w: 11, h: 8.5, dpi: 300 },
  tabloid: { name: 'Tabloid 17x11 in',  w: 17, h: 11, dpi: 300 },
  archc:   { name: 'ARCH C 24x18 in',   w: 24, h: 18, dpi: 200 },
  archd:   { name: 'ARCH D 36x24 in',   w: 36, h: 24, dpi: 150 }
};
const SCALES = [[0.25, '1/4" = 1\'-0"'], [3 / 16, '3/16" = 1\'-0"'], [0.125, '1/8" = 1\'-0"'], [3 / 32, '3/32" = 1\'-0"'], [1 / 16, '1/16" = 1\'-0"']];

function planBounds(P, mode) {
  let b = null;
  P.items.forEach(it => {
    if (!mode(it)) return; const bb = itemBounds(it); if (!bb) return;
    b = b ? { x0: Math.min(b.x0, bb.x0), y0: Math.min(b.y0, bb.y0), x1: Math.max(b.x1, bb.x1), y1: Math.max(b.y1, bb.y1) } : bb;
  });
  return b;
}
function fmtArea(inches2) { return Math.round(inches2 / 144) + ' SF'; }

function makeLegend(P, sheet) {
  const seen = {}, out = [];
  const add = (key, e) => { if (!seen[key]) { seen[key] = 1; out.push(e); } };
  const sf = { existing: ' (EXISTING)', new: ' (NEW)', demo: ' (REMOVE)' };
  const hasNew = {}, hasEx = {};
  P.items.forEach(it => { if (sheet.filter(it) !== 'full') return; if (it.type === 'sym') { (it.status === 'new' ? hasNew : hasEx)[it.kind] = 1; } });
  P.items.forEach(it => {
    if (sheet.filter(it) !== 'full') return;
    if (it.type === 'wall') add('wall|' + it.status, { kind: 'wall', status: it.status, name: it.status === 'new' ? 'NEW WALL' : it.status === 'demo' ? 'EXISTING WALL TO BE REMOVED' : 'EXISTING WALL TO REMAIN' });
    else if (it.type === 'sym') { const d = SYMBOLS[it.kind]; if (d) add('s|' + it.kind + '|' + it.status, { kind: 'sym', sym: it.kind, status: it.status, name: d.name.toUpperCase() + ((hasNew[it.kind] && hasEx[it.kind]) || it.status === 'demo' ? sf[it.status] : '') }); }
    else if (it.type === 'line') { const lt = LINE_TYPES[it.ltype]; if (lt) add('l|' + it.ltype + '|' + it.status, { kind: 'line', ltype: it.ltype, status: it.status, name: lt.name.toUpperCase() }); }
    else if (it.type === 'door') add('door', { kind: 'door', status: it.status, name: 'DOOR (SEE SCHEDULE)' });
    else if (it.type === 'window') add('win', { kind: 'win', status: it.status, name: 'WINDOW (SEE SCHEDULE)' });
  });
  return out;
}

function roomFinished(r) { return r.fin != null ? !!r.fin : !/UNFINISH|CRAWL/i.test(r.name || ''); }
function areaTotals(P) {
  let fin = 0, unf = 0;
  P.items.forEach(r => { if (r.type === 'room' && r.status !== 'demo' && r.pts.length >= 3) { const a = Math.abs(polyArea(r.pts)) / 144; if (roomFinished(r)) fin += a; else unf += a; } });
  return { fin, unf };
}
function polyDist(p, pts) { let d = Infinity; for (let i = 0; i < pts.length; i++) d = Math.min(d, segProj(p, pts[i], pts[(i + 1) % pts.length]).d); return d; }
function schedules(P) {
  const doors = P.items.filter(i => i.type === 'door' && i.status !== 'demo'), wins = P.items.filter(i => i.type === 'window' && i.status !== 'demo');
  const rooms = P.items.filter(i => i.type === 'room' && i.status !== 'demo');
  const counts = {};
  P.items.forEach(i => { if (i.type === 'sym' && i.status === 'new') { const n = (SYMBOLS[i.kind] || {}).name || i.kind; counts[n] = (counts[n] || 0) + 1; } });
  return { doors, wins, rooms, counts };
}
/* IRC R310-style emergency escape & rescue opening check (informational) */
function egressCheck(win) {
  const cw = win.cw || 0, ch = win.ch || 0, sill = win.sill == null ? 44 : win.sill, issues = [];
  const area = cw * ch / 144;
  if (!cw || !ch) return { ok: null, area: 0, issues: ['Enter net clear opening width and height'] };
  if (win.status === 'existing' && area >= 4 && sill <= 44 && ((cw >= 22 && ch >= 20) || (cw >= 20 && ch >= 22))) return { ok: true, area, issues: [], note: 'Meets the county allowance for an EXISTING operable window (4 sf, 22" x 20")' };
  if (area < 5.7) issues.push('Net clear area ' + area.toFixed(2) + ' sf < 5.7 sf');
  if (ch < 24) issues.push('Clear height < 24"');
  if (cw < 20) issues.push('Clear width < 20"');
  if (sill > 44) issues.push('Sill > 44" above floor');
  return { ok: issues.length === 0, area, issues };
}

function renderSheet(P, sheet, opt, mkCanvas) {
  const paper = opt.paper, dpi = opt.dpi || paper.dpi, bw = opt.bw !== false;
  const WI = paper.w, HI = paper.h;
  const cv = mkCanvas(Math.round(WI * dpi), Math.round(HI * dpi)), c = cv.getContext('2d');
  cv.pbScale = null;
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  c.save(); c.scale(dpi, dpi);
  const M = 0.4, tbW = Math.max(2.3, Math.min(3.4, WI * 0.2));
  const ink = '#000';
  // border
  c.strokeStyle = ink; c.lineWidth = 0.03; c.strokeRect(M, M, WI - 2 * M, HI - 2 * M);
  const tbX = WI - M - tbW;
  c.lineWidth = 0.02; c.beginPath(); c.moveTo(tbX, M); c.lineTo(tbX, HI - M); c.stroke();

  const draw = P.meta;
  const area = { x: M + 0.3, y: M + 0.3, w: tbX - M - 0.6, h: HI - 2 * M - 0.6 };
  let scaleName = '', K = 48, legend = [];
  const sheetMode = sheet.filter;

  if (sheet.plan) {
    const b = planBounds(P, sheetMode) || (P.bg && opt.bgSize ? { x0: P.bg.x, y0: P.bg.y, x1: P.bg.x + opt.bgSize[0] * P.bg.scale, y1: P.bg.y + opt.bgSize[1] * P.bg.scale } : { x0: 0, y0: 0, x1: 240, y1: 180 });
    const bw0 = b.x1 - b.x0, bh0 = b.y1 - b.y0;
    const pad = 0.5;     // paper inches of room for dims/text around the plan
    let s = SCALES[SCALES.length - 1][0];
    scaleName = SCALES[SCALES.length - 1][1];
    for (const sc of SCALES) { if (bw0 * sc[0] / 12 <= area.w - 2 * pad && bh0 * sc[0] / 12 <= area.h - 2 * pad - 0.7) { s = sc[0]; scaleName = sc[1]; break; } }
    if (opt.scale) { const f = SCALES.find(x => x[0] === opt.scale); if (f) { s = f[0]; scaleName = f[1]; } }
    K = 12 / s; cv.pbScale = s;
    const pw0 = bw0 * s / 12, ph0 = bh0 * s / 12;
    const ox = area.x + (area.w - pw0) / 2 - b.x0 * s / 12, oy = area.y + (area.h - 0.7 - ph0) / 2 - b.y0 * s / 12;
    c.save(); c.beginPath(); c.rect(area.x - 0.1, area.y - 0.1, area.w + 0.2, area.h + 0.2); c.clip();
    c.translate(ox, oy); c.scale(s / 12, s / 12);
    render(c, P, { z: dpi * s / 12, K, pw: n => n * 0.007 * K, mode: sheetMode, bw, bgc: '#fff', bg: null, rooms: false, print: true });
    c.restore();
    legend = makeLegend(P, sheet);
    if (sheet.no === 'A2.0') {
      const tt = areaTotals(P); let ty = area.y + 0.05;
      drawText(c, 'FINISHED: ' + Math.round(tt.fin) + ' SF', area.x, ty + 0.06, 0.13, { align: 'left', bold: true }); ty += 0.2;
      drawText(c, 'UNFINISHED: ' + Math.round(tt.unf) + ' SF', area.x, ty + 0.06, 0.13, { align: 'left', bold: true }); ty += 0.2;
      if (draw.address) drawText(c, draw.address, area.x, ty + 0.06, 0.1, { align: 'left' });
    }
    // scale bar
    const sbX = area.x, sbY = area.y + area.h - 0.25, ft = s >= 0.2 ? 10 : (s >= 0.1 ? 20 : 40), seg = ft / 2;
    c.save(); c.lineWidth = 0.014; c.strokeStyle = ink; c.fillStyle = ink;
    for (let i = 0; i < 2; i++) { c.beginPath(); c.rect(sbX + i * seg * s, sbY, seg * s, 0.08); i === 0 ? c.fill() : c.stroke(); }
    drawText(c, '0', sbX, sbY - 0.1, 0.1, {}); drawText(c, String(seg) + "'", sbX + seg * s, sbY - 0.1, 0.1, {}); drawText(c, ft + "'", sbX + ft * s, sbY - 0.1, 0.1, {});
    drawText(c, 'GRAPHIC SCALE', sbX + ft * s / 2, sbY + 0.2, 0.09, {});
    // north arrow
    const nx = area.x + area.w - 0.5, ny = area.y + area.h - 0.55, nang = (draw.north || 0) * Math.PI / 180;
    c.translate(nx, ny); c.rotate(nang);
    c.beginPath(); c.moveTo(0, -0.32); c.lineTo(0.12, 0.2); c.lineTo(0, 0.1); c.lineTo(-0.12, 0.2); c.closePath(); c.stroke(); c.fill(); c.restore();
    const np = rotPt(0, -0.48, nang);
    drawText(c, 'N', nx + np[0], ny + np[1], 0.14, { bold: true });
  } else {
    drawNotesSheet(c, P, area, dpi);
  }

  // ---- title block
  const x0 = tbX + 0.12, wTB = tbW - 0.24;
  let y = M + 0.15;
  const label = (t, yy) => drawText(c, t, x0, yy, 0.075, { align: 'left', color: '#444' });
  label('PROJECT', y); y += 0.16;
  const wrapDraw = (t, h, bold, maxLines) => {
    const ls = wrapLines(c, t, h, wTB).slice(0, maxLines || 3);
    ls.forEach(l => { drawText(c, l, x0, y + h * 0.6, h, { align: 'left', bold }); y += h * 1.25; });
  };
  wrapDraw((draw.name || '').toUpperCase(), 0.17, true, 2);
  if (draw.address) wrapDraw(draw.address, 0.11, false, 2);
  if (draw.parcel) wrapDraw('PARCEL / PIN: ' + draw.parcel, 0.1, false, 1);
  y += 0.06;
  if (draw.owner) { label('OWNER', y); y += 0.14; wrapDraw(draw.owner, 0.11, false, 2); y += 0.04; }
  if (draw.designer) { label('DRAWN BY', y); y += 0.14; wrapDraw(draw.designer, 0.11, false, 2); y += 0.04; }
  if (draw.contractor) { label('CONTRACTOR', y); y += 0.14; wrapDraw(draw.contractor, 0.11, false, 2); y += 0.04; }
  c.lineWidth = 0.012; c.beginPath(); c.moveTo(tbX, y); c.lineTo(WI - M, y); c.stroke(); y += 0.14;

  const bottomH = HI < 10 ? 1.8 : 2.15, limitY = HI - M - bottomH;
  if (legend.length) {
    label('LEGEND', y); y += 0.2;
    const lp = { existing: bw ? '#555' : '#4a4a4a', new: bw ? '#000' : '#0b57d0', demo: bw ? '#000' : '#d93025' };
    for (const e of legend) {
      if (y > limitY - 0.3) { drawText(c, '(more symbols - see plan)', x0, y - 0.05, 0.08, { align: 'left', color: '#444' }); break; }
      const cellW = 0.62, cellH = HI < 10 ? 0.26 : 0.3, cx = x0 + cellW / 2, cy = y + 0.1;
      c.save(); c.beginPath(); c.rect(x0, y - 0.06, cellW, cellH); c.clip(); c.translate(cx, cy);
      drawLegendIcon(c, e, lp, bw, K, cellW, cellH);
      c.restore();
      const ls = wrapLines(c, e.name, 0.09, wTB - cellW - 0.1);
      ls.slice(0, 2).forEach((l, i) => drawText(c, l, x0 + cellW + 0.1, cy + (i - (Math.min(ls.length, 2) - 1) / 2) * 0.12, 0.09, { align: 'left' }));
      y += cellH + 0.03;
    }
  }
  // bottom block
  let by = HI - M - bottomH;
  c.lineWidth = 0.012; c.beginPath(); c.moveTo(tbX, by); c.lineTo(WI - M, by); c.stroke(); by += 0.1;
  const tl = sheet.title.split('\n');
  tl.forEach(l => { drawText(c, l, x0, by + 0.12, 0.17, { align: 'left', bold: true }); by += 0.24; });
  by += 0.06;
  const row = (k, v) => { drawText(c, k, x0, by + 0.05, 0.075, { align: 'left', color: '#444' }); drawText(c, v, x0 + 0.75, by + 0.05, 0.1, { align: 'left', bold: k === 'SHEET NO.' }); by += 0.2; };
  row('SHEET NO.', sheet.no);
  row('SCALE', sheet.plan ? scaleName : 'N/A');
  row('DATE', draw.date || '');
  row('PAPER', paper.name.replace(/ in$/, '"'));
  if (!draw.scaleVerified && sheet.plan) { drawText(c, 'DRAFT - SCALE NOT FIELD-VERIFIED', x0, by + 0.08, 0.085, { align: 'left', bold: true }); }
  c.restore();
  return cv;
}

function drawLegendIcon(c, e, lp, bw, K, cw, ch) {
  /* c is in paper inches, origin at the centre of the icon cell */
  const col = lp[e.status] || '#000';
  const sc0 = 0.25 / 12;                                   // paper in per world in (1/4" scale)
  const inWorld = (item, sc) => {
    const KK = 1 / sc;
    c.save(); c.scale(sc, sc);
    render(c, { items: [item], bg: null }, { z: 1, K: KK, pw: n => n * 0.007 * KK, mode: () => 'full', bw, bgc: '#fff', rooms: false });
    c.restore();
  };
  if (e.kind === 'wall') { inWorld({ id: 0, type: 'wall', status: e.status, a: [-0.26 / sc0, 0], b: [0.26 / sc0, 0], t: 0.11 / sc0 }, sc0); return; }
  if (e.kind === 'sym') {
    const d = SYMBOLS[e.sym];
    const fit = Math.min(1, (cw * 0.85) / (d.w * sc0), (ch * 0.85) / (d.d * sc0));
    inWorld({ id: 0, type: 'sym', kind: e.sym, status: e.status, x: 0, y: 0, rot: 0, w: d.w, d: d.d }, sc0 * fit); return;
  }
  if (e.kind === 'line') {
    const lt = LINE_TYPES[e.ltype];
    c.save(); c.strokeStyle = col; c.lineWidth = 0.014; c.setLineDash(dashFor(lt.dash, 1));
    c.beginPath(); c.moveTo(-cw * 0.4, 0); c.lineTo(cw * 0.4, 0); c.stroke(); c.restore(); return;
  }
  if (e.kind === 'door') {
    c.save(); c.strokeStyle = col; c.lineWidth = 0.012; const w = 0.3;
    c.beginPath(); c.moveTo(-w / 2, 0); c.lineTo(-w / 2, -w); c.stroke(); c.beginPath(); c.arc(-w / 2, 0, w, -Math.PI / 2, 0); c.stroke();
    c.beginPath(); c.moveTo(-w / 2 - 0.12, 0); c.lineTo(w / 2 + 0.12, 0); c.stroke(); c.restore(); return;
  }
  if (e.kind === 'win') {
    c.save(); c.strokeStyle = col; c.lineWidth = 0.012; c.beginPath(); c.rect(-0.28, -0.04, 0.56, 0.08); c.moveTo(-0.28, 0); c.lineTo(0.28, 0); c.stroke(); c.restore();
  }
}

function drawNotesSheet(c, P, area, dpi) {
  const sch = schedules(P);
  let x = area.x, y = area.y;
  const colW = (area.w - 0.4) / 2;
  const head = (t, xx, yy) => { drawText(c, t, xx, yy + 0.1, 0.14, { align: 'left', bold: true }); c.lineWidth = 0.014; c.beginPath(); c.moveTo(xx, yy + 0.22); c.lineTo(xx + colW, yy + 0.22); c.stroke(); return yy + 0.36; };
  // left column: notes
  y = head('GENERAL NOTES', x, y);
  drawText(c, P.meta.septic ? 'PROPERTY IS ON A SEPTIC SYSTEM.' : 'PROPERTY IS ON PUBLIC SEWER (NO SEPTIC SYSTEM).', x, y + 0.07, 0.115, { align: 'left', bold: true }); y += 0.19;
  wrapLines(c, P.meta.notes || '', 0.115, colW).forEach(l => { drawText(c, l, x, y + 0.07, 0.115, { align: 'left' }); y += 0.17; });
  y += 0.2;
  y = head('ROOM SCHEDULE', x, y);
  const table = (xx, yy, cols, rows, widths) => {
    c.lineWidth = 0.008; let cx = xx;
    cols.forEach((t, i) => { drawText(c, t, cx + 0.04, yy + 0.09, 0.085, { align: 'left', bold: true }); cx += widths[i]; });
    yy += 0.18; c.beginPath(); c.moveTo(xx, yy); c.lineTo(xx + widths.reduce((a, b) => a + b, 0), yy); c.stroke();
    rows.forEach(r => { cx = xx; r.forEach((t, i) => { drawText(c, String(t), cx + 0.04, yy + 0.1, 0.095, { align: 'left' }); cx += widths[i]; }); yy += 0.19; });
    return yy;
  };
  const ratio = colW / 7;
  if (sch.rooms.length) {
    y = table(x, y, ['ROOM', 'AREA', 'CLG HT', 'FIN?', 'STATUS'], sch.rooms.map(r => [(r.name || '(unnamed)').toUpperCase(), fmtArea(Math.abs(polyArea(r.pts))), r.ceil ? fmtFtIn(r.ceil) : '-', roomFinished(r) ? 'FIN' : 'UNFIN', r.status.toUpperCase()]), [ratio * 2.6, ratio * 1.1, ratio * 1.2, ratio * 0.9, ratio * 1.2]);
    const tt = areaTotals(P);
    drawText(c, 'TOTAL FINISHED: ' + Math.round(tt.fin) + ' SF     TOTAL UNFINISHED: ' + Math.round(tt.unf) + ' SF', x, y + 0.08, 0.1, { align: 'left', bold: true }); y += 0.22;
  }
  else { drawText(c, 'No rooms drawn.', x, y + 0.08, 0.1, { align: 'left', color: '#555' }); y += 0.2; }
  y += 0.25;
  const cnt = Object.keys(sch.counts);
  y = head('NEW FIXTURE / DEVICE COUNT', x, y);
  if (cnt.length) y = table(x, y, ['ITEM', 'QTY'], cnt.sort().map(k => [k.toUpperCase(), sch.counts[k]]), [ratio * 5, ratio * 2]);
  else drawText(c, 'No new fixtures placed.', x, y + 0.08, 0.1, { align: 'left', color: '#555' });
  // right column
  x = area.x + colW + 0.4; y = area.y;
  y = head('DOOR SCHEDULE', x, y);
  y = sch.doors.length ? table(x, y, ['TAG', 'WIDTH', 'TYPE', 'STATUS'], sch.doors.map(d => [d.tag || '-', fmtFtIn(d.w), d.kind || 'swing', d.status.toUpperCase()]), [ratio * 1.2, ratio * 1.6, ratio * 2.2, ratio * 2]) : (drawText(c, 'No doors drawn.', x, y + 0.08, 0.1, { align: 'left', color: '#555' }), y + 0.2);
  y += 0.25;
  y = head('WINDOW SCHEDULE', x, y);
  y = sch.wins.length ? table(x, y, ['TAG', 'WIDTH', 'HEIGHT', 'SILL', 'EGRESS'], sch.wins.map(w => [w.tag || '-', fmtFtIn(w.w), fmtFtIn(w.ht || 0), fmtFtIn(w.sill == null ? 44 : w.sill), w.egress ? (egressCheck(w).ok === true ? 'YES (' + egressCheck(w).area.toFixed(1) + ' SF NCO)' : egressCheck(w).ok === false ? 'CHECK' : 'NCO NOT ENTERED') : 'NO']), [ratio * 0.9, ratio * 1.3, ratio * 1.3, ratio * 1.3, ratio * 2.2]) : (drawText(c, 'No windows drawn.', x, y + 0.08, 0.1, { align: 'left', color: '#555' }), y + 0.2);
  y += 0.25;
  drawText(c, 'NCO = net clear opening. Egress sizes are as entered by the drawer; verify against the adopted code.', x, y + 0.05, 0.085, { align: 'left', color: '#444' });
}

/* ============================ furring walls ============================
   Thick existing walls (>= 8", the concrete) form a closed loop. A furred wall of depth F is laid
   along the inside of every concrete wall (F = concrete face to finished face: studs + drywall +
   any insulation/air gap). Left open at windows, stairs, panels and the radon pipe. */
function foundationLoop(P) {
  const ws = P.items.filter(i => i.type === 'wall' && i.status === 'existing' && i.t >= 8 && !i.furr);
  if (ws.length < 3) return null;
  const eq = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5;
  // Try every thick wall as the start, so a stray thick wall that is not part of the loop does not break it.
  for (let s0 = 0; s0 < ws.length; s0++) {
    const used = new Set([s0]), pts = [ws[s0].a.slice(), ws[s0].b.slice()], walls = [ws[s0]];
    for (let guard = 0; guard < 200; guard++) {
      const end = pts[pts.length - 1];
      if (pts.length > 2 && eq(end, pts[0])) { pts.pop(); return { pts, walls }; }
      let nx = null;
      for (let k = 0; k < ws.length && !nx; k++) {
        if (used.has(k)) continue;
        if (eq(ws[k].a, end)) nx = [k, ws[k].b]; else if (eq(ws[k].b, end)) nx = [k, ws[k].a];
      }
      if (!nx) break;
      used.add(nx[0]); pts.push(nx[1].slice()); walls.push(ws[nx[0]]);
    }
  }
  return null;
}
function furringWalls(P, F) {
  const lp = foundationLoop(P); if (!lp || !(F > 0)) return [];
  const { pts, walls } = lp, n = pts.length, lines = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1) return [];
    const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]; let nr = [-u[1], u[0]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!pointInPoly([mid[0] + nr[0] * 3, mid[1] + nr[1] * 3], pts)) nr = [-nr[0], -nr[1]];
    const d = walls[i].t / 2 + F / 2;
    lines.push({ p: [a[0] + nr[0] * d, a[1] + nr[1] * d], u, nr, wall: walls[i], a });
  }
  const isect = (L1, L2) => { const c = L1.u[0] * L2.u[1] - L1.u[1] * L2.u[0]; if (Math.abs(c) < 1e-6) return L2.p.slice(); const t = ((L2.p[0] - L1.p[0]) * L2.u[1] - (L2.p[1] - L1.p[1]) * L2.u[0]) / c; return [L1.p[0] + L1.u[0] * t, L1.p[1] + L1.u[1] * t]; };
  const V = []; for (let i = 0; i < n; i++) V.push(isect(lines[(i + n - 1) % n], lines[i]));
  const obst = P.items.filter(i => i.type === 'stair' || (i.type === 'sym' && ['panel', 'subpanel', 'radon'].includes(i.kind)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const L = lines[i], A = V[i], B = V[(i + 1) % n], len = Math.hypot(B[0] - A[0], B[1] - A[1]); if (len < 1) continue;
    const u = [(B[0] - A[0]) / len, (B[1] - A[1]) / len], nr = [-u[1], u[0]], gaps = [];
    P.items.filter(w => w.type === 'window' && w.wid === L.wall.id).forEach(w => {
      const wl = L.wall, wu = [(wl.b[0] - wl.a[0]), (wl.b[1] - wl.a[1])], wlen = Math.hypot(wu[0], wu[1]);
      const c = [wl.a[0] + wu[0] / wlen * w.s, wl.a[1] + wu[1] / wlen * w.s], sp = (c[0] - A[0]) * u[0] + (c[1] - A[1]) * u[1];
      gaps.push([sp - w.w / 2, sp + w.w / 2]);
    });
    obst.forEach(it => {
      const bb = itemBounds(it); if (!bb) return; const pad = it.type === 'stair' ? 0 : 1.5;
      const cs = [[bb.x0 - pad, bb.y0 - pad], [bb.x1 + pad, bb.y0 - pad], [bb.x1 + pad, bb.y1 + pad], [bb.x0 - pad, bb.y1 + pad]];
      const ss = cs.map(c => (c[0] - A[0]) * u[0] + (c[1] - A[1]) * u[1]), ts = cs.map(c => (c[0] - A[0]) * nr[0] + (c[1] - A[1]) * nr[1]);
      if (Math.min(...ts) < F / 2 - 0.01 && Math.max(...ts) > -F / 2 + 0.01) gaps.push([Math.min(...ss), Math.max(...ss)]);
    });
    gaps.sort((p, q) => p[0] - q[0]);
    let cur = 0;
    const push = (s0, s1) => { if (s1 - s0 > 3) out.push({ type: 'wall', a: [A[0] + u[0] * s0, A[1] + u[1] * s0], b: [A[0] + u[0] * s1, A[1] + u[1] * s1], t: F, status: 'new', furr: true }); };
    gaps.forEach(g => { if (g[0] > cur) push(cur, Math.min(g[0], len)); cur = Math.max(cur, g[1]); });
    if (cur < len) push(cur, len);
  }
  return out;
}
function applyFurring(P, F) {
  P.items = P.items.filter(i => !i.furr); P.meta.furring = F > 0 ? F : 0;
  const ws = furringWalls(P, F); ws.forEach(w => { w.id = nextId(P); P.items.push(w); });
  return ws.length;
}

/* ============================ exports ============================ */
Object.assign(PB, {
  fmtFtIn, parseLen, dist, segProj, pointInPoly, polyArea, polyCentroid, rotPt, rectPts, offsetChain,
  STATUS, LINE_TYPES, SYMBOLS, GROUPS, SHEETS, PAPERS, SCALES, itemCat, newProject, nextId, syncHosted, foundationLoop, furringWalls, applyFurring,
  wallPoly, wallJoins, dimGeom, textBox, itemShape, itemBounds, hitItem, hitTest, snapPoint, render, drawText, textWidth, wrapLines,
  renderSheet, planBounds, schedules, egressCheck, roomFinished, areaTotals, polyDist, palette, TAU, fmtArea, makeLegend
});
G.PB = PB;
if (typeof module !== 'undefined' && module.exports) module.exports = PB;
})(typeof window !== 'undefined' ? window : globalThis);
