/* Basement Planner - 3D preview (3D view). Built from the drawing every time the view opens; nothing here is saved.
   Plan inches (x right, y down) map to three.js as (x, height, y). three.js r160 is bundled in ./vendor (MIT). */
import * as THREE from './vendor/three.module.min.js';
import { OrbitControls } from './vendor/OrbitControls.js';

const PB = window.PB, A = () => window.PBApp;
const MIN_CLEAR = 76;            // county: beams/ducts no lower than 6'-4" above the floor
const opt = { dollhouse: false, demo: false, fixtures: true, labels: true };
let renderer, scene, camera, controls, wrap, model, built = false, lastCenter = null, lastSize = 400;

const M = {};
function mat(key, color, extra) {
  if (!M[key]) M[key] = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.9, metalness: 0 }, extra || {}));
  return M[key];
}
const edgeMat = new THREE.LineBasicMaterial({ color: 0x3b3f45, transparent: true, opacity: 0.35 });

/* ---------- geometry helpers ---------- */
function prism(poly, y0, y1, material, edges) {   // plan polygon extruded from height y0 to y1
  if (!poly || poly.length < 3 || y1 - y0 < 0.01) return null;
  const sh = new THREE.Shape(poly.map(p => new THREE.Vector2(p[0], -p[1])));
  const g = new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true;
  if (edges) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), edgeMat));
  return m;
}
function box(cx, cy, w, d, rot, y0, y1, material) {
  const g = new THREE.BoxGeometry(Math.max(w, 0.2), Math.max(y1 - y0, 0.2), Math.max(d, 0.2));
  const m = new THREE.Mesh(g, material); m.position.set(cx, (y0 + y1) / 2, cy); m.rotation.y = -(rot || 0);
  m.castShadow = m.receiveShadow = true; return m;
}
function cyl(cx, cy, r, y0, y1, material) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, y1 - y0, 24), material); m.position.set(cx, (y0 + y1) / 2, cy); m.castShadow = true; return m;
}
function label(text, color, h) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), F = 48;
  x.font = 'bold ' + F + 'px Arial'; const lines = String(text).split('\n'), w = Math.max(...lines.map(l => x.measureText(l).width)) + 24;
  c.width = Math.ceil(w); c.height = Math.ceil(lines.length * F * 1.25 + 16);
  x.font = 'bold ' + F + 'px Arial'; x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = color || '#1f2328'; x.textAlign = 'center'; x.textBaseline = 'top';
  lines.forEach((l, i) => x.fillText(l, c.width / 2, 8 + i * F * 1.25));
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  const hh = h || 9; s.scale.set(hh * c.width / c.height, hh, 1); s.renderOrder = 10; return s;
}
const at = (a, u, n, s, o) => [a[0] + u[0] * s + n[0] * o, a[1] + u[1] * s + n[1] * o];

