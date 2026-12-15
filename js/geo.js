// Geometria: conversione tra coordinate geografiche e metri locali, e calcoli sui poligoni.
// Sistema locale: x = metri verso est, z = metri verso sud, y = metri verso l'alto.

export function makeGeo(maplibregl, center) {
  const o = maplibregl.MercatorCoordinate.fromLngLat(center, 0);
  const s = o.meterInMercatorCoordinateUnits();
  return {
    o, s,
    toLocal([lon, lat]) { const m = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0); return [(m.x - o.x) / s, (m.y - o.y) / s]; },
    toLngLat(x, z) { const ll = new maplibregl.MercatorCoordinate(o.x + x * s, o.y + z * s, 0).toLngLat(); return [ll.lng, ll.lat]; },
  };
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// Rettangolo di area minima che contiene il poligono: dà l'asse principale dell'edificio,
// lungo cui immaginiamo il corridoio.
export function obb(ring) {
  const h = hull(ring);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of h) { const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A, ang, u0, u1, v0, v1 };
  }
  let { ang, u0, u1, v0, v1 } = best;
  const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
  const cx = uc * Math.cos(ang) - vc * Math.sin(ang), cz = uc * Math.sin(ang) + vc * Math.cos(ang);
  let L = u1 - u0, W = v1 - v0;
  if (W > L) { [L, W] = [W, L]; ang += Math.PI / 2; }
  return { cx, cz, ang, L, W };
}

export function frame(ob) {
  const c = Math.cos(ob.ang), s = Math.sin(ob.ang);
  return {
    toW: (u, v) => [ob.cx + u * c - v * s, ob.cz + u * s + v * c],
    toUV: (x, z) => { const dx = x - ob.cx, dz = z - ob.cz; return [dx * c + dz * s, -dx * s + dz * c]; },
  };
}

export function inside(p, ring) {
  let ok = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) ok = !ok;
  }
  return ok;
}

export function nearestOnRing(p, ring) {
  let best = null;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
    const q = [a[0] + t * dx, a[1] + t * dz], d = dist(p, q);
    if (!best || d < best.d) best = { p: q, d };
  }
  return best;
}

export function ringArea(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(s / 2); }

// Griglia per trovare in fretta i nodi vicini
export function makeGrid(cell = 25) {
  const m = new Map(), k = (x, z) => Math.floor(x / cell) + ':' + Math.floor(z / cell);
  return {
    add(item) { const key = k(item.x, item.z); (m.get(key) || m.set(key, []).get(key)).push(item); },
    near(x, z, n = 1, maxR = 200) {
      const out = [], cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      for (let r = 0; r * cell <= maxR + cell; r++) {
        for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) {
          if (Math.max(Math.abs(i - cx), Math.abs(j - cz)) !== r) continue;
          for (const it of m.get(i + ':' + j) || []) { const d = Math.hypot(it.x - x, it.z - z); if (d <= maxR) out.push([d, it]); }
        }
        if (out.length >= n && r * cell > out.map(o => o[0]).sort((a, b) => a - b)[n - 1]) break;
      }
      return out.sort((a, b) => a[0] - b[0]).slice(0, n).map(o => o[1]);
    },
  };
}
