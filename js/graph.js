// Grafo dei percorsi: viali di OSM all'esterno, corridoi e scale all'interno degli edifici.
import { makeGrid, nearestOnRing, dist } from './geo.js';
import { pointsOf, fname, bname } from './model.js';

const STAIR_COST = 15, LIFT_COST = 25; // "metri equivalenti" per cambiare piano

export function buildGraph({ campus, geo, model, points, me, noStairs }) {
  const nodes = new Map(), adj = new Map(), grid = makeGrid(25);
  const add = (id, o) => { if (nodes.has(id)) return nodes.get(id); o.id = id; nodes.set(id, o); adj.set(id, []); return o; };
  const link = (a, b, w, meta) => {
    const A = nodes.get(a), B = nodes.get(b);
    if (!A || !B || a === b) return;
    if (w == null) w = Math.hypot(A.x - B.x, A.z - B.z);
    adj.get(a).push([b, w, meta]); adj.get(b).push([a, w, meta]);
  };

  // Esterno
  for (const w of campus.ways) {
    const steps = w.hw === 'steps';
    if (steps && noStairs) continue;
    let prev = null;
    w.coords.forEach((c, i) => {
      if (!c) { prev = null; return; }
      const id = 'n' + (w.nodes[i] != null ? w.nodes[i] : w.id + '_' + i);
      const [x, z] = geo.toLocal(c);
      if (!nodes.has(id)) { grid.add(add(id, { kind: 'out', x, z, street: w.name })); }
      if (prev) { const d = Math.hypot(nodes.get(prev).x - x, nodes.get(prev).z - z); link(prev, id, d * (steps ? 1.4 : 1)); }
      prev = id;
    });
  }
  const outNear = (x, z, n, r) => grid.near(x, z, n, r);

  for (const p of campus.pois) {
    const [x, z] = geo.toLocal([p.lon, p.lat]);
    add('poi:' + p.id, { kind: 'poi', x, z, label: p.name });
    outNear(x, z, 2, 250).forEach(n => link('poi:' + p.id, n.id));
  }

  // Interni
  for (const b of model.list) {
    const pts = pointsOf(b, points);
    const ents = pts.filter(p => p.tipo === 'ingresso' && p.piano === 0);
    let autoEnt = null;
    if (!ents.length) {
      // Ingresso presunto: il punto del perimetro più vicino a un viale
      let best = null;
      for (const n of outNear(b.ob.cx, b.ob.cz, 40, b.ob.L / 2 + 120)) {
        const q = nearestOnRing([n.x, n.z], b.ring);
        if (!best || q.d < best.d) best = { ...q, n };
      }
      if (!best) continue; // edificio isolato: niente percorso
      const [u, v] = b.toUV(best.p[0], best.p[1]);
      autoEnt = { id: 'auto-ent-' + b.id, osm_id: b.id, piano: 0, tipo: 'ingresso', nome: 'Ingresso (presunto)', u, v, auto: true, link: best.n };
      pts.push(autoEnt);
    }
    const half = Math.max(2, b.ob.L / 2 - 3);
    const cu = u => Math.round(Math.max(-half, Math.min(half, u)) * 10) / 10;
    for (let f = 0; f < b.levels; f++) {
      const fp = pts.filter(p => p.piano === f);
      const us = [...new Set([-half, half, ...fp.map(p => cu(p.u))])].sort((a, c) => a - c);
      const cid = u => `${b.id}:${f}:c:${cu(u)}`;
      us.forEach((u, i) => {
        const [x, z] = b.toW(u, 0);
        add(cid(u), { kind: 'cor', b: b.id, f, x, z });
        if (i) link(cid(us[i - 1]), cid(u));
      });
      for (const p of fp) {
        const [x, z] = b.toW(p.u, p.v);
        add('p:' + p.id, { kind: 'pt', b: b.id, f, x, z, p });
        link('p:' + p.id, cid(p.u));
      }
    }
    // Collegamenti tra piani
    for (const kind of ['scale', 'ascensore']) {
      if (kind === 'scale' && noStairs) continue;
      for (let f = 0; f < b.levels - 1; f++) {
        const lo = pts.filter(p => p.tipo === kind && p.piano === f), hi = pts.filter(p => p.tipo === kind && p.piano === f + 1);
        for (const a of lo) {
          let best = null;
          for (const c of hi) { const d = Math.hypot(a.u - c.u, a.v - c.v); if (d < 12 && (!best || d < best.d)) best = { c, d }; }
          if (best) link('p:' + a.id, 'p:' + best.c.id, kind === 'scale' ? STAIR_COST : LIFT_COST, { vert: kind });
        }
      }
    }
    // Ingressi verso l'esterno
    for (const e of ents) { const n = nodes.get('p:' + e.id); outNear(n.x, n.z, 2, 150).forEach(o => link(n.id, o.id)); }
    if (autoEnt) link('p:' + autoEnt.id, autoEnt.link.id);
  }

  if (me) {
    add('me', { kind: 'me', x: me[0], z: me[1] });
    outNear(me[0], me[1], 3, 400).forEach(n => link('me', n.id));
  }
  return { nodes, adj };
}

