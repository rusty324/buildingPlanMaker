/* Basement Planner - material calculator (Materials view).
   takeoff(P, O): measures the drawing (+ field data) -> quantities in LF / SF / counts.
   foamLayout(...): lays rigid foam boards out wall by wall, reuses offcuts, counts seams for tape.
   materialList(T, O): turns the takeoff into a shopping list, written the way a Denver-area finisher would buy it.
   The first three are DOM-free (run in Node); PBMat.render() is the UI. */
(function (G) {
'use strict';
const PB = G.PB || (typeof require !== 'undefined' ? require('./core.js') : null);
const ft = v => Math.round(v / 12 * 10) / 10;          // inches -> feet, 1 decimal
const ceil = Math.ceil, sum = a => a.reduce((s, v) => s + v, 0);

/* ---------- products the foam calculator knows (all editable in the UI) ---------- */
const FOAM_PRESETS = {
  rmax1:  { name: 'RMAX R-Matte Plus-3 1" polyiso (R-6), 4x8',   w: 48, h: 96, thick: 1,   r: 6,   tape: 'foil' },
  xps1:   { name: 'XPS foam board 1" (R-5), 4x8',              w: 48, h: 96, thick: 1,   r: 5,   tape: 'sheathing' },
  xps15:  { name: 'XPS foam board 1-1/2" (R-7.5), 4x8',        w: 48, h: 96, thick: 1.5, r: 7.5, tape: 'sheathing' },
  xps2:   { name: 'XPS foam board 2" (R-10), 4x8',             w: 48, h: 96, thick: 2,   r: 10,  tape: 'sheathing' },
  eps1:   { name: 'EPS foam board 1" (R-4.2), 4x8',            w: 48, h: 96, thick: 1,   r: 4.2, tape: 'sheathing' },
  eps2:   { name: 'EPS foam board 2" (R-8.4), 4x8',            w: 48, h: 96, thick: 2,   r: 8.4, tape: 'sheathing' },
  iso1:   { name: 'Polyiso foil-faced 1" (R-6.5), 4x8',        w: 48, h: 96, thick: 1,   r: 6.5, tape: 'foil' },
  iso2:   { name: 'Polyiso foil-faced 2" (R-13), 4x8',         w: 48, h: 96, thick: 2,   r: 13,  tape: 'foil' },
  custom: { name: 'Custom board',                               w: 48, h: 96, thick: 1,   r: 5,   tape: 'sheathing' }
};
/* Cavity batts. Unfaced: the foam (or the old faced blanket) is already the vapor control layer. Check sf per bag on the label. */
const BATTS = {
  r13: { name: 'R-13 UNFACED batts 15" x 93" (2x4)', r: 13, stud: 3.5, size: '2x4', sf: 40.09 },
  r15: { name: 'R-15 high-density UNFACED batts 15" x 93" (2x4)', r: 15, stud: 3.5, size: '2x4', sf: 40.09 },
  r21: { name: 'R-21 high-density UNFACED batts 15" x 93" (2x6)', r: 21, stud: 5.5, size: '2x6', sf: 40.09 },
  r19: { name: 'R-19 UNFACED batts 15" x 93" (2x6)', r: 19, stud: 5.5, size: '2x6', sf: 40.09 }
};
const TAPES = { sheathing: { name: 'Sheathing / seam tape 1-7/8" x 165 ft', roll: 165 }, foil: { name: 'Foil tape 2-1/2" x 150 ft (UL 181)', roll: 150 } };

function defaults(P) {
  const fc = P.fieldCalc || {}, ceils = (fc.heights || []).filter(h => h.item === 'Ceiling').map(h => h.h);
  const meta = P.meta || {}, finished = meta.ceiling == null ? 96 : meta.ceiling;
  const ins = fc.ins || {}, probed = ['W', 'S', 'E', 'N'].some(k => ins[k] && ins[k].n > 0);
  return {
    frameH: ceils.length ? Math.min(...ceils) : finished + 0.5,  // slab to bottom of joists
    gap: 3,                 // Douglas County: 3" expansion void on every non-bearing slab wall
    spacing: 16, plateFt: 12, waste: 10,
    extIns: probed ? 'existing' : 'foam+batts',
    foam: 'xps1', foamW: 48, foamH: 96, foamThick: 1, foamR: 5, foamTape: 'sheathing', foamOrient: 'vertical', foamWallH: null,
    batt: 'r13', battSF: 40.09,   // sq ft per bag: check the bag you buy
    airGap: 0.5,            // gap between foam (or concrete) and the studs, so a crooked wall still gets a straight face
    understair: true,       // enclosed storage under the stairs needs 1/2" gypsum (county)
    rim: true, rimH: 9.25, sound: true,
    ceiling: 'drywall', wallSheet: '4x12', ceilSheet: '4x12', soffitDrop: 12,
    electrical: true, plumbing: true, hvac: true
  };
}

/* Wall build-up from concrete to finished face, used by "Update drawing from measurements" for the furring depth. */
function wallBuild(O) {
  const foam = /foam/.test(O.extIns), batts = /batts/.test(O.extIns), b = BATTS[O.batt] || BATTS.r13;
  return { keepBlanket: O.extIns === 'existing', ci: foam ? O.foamThick : 0, gap: O.extIns === 'existing' ? 0 : (O.airGap || 0), stud: batts ? b.stud : 3.5, size: batts ? b.size : '2x4' };
}

/* ================= takeoff ================= */
function takeoff(P, O) {
  const items = P.items.filter(i => i.status !== 'demo'), notes = [];
  const rooms = items.filter(i => i.type === 'room' && i.pts && i.pts.length >= 3);
  const roomAt = p => rooms.find(r => PB.pointInPoly(p, r.pts));
  const finishedAt = p => { const r = roomAt(p); return !r || PB.roomFinished(r); };       // not inside any room = assume finished (closets etc.)
  const wetRoom = r => r && /bath|toilet|laundry|wet bar|shower/i.test(r.name || '');
  const quietRoom = r => r && /bed|bath|office|media|theat|den|guest/i.test(r.name || '');
  const H = O.frameH;

  const lp = PB.foundationLoop(P);
  const found = lp ? lp.walls : [];
  const walls = items.filter(i => i.type === 'wall');
  const furr = walls.filter(w => w.furr), parts = walls.filter(w => w.status === 'new' && !w.furr && w.t < 8);
  const len = w => PB.dist(w.a, w.b);
  const J = PB.wallJoins(walls);

  // drywall faces: sample a point 3" off each face and ask which room it is in
  const faces = [];
  const faceInfo = (w, side) => {
    const L = len(w) || 1e-9, n = [-(w.b[1] - w.a[1]) / L, (w.b[0] - w.a[0]) / L], m = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], o = w.t / 2 + 3;
    const p = [m[0] + n[0] * o * side, m[1] + n[1] * o * side]; return { p, room: roomAt(p) };
  };
  parts.forEach(w => [1, -1].forEach(sd => { const f = faceInfo(w, sd); if (finishedAt(f.p)) faces.push({ w, L: len(w), room: f.room, ext: false }); }));
  let extLF = sum(furr.map(len)), extSrc = 'furring walls on the drawing';
  if (furr.length) {
    furr.forEach(w => {   // finished side = the side further from the concrete
      const fs = [1, -1].map(sd => { const f = faceInfo(w, sd); const d = Math.min(...found.map(fw => PB.segProj(f.p, fw.a, fw.b).d)); return { f, d }; }).sort((x, y) => y.d - x.d)[0].f;
      if (finishedAt(fs.p)) faces.push({ w, L: len(w), room: fs.room, ext: true });
    });
  }
  // foundation interior faces (for foam, rim joist and the "no furring drawn" fallback)
  let fSegs = [];
  if (lp && PB.offsetPoly) {
    const t = sum(found.map(w => w.t)) / found.length, inner = PB.offsetPoly(lp.pts, -t / 2);
    fSegs = inner.map((p, i) => ({ a: p, b: inner[(i + 1) % inner.length], wall: lp.walls[i] })).map(s => Object.assign(s, { L: PB.dist(s.a, s.b) }));
  }
  const fPerim = sum(fSegs.map(s => s.L));
  if (!furr.length) {
    extLF = fPerim; extSrc = 'foundation perimeter (no furring walls drawn yet - Project tab > Add furring walls)';
    if (fPerim) faces.push({ w: null, L: fPerim, room: null, ext: true });
    notes.push('No furring walls are drawn, so the outside walls (framing, insulation, drywall) are taken as the full foundation perimeter.');
  }
  const wallSF = sum(faces.map(f => f.L)) * H / 144;
  const wetSF = sum(faces.filter(f => wetRoom(f.room)).map(f => f.L)) * H / 144;

  // studs: on-centre count + 1, + 1/2 per joined end (a corner's extra stud is shared by two walls), + 2 per T landing on it, + 2 per opening
  const openings = items.filter(i => (i.type === 'door' || i.type === 'window') && i.wid != null);
  const frameWalls = parts.concat(furr);
  let studs = 0, ends = 0, studsExt = 0;
  frameWalls.forEach(w => {
    const L = len(w);
    let n = ceil(L / O.spacing) + 1;
    ['a', 'b'].forEach(e => { if (walls.some(o => o !== w && (PB.dist(o.a, w[e]) < 1.5 || PB.dist(o.b, w[e]) < 1.5))) n += 0.5; else ends++; });
    walls.forEach(o => { if (o === w) return; ['a', 'b'].forEach(e => { const pr = PB.segProj(o[e], w.a, w.b); if (pr.t > 0.02 && pr.t < 0.98 && pr.d <= w.t / 2 + o.t / 2 + 1) n += 2; }); });
    n += 2 * openings.filter(op => op.wid === w.id).length;
    studs += n; if (w.furr) studsExt += n;
  });
  let frameLF = sum(frameWalls.map(len)), extFrameLF = sum(furr.map(len));
  const wallRuns = frameWalls.map(len), runsExt = furr.map(len);
  studs = Math.ceil(studs); studsExt = Math.ceil(studsExt);
  if (!furr.length && fSegs.length) { fSegs.forEach(sg => { const n = Math.ceil(sg.L / O.spacing) + 1; studs += n; studsExt += n; wallRuns.push(sg.L); runsExt.push(sg.L); }); frameLF += fPerim; extFrameLF += fPerim; }

  // ceilings, soffits, rooms
  const finRooms = rooms.filter(r => PB.roomFinished(r));
  let ceilSF = sum(finRooms.map(r => Math.abs(PB.polyArea(r.pts)))) / 144, ceilSrc = 'finished rooms on the drawing';
  if (!finRooms.length && fSegs.length) { ceilSF = Math.abs(PB.polyArea(fSegs.map(s => s.a))) / 144 * 0.85; ceilSrc = '85% of the foundation floor area (no finished rooms drawn)'; notes.push('No finished rooms are drawn: ceiling and paint areas use 85% of the floor inside the foundation.'); }
  const perimFin = sum(finRooms.map(r => { let p = 0; for (let i = 0; i < r.pts.length; i++) p += PB.dist(r.pts[i], r.pts[(i + 1) % r.pts.length]); return p; }));
  const soff = items.filter(i => i.type === 'line' && ['soffit', 'duct', 'beam'].includes(i.ltype)).filter(l => {
    let L = 0; for (let k = 0; k < l.pts.length - 1; k++) L += PB.dist(l.pts[k], l.pts[k + 1]); l._L = L;
    const m = l.pts[Math.floor(l.pts.length / 2)]; return finishedAt(m);
  });
  const soffLF = sum(soff.map(l => l._L)), soffW = soff.length ? sum(soff.map(l => (l.bw != null ? l.bw : (PB.LINE_TYPES[l.ltype] || {}).bw || 12) * l._L)) / soffLF : 0;

  // doors / windows
  const doors = items.filter(i => i.type === 'door' && i.status === 'new').map(d => {
    const near = rooms.filter(r => PB.polyDist([d.x, d.y], r.pts) <= 18 || PB.pointInPoly([d.x, d.y], r.pts));
    return { w: d.w, kind: d.kind || 'swing', privacy: near.some(r => /bed|bath|toilet/i.test(r.name || '')), closet: near.some(r => /closet|storage|mech/i.test(r.name || '')) || d.kind === 'bifold' };
  });
  const wins = items.filter(i => i.type === 'window' && finishedAt([i.x, i.y]) && found.some(f => f.id === i.wid)).map(w => ({ w: w.w, h: w.ht || 48 }));
  const baseLF = Math.max(0, perimFin - sum(doors.map(d => d.w * 2)));

  const sym = k => items.filter(i => i.type === 'sym' && i.status === 'new' && i.kind === k).length;
  const dev = {}; ['outlet', 'gfci', 'outlet240', 'switch1', 'switch3', 'dimmer', 'light', 'recessed', 'fan', 'junction', 'smoke', 'co', 'smokeco', 'exhaust', 'supply', 'returng',
    'toilet', 'sink', 'vanity', 'shower', 'tub', 'wetbar', 'washer', 'dryer', 'drain'].forEach(k => { dev[k] = sym(k); });
  const stair = items.find(i => i.type === 'stair');
  const quietSF = sum(faces.filter(f => !f.ext && quietRoom(f.room)).map(f => f.L)) * H / 144 / 2;   // one cavity per wall, faces come in pairs

  // rigid foam: concrete faces, minus nothing for windows (offcuts fill around them)
  const foamH = O.foamWallH || Math.max(12, H - 1.5);          // slab to top of foundation (sill plate sits on it)
  const foamWalls = fSegs.map(s => ({ L: s.L, H: foamH, windows: items.filter(i => i.type === 'window' && i.wid === s.wall.id).map(w => ({ w: w.w, h: w.ht || 48 })) }));

  return {
    H, notes, extLF, extSrc, partLF: sum(parts.map(len)), frameLF, studs, studsExt, extFrameLF, runsExt, freeEnds: ends, faces: faces.length,
    wallSF, wetSF, ceilSF, ceilSrc, soffLF, soffW, perimFin, baseLF, doors, wins, dev, stair: stair ? { run: stair.run, w: stair.w } : null,
    fPerim, foamWalls, foamH, quietSF, rooms: finRooms.length, roomsAll: rooms.length,
    foundCorners: fSegs.length, wallRuns
  };
}

/* ================= rigid foam layout =================
   Each wall is covered column by column (board width along the wall, or board height if laid horizontal),
   row by row up the wall. Pieces are cut from new boards or from usable offcuts (both dimensions >= 6").
   Seams = joints between pieces inside a wall + the inside/outside corners between walls. */
function foamLayout(walls, bd, orient) {
  const bw = orient === 'horizontal' ? bd.h : bd.w, bh = orient === 'horizontal' ? bd.w : bd.h;
  const pieces = []; let seamLF = 0, area = 0, net = 0;
  walls.forEach(w => {
    const cols = ceil(w.L / bw - 1e-6), rows = ceil(w.H / bh - 1e-6);
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) pieces.push([Math.min(bw, w.L - c * bw), Math.min(bh, w.H - r * bh)]);
    seamLF += (cols - 1) * w.H + (rows - 1) * w.L;
    area += w.L * w.H; net += w.L * w.H - sum((w.windows || []).map(o => o.w * o.h));
  });
  pieces.sort((p, q) => q[0] * q[1] - p[0] * p[1]);
  const scraps = []; let boards = 0;
  const fits = (s, p) => (s[0] >= p[0] - 0.01 && s[1] >= p[1] - 0.01) ? 0 : (s[0] >= p[1] - 0.01 && s[1] >= p[0] - 0.01) ? 1 : -1;
  pieces.forEach(p => {
    let bi = -1, ba = Infinity, rot = 0;
    scraps.forEach((s, i) => { const f = fits(s, p); if (f >= 0 && s[0] * s[1] < ba) { ba = s[0] * s[1]; bi = i; rot = f; } });
    let s;
    if (bi >= 0) { s = scraps.splice(bi, 1)[0]; if (rot) p = [p[1], p[0]]; }
    else { boards++; s = [bw, bh]; }
    // guillotine cut: keep the strip beside the piece and the strip above it
    const right = [s[0] - p[0], p[1]], top = [s[0], s[1] - p[1]];
    [right, top].forEach(r => { if (r[0] >= 6 && r[1] >= 6) scraps.push(r); });
  });
  const corners = walls.length > 1 ? walls.length : 0;
  seamLF += corners * (walls[0] ? walls[0].H : 0);
  return { boards, pieces: pieces.length, seamLF, areaSF: area / 144, netSF: net / 144, boardSF: bw * bh / 144, corners };
}