/* ---------- build the model ---------- */
function build(P) {
  const G = new THREE.Group();
  const O = Object.assign(PB.matDefaults(P), (P.mat && P.mat.opts) || {});
  const H = O.frameH, cap = opt.dollhouse ? Math.min(48, H) : H;
  const heights = (P.fieldCalc && P.fieldCalc.heights) || [];
  const minH = item => { const v = heights.filter(h => h.item === item).map(h => h.h); return v.length ? Math.min(...v) : null; };
  const vis = it => it.status !== 'demo' || opt.demo;
  const items = P.items.filter(vis);

  // floor slab: inside of the foundation, else the bounding box of everything
  const lp = PB.foundationLoop(P);
  let floor = null;
  if (lp && PB.offsetPoly) floor = PB.offsetPoly(lp.pts, lp.walls.reduce((s, w) => s - w.t, 0) / lp.walls.length / 2);
  const bb = PB.planBounds(P, () => true) || { x0: 0, y0: 0, x1: 480, y1: 360 };
  if (!floor) floor = [[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y1], [bb.x0, bb.y1]];
  const fl = prism(floor, -3, 0, mat('slab', 0x9fa3a6)); if (fl) G.add(fl);

  // rooms: floor finish + name
  items.filter(i => i.type === 'room' && i.pts && i.pts.length >= 3).forEach(r => {
    const fin = PB.roomFinished(r), wet = /bath|toilet|laundry|shower|wet bar/i.test(r.name || '');
    const m = prism(r.pts, 0, 0.3, fin ? (wet ? mat('tile', 0xdfe6ea) : mat('carpet', 0xe7dcc8)) : mat('bare', 0xb9b8b2)); if (m) G.add(m);
    if (fin && !opt.dollhouse) {   // finished ceiling, single-sided facing down: seen at eye level, invisible from above
      const g = new THREE.ShapeGeometry(new THREE.Shape(r.pts.map(p => new THREE.Vector2(p[0], p[1])))); g.rotateX(Math.PI / 2); g.translate(0, H - 0.5, 0);
      G.add(new THREE.Mesh(g, M.ceiling || (M.ceiling = new THREE.MeshBasicMaterial({ color: 0xe6e4df }))));   // unlit: the sun is above it
    }
    if (opt.labels && r.name) { const c = r.lp || PB.polyCentroid(r.pts), s = label(String(r.name).toUpperCase() + '\n' + Math.round(Math.abs(PB.polyArea(r.pts)) / 144) + ' SF', fin ? '#5a4300' : '#555', 18); s.position.set(c[0], 20, c[1]); G.add(s); }
  });

  // walls, sliced around their doors and windows
  const walls = items.filter(i => i.type === 'wall'), polys = PB.wallJoins(walls).polys;
  walls.forEach(w => {
    const poly = polys.get(w); if (!poly) return;
    const L = PB.dist(w.a, w.b); if (L < 0.5) return;
    const u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L], n = [-u[1], u[0]], h = w.t / 2;
    const material = w.status === 'demo' ? mat('demo', 0xd93025, { transparent: true, opacity: 0.35 })
      : w.status === 'existing' ? (w.t >= 8 ? mat('concrete', 0x8e9296) : mat('oldframe', 0xc9c6bf)) : mat('drywall', 0xf4f2ee);
    const ops = items.filter(i => (i.type === 'door' || i.type === 'window') && i.wid === w.id && i.status !== 'demo')
      .map(i => ({ s0: Math.max(0, i.s - i.w / 2), s1: Math.min(L, i.s + i.w / 2), it: i })).filter(o => o.s1 > o.s0).sort((p, q) => p.s0 - q.s0);
    const quad = (s0, s1) => [s0 <= 0 ? poly[0] : at(w.a, u, n, s0, h), s1 >= L ? poly[1] : at(w.a, u, n, s1, h), s1 >= L ? poly[2] : at(w.a, u, n, s1, -h), s0 <= 0 ? poly[3] : at(w.a, u, n, s0, -h)];
    let cur = 0;
    const add = m => { if (m) G.add(m); };
    ops.forEach(o => {
      if (o.s0 > cur + 0.01) add(prism(quad(cur, o.s0), 0, cap, material, true));
      const q = quad(o.s0, o.s1);
      if (o.it.type === 'door') add(prism(q, Math.min(80, cap), cap, material, true));
      else {
        const sill = o.it.sill == null ? 44 : o.it.sill, top = sill + (o.it.ht || 48);
        add(prism(q, 0, Math.min(sill, cap), material, true));
        if (top < cap) add(prism(q, top, cap, material, true));
        if (sill < cap) add(prism([at(w.a, u, n, o.s0, 0.4), at(w.a, u, n, o.s1, 0.4), at(w.a, u, n, o.s1, -0.4), at(w.a, u, n, o.s0, -0.4)], sill, Math.min(top, cap), mat('glass', 0x9fd3ff, { transparent: true, opacity: 0.35, roughness: 0.1 })));
      }
      cur = Math.max(cur, o.s1);
    });
    if (cur < L - 0.01) add(prism(quad(cur, L), 0, cap, material, true));
  });

  // stairs: solid steps rising to the floor above (joists + subfloor ~ 11")
  items.filter(i => i.type === 'stair').forEach(st => {
    const n = Math.max(2, st.n || 10), R = st.run, top = H + 11, dir = st.down ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const x0 = -R / 2 + R * i / n, x1 = -R / 2 + R * (i + 1) / n, cx = dir * (x0 + x1) / 2, p = PB.rotPt(cx, 0, st.rot || 0);
      G.add(box(st.x + p[0], st.y + p[1], R / n, st.w, st.rot, 0, top * (i + 1) / (n + 1), mat('stair', 0xb08d5c)));
    }
  });

  // soffits / ducts / beams with their clearance
  const beamH = minH('Beam'), ductH = minH('Duct');
  items.filter(i => i.type === 'line' && ['soffit', 'duct', 'beam'].includes(i.ltype)).forEach(l => {
    const lt = PB.LINE_TYPES[l.ltype] || {}, bw = l.bw != null && l.bw > 0 ? l.bw : (lt.bw || 8);
    const clear = l.ltype === 'beam' ? (beamH != null ? beamH : H - 10) : l.ltype === 'duct' ? (ductH != null ? ductH : H - O.soffitDrop) : H - O.soffitDrop;
    const low = clear < MIN_CLEAR, m = low ? mat('low', 0xe0533f) : l.ltype === 'beam' ? mat('beam', 0x9c7a4f) : l.ltype === 'duct' ? mat('duct', 0xb7c0c8, { metalness: 0.4, roughness: 0.5 }) : mat('soffit', 0xf4f2ee);
    for (let k = 0; k < l.pts.length - 1; k++) {
      const a = l.pts[k], b = l.pts[k + 1], L = PB.dist(a, b); if (L < 0.5) continue;
      G.add(box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, L, bw, Math.atan2(b[1] - a[1], b[0] - a[0]), clear, H, m));
      if (opt.labels && k === 0) { const s = label(PB.fmtFtIn(clear, 4) + ' clear' + (low ? ' (< 6\'-4")' : ''), low ? '#b42318' : '#1f2328', 11); s.position.set((a[0] + b[0]) / 2, clear - 8, (a[1] + b[1]) / 2); G.add(s); }
    }
  });

  // fixtures and furniture
  if (opt.fixtures) {
    const white = mat('fixture', 0xfafafa), metal = mat('appliance', 0xc8ccd0, { metalness: 0.3, roughness: 0.5 }), wood = mat('wood', 0xc8a676), dark = mat('dark', 0x4a4f55);
    const HT = { sink: 34, vanity: 34, wetbar: 36, tub: 18, washer: 38, dryer: 38, furnace: 52, dehum: 24, panel: 30, subpanel: 24, column: 0, toilet: 16 };
    items.filter(i => i.type === 'sym').forEach(s => {
      const d = PB.SYMBOLS[s.kind]; if (!d) return;
      const w = s.w || d.w, dd = s.d || d.d, k = s.kind;
      if (k === 'post') G.add(cyl(s.x, s.y, Math.max(w / 2, 2), 0, H, dark));
      else if (k === 'radon') G.add(cyl(s.x, s.y, Math.max(w / 2, 2), 0, H, mat('pvc', 0xeeeeee)));
      else if (k === 'wh') G.add(cyl(s.x, s.y, w / 2, 0, 60, metal));
      else if (k === 'column') G.add(box(s.x, s.y, w, dd, s.rot, 0, H, dark));
      else if (k === 'shower') { G.add(box(s.x, s.y, w, dd, s.rot, 0, 4, white)); G.add(box(s.x, s.y, w, dd, s.rot, 4, 78, mat('glass', 0x9fd3ff, { transparent: true, opacity: 0.35, roughness: 0.1 }))); }
      else if (k === 'panel' || k === 'subpanel') G.add(box(s.x, s.y, w, dd, s.rot, 42, 42 + HT[k], dark));
      else if (k === 'toilet') { G.add(box(s.x, s.y, w * 0.8, dd, s.rot, 0, 16, white)); const p = PB.rotPt(0, -dd / 2 + 4, s.rot || 0); G.add(box(s.x + p[0], s.y + p[1], w, 8, s.rot, 16, 30, white)); }
      else if (HT[k]) G.add(box(s.x, s.y, w, dd, s.rot, 0, HT[k], ['furnace', 'washer', 'dryer', 'dehum'].includes(k) ? metal : white));
      else if (['light', 'recessed', 'fan'].includes(k) && !opt.dollhouse) G.add(cyl(s.x, s.y, k === 'fan' ? 24 : 3.5, H - 1.4, H - 0.6, mat('lamp', 0xfff2c4, { emissive: 0xffe9a8, emissiveIntensity: 0.8 })));
    });
    items.filter(i => i.type === 'box').forEach(b => {
      const t = (b.label || '').toLowerCase();
      const ht = /shelf|book|wardrobe|pantry|locker/.test(t) ? 72 : /bed/.test(t) ? 22 : /sofa|couch|chair/.test(t) ? 32 : /table|desk|bench/.test(t) ? 30 : b.furn ? 30 : 34;
      G.add(box(b.x, b.y, b.w, b.d, b.rot, 0, ht, b.furn ? mat('furn', 0xd9c7a7) : wood));
    });
  }
  lastCenter = [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2]; lastSize = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0, 120);
  return { group: G, H };
}

