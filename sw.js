// Service worker: l'app funziona anche senza rete.
// - File del sito: prima la rete (così si vede sempre l'ultima versione), la copia salvata se non c'è campo.
// - Mappa di base: copia salvata subito, aggiornata in background.
// Cambia VERSIONE quando cambi l'elenco dei file qui sotto.
const VERSIONE = 'campus3d-v4';
const MAPPA = 'campus3d-mappa';
const MAX_TESSERE = 2500;

const FILE = [
  './', 'index.html', 'manifest.webmanifest', 'icon.svg', 'css/app.css',
  'js/main.js', 'js/config.js', 'js/data.js', 'js/geo.js', 'js/graph.js', 'js/model.js', 'js/osm.js', 'js/scene.js', 'js/store.js', 'js/qr.js', 'js/avvio.js',
  'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs', 'vendor/maplibre/maplibre-gl.css',
  'vendor/three.mjs', 'vendor/supabase.mjs', 'vendor/qrcode.mjs',
  'fonts/inter-latin-400-normal.woff2', 'fonts/inter-latin-500-normal.woff2', 'fonts/inter-latin-600-normal.woff2',
  'fonts/inter-latin-700-normal.woff2', 'fonts/space-grotesk-latin-600-normal.woff2',
  'data/campus.json',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSIONE)
    .then(c => c.addAll(FILE.filter(f => f !== 'data/campus.json')).then(() => c.add('data/campus.json').catch(() => {})))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSIONE && k !== MAPPA) await caches.delete(k);
    await self.clients.claim();
  })());
});

const conTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

async function primaLaRete(req) {
  const cache = await caches.open(VERSIONE);
  try {
    // no-cache: il browser chiede sempre al server se il file è cambiato (risposta veloce se non lo è)
    const res = await conTimeout(fetch(req, { cache: 'no-cache' }), 5000);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' && await cache.match('index.html'));
    if (hit) return hit;
    throw err;
  }
}

let tagli = 0;
async function tessera(req, e) {
  const cache = await caches.open(MAPPA);
  const hit = await cache.match(req);
  const aggiorna = fetch(req).then(async res => {
    if (res.ok) {
      await cache.put(req, res.clone());
      if (++tagli % 100 === 0) { const k = await cache.keys(); for (const x of k.slice(0, Math.max(0, k.length - MAX_TESSERE))) await cache.delete(x); }
    }
    return res;
  });
  if (hit) { e.waitUntil(aggiorna.catch(() => {})); return hit; }
  return aggiorna;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) e.respondWith(primaLaRete(req));
  else if (url.hostname === 'tiles.openfreemap.org') e.respondWith(tessera(req, e));
  // Supabase e OpenStreetMap: sempre dalla rete
});
