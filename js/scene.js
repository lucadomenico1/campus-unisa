// Livello 3D (Three.js) sopra la mappa: piani separati, aule, scale e percorso.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.186.1/build/three.module.js';
import { H, GAP, TIPI } from './model.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createScene({ map, geo, labelsEl, onOpenChange }) {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(-80, 200, 120); scene.add(sun);
  const { s, o } = geo;
  const L = new THREE.Matrix4().set(s, 0, 0, o.x, 0, 0, s, o.y, 0, s, 0, 0, 0, 0, 0, 1);
  let renderer = null, last = performance.now();

  const groups = new Map(); // id edificio → { root, floors, e, target, b }
  let route = null, routeMesh = null, curve = null, curveLen = 1, walkT = 0;
  const routeMat = new THREE.MeshBasicMaterial({ color: 0xff4d00, depthTest: false, transparent: true, opacity: .95 });
  const walker = new THREE.Mesh(new THREE.SphereGeometry(1.8, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
  walker.renderOrder = 6; walker.visible = false; scene.add(walker);
  const pin = new THREE.Mesh(new THREE.ConeGeometry(2.4, 6, 20), new THREE.MeshBasicMaterial({ color: 0xff4d00, depthTest: false }));
  pin.rotation.x = Math.PI; pin.renderOrder = 6; pin.visible = false; scene.add(pin);
  let pinY = 0, sel = null, focusF = null, hl = {};

  const fy = (g, f) => f * (H + (g ? g.e : 0) * GAP);

  function disposeGroup(g) {
    scene.remove(g.root);
    g.root.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
    g.floors.forEach(fl => fl.labels.forEach(l => l.el.remove()));
  }

  function build(b, pts) {
    const root = new THREE.Group();
    const shape = new THREE.Shape(b.ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    const slabGeo = new THREE.ExtrudeGeometry(shape, { depth: .4, bevelEnabled: false }); slabGeo.rotateX(-Math.PI / 2);
    const wallGeo = new THREE.ExtrudeGeometry(shape, { depth: H, bevelEnabled: false }); wallGeo.rotateX(-Math.PI / 2);
    const edgeGeo = new THREE.EdgesGeometry(wallGeo, 25);
    const corGeo = new THREE.BoxGeometry(Math.max(2, b.ob.L - 6), .12, 3);
    const floors = [];
    for (let f = 0; f < b.levels; f++) {
      const g = new THREE.Group(), mats = [], labels = [];
      const M = m => { m.transparent = true; m.side = THREE.DoubleSide; m.userData.base = m.opacity; mats.push(m); return m; };
      const slab = new THREE.Mesh(slabGeo, M(new THREE.MeshLambertMaterial({ color: 0xf3f5fb })));
      slab.userData = { t: 'slab', b: b.id, f }; g.add(slab);
      const wall = new THREE.Mesh(wallGeo, M(new THREE.MeshBasicMaterial({ color: 0x5b7cfa, opacity: .07, depthWrite: false }))); g.add(wall);
      g.add(new THREE.LineSegments(edgeGeo, M(new THREE.LineBasicMaterial({ color: 0x3550c8, opacity: .75 }))));
      const cor = new THREE.Mesh(corGeo, M(new THREE.MeshLambertMaterial({ color: 0xdfe5f4 })));
      cor.position.set(b.ob.cx, .5, b.ob.cz); cor.rotation.y = -b.ob.ang; g.add(cor);
      for (const p of pts.filter(p => p.piano === f)) {
        const [x, z] = b.toW(p.u, p.v);
        const t = p.tipo;
        const dim = t === 'scale' ? [3, H, 4] : t === 'ascensore' ? [2.6, H, 2.6] : t === 'ingresso' ? [3.5, .8, 3.5] : t === 'bagno' ? [4, 2.6, 3] : [7, 2.6, 5];
        const col = new THREE.Color((TIPI[t] || TIPI.altro).col).getHex();
        const m = new THREE.Mesh(new THREE.BoxGeometry(...dim), M(new THREE.MeshLambertMaterial({ color: col, opacity: p.auto ? .55 : 1 })));
        m.position.set(x, .4 + dim[1] / 2, z); m.rotation.y = -b.ob.ang;
        m.userData = { t: 'pt', id: p.id, b: b.id, f, c: col, auto: !!p.auto }; g.add(m);
        const el = document.createElement('div');
        el.className = 'lb' + (t === 'scale' || t === 'ascensore' ? ' st' : '') + (p.auto ? ' auto' : '');
        el.textContent = p.nome; labelsEl.appendChild(el);
        labels.push({ el, pos: new THREE.Vector3(x, .4 + dim[1] + 1.4, z), y0: .4 + dim[1] + 1.4, auto: !!p.auto });
      }
      const fl = document.createElement('div'); fl.className = 'lb fl'; fl.textContent = f === 0 ? 'PT' : f + '°'; labelsEl.appendChild(fl);
      const ex = b.ring.reduce((a, p) => (p[0] < a[0] ? p : a), b.ring[0]);
      labels.push({ el: fl, pos: new THREE.Vector3(ex[0] - 4, 1.5, ex[1]), y0: 1.5 });
      root.add(g); floors.push({ g, mats, labels });
    }
    scene.add(root);
    return { root, floors, e: 0, target: 1, b };
  }

  function applyLook() {
    for (const [id, g] of groups) {
      g.floors.forEach((fl, f) => {
        const k = id === sel && focusF != null && focusF !== f ? .1 : 1;
        fl.mats.forEach(m => { m.opacity = m.userData.base * k; });
        fl.g.children.forEach(c => { if (c.userData.t === 'pt') c.material.color.setHex(hl[c.userData.id] ?? c.userData.c); });
        fl.labels.forEach(l => { l.hidden = k < 1 || (l.auto && !(id === sel && focusF === f)); });
      });
    }
    map.triggerRepaint();
  }

  // Aggiorna gli edifici aperti. data = { model, points: (b)=>punti, open: Set, sel, focusF, hl, version }
  let version = -1;
  function update(data) {
    sel = data.sel; focusF = data.focusF; hl = data.hl || {};
    const rebuild = data.version !== version; version = data.version;
    for (const id of data.open) {
      let g = groups.get(id);
      const b = data.model.byId.get(id);
      if (!b) continue;
      if (g && rebuild) { const e = g.e; disposeGroup(g); g = null; groups.set(id, Object.assign(build(b, data.points(b)), { e })); }
      else if (!g) groups.set(id, build(b, data.points(b)));
      groups.get(id).target = 1;
    }
    for (const [id, g] of groups) if (!data.open.has(id)) g.target = 0;
    applyLook(); emitOpen();
  }

  let lastOpen = '';
  function emitOpen() {
    const ids = [...groups.keys()].sort().join(',');
    if (ids !== lastOpen) { lastOpen = ids; onOpenChange(new Set(groups.keys())); }
  }

  function setRoute(nodes) {
    route = nodes; drawRoute();
    if (!route) { walker.visible = pin.visible = false; }
    map.triggerRepaint();
  }
  function drawRoute() {
    if (routeMesh) { scene.remove(routeMesh); routeMesh.geometry.dispose(); routeMesh = null; curve = null; }
    if (!route || route.length < 2) return;
    const pts = [];
    for (const n of route) {
      const p = new THREE.Vector3(n.x, n.b ? fy(groups.get(n.b), n.f) + 1 : 1, n.z);
      if (!pts.length || pts[pts.length - 1].distanceTo(p) > .01) pts.push(p);
    }
    if (pts.length < 2) return;
    const cp = new THREE.CurvePath();
    for (let i = 1; i < pts.length; i++) cp.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
    curve = cp; curveLen = cp.getLength();
    routeMesh = new THREE.Mesh(new THREE.TubeGeometry(cp, Math.min(2000, Math.max(80, pts.length * 12)), 1, 6, false), routeMat);
    routeMesh.renderOrder = 5; scene.add(routeMesh);
    const end = pts[pts.length - 1]; pinY = end.y + 7; pin.position.set(end.x, pinY, end.z); pin.visible = true;
    walker.visible = !reduce; if (reduce) walker.position.copy(pts[0]);
  }

  const v3 = new THREE.Vector3();
  function placeLabels() {
    const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight;
    for (const g of groups.values()) g.floors.forEach((fl, f) => fl.labels.forEach(l => {
      v3.set(l.pos.x, fy(g, f) + l.y0, l.pos.z).applyMatrix4(camera.projectionMatrix);
      const on = !l.hidden && g.e > .6 && v3.z > -1 && v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1;
      l.el.style.display = on ? '' : 'none';
      if (on) l.el.style.transform = `translate(${(v3.x + 1) / 2 * w}px,${(1 - v3.y) / 2 * h}px) translate(-50%,-100%)`;
    }));
  }

  const layer = {
    id: 'campus-3d', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
    },
    render(gl, args) {
      const now = performance.now(), dt = Math.min(.05, (now - last) / 1000); last = now;
      camera.projectionMatrix.fromArray(args.defaultProjectionData.mainMatrix).multiply(L);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      let moving = false, changed = false;
      for (const [id, g] of groups) {
        if (g.e !== g.target) {
          g.e += (g.target - g.e) * Math.min(1, dt * (reduce ? 60 : 5));
          if (Math.abs(g.target - g.e) < .003) g.e = g.target;
          moving = changed = true;
        }
        g.floors.forEach((fl, f) => { fl.g.position.y = fy(g, f); });
        if (g.e === 0 && g.target === 0) { disposeGroup(g); groups.delete(id); changed = true; }
      }
      if (changed) { drawRoute(); emitOpen(); }
      if (curve && !reduce) {
        walkT = (walkT + dt * 30 / curveLen) % 1; walker.position.copy(curve.getPointAt(walkT));
        pin.position.y = pinY + Math.sin(now / 250) * 1.5;
      }
      renderer.resetState();
      renderer.render(scene, camera);
      placeLabels();
      if (moving || (curve && !reduce)) map.triggerRepaint();
    },
  };

  const rc = new THREE.Raycaster();
  function pick(px, py) {
    if (!groups.size) return null;
    const c = map.getCanvas(), x = px / c.clientWidth * 2 - 1, y = 1 - py / c.clientHeight * 2;
    const a = new THREE.Vector3(x, y, -1).applyMatrix4(camera.projectionMatrixInverse);
    const b = new THREE.Vector3(x, y, 1).applyMatrix4(camera.projectionMatrixInverse);
    rc.set(a, b.sub(a).normalize());
    const cand = [];
    for (const g of groups.values()) if (g.e > .5) g.root.traverse(o => { if (o.isMesh && o.userData.t) cand.push(o); });
    const hit = rc.intersectObjects(cand, false).find(h => h.object.material.opacity >= h.object.material.userData.base * .5);
    if (!hit) return null;
    const u = hit.object.userData;
    return { t: u.t, b: u.b, f: u.f, id: u.id, x: hit.point.x, z: hit.point.z };
  }

  return { layer, update, setRoute, pick, applyLook };
}