/* ================= material list ================= */
function materialList(T, O) {
  const L = [], add = (cat, key, name, qty, unit, why, note) => { if (qty > 0 || qty === 'note') L.push({ cat, key, name, qty: qty === 'note' ? '' : qty, unit, why, note: note || '' }); };
  const W = 1 + O.waste / 100, H = T.H, fmt = v => PB.fmtFtIn(v, 8);
  const stud = H - 1.5 - O.gap - 1.5 - 1.5;                       // PT sole + void + wall bottom plate + top plate
  const studStock = stud <= 92.625 ? '92-5/8" precut stud' : stud <= 104.625 ? '104-5/8" precut stud' : stud <= 116.625 ? '10 ft stud' : '12 ft stud';
  const plateLF = T.frameLF / 12, sticks = lf => ceil(lf * W / O.plateFt);

  /* ---- 1. Framing ---- */
  const C1 = '1. Framing (floating walls)';
  const WB = wallBuild(O), split = WB.size !== '2x4';
  const fgroups = split ? [{ tag: '', size: '2x4', lf: T.frameLF - T.extFrameLF, studs: T.studs - T.studsExt, label: ' (interior walls)' }, { tag: 'x', size: WB.size, lf: T.extFrameLF, studs: T.studsExt, label: ' (outside walls)' }]
                       : [{ tag: '', size: '2x4', lf: T.frameLF, studs: T.studs, label: '' }];
  fgroups.forEach(g => {
    if (g.lf <= 0) return;
    const glf = g.lf / 12;
    add(C1, 'pt' + g.tag, 'Pressure-treated ' + g.size + ' sole plate, ' + O.plateFt + ' ft' + g.label, sticks(glf), 'pcs', fmt(g.lf) + ' of wall + ' + O.waste + '% waste', 'Anything touching concrete must be pressure treated (ground contact not needed indoors).');
    add(C1, 'bplate' + g.tag, g.size + ' SPF wall bottom plate, ' + O.plateFt + ' ft' + g.label, sticks(glf), 'pcs', 'same run as the sole plate', 'The wall hangs from the joists and its bottom plate floats ' + O.gap + '" above the PT sole plate (Douglas County expansive-soil rule).');
    add(C1, 'tplate' + g.tag, g.size + ' SPF top plate, ' + O.plateFt + ' ft' + g.label, sticks(glf), 'pcs', 'same run', 'Single top plate nailed to the joists; where a wall runs parallel between joists, add the blocking below.');
    add(C1, 'studs' + g.tag, g.size + ' ' + studStock + g.label, ceil(g.studs * W), 'pcs', g.studs + ' studs at ' + O.spacing + '" o.c. incl. corners, T backers and openings + ' + O.waste + '%', 'Cut length about ' + fmt(stud) + ' (' + fmt(H) + ' to joists - 1 1/2" PT - ' + O.gap + '" void - 3" plates).');
  });
  add(C1, 'block', '2x4 SPF 8 ft for blocking, nailers and headers', ceil((plateLF * 0.2 + T.soffLF / 12 * 4 + T.doors.length * 8) / 8 * W), 'pcs', '20% of wall LF for parallel-to-joist blocking and drywall nailers, 4 LF per LF of soffit, 8 LF per door', 'Non-bearing: flat 2x4 headers are fine.');
  add(C1, 'fireblk', 'Fireblocking along top of outside walls (2x4, or mineral-wool strips)', ceil(T.extLF / 12 / 8 * W), 'pcs (8 ft 2x4)', fmt(T.extLF) + ' of outside wall', 'Close the gap between the furred wall and the concrete at the ceiling line, and at soffits. Required by the county (fire blocking every 10 ft and at ceiling/floor lines).');
  const pins = sum(T.wallRuns.map(l => ceil(l / 24) + 1));
  add(C1, 'pins', 'Powder-actuated pins 2-1/2" with washers (PT plate to slab)', ceil(pins / 100), 'box of 100', pins + ' pins: one every 24" + one near each end', 'Or 3/16" x 3-1/4" Tapcons. Plus .27 cal loads (one per pin).');
  add(C1, 'loads', '.27 caliber strip loads (for the pins)', ceil(pins / 100), 'box of 100', 'one per pin');
  const spikes = sum(T.wallRuns.map(l => ceil(l / 24) + 1));
  add(C1, 'spikes', '60d (6") or 10" spikes for the floating joint', ceil(spikes / 11), 'lb', spikes + ' spikes (one per 24" + ends), about 11 per lb', 'Drilled oversize through the hanging wall\'s bottom plate into the PT plate so the slab can rise without lifting the wall.');
  const nails = T.studs * 4 + ceil(T.frameLF / 16) * 2 + T.doors.length * 30;
  add(C1, 'nails', 'Framing nails 3-1/4" x .131 (16d), collated', ceil(nails * 1.15 / 2500), 'box of 2500', 'about ' + nails + ' nails: 4 per stud, 2 per joist crossing, 30 per door');
  add(C1, 'sillseal', 'Sill sealer foam gasket 3-1/2" x 50 ft', ceil(plateLF / 50), 'roll', 'under the PT plates', 'Cheap capillary and air break between slab and plate.');
  add(C1, 'shims', 'Wood shims (bundle)', ceil(T.doors.length / 3), 'bundle', '1 bundle per 3 doors');

  /* ---- 2. Insulation ---- */
  const C2 = '2. Insulation';
  const extSF = T.extLF * H / 144;
  const useFoam = /foam/.test(O.extIns), useBatts = /batts/.test(O.extIns);
  if (O.extIns === 'existing') add(C2, 'blanket', 'Keep the existing builder blanket (no new wall insulation)', 'note', '', 'Douglas County may accept existing builder insulation of at least R-11 continuous with no additions (guide p.11). Confirm with the inspector before you frame.', 'Patch any tears with the blanket\'s own facing tape; frame 2x4 walls in front of it.');
  const BT = BATTS[O.batt] || BATTS.r13;
  if (useFoam) add(C2, 'blanketoff', 'Remove any existing builder blanket first', 'note', '', 'Foam has to be glued tight to bare concrete; the old vinyl-faced blanket and its nails/strapping come off. Contractor bags for the scrap.', 'With the blanket gone you can also tape concrete-to-concrete directly.');
  if (useBatts) add(C2, 'batts', BT.name, ceil(extSF * 0.9 * 1.05 / O.battSF), 'bag', fmt(T.extLF) + ' of outside wall x ' + fmt(H) + ' = ' + Math.round(extSF) + ' sf, 90% cavity, ' + O.battSF + ' sf per bag', 'Unfaced: no second vapor barrier inside foam or an existing faced blanket. Basement walls are exempt from the interior vapor-retarder rule.');
  let foam = null;
  if (useFoam && T.foamWalls.length) {
    const bd = { w: O.foamW, h: O.foamH };
    foam = foamLayout(T.foamWalls, bd, O.foamOrient);
    const tp = TAPES[O.foamTape] || TAPES.sheathing;
    add(C2, 'foam', (FOAM_PRESETS[O.foam] || FOAM_PRESETS.custom).name.replace(/,? \d+x\d+$/, '') + ' ' + O.foamW / 12 + 'x' + O.foamH / 12, ceil(foam.boards * 1.05), 'boards', T.foamWalls.length + ' concrete walls, ' + Math.round(foam.areaSF) + ' sf at ' + fmt(T.foamH) + ' high; laid ' + O.foamOrient + ', offcuts reused: ' + foam.boards + ' boards + 5% breakage', 'Glue it tight to the concrete, full height and length (county: R-5 continuous behind R-13 batts, or R-15 continuous on its own).');
    add(C2, 'foamtape', tp.name, ceil(foam.seamLF / 12 * 1.1 / tp.roll), 'roll', Math.round(foam.seamLF / 12) + ' LF of seams (' + foam.corners + ' wall corners incl.) + 10%', O.foamTape === 'foil' ? 'Foil-faced polyiso: use foil tape on every seam.' : 'Tape every board seam and corner so the foam acts as the air and vapor control layer.');
    add(C2, 'foamglue', 'Foam-safe construction adhesive, 28 oz (e.g. PL 300)', ceil(foam.boards / 4), 'tube', '1 large tube per 4 boards');
    add(C2, 'foamcan', 'Low-expansion spray foam (seal foam at top and bottom edges)', ceil(T.fPerim / 12 / 40), 'can', 'one can per 40 LF of wall (two edges)');
    add(C2, 'foamnote', 'Foam must be covered by 1/2" drywall (thermal barrier)', 'note', '', 'IRC R316.4: exposed foam is not allowed in living space; the framed wall with drywall covers it. Leave no foam exposed in an unfinished mechanical room either.');
  }
  if (O.rim && T.fPerim) {
    const rimSF = T.fPerim / 12 * O.rimH / 12;
    add(C2, 'rimfoam', '2" XPS (R-10) for rim-joist cut-and-cobble, 4x8', ceil(rimSF * 1.25 / 32), 'boards', fmt(T.fPerim) + ' of rim x ' + O.rimH + '" + 25% cutting waste', 'Cut blocks to fit each joist bay, seal all edges with can foam. Or use a two-part spray foam kit.');
    add(C2, 'rimcan', 'Spray foam "Gaps & Cracks" 12 oz (rim blocks, penetrations)', ceil(T.fPerim / 12 / 20), 'can', '1 can per 20 LF of rim');
  }
  if (O.sound && T.quietSF > 0) add(C2, 'sound', 'Sound batts for bedroom/bath/office walls (mineral wool 15.25" x 47", 3")', ceil(T.quietSF * 0.9 * 1.05 / 59.7), 'bag', Math.round(T.quietSF) + ' sf of partition around quiet rooms, 59.7 sf per bag', 'Optional, but cheap while the walls are open.');
  add(C2, 'fireblockfoam', 'Fire-block spray foam (orange), 12 oz', ceil(Math.max(2, T.rooms + 2)), 'can', '1 per room + 2', 'For wire, pipe and duct penetrations through top plates and fire blocking.');

  /* ---- 3. Drywall ---- */
  const C3 = '3. Drywall';
  const shA = s => s === '4x8' ? 32 : s === '4x10' ? 40 : 48;
  const retSF = sum(T.wins.map(w => 2 * (w.w + w.h) * 10)) / 144;          // window returns, ~10" deep (furring + jamb)
  const soffSF = T.soffLF / 12 * (2 * O.soffitDrop + T.soffW) / 12;
  const understair = T.stair && O.understair ? T.stair.run * T.stair.w * 1.2 / 144 + 2 * T.stair.run * 60 / 144 / 2 : 0;
  const wallSF = T.wallSF - T.wetSF + retSF + soffSF + understair;
  add(C3, 'dw', '1/2" drywall ' + O.wallSheet + ' (walls, soffit sides, window returns)', ceil(wallSF * W / shA(O.wallSheet)), 'sheets', Math.round(T.wallSF - T.wetSF) + ' sf of wall faces + ' + Math.round(soffSF) + ' sf soffits + ' + Math.round(retSF) + ' sf returns' + (understair ? ' + ' + Math.round(understair) + ' sf under-stair' : '') + ', + ' + O.waste + '%', '4x12 sheets laid horizontal = fewer butt joints; check they fit down your stairs. Under-stair storage needs 1/2" gypsum on walls and underside (county).');
  if (T.wetSF > 0) add(C3, 'mr', '1/2" moisture-resistant drywall 4x8 (bathroom / laundry walls)', ceil(T.wetSF * W / 32), 'sheets', Math.round(T.wetSF) + ' sf of wet-room walls');
  if (O.ceiling === 'drywall') add(C3, 'ceil', '1/2" sag-resistant ceiling drywall ' + O.ceilSheet, ceil(T.ceilSF * W / shA(O.ceilSheet)), 'sheets', Math.round(T.ceilSF) + ' sf (' + T.ceilSrc + ') + ' + O.waste + '%', 'Rated for 24" framing; on 16" joists regular 1/2" also works. Hang ceilings first.');
  const showers = T.dev.shower + T.dev.tub;
  if (showers) {
    add(C3, 'cbu', 'Cement backer board 3x5 x 1/2" (shower / tub walls)', showers * 6, 'sheets', showers + ' shower/tub: about 6 sheets each', 'Or a foam board system (Kerdi-board, Wedi). Not drywall behind tile in a shower.');
    add(C3, 'cbuscrews', 'Backer-board screws 1-1/4" (1 lb) + alkali-resistant mesh tape', showers, 'set', 'per shower');
  }
  const dwSF = wallSF + T.wetSF + (O.ceiling === 'drywall' ? T.ceilSF : 0);
  add(C3, 'screws', 'Drywall screws 1-1/4" coarse thread', ceil(dwSF * 1.0 / 250 / 5), '5 lb box', Math.round(dwSF) + ' sf, about 1 screw per sf, 250 per lb');
  add(C3, 'tape', 'Paper joint tape 500 ft', ceil(dwSF * 0.37 / 500), 'roll', '370 ft of tape per 1,000 sf (USG figure)');
  const beadLF = T.soffLF / 12 * 2 + sum(T.wins.map(w => 2 * (w.w + w.h))) / 12 + T.freeEnds * H / 12 * 0.5;
  add(C3, 'bead', 'Corner bead 8 ft (paper-faced metal or vinyl)', ceil(beadLF * 1.15 / 8), 'pcs', Math.round(beadLF) + ' LF: soffit edges x2, window returns, wall ends', 'Paper-faced bead set in mud cracks far less than nailed metal in a basement.');
  add(C3, 'mud', 'All-purpose joint compound, 4.5 gal pail', ceil(dwSF * 0.138 / 61.7), 'pail', '138 lb per 1,000 sf (USG figure), 61.7 lb per pail', 'Top coat with lightweight (blue lid) if you prefer; same count.');
  add(C3, 'hot', 'Setting compound (Easy Sand 45 or 90), 18 lb bag', ceil(dwSF / 600), 'bag', '1 bag per 600 sf', 'First coat on corner bead, butt joints and gaps around boxes: dries hard and doesn\'t shrink.');
  add(C3, 'sand', 'Sanding sponges / pole sander screens', ceil(dwSF / 500), 'pack', '1 pack per 500 sf');

  /* ---- 4. Doors and trim ---- */
  const C4 = '4. Doors & trim';
  const groups = {};
  T.doors.forEach(d => { const k = (d.kind === 'swing' ? 'Prehung interior door ' : d.kind === 'bifold' ? 'Bifold closet door ' : d.kind === 'pocket' ? 'Pocket door frame kit + slab ' : d.kind === 'slide' ? 'Bypass sliding door set ' : d.kind === 'double' ? 'Double prehung (pair) ' : 'Cased opening ') + Math.round(d.w) + '" x 80"'; groups[k] = (groups[k] || 0) + 1; });
  Object.keys(groups).sort().forEach(k => add(C4, 'door:' + k, k, groups[k], 'ea', 'from the drawing (new doors)', /Prehung/.test(k) ? 'Order 4-9/16" jambs for 2x4 + 1/2" drywall both sides; check the swing/handing on the plan.' : ''));
  const swing = T.doors.filter(d => d.kind === 'swing' || d.kind === 'double' || d.kind === 'pocket');
  add(C4, 'privacy', 'Privacy door knob/lever (bed & bath)', swing.filter(d => d.privacy).length, 'ea', 'doors next to bedrooms/bathrooms');
  add(C4, 'passage', 'Passage door knob/lever', swing.filter(d => !d.privacy).length, 'ea', 'other swing doors');
  add(C4, 'stops', 'Hinge-pin door stops', T.doors.filter(d => d.kind === 'swing').length, 'ea', 'one per swing door');
  const casLF = sum(T.doors.filter(d => d.kind !== 'opening').map(d => (2 * 82 + d.w + 7) * (d.closet ? 1 : 2))) / 12 + sum(T.doors.filter(d => d.kind === 'opening').map(d => (2 * 82 + d.w + 7) * 2)) / 12;
  add(C4, 'casing', 'Door casing, 7 ft lengths (MDF or finger-joint pine)', ceil(casLF * 1.1 / 7), 'pcs', Math.round(casLF) + ' LF: both sides of each door (closets one side)');
  add(C4, 'base', 'Baseboard, 16 ft lengths', ceil(T.baseLF / 12 * 1.1 / 16), 'pcs', Math.round(T.baseLF / 12) + ' LF: finished-room perimeters minus door openings + 10%', 'Nail base to the wall only, never to the PT plate, so the floating gap keeps working.');
  if (T.wins.length) add(C4, 'stool', 'Window stool / sill board 1x6 (MDF or poplar)', Math.round(sum(T.wins.map(w => w.w + 6)) / 12), 'LF', T.wins.length + ' windows in finished rooms', 'Drywall returns with corner bead on the sides and head; a wood stool at the bottom takes the abuse.');
  const trimLF = casLF + T.baseLF / 12;
  add(C4, 'brads', 'Brad nails 18 ga 2" (box of 2,000)', ceil(trimLF / 400), 'box', '1 box per 400 LF of trim');
  add(C4, 'finish', 'Finish nails 15/16 ga 2-1/2" (box of 2,000)', ceil(trimLF / 600), 'box', '1 box per 600 LF of trim');

  /* ---- 5. Paint ---- */
  const C5 = '5. Paint & caulk';
  const paintW = wallSF + T.wetSF - understair, paintC = O.ceiling === 'drywall' ? T.ceilSF : 0;
  add(C5, 'primer', 'PVA drywall primer, 5 gal', ceil((paintW + paintC) / 300 / 5), 'bucket', Math.round(paintW + paintC) + ' sf, one coat at 300 sf/gal', 'New drywall soaks up the first coat; PVA is the cheap way to seal it.');
  add(C5, 'wallpaint', 'Wall paint (eggshell), gallons', ceil(paintW * 2 / 350), 'gal', Math.round(paintW) + ' sf x 2 coats at 350 sf/gal', 'Bathrooms: satin or a bath-rated paint.');
  if (paintC) add(C5, 'ceilpaint', 'Flat ceiling white, gallons', ceil(paintC * 2 / 400), 'gal', Math.round(paintC) + ' sf x 2 coats at 400 sf/gal');
  add(C5, 'trimpaint', 'Trim and door paint (semi-gloss), gallons', ceil(trimLF / 300), 'gal', Math.round(trimLF) + ' LF of trim + doors');
  add(C5, 'caulk', 'Paintable acrylic caulk, 10 oz', ceil(trimLF / 50), 'tube', '1 tube per 50 LF of trim');
  add(C5, 'sundries', 'Paint sundries (roller covers, tape, plastic, brushes)', ceil(Math.max(1, T.ceilSF / 500)), 'kit', '1 kit per 500 sf of floor');

  /* ---- 6. Electrical ---- */
  const D = T.dev;
  if (O.electrical) {
    const C6 = '6. Electrical (rough counts - confirm with your electrician)';
    const recept = D.outlet + D.gfci, sw = D.switch1 + D.switch3 + D.dimmer, lights = D.light + D.recessed + D.fan, smoke = D.smoke + D.co + D.smokeco;
    add(C6, 'tr', 'Tamper-resistant duplex receptacle 15A', D.outlet, 'ea', 'from the drawing');
    add(C6, 'gfcirec', 'GFCI receptacle (TR) 20A', D.gfci, 'ea', 'bathroom, wet bar, unfinished areas, near HVAC equipment');
    add(C6, 'sp', 'Single-pole switch', D.switch1, 'ea', 'from the drawing');
    add(C6, 'sw3', '3-way switch', D.switch3, 'ea', 'from the drawing', 'Stairs with 6+ risers need a switch at the top and bottom.');
    add(C6, 'dim', 'LED-rated dimmer', D.dimmer, 'ea', 'from the drawing');
    add(C6, 'wafer', '6" canless LED wafer light (IC rated, own j-box)', D.recessed, 'ea', 'from the drawing', 'Wafers need no can and no airtight cover: easy under low basement joists.');
    add(C6, 'fixture', 'Ceiling light fixture', D.light, 'ea', 'from the drawing');
    add(C6, 'fanbox', 'Ceiling fan + fan-rated box', D.fan, 'ea', 'from the drawing');
    add(C6, 'smoke', 'Hardwired interconnected smoke/CO alarm (battery backup)', smoke, 'ea', 'from the drawing', 'Smoke in each bedroom and outside sleeping areas; CO within 15 ft of bedroom doors.');
    add(C6, 'box1', 'New-work 1-gang box', recept + sw, 'ea', 'one per receptacle and switch (gang adjacent switches as needed)');
    add(C6, 'boxr', 'New-work round ceiling box (fixtures, alarms)', D.light + smoke, 'ea', 'one per fixture and alarm');
    const rc = Math.max(1, ceil(recept / 8)), lc = Math.max(1, ceil((lights + sw) / 12)), bath = T.wetSF > 0 ? 1 : 0;
    add(C6, 'nm12', '12/2 NM-B (Romex) 250 ft', ceil((recept * 15 + (rc + bath) * 50) / 250), 'roll', recept + ' receptacles x 15 ft + ' + (rc + bath) + ' home runs x 50 ft', 'Bathroom needs its own 20A circuit.');
    add(C6, 'nm14', '14/2 NM-B 250 ft', ceil(((lights + sw) * 15 + lc * 50) / 250), 'roll', (lights + sw) + ' lights/switches x 15 ft + ' + lc + ' home runs x 50 ft');
    add(C6, 'nm143', '14/3 NM-B 50 ft (3-ways, alarm interconnect)', ceil((D.switch3 * 25 + smoke * 20) / 50), 'roll', '25 ft per 3-way, 20 ft per alarm');
    add(C6, 'afci', 'AFCI / dual-function breakers (match your panel brand)', rc + lc + bath, 'ea', rc + ' receptacle + ' + lc + ' lighting + ' + bath + ' bath circuit(s)', 'Check the panel has room. Habitable-room circuits need AFCI; bathroom needs GFCI.');
    add(C6, 'plates', 'Cover plates', recept + sw, 'ea', 'one per device');
    add(C6, 'wago', 'Lever connectors / wire nuts (assorted box)', 1, 'box', 'allowance');
    add(C6, 'staples', 'Cable staples (box) + nail plates (25)', 1, 'set', 'allowance');
  }
  /* ---- 7. Plumbing & HVAC fixtures ---- */
  if (O.plumbing && (D.toilet + D.sink + D.vanity + D.shower + D.tub + D.wetbar)) {
    const C7 = '7. Plumbing fixtures (rough-in by a plumber)';
    add(C7, 'toilet', 'Toilet + wax ring + supply line', D.toilet, 'ea', 'from the drawing', 'No below-slab drain? You need an up-flush/ejector system - price that first.');
    add(C7, 'vanity', 'Vanity + top + faucet + P-trap kit', D.vanity + D.sink, 'ea', 'from the drawing');
    add(C7, 'shower', 'Shower base/pan + valve + trim + door', D.shower, 'ea', 'from the drawing', 'County: at least 30" x 30", scald-limited valve, safety glass.');
    add(C7, 'tub', 'Tub + valve + surround', D.tub, 'ea', 'from the drawing');
    add(C7, 'barsink', 'Bar sink + faucet', D.wetbar, 'ea', 'from the drawing');
  }
  if (O.hvac && (D.supply + D.returng + D.exhaust)) {
    const C8 = '8. HVAC';
    add(C8, 'reg', 'Supply register 4x10 + boot + 6" duct (about 15 ft)', D.supply, 'ea', 'from the drawing');
    add(C8, 'ret', 'Return grille + panning', D.returng, 'ea', 'from the drawing', 'County wants at least 100 sq in of extra return air when you finish a basement.');
    add(C8, 'bathfan', 'Bath exhaust fan 80 CFM + 4" duct + rim-joist vent cap', D.exhaust, 'ea', 'from the drawing', 'Min 50 CFM, ducted outside (not into the joists).');
  }
  /* ---- 9. Site ---- */
  const C9 = '9. Site & protection';
  add(C9, 'dumpster', 'Dumpster 10-15 yd (or trailer runs)', 1, 'ea', 'drywall scrap is heavy - ask about weight limits');
  add(C9, 'plastic', '6 mil plastic 10x100 + zipper door (dust wall at the stairs)', 1, 'set', 'allowance', 'Seal the furnace return in the work area while sanding, then change the filter.');
  add(C9, 'paper', 'Floor protection paper (stairs and upstairs path)', 1, 'roll', 'allowance');
  return { list: L, foam, stud, studStock };
}

