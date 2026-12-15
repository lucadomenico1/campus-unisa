// Scarica da OpenStreetMap edifici, viali e punti di interesse del campus
// e li salva in data/campus.json. Uso: npm run importa-osm  (serve Node 18 o più recente)
import { writeFile, mkdir } from 'node:fs/promises';
import { CONFIG } from '../js/config.js';
import { buildQuery, convert } from '../js/osm.js';

// Il server principale è spesso sovraccarico: se non risponde si provano gli altri.
const SERVERS = [
  CONFIG.OVERPASS,
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
].filter((s, i, a) => s && a.indexOf(s) === i);

const wait = ms => new Promise(r => setTimeout(r, ms));

async function scarica(useArea) {
  const body = 'data=' + encodeURIComponent(buildQuery(CONFIG.CAMPUS.bbox, useArea));
  let lastErr;
  for (let giro = 0; giro < 2; giro++) {
    for (const url of SERVERS) {
      const host = new URL(url).host;
      try {
        process.stdout.write(`Provo ${host}… `);
        const res = await fetch(url, {
          method: 'POST', body,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'campus3d-unisa (progetto studentesco)' },
          signal: AbortSignal.timeout(120000),
        });
        if (!res.ok) throw new Error('risposta ' + res.status);
        const json = await res.json();
        console.log('ok');
        return convert(json, CONFIG.CAMPUS.bbox);
      } catch (e) {
        console.log('non disponibile (' + e.message + ')');
        lastErr = e;
      }
    }
    if (giro === 0) { console.log('Nessun server disponibile, riprovo tra 30 secondi…'); await wait(30000); }
  }
  throw new Error('OpenStreetMap non risponde in questo momento (' + lastErr.message + '). Riprova tra qualche minuto.');
}

try {
  let campus = await scarica(true);
  if (campus.buildings.length < 5) {
    console.log("Area dell'università non trovata su OSM: uso il rettangolo indicato in config.js");
    campus = await scarica(false);
  }
  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  await writeFile(new URL('../data/campus.json', import.meta.url), JSON.stringify(campus));
  const nominati = campus.buildings.filter(b => b.name || b.ref).length;
  console.log(`\nSalvato data/campus.json: ${campus.buildings.length} edifici (${nominati} con nome), ${campus.ways.length} viali, ${campus.pois.length} punti di interesse.`);
} catch (e) {
  console.error('\n' + e.message);
  process.exit(1);
}