/* ---------- viewer ---------- */
function init() {
  wrap = document.getElementById('v3wrap');
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio || 1); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  wrap.append(renderer.domElement);
  scene = new THREE.Scene(); scene.background = new THREE.Color(0xeef1f5);
  camera = new THREE.PerspectiveCamera(50, 1, 1, 20000);
  controls = new OrbitControls(camera, renderer.domElement); controls.maxPolarAngle = Math.PI * 0.49; controls.addEventListener('change', draw);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9a948a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-300, 900, 500); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -700, right: 700, top: 700, bottom: -700, near: 10, far: 3000 });
  scene.add(sun); scene.add(sun.target); scene.userData.sun = sun;
  new ResizeObserver(resize).observe(wrap);
  const bar = document.getElementById('v3bar');
  bar.querySelectorAll('input[data-opt]').forEach(c => { c.checked = !!opt[c.dataset.opt]; c.onchange = () => { opt[c.dataset.opt] = c.checked; rebuild(false); }; });
  document.getElementById('v3bird').onclick = () => birdsEye();
  document.getElementById('v3eye').onclick = () => eyeLevel();
}
function resize() { if (!renderer) return; const w = wrap.clientWidth, h = wrap.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw(); }
function draw() {
  if (!renderer) return;
  if (model) model.traverse(o => { if (o.isSprite) o.visible = camera.position.distanceTo(o.position) > 84; });   // a label right in front of the camera would fill the screen
  renderer.render(scene, camera);
}
function dispose(o) { o.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material && c.material.map) { c.material.map.dispose(); c.material.dispose(); } }); }
function rebuild(resetCam) {
  const P = A() && A().S.P; if (!P) return;
  if (!renderer) init();
  if (model) { scene.remove(model); dispose(model); }
  const r = build(P); model = r.group; scene.add(model);
  const sun = scene.userData.sun; sun.position.set(lastCenter[0] - 300, 900, lastCenter[1] + 500); sun.target.position.set(lastCenter[0], 0, lastCenter[1]);
  document.getElementById('v3info').textContent = 'Walls ' + PB.fmtFtIn(r.H, 4) + ' to the joists' + (opt.dollhouse ? ' (cut at 4 ft)' : '') + '. Drag to orbit, right-drag to pan, wheel to zoom.';
  if (resetCam || !built) birdsEye(); else draw();
  built = true;
}
function birdsEye() {
  const c = lastCenter || [0, 0], s = lastSize;
  controls.target.set(c[0], 0, c[1]); camera.position.set(c[0] + s * 0.4, s * 0.75, c[1] + s * 0.7); controls.update(); draw();
}
function eyeLevel() {   // stand in the largest finished room at 5'-4" eye height, looking across it
  const P = A().S.P, rooms = P.items.filter(i => i.type === 'room' && i.status !== 'demo' && i.pts && i.pts.length >= 3 && PB.roomFinished(i));
  const r = rooms.sort((p, q) => Math.abs(PB.polyArea(q.pts)) - Math.abs(PB.polyArea(p.pts)))[0];
  const c = r ? PB.polyCentroid(r.pts) : lastCenter, b = r ? r.pts.reduce((m, p) => PB.dist(p, c) > PB.dist(m, c) ? p : m, r.pts[0]) : [c[0] + 100, c[1]];
  let f = 0.6, back = c;   // step back from the middle, away from the far corner, but stay inside the room
  while (f > 0.05) { const q = [c[0] - (b[0] - c[0]) * f, c[1] - (b[1] - c[1]) * f]; if (!r || (PB.pointInPoly(q, r.pts) && PB.polyDist(q, r.pts) > 12)) { back = q; break; } f -= 0.05; }
  camera.position.set(back[0], 64, back[1]); controls.target.set(b[0], 50, b[1]); controls.update(); draw();
}
window.PB3D = { show() { rebuild(!built); requestAnimationFrame(resize); }, rebuild: () => rebuild(false), build };
if (A() && A().S.view === '3d') window.PB3D.show();