/* ================= UI ================= */
const PBMat = {
  render() {
    const A = G.PBApp, S = A.S, P = S.P, h = A.h, root = document.getElementById('materialsView');
    if (!P) return;
    P.mat = P.mat || {};
    const D = defaults(P), ov = P.mat.opts || (P.mat.opts = {});
    if (!P.mat.v2) {   // earlier versions saved every setting, which froze the measured defaults (framing height): keep only real changes
      Object.keys(ov).forEach(k => { if (k === 'frameH' || k === 'foamWallH' || ov[k] === D[k]) delete ov[k]; }); P.mat.v2 = true;
    }
    const O = Object.assign({}, D, ov); const prices = P.mat.prices || (P.mat.prices = {}); const off = P.mat.off || (P.mat.off = {});
    const T = takeoff(P, O), M = materialList(T, O), fmt = v => PB.fmtFtIn(v, 8);
    const save = () => { A.markDirty(); PBMat.render(); };
    const setO = (k, v) => { if (v === D[k]) delete ov[k]; else ov[k] = v; O[k] = v; };
    const keep = root.scrollTop; root.innerHTML = '';
    const fld = (label, el, tip) => h('div', { class: 'field' }, h('label', null, label, tip ? h('div', { class: 'tip' }, tip) : null), el);
    const num = (k, step) => h('input', { type: 'text', value: O[k] == null ? '' : String(Math.round(O[k] * 1000) / 1000), onchange: e => { if (!String(e.target.value).trim()) { setO(k, D[k]); save(); return; } const v = PB.parseLen(e.target.value); if (v != null) { setO(k, v); save(); } else e.target.value = O[k] == null ? '' : O[k]; } });
    const sel = (k, opts) => { const s = h('select', { onchange: e => { const raw = e.target.value; setO(k, raw !== '' && !isNaN(+raw) ? +raw : raw); if (k === 'foam' && FOAM_PRESETS[O.foam]) { const f = FOAM_PRESETS[O.foam]; setO('foamW', f.w); setO('foamH', f.h); setO('foamThick', f.thick); setO('foamR', f.r); setO('foamTape', f.tape); } save(); } }, opts.map(o => h('option', { value: o[0] }, o[1]))); s.value = String(O[k]); return s; };
    const chk = (k, t) => h('label', null, h('input', { type: 'checkbox', checked: !!O[k], onchange: e => { setO(k, e.target.checked); save(); } }), ' ' + t);

    const inputs = h('div', { class: 'inputs' });
    // where the numbers come from
    const rows = [['Framing height (slab to joists)', fmt(T.H)], ['Outside (furred) walls', fmt(T.extLF) + ' - ' + T.extSrc], ['New partition walls', fmt(T.partLF)], ['Drywall wall faces', Math.round(T.wallSF) + ' sf (' + T.faces + ' faces)'],
      ['Ceilings', Math.round(T.ceilSF) + ' sf - ' + T.ceilSrc], ['Soffits / bulkheads', fmt(T.soffLF)], ['New doors', String(T.doors.length)], ['Windows in finished rooms', String(T.wins.length)], ['Baseboard run', fmt(T.baseLF)], ['Foundation (inside face)', fmt(T.fPerim) + ', ' + T.foundCorners + ' corners']];
    inputs.append(h('div', { class: 'card' }, h('h2', null, 'Takeoff from your drawing'),
      h('table', { class: 'takeoff' }, h('tbody', null, rows.map(r => h('tr', null, h('td', null, r[0]), h('td', null, r[1]))))),
      T.notes.map(n => h('div', { class: 'warn' }, n)),
      h('div', { class: 'tip' }, 'Change the drawing (Draw view) and this list follows. Measured heights and insulation come from the Measure view.')));
    inputs.append(h('div', { class: 'card' }, h('h2', null, 'Framing'),
      fld('Framing height', num('frameH'), 'Slab to bottom of joists. Default: lowest measured ceiling.'),
      fld('Floating-wall void', num('gap'), 'Douglas County requires 3" unless a soils engineer says less.'),
      fld('Stud spacing', sel('spacing', [[16, '16" o.c.'], [24, '24" o.c.']])),
      fld('Plate stock', sel('plateFt', [[8, '8 ft'], [10, '10 ft'], [12, '12 ft'], [16, '16 ft']]), 'Long plates are nice; make sure they make the turn down your stairs.'),
      fld('Waste allowance', num('waste'), 'Percent, applied to lumber and drywall.'),
      h('div', { class: 'tip' }, 'Studs cut to about ' + fmt(M.stud) + ' - buy ' + M.studStock + 's.')));
    inputs.append(h('div', { class: 'card' }, h('h2', null, 'Insulation'),
      fld('Outside walls', sel('extIns', [['existing', 'Keep existing blanket'], ['batts', 'Batts only'], ['foam', 'Rigid foam only'], ['foam+batts', 'Rigid foam + batts']]),
        'County: R-15 continuous, or R-19 batts, or R-13 batts + R-5 continuous.'),
      complianceNote(O, h),
      chk('rim', 'Insulate the rim joists'), O.rim ? fld('Rim joist height', num('rimH'), '2x10 = 9 1/4", 2x12 = 11 1/4", I-joist: measure.') : null,
      chk('sound', 'Sound batts around bedrooms, bath and office'),
      /batts/.test(O.extIns) ? fld('Cavity batts', sel('batt', Object.keys(BATTS).map(k => [k, BATTS[k].name])), BATTS[O.batt] && BATTS[O.batt].size === '2x6' ? 'Needs 2x6 outside walls: the framing list switches them to 2x6.' : 'Fits a 2x4 wall.') : null,
      /batts/.test(O.extIns) ? fld('Batt bag coverage (sf)', num('battSF'), 'From the bag label.') : null,
      O.extIns !== 'existing' ? fld('Gap behind the studs', num('airGap'), 'Between the foam (or concrete) and the studs, so crooked concrete still gets a straight wall. Used for the furring depth.') : null));
    if (/foam/.test(O.extIns)) {
      const tp = TAPES[O.foamTape] || TAPES.sheathing;
      inputs.append(h('div', { class: 'card' }, h('h2', null, 'Rigid foam board'),
        fld('Board', sel('foam', Object.keys(FOAM_PRESETS).map(k => [k, FOAM_PRESETS[k].name]))),
        fld('Board width', num('foamW')), fld('Board length', num('foamH')), fld('Thickness', num('foamThick')), fld('R-value per board', num('foamR')),
        fld('Lay boards', sel('foamOrient', [['vertical', 'Vertical (long side up)'], ['horizontal', 'Horizontal']]), 'Vertical on an 8 ft wall = no horizontal seams.'),
        fld('Wall height to cover', num('foamWallH'), 'Slab to top of the concrete. Blank = framing height - 1 1/2" (sill plate).'),
        fld('Seam tape', sel('foamTape', [['sheathing', TAPES.sheathing.name], ['foil', TAPES.foil.name]])),
        M.foam ? h('div', { class: 'tip' }, M.foam.boards + ' boards (' + M.foam.pieces + ' pieces, offcuts reused), ' + Math.round(M.foam.seamLF / 12) + ' LF of seams = ' + ceil(M.foam.seamLF / 12 * 1.1 / tp.roll) + ' roll(s). Covering ' + Math.round(M.foam.areaSF) + ' sf of concrete with ' + Math.round(M.foam.boards * M.foam.boardSF) + ' sf of board.') : h('div', { class: 'warn' }, 'No closed foundation loop on the drawing, so there are no concrete walls to cover.')));
    }
    inputs.append(h('div', { class: 'card' }, h('h2', null, 'Drywall, ceiling & extras'),
      fld('Ceiling', sel('ceiling', [['drywall', 'Drywall'], ['drop', 'Drop ceiling (priced separately)'], ['open', 'Open / painted joists']])),
      fld('Wall sheets', sel('wallSheet', [['4x8', '4x8'], ['4x10', '4x10'], ['4x12', '4x12']])), fld('Ceiling sheets', sel('ceilSheet', [['4x8', '4x8'], ['4x12', '4x12']])),
      fld('Soffit drop', num('soffitDrop'), 'How far bulkheads come down below the joists.'),
      T.stair ? chk('understair', 'Enclosed storage under the stairs (needs 1/2" drywall on walls and underside)') : null,
      chk('electrical', 'Electrical list'), chk('plumbing', 'Plumbing fixtures'), chk('hvac', 'HVAC')));

    // the list
    let total = 0; const cats = [];
    M.list.forEach(it => { if (!cats.includes(it.cat)) cats.push(it.cat); });
    const tb = h('tbody');
    cats.forEach(c => {
      tb.append(h('tr', null, h('td', { class: 'cat', colspan: 6 }, c)));
      M.list.filter(i => i.cat === c).forEach(it => {
        const isOff = !!off[it.key], pr = prices[it.key], line = (!isOff && it.qty !== '' && pr) ? it.qty * pr : 0; total += line;
        tb.append(h('tr', { class: isOff ? 'off' : '' },
          h('td', null, h('input', { type: 'checkbox', checked: !isOff, title: 'Include', onchange: e => { if (e.target.checked) delete off[it.key]; else off[it.key] = true; A.markDirty(); PBMat.render(); } })),
          h('td', null, h('b', null, it.name), it.note ? h('div', { class: 'why' }, it.note) : null),
          h('td', { class: 'num' }, it.qty === '' ? '' : String(it.qty)), h('td', null, it.unit), h('td', null, h('div', { class: 'why' }, it.why)),
          h('td', { class: 'num' }, it.qty === '' ? '' : h('input', { class: 'price', type: 'text', value: pr == null ? '' : String(pr), placeholder: '$', onchange: e => { const v = parseFloat(String(e.target.value).replace(/[$,]/g, '')); if (isNaN(v)) delete prices[it.key]; else prices[it.key] = v; A.markDirty(); PBMat.render(); } }), line ? h('div', { class: 'why' }, '$' + line.toFixed(2)) : null)));
      });
    });
    const listCard = h('div', null,
      h('div', { class: 'card noprint' }, h('h2', null, 'Material list'),
        h('div', { class: 'tip' }, 'Quantities are rounded up to what you buy (sheets, sticks, boxes). Enter your own unit prices from your supplier to get a total; prices are saved with the project. Untick anything you already have or won\'t use.'),
        h('div', { class: 'row', style: 'display:flex;gap:6px;margin-top:6px' }, h('button', { class: 'btn', onclick: () => exportCSV(M.list, prices, off) }, 'Download CSV'), h('button', { class: 'btn', onclick: () => printList(M.list, prices, off, total) }, 'Print list'))),
      h('table', null, h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Item'), h('th', { class: 'num' }, 'Qty'), h('th', null, 'Unit'), h('th', null, 'How it was figured'), h('th', { class: 'num' }, 'Unit price'))), tb,
        h('tfoot', null, h('tr', null, h('td', { colspan: 5, style: 'text-align:right;font-weight:700' }, 'Total of priced items'), h('td', { class: 'num', style: 'font-weight:700' }, '$' + total.toFixed(2))))));
    root.append(h('div', { class: 'mat' }, inputs, listCard));
    root.scrollTop = keep;
  }
};
function complianceNote(O, h) {
  const ci = /foam/.test(O.extIns) ? O.foamR : 0, cav = /batts/.test(O.extIns) ? (BATTS[O.batt] || BATTS.r13).r : 0;
  let ok = null, t;
  if (O.extIns === 'existing') t = 'Existing R-11 builder blanket: the county may accept it as-is. Ask before framing.';
  else { ok = ci >= 15 || cav >= 19 || (cav >= 13 && ci >= 5); t = 'R-' + ci + ' continuous + R-' + cav + ' cavity: ' + (ok ? 'meets' : 'does NOT meet') + ' the county basement-wall options (R-15 ci, R-19 cavity, or R-13 + R-5 ci).'; }
  return h('div', { class: ok === false ? 'warn' : 'tip' }, t);
}
function rowsFor(list, prices, off) { return list.filter(i => !off[i.key]).map(i => ({ i, p: prices[i.key], t: i.qty !== '' && prices[i.key] ? i.qty * prices[i.key] : null })); }
function exportCSV(list, prices, off) {
  const q = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const lines = [['Category', 'Item', 'Qty', 'Unit', 'How it was figured', 'Note', 'Unit price', 'Line total']].concat(rowsFor(list, prices, off).map(r => [r.i.cat, r.i.name, r.i.qty, r.i.unit, r.i.why, r.i.note, r.p == null ? '' : r.p, r.t == null ? '' : r.t.toFixed(2)]));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.map(l => l.map(q).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = G.PBApp.fileName() + '_materials.csv'; document.body.append(a); a.click(); a.remove();
}
function printList(list, prices, off, total) {
  const A = G.PBApp, h = A.h, root = document.getElementById('printRoot'); root.innerHTML = '';
  const tb = h('tbody'); let cat = null;
  rowsFor(list, prices, off).forEach(r => {
    if (r.i.cat !== cat) { cat = r.i.cat; tb.append(h('tr', null, h('td', { class: 'cat', colspan: 5 }, cat))); }
    tb.append(h('tr', null, h('td', null, '☐'), h('td', null, r.i.name, h('div', { class: 'why' }, r.i.why)), h('td', { class: 'num' }, String(r.i.qty)), h('td', null, r.i.unit), h('td', { class: 'num' }, r.t == null ? '' : '$' + r.t.toFixed(2))));
  });
  root.append(h('div', { class: 'matprint' }, h('h1', null, (A.S.P.meta.name || 'Basement') + ' - material list'), h('div', null, new Date().toLocaleDateString() + (total ? '   Total of priced items: $' + total.toFixed(2) : '')),
    h('table', null, h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Item'), h('th', { class: 'num' }, 'Qty'), h('th', null, 'Unit'), h('th', { class: 'num' }, 'Cost'))), tb)));
  let st = document.getElementById('pageStyle'); if (!st) { st = document.createElement('style'); st.id = 'pageStyle'; document.head.append(st); }
  st.textContent = '@page{size:letter portrait;margin:0.3in}';
  setTimeout(() => window.print(), 100);
}

Object.assign(PB, { takeoff, foamLayout, materialList, matDefaults: defaults, wallBuild, FOAM_PRESETS, BATTS });
G.PBMat = PBMat;
if (typeof module !== 'undefined' && module.exports) module.exports = PB;
})(typeof window !== 'undefined' ? window : globalThis);
