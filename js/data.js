// Carica i dati del campus: prima data/campus.json, poi la copia salvata nel browser,
// infine (se mancano entrambi) direttamente da OpenStreetMap.
import { buildQuery, convert } from './osm.js';

const CACHE = 'campus3d.osm.v1';
const WEEK = 7 * 864e5;

async function fromOverpass(CONFIG, useArea) {
  const res = await fetch(CONFIG.OVERPASS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(buildQuery(CONFIG.CAMPUS.bbox, useArea)),
  });
  if (!res.ok) throw new Error('OpenStreetMap non risponde (' + res.status + ')');
  return convert(await res.json(), CONFIG.CAMPUS.bbox);
}

export async function loadCampus(CONFIG, progress = () => {}) {
  progress('Carico edifici e viali…');
  try {
    const r = await fetch('data/campus.json', { cache: 'no-cache' });
    if (r.ok) { const c = await r.json(); if (c && c.buildings && c.buildings.length) return c; }
  } catch (e) { /* file assente: si prosegue */ }

  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE)); } catch (e) { /* niente cache */ }
  if (cached && cached.buildings && Date.now() - new Date(cached.fetched).getTime() < WEEK) return cached;

  progress('Scarico il campus da OpenStreetMap (la prima volta può volerci un po\')…');
  try {
    let c = await fromOverpass(CONFIG, true);
    if (c.buildings.length < 5) c = await fromOverpass(CONFIG, false);
    try { localStorage.setItem(CACHE, JSON.stringify(c)); } catch (e) { /* spazio pieno */ }
    return c;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}
