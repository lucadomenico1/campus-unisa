// Modello del campus: edifici in metri locali, con asse principale, piani e punti segnati dagli studenti.
import { obb, frame, ringArea } from './geo.js';

export const H = 4;      // altezza di un piano nella vista 3D (m)
export const GAP = 10;    // distacco tra i piani quando l'edificio è "aperto"

export const TIPI = {
  aula:        { label: 'Aula',        col: '#4d6ef5' },
  laboratorio: { label: 'Laboratorio', col: '#14a38f' },
  ufficio:     { label: 'Ufficio',     col: '#8b93a7' },
  bagno:       { label: 'Bagno',       col: '#9b6bd1' },
  scale:       { label: 'Scale',       col: '#1240e0' },
  ascensore:   { label: 'Ascensore',   col: '#0e9bd7' },
  ingresso:    { label: 'Ingresso',    col: '#1fa35b' },
  altro:       { label: 'Altro',       col: '#a0a7b8' },
};
export const ROOMISH = new Set(['aula', 'laboratorio', 'ufficio', 'bagno', 'altro']);

export const fname = f => (f === 0 ? 'Piano terra' : f + '° piano');
export const fshort = f => (f === 0 ? 'PT' : f + '°');
export const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function buildModel(campus, geo, edifici, defaultLevels) {
  const list = [];
  for (const b of campus.buildings) {
    const ring = b.ring.map(geo.toLocal);
    const a = ringArea(ring);
    if (a < 40) continue; // tettoie, cabine…
    const ob = obb(ring);
    const ov = edifici[b.id] || {};
    const guess = b.levels || (b.height ? Math.round(b.height / 3.5) : 0) || defaultLevels;
    const levels = Math.max(1, Math.min(15, Math.round(ov.piani || guess)));
    const fr = frame(ob);
    list.push({
      id: b.id, osmName: b.name, ref: b.ref,
      name: ov.nome || b.name || (b.ref ? 'Edificio ' + b.ref : ''),
      levels, levelsKnown: !!(ov.piani || b.levels || b.height),
      ring, ringLL: b.ring, area: a, ob, ...fr,
    });
  }
  const byId = new Map(list.map(b => [b.id, b]));
  return { list, byId };
}

export const bname = b => (b ? b.name || 'Edificio senza nome' : '');

// Punti di un edificio, con le scale "presunte" se nessuno le ha ancora segnate
export function pointsOf(b, points) {
  const own = points.filter(p => p.osm_id === b.id && p.piano < b.levels);
  if (b.levels > 1 && !own.some(p => p.tipo === 'scale')) {
    for (let f = 0; f < b.levels; f++) own.push({ id: `auto-${b.id}-${f}`, osm_id: b.id, piano: f, tipo: 'scale', nome: 'Scale (presunte)', u: -(b.ob.L / 2 - 4), v: 0, auto: true, conferme: 0 });
  }
  return own;
}
