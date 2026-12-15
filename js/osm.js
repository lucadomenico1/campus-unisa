// Lettura dei dati OpenStreetMap del campus. Usato sia dal browser sia dallo script Node.

// Strade su cui non si cammina
const NO_WALK = /^(motorway|motorway_link|trunk|trunk_link|construction|proposed|raceway|bus_guideway|abandoned|platform)$/;
const POI = /^(bus_station|parking|library|cafe|restaurant|canteen|fast_food|bank|post_office|toilets)$/;

export function buildQuery(bbox, useArea = true) {
  const [W, S, E, N] = bbox;
  const b = `${S},${W},${N},${E}`;
  const sel = useArea ? '(area.a)' : `(${b})`;
  return `[out:json][timeout:90];
${useArea ? `wr["amenity"="university"](${b})->.u;\n.u map_to_area->.a;\n` : ''}(
  wr["building"]${sel};
  way["highway"]["area"!="yes"]${sel};
  node["highway"="bus_stop"]${sel};
  nwr["amenity"~"${POI.source}"]["name"]${sel};
);
out body geom;
${useArea ? '.u out geom;' : ''}`;
}

const r7 = v => Math.round(v * 1e7) / 1e7;
const pt = g => (g && g.lon != null ? [r7(g.lon), r7(g.lat)] : null);
const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
const last = a => a[a.length - 1];
function area(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(s / 2); }

function ringOf(geom) {
  const r = (geom || []).map(pt).filter(Boolean);
  if (r.length < 3) return null;
  if (!same(r[0], last(r))) r.push(r[0]);
  return r.length >= 4 ? r : null;
}

// Unisce i pezzi esterni di un multipoligono e restituisce l'anello più grande
function outerRing(rel) {
  const pool = (rel.members || []).filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry)
    .map(m => m.geometry.map(pt).filter(Boolean)).filter(s => s.length > 1);
  const rings = [];
  while (pool.length) {
    let ring = pool.shift(), grown = true;
    while (grown && !same(ring[0], last(ring))) {
      grown = false;
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i];
        if (same(last(ring), s[0])) ring = ring.concat(s.slice(1));
        else if (same(last(ring), last(s))) ring = ring.concat(s.slice(0, -1).reverse());
        else if (same(ring[0], last(s))) ring = s.concat(ring.slice(1));
        else if (same(ring[0], s[0])) ring = s.slice().reverse().concat(ring.slice(1));
        else continue;
        pool.splice(i, 1); grown = true; break;
      }
    }
    if (ring.length >= 4 && same(ring[0], last(ring))) rings.push(ring);
  }
  return rings.sort((a, b) => area(b) - area(a))[0] || null;
}

function centerOf(e) {
  if (e.lon != null) return [r7(e.lon), r7(e.lat)];
  if (e.center) return pt(e.center);
  if (e.bounds) return [r7((e.bounds.minlon + e.bounds.maxlon) / 2), r7((e.bounds.minlat + e.bounds.maxlat) / 2)];
  const g = (e.geometry || []).map(pt).filter(Boolean);
  if (!g.length) return null;
  return [r7(g.reduce((s, p) => s + p[0], 0) / g.length), r7(g.reduce((s, p) => s + p[1], 0) / g.length)];
}
const num = v => { const n = parseFloat(String(v || '').replace(',', '.')); return isFinite(n) ? n : null; };

export function convert(osm, bbox) {
  const buildings = [], ways = [], pois = [], campus = [], seen = new Set();
  for (const e of osm.elements || []) {
    const key = e.type + e.id;
    if (seen.has(key)) continue; seen.add(key);
    const t = e.tags || {};
    if (t.amenity === 'university' && !t.building) {
      const r = e.type === 'way' ? ringOf(e.geometry) : e.type === 'relation' ? outerRing(e) : null;
      if (r) campus.push(r);
      continue;
    }
    if (t.building && t.building !== 'no' && e.type !== 'node') {
      const ring = e.type === 'way' ? ringOf(e.geometry) : outerRing(e);
      if (!ring) continue;
      buildings.push({
        id: e.type[0] + e.id, name: t.name || t['name:it'] || '', ref: t.ref || t['addr:housename'] || '',
        levels: num(t['building:levels']), height: num(t.height), kind: t.building, ring,
      });
      continue;
    }
    if (e.type === 'way' && t.highway && !NO_WALK.test(t.highway) && t.foot !== 'no' && t.access !== 'private') {
      ways.push({ id: 'w' + e.id, hw: t.highway, name: t.name || '', nodes: e.nodes || [], coords: (e.geometry || []).map(pt) });
      continue;
    }
    if (t.highway === 'bus_stop' || POI.test(t.amenity || '')) {
      const c = centerOf(e);
      if (c) pois.push({ id: e.type[0] + e.id, name: t.name || 'Fermata bus', kind: t.highway === 'bus_stop' ? 'bus' : t.amenity, lon: c[0], lat: c[1] });
    }
  }
  return { v: 1, fetched: new Date().toISOString(), bbox, buildings, ways, pois, campus };
}