// Dijkstra con coda di priorità
export function shortest(G, a, b) {
  if (!G.nodes.has(a) || !G.nodes.has(b)) return null;
  const D = new Map([[a, 0]]), P = new Map(), done = new Set(), h = [[0, a]];
  const push = it => { h.push(it); let i = h.length - 1; while (i) { const j = (i - 1) >> 1; if (h[j][0] <= h[i][0]) break; [h[i], h[j]] = [h[j], h[i]]; i = j; } };
  const pop = () => { const top = h[0], end = h.pop(); if (h.length) { h[0] = end; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === i) break; [h[i], h[m]] = [h[m], h[i]]; i = m; } } return top; };
  while (h.length) {
    const [d, u] = pop();
    if (done.has(u)) continue; done.add(u);
    if (u === b) break;
    for (const [v, w] of G.adj.get(u)) { const nd = d + w; if (nd < (D.has(v) ? D.get(v) : Infinity)) { D.set(v, nd); P.set(v, u); push([nd, v]); } }
  }
  if (!D.has(b)) return null;
  const ids = [b]; while (ids[0] !== a) ids.unshift(P.get(ids[0]));
  return ids;
}

export function describe(G, ids, model, startLabel) {
  const N = ids.map(i => G.nodes.get(i));
  const B = id => '«' + bname(model.byId.get(id)) + '»';
  const label = n => n.kind === 'pt' ? `${n.p.nome} (${bname(model.byId.get(n.b))}, ${fname(n.f).toLowerCase()})` : n.kind === 'poi' ? n.label : n.kind === 'me' ? 'il punto che hai indicato' : 'qui';
  const out = [{ t: 'Partenza: ' + (startLabel || label(N[0])) }];
  let acc = 0, metres = 0, floors = 0;
  for (let i = 1; i < N.length; i++) {
    const a = N[i - 1], b = N[i];
    const vert = a.b && b.b && a.b === b.b && a.f !== b.f;
    if (vert) {
      let j = i; while (j + 1 < N.length && N[j + 1].b === a.b && N[j + 1].f !== N[j].f) j++;
      const to = N[j].f, up = to > a.f, lift = a.p && a.p.tipo === 'ascensore';
      floors += Math.abs(to - a.f);
      out.push({ t: `${lift ? "Prendi l'ascensore" : 'Prendi le scale'} e ${up ? 'sali' : 'scendi'} al ${fname(to).toLowerCase()}`, d: acc, k: up ? 'up' : 'dn' });
      acc = 0; i = j; continue;
    }
    const d = Math.hypot(a.x - b.x, a.z - b.z); acc += d; metres += d;
    if (!a.b && b.b) { out.push({ t: `Raggiungi l'ingresso di ${B(b.b)} ed entra`, d: acc }); acc = 0; }
    else if (a.b && !b.b) { out.push({ t: `Esci da ${B(a.b)}`, d: acc }); acc = 0; }
  }
  const z = N[N.length - 1];
  out.push({ t: z.kind === 'pt' ? `Arrivo: ${z.p.nome}, ${fname(z.f).toLowerCase()}` : 'Arrivo', d: acc, k: 'end' });
  return { steps: out, metres, minutes: Math.max(1, Math.round((metres / 1.3 + floors * 12) / 60)) };
}
