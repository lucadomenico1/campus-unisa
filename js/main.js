import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';
import { CONFIG } from './config.js';
import { loadCampus } from './data.js';
import { makeGeo, inside, nearestOnRing } from './geo.js';
import { buildModel, pointsOf, TIPI, fname, fshort, norm, bname, H, GAP } from './model.js';
import { buildGraph, shortest, describe } from './graph.js';
import { createScene } from './scene.js';
import { createStore } from './store.js';
import { qrSvg } from './qr.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $q = $('q'), $res = $('res'), $floors = $('floors'), $sheet = $('sheet'), $sc = $('sc'), $acc = $('acc');

const st = {
  sel: null, focusF: null, mode: null, addTipo: null, moving: null,
  start: null, startLabel: '', dest: null, me: null, noStairs: false, route: null,
};
let campus, geo, model, store, scene, G, map, meMarker = null, version = 0;

/* ---------- Memoria locale (partenza e aule recenti) ---------- */
const mem = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('campus3d.' + k)); return v ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('campus3d.' + k, JSON.stringify(v)); } catch (e) { /* niente */ } },
};
function addRecent(id) { mem.set('recenti', [id, ...mem.get('recenti', []).filter(x => x !== id)].slice(0, 6)); }
const baseUrl = () => location.href.split('#')[0];

/* ---------- Utilità ---------- */
let tt;
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2800); }
const loadMsg = m => { $('loadmsg').textContent = m; };
const pointById = id => store.points.find(p => p.id === id);
const pad = () => {
  const h = innerHeight, top = document.querySelector('.sc').offsetHeight + 30;
  const bottom = innerWidth >= 760 ? 30 : Math.min($sheet.offsetHeight + 20, h - top - 160);
  return { top, bottom, left: innerWidth >= 760 ? 460 : 24, right: 76 };
};
new ResizeObserver(() => document.documentElement.style.setProperty('--sheet', (innerWidth >= 760 ? 0 : $sheet.offsetHeight) + 'px')).observe($sheet);

/* ---------- Avvio ---------- */
async function start() {
  try {
    store = await createStore(CONFIG, onData);
    campus = await loadCampus(CONFIG, loadMsg);
    loadMsg('Preparo la mappa 3D…');
    map = new maplibregl.Map({
      container: 'map', style: CONFIG.MAP_STYLE, center: CONFIG.CAMPUS.center, zoom: CONFIG.CAMPUS.zoom,
      pitch: 52, bearing: -18, maxPitch: 75, attributionControl: { compact: true }, centerClampedToGround: false,
    });
    window.campusMap = map; // utile per il debug dalla console
    geo = makeGeo(maplibregl, CONFIG.CAMPUS.center);
    const labels = document.createElement('div'); labels.id = 'labels'; map.getContainer().appendChild(labels);
    scene = createScene({ map, geo, labelsEl: labels, onOpenChange: hideNative });
    map.on('error', e => { if (e && e.error && /style|tiles|Failed to fetch/i.test(e.error.message || '')) toast('Mappa di base non raggiungibile: controlla la connessione'); });
    await new Promise(r => (map.loaded() ? r() : map.once('load', r)));
    model = buildModel(campus, geo, store.edifici, CONFIG.DEFAULT_LEVELS);
    addLayers();
    map.addLayer(scene.layer);
    await store.load().catch(e => toast('Database non raggiungibile: ' + e.message));
    rebuild();
    restoreStart();
    bind();
    accButton();
    sheetHome();
    handleHash();
    window.addEventListener('hashchange', handleHash);
    $('load').classList.add('out');
    if (store.offline) toast('Sei offline: aule aggiornate al ' + new Date(store.offline).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
    window.addEventListener('offline', () => toast('Sei offline: mappa e percorsi restano disponibili'));
    window.addEventListener('online', () => { toast('Di nuovo online'); store.load().catch(() => {}); });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* non essenziale */ });
  } catch (e) {
    console.error(e);
    $('load').innerHTML = `<div><h1>Campus 3D</h1><p>Non riesco a caricare il campus: ${esc(e.message)}</p><button id="retry">Riprova</button></div>`;
    $('retry').addEventListener('click', () => location.reload());
  }
}

function onData() {
  if (!map || !model) return;
  model = buildModel(campus, geo, store.edifici, CONFIG.DEFAULT_LEVELS);
  map.getSource('cb').setData(buildingsFC());
  map.getSource('cbl').setData(labelsFC());
  rebuild();
  accButton();
  refreshSheet();
}

function rebuild() {
  G = buildGraph({ campus, geo, model, points: store.points, me: st.me, noStairs: st.noStairs });
  version++;
  if (st.route) route(false); else sync();
}

/* ---------- Livelli della mappa ---------- */
function buildingsFC() {
  return { type: 'FeatureCollection', features: model.list.map(b => ({ type: 'Feature', properties: { id: b.id, h: b.levels * H, named: b.name ? 1 : 0 }, geometry: { type: 'Polygon', coordinates: [b.ringLL] } })) };
}
function labelsFC() {
  return {
    type: 'FeatureCollection', features: model.list.filter(b => b.name).map(b => {
      let p = [b.ob.cx, b.ob.cz]; if (!inside(p, b.ring)) p = nearestOnRing(p, b.ring).p;
      return { type: 'Feature', properties: { id: b.id, name: b.name }, geometry: { type: 'Point', coordinates: geo.toLngLat(p[0], p[1]) } };
    }),
  };
}
function addLayers() {
  for (const l of map.getStyle().layers) if (l.type === 'fill-extrusion') map.setLayoutProperty(l.id, 'visibility', 'none');
  map.addSource('cb', { type: 'geojson', data: buildingsFC() });
  map.addLayer({
    id: 'cb-3d', type: 'fill-extrusion', source: 'cb',
    paint: { 'fill-extrusion-color': ['case', ['==', ['get', 'named'], 1], '#b7c4f0', '#d8dde9'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': .93 },
  });
  map.addSource('cbl', { type: 'geojson', data: labelsFC() });
  try {
    map.addLayer({
      id: 'cb-lbl', type: 'symbol', source: 'cbl',
      layout: { 'text-field': ['get', 'name'], 'text-font': CONFIG.LABEL_FONT, 'text-size': 12.5, 'text-max-width': 8 },
      paint: { 'text-color': '#0b1a5c', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
    });
  } catch (e) { /* stile senza font: niente etichette */ }
}
function hideNative(open) {
  const f = open.size ? ['!', ['in', ['get', 'id'], ['literal', [...open]]]] : null;
  map.setFilter('cb-3d', f);
  if (map.getLayer('cb-lbl')) map.setFilter('cb-lbl', f);
  map.setPaintProperty('cb-3d', 'fill-extrusion-opacity', st.sel ? .45 : .93);
}

/* ---------- Stato 3D ---------- */
function sync() {
  const open = new Set();
  if (st.sel) open.add(st.sel);
  if (st.route) st.route.nodes.forEach(n => n.b && open.add(n.b));
  const hl = {};
  if (st.route) { const a = st.route.nodes[0], z = st.route.nodes.at(-1); if (a.p) hl[a.p.id] = 0x1fa35b; if (z.p) hl[z.p.id] = 0xff4d00; }
  if (st.moving) hl[st.moving] = 0xffb020;
  scene.update({ model, points: b => pointsOf(b, store.points), open, sel: st.sel, focusF: st.focusF, hl, version });
  if (map.getLayer('cb-3d')) map.setPaintProperty('cb-3d', 'fill-extrusion-opacity', st.sel ? .45 : .93);
  floorsUI();
}
function floorsUI() {
  const b = st.sel && model.byId.get(st.sel);
  $floors.hidden = !b;
  if (!b) return;
  let h = `<button class="all ${st.focusF == null ? 'on' : ''}" data-f="" aria-pressed="${st.focusF == null}">Tutti</button>`;
  for (let f = b.levels - 1; f >= 0; f--) h += `<button data-f="${f}" class="${st.focusF === f ? 'on' : ''}" aria-pressed="${st.focusF === f}" aria-label="${fname(f)}">${fshort(f)}</button>`;
  $floors.innerHTML = h;
}

function flyToBuilding(b) {
  const size = Math.max(b.ob.L, b.ob.W, 30) + 10;
  const c = $('map'), px = Math.max(160, Math.min(c.clientWidth - 100, c.clientHeight - pad().top - pad().bottom));
  const zoom = Math.log2(40075016 * Math.cos(CONFIG.CAMPUS.center[1] * Math.PI / 180) / (512 * size * 1.25 / px));
  const elevation = ((b.levels - 1) * (H + GAP) + H) / 2;
  map.easeTo({ center: geo.toLngLat(b.ob.cx, b.ob.cz), elevation, zoom: Math.min(19.5, zoom), pitch: 58, padding: pad(), duration: 900 });
}

function selectBuilding(id, keepFloor) {
  const b = model.byId.get(id); if (!b) return;
  st.sel = id; if (!keepFloor) st.focusF = null; st.mode = null; st.moving = null;
  sync(); sheetBuilding(b); flyToBuilding(b);
}
function closeBuilding() { st.sel = null; st.focusF = null; st.mode = null; st.moving = null; sync(); st.route ? sheetRoute() : sheetHome(); map.easeTo({ elevation: 0, padding: pad(), duration: 700 }); }

/* ---------- Percorso ---------- */
function route(fly = true) {
  if (!st.start || !st.dest) return;
  const ids = shortest(G, st.start, st.dest);
  if (!ids) { st.route = null; scene.setRoute(null); sync(); toast(st.noStairs ? 'Nessun percorso senza scale: in questo edificio non è ancora segnato un ascensore' : 'Nessun percorso trovato da qui: prova un altro punto di partenza'); if (currentSheet === 'route') sheetHome(); return; }
  const nodes = ids.map(i => G.nodes.get(i));
  st.route = { ids, nodes, ...describe(G, ids, model, st.startLabel) };
  const z = nodes.at(-1);
  if (fly) { st.sel = z.b || null; st.focusF = null; st.mode = null; st.moving = null; }
  sync(); scene.setRoute(nodes);
  if (fly) {
    const ll = nodes.map(n => geo.toLngLat(n.x, n.z));
    const bb = ll.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])], [180, 90, -180, -90]);
    map.setCenterElevation(0);
    map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: pad(), pitch: 50, bearing: map.getBearing(), maxZoom: 18.5, duration: 1000 });
    sheetRoute();
  } else if (currentSheet === 'route') sheetRoute();
}
function clearRoute() { st.route = null; st.dest = null; scene.setRoute(null); sync(); st.sel ? sheetBuilding(model.byId.get(st.sel)) : sheetHome(); }
function goTo(pid) { st.dest = 'p:' + pid; if (!st.start) sheetStart(); else route(); }
function setStart(nodeId, label, quiet) {
  st.start = nodeId; st.startLabel = label;
  mem.set('partenza', { start: nodeId, label });
  if (st.dest) route(); else if (!quiet) toast('Partenza: ' + label);
}
function setMe(lngLat, label, quiet) {
  st.me = geo.toLocal(lngLat); st.mode = null;
  mem.set('partenza', { start: 'me', label, ll: lngLat });
  if (!meMarker) { const el = document.createElement('div'); el.className = 'me'; meMarker = new maplibregl.Marker({ element: el }); }
  meMarker.setLngLat(lngLat).addTo(map);
  G = buildGraph({ campus, geo, model, points: store.points, me: st.me, noStairs: st.noStairs });
  st.start = 'me'; st.startLabel = label;
  if (st.dest) route(); else if (!quiet) { toast('Partenza impostata. Ora cerca l\'aula'); sheetHome(); }
}
function restoreStart() {
  const s = mem.get('partenza', null);
  if (!s) return;
  if (s.start === 'me' && Array.isArray(s.ll)) setMe(s.ll, s.label, true);
  else if (G.nodes.has(s.start)) { st.start = s.start; st.startLabel = s.label; }
}
// Link diretti: #p-<id> apre un punto, #da-<id> imposta la partenza (QR «Sei qui»)
function handleHash() {
  const m = location.hash.match(/^#(p|da)-(.+)$/);
  if (!m) return;
  const id = decodeURIComponent(m[2]), p = pointById(id);
  if (!p) return toast('Questo punto non esiste più');
  if (m[1] === 'p') return openPoint(id);
  const b = model.byId.get(p.osm_id);
  setStart('p:' + id, `${p.nome} (${bname(b)})`, true);
  try { history.replaceState(null, '', baseUrl()); } catch (e) { /* ok */ }
  if (b) { st.sel = b.id; st.focusF = p.piano; sync(); flyToBuilding(b); }
  sheetHome();
  toast('Sei a: ' + p.nome + '. Ora cerca l\'aula');
  $q.focus();
}

/* ---------- Ricerca ---------- */
function search() {
  const n = norm($q.value);
  if (!n) { $res.hidden = true; return; }
  const out = [];
  const score = s => (norm(s).startsWith(n) ? 0 : norm(s).split(/\s+/).some(w => w.startsWith(n)) ? 1 : 2);
  for (const p of store.points) if (norm(p.nome).includes(n) && model.byId.get(p.osm_id)) out.push({ k: 'p', s: score(p.nome), name: p.nome, p });
  for (const b of model.list) if (b.name && norm(b.name).includes(n)) out.push({ k: 'b', s: score(b.name), name: b.name, b });
  for (const o of campus.pois) if (norm(o.name).includes(n)) out.push({ k: 'o', s: score(o.name) + .5, name: o.name, o });
  out.sort((a, b) => a.s - b.s || a.name.localeCompare(b.name, 'it'));
  $res.innerHTML = out.slice(0, 12).map((r, i) => {
    if (r.k === 'p') { const b = model.byId.get(r.p.osm_id); return `<li><button data-i="${i}" role="option"><i style="background:${TIPI[r.p.tipo].col}"></i><span>${esc(r.p.nome)}</span><small>${TIPI[r.p.tipo].label} · ${esc(bname(b))} · ${fname(r.p.piano)}</small></button></li>`; }
    if (r.k === 'b') return `<li><button data-i="${i}" role="option"><i style="background:#b7c4f0"></i><span>${esc(r.b.name)}</span><small>Edificio · ${r.b.levels} piani</small></button></li>`;
    return `<li><button data-i="${i}" role="option"><i style="background:#0b0d14"></i><span>${esc(r.o.name)}</span><small>${r.o.kind === 'bus' ? 'Fermata bus' : 'Punto del campus'}</small></button></li>`;
  }).join('') || `<li class="none">Nessun risultato. Se è un'aula, aiutaci a segnarla: apri il suo edificio e premi «+ Segna».</li>`;
  $res.hidden = false;
  $res.onclick = e => {
    const t = e.target.closest('[data-i]'); if (!t) return;
    const r = out[+t.dataset.i]; $res.hidden = true; $q.value = ''; $q.blur();
    if (r.k === 'p') openPoint(r.p.id);
    else if (r.k === 'b') selectBuilding(r.b.id);
    else { map.easeTo({ center: [r.o.lon, r.o.lat], zoom: 17.5, padding: pad() }); sheetPoi(r.o); }
  };
}

/* ---------- Pannello ---------- */
let ctx = {}, currentSheet = '';
const X = a => `<button class="x" data-a="${a}" aria-label="Chiudi">✕</button>`;
function sheet(name, hd, bd, c) {
  currentSheet = name; ctx = c || {};
  $sheet.classList.remove('min');
  $sc.innerHTML = `<div class="hd">${hd}</div>${bd ? `<div class="bd">${bd}</div>` : ''}`;
  $sc.scrollTop = 0;
}
function refreshSheet() {
  if (currentSheet === 'building' && st.sel) sheetBuilding(model.byId.get(st.sel));
  else if (currentSheet === 'point' && ctx.id) pointById(ctx.id) ? sheetPoint(ctx.id) : closeBuilding();
  else if (currentSheet === 'route' && st.route) sheetRoute();
  else if (currentSheet === 'home') sheetHome();
}
const fromLine = () => st.start ? `<div class="from"><i></i><span>Da: <b>${esc(st.startLabel)}</b></span><button class="lnk" data-a="start">Cambia</button></div>` : `<div class="btns"><button data-a="start">Da dove parto?</button></div>`;

function sheetHome() {
  const local = store.mode === 'local';
  const rec = mem.get('recenti', []).map(pointById).filter(Boolean);
  const recHtml = rec.length ? `<div class="fl"><h3><span>Aperte di recente</span></h3><ul class="rl">${rec.map(p => `<li><button data-a="pt" data-id="${esc(p.id)}"><i style="background:${TIPI[p.tipo].col}"></i><span>${esc(p.nome)}</span><small>${esc(bname(model.byId.get(p.osm_id)))} · ${fshort(p.piano)}</small></button></li>`).join('')}</ul></div>` : '';
  sheet('home', `<div><h2>${esc(CONFIG.CAMPUS.name)}</h2><p class="meta">Cerca un'aula in alto o tocca un edificio per aprirne i piani.</p></div>`,
    `${fromLine()}${recHtml}
    <p class="note">${local ? '<b>Modalità prova:</b> le aule che segni restano su questo dispositivo finché non colleghi Supabase.<br>' : ''}Edifici e viali da OpenStreetMap, aule e scale segnate dagli studenti. Mappa © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a></p>`);
}
function sheetBuilding(b) {
  if (!b) return sheetHome();
  const pts = pointsOf(b, store.points);
  const real = pts.filter(p => !p.auto);
  let bd = `<div class="btns"><button class="blu" data-a="add">+ Segna</button><button data-a="editb">Modifica edificio</button></div>`;
  for (let f = b.levels - 1; f >= 0; f--) {
    const rs = pts.filter(p => p.piano === f && !p.auto).sort((p, q) => p.u - q.u || p.v - q.v);
    bd += `<div class="fl"><h3><span>${fname(f)}</span><span>${rs.length || ''}</span></h3><ul class="rl">${rs.map(p => `<li><button data-a="pt" data-id="${esc(p.id)}"><i style="background:${TIPI[p.tipo].col}"></i><span>${esc(p.nome)}</span><small>${p.conferme >= 3 ? 'verificata' : 'da confermare'}</small></button></li>`).join('') || '<li class="empty">Ancora niente qui</li>'}</ul></div>`;
  }
  const hints = [];
  if (!real.some(p => p.tipo === 'scale') && b.levels > 1) hints.push('le scale sono presunte');
  if (!real.some(p => p.tipo === 'ingresso')) hints.push("l'ingresso è stimato dal viale più vicino");
  if (!b.levelsKnown) hints.push(`i ${b.levels} piani sono una stima`);
  if (hints.length) bd += `<p class="note">Per ora ${hints.join(', ')}: segnali per avere percorsi più precisi.</p>`;
  bd += `<p class="note">Le stanze sono elencate nell'ordine in cui le incontri lungo l'edificio.</p>`;
  sheet('building', `<div><h2>${esc(bname(b))}</h2><p class="meta">${b.levels} piani · ${real.length} punti segnati</p></div>${X('closeb')}`, bd, { b: b.id });
}
function sheetPoint(id) {
  const p = pointById(id); if (!p) return;
  const b = model.byId.get(p.osm_id), ok = p.conferme >= 3;
  const canDel = p.own && p.conferme < 3;
  sheet('point', `<div><button class="lnk" data-a="back">← ${esc(bname(b))}</button><h2>${esc(p.nome)}</h2><p class="meta">${TIPI[p.tipo].label} · ${fname(p.piano)}</p><span class="badge ${ok ? '' : 'wait'}">${ok ? '✓ Verificata' : 'Da confermare'} · ${p.conferme} ${p.conferme === 1 ? 'conferma' : 'conferme'}</span></div>${X('back')}`,
    `<div class="btns"><button class="pri" data-a="goto">Portami qui</button><button data-a="from">Parto da qui</button></div>
     <div class="btns"><button data-a="share">Condividi</button><button data-a="qr">QR code</button></div>
     <div class="btns"><button data-a="ok" ${p.mine ? 'disabled' : ''}>${p.mine ? 'Confermata' : 'Confermo che è qui'}</button><button data-a="move">Sposta</button><button data-a="edit">Modifica</button>${canDel ? '<button data-a="del">Elimina</button>' : ''}</div>`, { id });
}
function sheetQR(id, kind) {
  const p = pointById(id); if (!p) return;
  const b = model.byId.get(p.osm_id), ent = p.tipo === 'ingresso';
  const url = baseUrl() + '#' + kind + '-' + encodeURIComponent(id);
  const sotto = kind === 'da' ? 'Scansiona per partire da qui e trovare la tua aula' : 'Scansiona per vedere dove si trova e come arrivarci';
  sheet('qr', `<div><h2>QR code</h2><p class="meta">${esc(p.nome)} · ${esc(bname(b))}</p></div>${X('back')}`,
    `${ent ? `<div class="chips"><button class="chip ${kind === 'da' ? 'on' : ''}" data-a="qrk" data-k="da">Sei qui (partenza)</button><button class="chip ${kind === 'p' ? 'on' : ''}" data-a="qrk" data-k="p">Portami qui</button></div>` : ''}
     <div class="qrcard" id="qrcard"><div class="qrimg">${qrSvg(url)}</div><b>${kind === 'da' ? 'Sei qui: ' : ''}${esc(p.nome)}</b><span>${esc(bname(b))} · ${fname(p.piano)}</span><small>${sotto}</small></div>
     <div class="btns"><button class="pri" data-a="print">Stampa</button><button data-a="dlqr">Scarica</button><button data-a="copy">Copia link</button></div>
     <p class="note">Attaccalo accanto alla porta o all'ingresso, solo dove è consentito.</p>`, { id, kind, url });
}
function sheetPoi(o) {
  sheet('poi', `<div><h2>${esc(o.name)}</h2><p class="meta">${o.kind === 'bus' ? 'Fermata bus' : 'Punto del campus'}</p></div>${X('home')}`,
    `<div class="btns"><button class="pri" data-a="frompoi">Parto da qui</button></div>`, { poi: o.id });
}
function sheetRoute() {
  const r = st.route, z = r.nodes.at(-1), b = z.b && model.byId.get(z.b);
  sheet('route', `<div><h2>${esc(z.p ? z.p.nome : 'Arrivo')}</h2><p class="meta"><span class="eta">${r.minutes} min</span> · ${Math.round(r.metres)} m${b ? ' · ' + esc(bname(b)) + ', ' + fname(z.f).toLowerCase() : ''}</p>${fromLine()}</div>${X('clear')}`,
    `<label class="tog"><input type="checkbox" data-a="stairs" ${st.noStairs ? 'checked' : ''}> Evita le scale (usa ascensori e rampe)</label>
     <ol class="steps">${r.steps.map(s => `<li class="${s.k || ''}"><b>${esc(s.t)}</b><span>${s.d > 1 ? Math.round(s.d) + ' m' : ''}</span></li>`).join('')}</ol>`);
}
function sheetStart() {
  const pois = campus.pois.slice().sort((a, b) => (a.kind === 'bus' ? 0 : 1) - (b.kind === 'bus' ? 0 : 1) || a.name.localeCompare(b.name, 'it')).slice(0, 30);
  sheet('start', `<div><h2>Da dove parti?</h2><p class="meta">Non serve il GPS: basta indicare dove sei.</p></div>${X('cancel')}`,
    `<div class="btns"><button class="blu" data-a="pick">Tocca la mappa</button><button data-a="gps">Usa il GPS</button></div>
     ${pois.length ? `<div class="fl"><h3><span>Punti del campus</span></h3><ul class="rl">${pois.map(o => `<li><button data-a="poi" data-id="${esc(o.id)}"><i style="background:#0b0d14"></i><span>${esc(o.name)}</span><small>${o.kind === 'bus' ? 'bus' : ''}</small></button></li>`).join('')}</ul></div>` : ''}
     <p class="note">Puoi anche cercare un'aula in alto e premere «Parto da qui».</p>`);
}
function sheetHint(title, text) { sheet('hint', `<div><h2>${title}</h2><p class="meta">${text}</p></div>${X('cancel')}`, ''); }
function sheetAddType() {
  sheet('addtype', `<div><h2>Cosa vuoi segnare?</h2><p class="meta">${esc(bname(model.byId.get(st.sel)))}</p></div>${X('cancel')}`,
    `<div class="chips">${Object.entries(TIPI).map(([k, t]) => `<button class="chip" data-a="tipo" data-k="${k}"><i style="background:${t.col}"></i>${t.label}</button>`).join('')}</div>`);
}
const DEFAULT_NAME = { scale: 'Scale', ascensore: 'Ascensore', ingresso: 'Ingresso', bagno: 'Bagni' };
function sheetName(c) {
  const t = TIPI[c.tipo];
  sheet('name', `<div><h2>Nuovo punto: ${t.label.toLowerCase()}</h2><p class="meta">${esc(bname(model.byId.get(c.b)))} · ${fname(c.f)}</p></div>${X('cancel')}`,
    `<label class="f" for="nm">Nome</label><input id="nm" class="inp" maxlength="60" value="${esc(DEFAULT_NAME[c.tipo] || '')}" placeholder="${c.tipo === 'aula' ? 'Es. Aula F3' : 'Nome'}" autocomplete="off">
     <div class="btns"><button class="pri" data-a="save">Salva</button><button data-a="cancel">Annulla</button></div>`, c);
  setTimeout(() => { const i = $('nm'); if (i) { i.focus(); i.select(); } }, 60);
}
function sheetEdit(id) {
  const p = pointById(id);
  sheet('edit', `<div><h2>Modifica</h2><p class="meta">${esc(p.nome)}</p></div>${X('back')}`,
    `<label class="f" for="nm">Nome</label><input id="nm" class="inp" maxlength="60" value="${esc(p.nome)}" autocomplete="off">
     <label class="f">Tipo</label><div class="chips" style="margin-top:6px">${Object.entries(TIPI).map(([k, t]) => `<button class="chip ${k === p.tipo ? 'on' : ''}" data-a="etipo" data-k="${k}"><i style="background:${t.col}"></i>${t.label}</button>`).join('')}</div>
     <div class="btns"><button class="pri" data-a="saveedit">Salva</button><button data-a="back">Annulla</button></div>`, { id, tipo: p.tipo });
}
function sheetEditBuilding(b) {
  sheet('editb', `<div><h2>Modifica edificio</h2><p class="meta">${esc(b.osmName ? 'Su OpenStreetMap: ' + b.osmName : 'Senza nome su OpenStreetMap')}</p></div>${X('back')}`,
    `<label class="f" for="nm">Nome</label><input id="nm" class="inp" maxlength="80" value="${esc(b.name)}" placeholder="Es. Edificio F3" autocomplete="off">
     <label class="f" for="pn">Numero di piani (piano terra compreso)</label><input id="pn" class="inp" type="number" min="1" max="15" value="${b.levels}" inputmode="numeric">
     <div class="btns"><button class="pri" data-a="saveb">Salva</button><button data-a="back">Annulla</button></div>`, { b: b.id });
}
function sheetAccount() {
  if (store.mode === 'local') return sheet('acc', `<div><h2>Modalità prova</h2><p class="meta">Il database condiviso non è ancora collegato.</p></div>${X('home')}`,
    `<p>Puoi segnare e spostare le aule, ma restano solo in questo browser. Per renderle visibili a tutti, inserisci le chiavi di Supabase in <code>js/config.js</code> (vedi il README).</p>`);
  const u = store.user;
  if (u) return sheet('acc', `<div><h2>Il tuo account</h2><p class="meta">${esc(u.email)}</p></div>${X('home')}`,
    `${store.canEdit() ? '<p>Puoi segnare, spostare e confermare i punti.</p>' : '<p>Questa mail non è universitaria: puoi consultare la mappa ma non modificarla.</p>'}<div class="btns"><button data-a="logout">Esci</button></div>`);
  sheet('acc', `<div><h2>Accedi</h2><p class="meta">Con la mail universitaria puoi segnare e confermare le aule.</p></div>${X('home')}`,
    `<label class="f" for="em">Mail universitaria</label><input id="em" class="inp" type="email" placeholder="nome@studenti.unisa.it" autocomplete="email">
     <div class="btns"><button class="pri" data-a="login">Inviami il link</button></div>
     <p class="note">Ti arriva una mail con un link: aprilo da questo dispositivo e sei dentro. Niente password.</p>`, { next: ctx.next });
}
function accButton() {
  if (store.mode === 'local') { $acc.className = 'acc loc'; $acc.textContent = 'prova'; $acc.setAttribute('aria-label', 'Modalità prova'); return; }
  const u = store.user;
  $acc.className = 'acc' + (u ? '' : ' off');
  $acc.textContent = u ? (u.email || '?')[0].toUpperCase() : '→';
  $acc.setAttribute('aria-label', u ? 'Il tuo account' : 'Accedi');
}
function needEdit() {
  if (store.canEdit()) return false;
  sheetAccount();
  if (store.user) toast('Serve una mail universitaria per modificare');
  return true;
}

/* ---------- Azioni ---------- */
function openPoint(id) {
  const p = pointById(id); if (!p) return;
  const b = model.byId.get(p.osm_id); if (!b) return;
  const fly = st.sel !== b.id; st.sel = b.id;
  st.focusF = p.piano; st.mode = null; st.moving = null; sync();
  sheetPoint(id); if (fly) flyToBuilding(b);
  addRecent(id);
  try { history.replaceState(null, '', '#p-' + encodeURIComponent(id)); } catch (e) { /* ok */ }
}

function placeAt(b, f, x, z) {
  if (!inside([x, z], b.ring)) { toast('Tocca dentro il perimetro dell\'edificio'); return; }
  const [u, v] = b.toUV(x, z);
  const r = n => Math.round(n * 10) / 10;
  if (st.mode === 'add') { st.mode = null; sheetName({ b: b.id, f, u: r(u), v: r(v), tipo: st.addTipo }); }
  else if (st.mode === 'move') {
    const id = st.moving; st.mode = null; st.moving = null;
    store.updatePoint(id, { piano: f, u: r(u), v: r(v) }).then(() => { st.focusF = f; openPoint(id); toast('Spostato al ' + fname(f).toLowerCase()); }).catch(e => toast(e.message));
  }
}

async function act(a, t) {
  const c = ctx;
  switch (a) {
    case 'closeb': return closeBuilding();
    case 'home': return st.sel ? sheetBuilding(model.byId.get(st.sel)) : st.route ? sheetRoute() : sheetHome();
    case 'back': { const p = pointById(c.id); if (currentSheet !== 'point' && p) return sheetPoint(c.id); return p ? selectBuilding(p.osm_id, true) : st.sel ? sheetBuilding(model.byId.get(st.sel)) : sheetHome(); }
    case 'pt': return openPoint(t.dataset.id);
    case 'add': if (needEdit()) return; return sheetAddType();
    case 'tipo': st.addTipo = t.dataset.k; st.mode = 'add'; return sheetHint('Dove si trova?', 'Scegli il piano con i pulsanti a destra, poi tocca il punto esatto sull\'edificio aperto.');
    case 'editb': if (needEdit()) return; return sheetEditBuilding(model.byId.get(st.sel));
    case 'saveb': {
      const nome = $('nm').value.trim(), piani = Math.max(1, Math.min(15, parseInt($('pn').value, 10) || 1));
      try { await store.saveEdificio(c.b, { nome: nome || null, piani }); toast('Edificio aggiornato'); sheetBuilding(model.byId.get(c.b)); } catch (e) { toast(e.message); }
      return;
    }
    case 'save': {
      const nome = $('nm').value.trim(); if (!nome) return toast('Scrivi un nome');
      try { const p = await store.addPoint({ osm_id: c.b, piano: c.f, tipo: c.tipo, nome, u: c.u, v: c.v }); toast('Grazie! Punto aggiunto'); openPoint(p.id); } catch (e) { toast(e.message); }
      return;
    }
    case 'goto': return goTo(c.id);
    case 'from': { const p = pointById(c.id); setStart('p:' + c.id, p.nome); return st.dest ? null : sheetPoint(c.id); }
    case 'qr': { const p = pointById(c.id); return sheetQR(c.id, p && p.tipo === 'ingresso' ? 'da' : 'p'); }
    case 'qrk': return sheetQR(c.id, t.dataset.k);
    case 'print': {
      const box = document.createElement('div'); box.id = 'print';
      box.appendChild($('qrcard').cloneNode(true)); document.body.appendChild(box);
      try { window.print(); } finally { setTimeout(() => box.remove(), 500); }
      return;
    }
    case 'dlqr': {
      const svg = $('qrcard').querySelector('svg').outerHTML;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      a.download = 'qr-' + norm(pointById(c.id).nome).replace(/[^a-z0-9]+/g, '-') + (c.kind === 'da' ? '-partenza' : '') + '.svg';
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return;
    }
    case 'copy': try { await navigator.clipboard.writeText(c.url); toast('Link copiato'); } catch (e) { toast(c.url); } return;
    case 'share': {
      const url = location.href.split('#')[0] + '#p-' + encodeURIComponent(c.id), p = pointById(c.id);
      try { if (navigator.share) await navigator.share({ title: p.nome, url }); else { await navigator.clipboard.writeText(url); toast('Link copiato'); } } catch (e) { /* annullato */ }
      return;
    }
    case 'ok': if (needEdit()) return; try { await store.confirm(c.id); toast('Grazie per la conferma'); } catch (e) { toast(e.message); } return;
    case 'move': if (needEdit()) return; st.mode = 'move'; st.moving = c.id; sync(); return sheetHint('Sposta ' + esc(pointById(c.id).nome), 'Tocca il nuovo punto, anche su un altro piano. Con i pulsanti a destra isoli un piano.');
    case 'edit': if (needEdit()) return; return sheetEdit(c.id);
    case 'etipo': ctx.tipo = t.dataset.k; $sc.querySelectorAll('[data-a=etipo]').forEach(b => b.classList.toggle('on', b === t)); return;
    case 'saveedit': {
      const nome = $('nm').value.trim(); if (!nome) return toast('Scrivi un nome');
      try { await store.updatePoint(c.id, { nome, tipo: c.tipo }); toast('Salvato'); sheetPoint(c.id); } catch (e) { toast(e.message); }
      return;
    }
    case 'del': {
      if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = 'Tocca di nuovo per eliminare'; return; }
      const p = pointById(c.id);
      try { await store.deletePoint(c.id); if (st.dest === 'p:' + c.id) clearRoute(); toast('Eliminato'); selectBuilding(p.osm_id, true); } catch (e) { toast(e.message); }
      return;
    }
    case 'clear': return clearRoute();
    case 'start': return sheetStart();
    case 'pick': st.mode = 'pick'; return sheetHint('Dove sei?', 'Tocca sulla mappa il punto in cui ti trovi.');
    case 'gps':
      if (!navigator.geolocation) return toast('GPS non disponibile');
      toast('Cerco la tua posizione…');
      return navigator.geolocation.getCurrentPosition(
        pos => setMe([pos.coords.longitude, pos.coords.latitude], 'la tua posizione'),
        () => toast('Posizione non disponibile: tocca la mappa'), { enableHighAccuracy: true, timeout: 10000 });
    case 'poi': case 'frompoi': { const o = campus.pois.find(o => o.id === (t.dataset.id || c.poi)); if (o) { setStart('poi:' + o.id, o.name); if (!st.dest) sheetHome(); } return; }
    case 'stairs': {
      st.noStairs = t.checked;
      G = buildGraph({ campus, geo, model, points: store.points, me: st.me, noStairs: st.noStairs });
      if (st.noStairs && !shortest(G, st.start, st.dest)) {
        st.noStairs = false; t.checked = false;
        G = buildGraph({ campus, geo, model, points: store.points, me: st.me, noStairs: false });
        return toast('Senza scale non c\'è un percorso: in questo edificio non è ancora segnato un ascensore');
      }
      return route(false);
    }
    case 'cancel': { const id = st.moving; st.mode = null; st.moving = null; sync(); return id ? sheetPoint(id) : st.sel ? sheetBuilding(model.byId.get(st.sel)) : st.route ? sheetRoute() : sheetHome(); }
    case 'login': {
      const em = $('em').value.trim();
      try { t.disabled = true; await store.signIn(em); sheet('acc', '<div><h2>Controlla la posta</h2><p class="meta">Abbiamo mandato un link a ' + esc(em) + '. Aprilo da questo dispositivo.</p></div>' + X('home'), ''); } catch (e) { t.disabled = false; toast(e.message); }
      return;
    }
    case 'logout': await store.signOut(); accButton(); return sheetHome();
  }
}

function bind() {
  $sc.addEventListener('click', e => { const t = e.target.closest('[data-a]'); if (t && t.tagName !== 'INPUT') act(t.dataset.a, t); });
  $sc.addEventListener('change', e => { const t = e.target.closest('input[data-a]'); if (t) act(t.dataset.a, t); });
  $sc.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.inp')) { const b = $sc.querySelector('.pri'); if (b) b.click(); } });
  $('grab').onclick = () => $sheet.classList.toggle('min');
  $floors.onclick = e => { const t = e.target.closest('button'); if (!t) return; st.focusF = t.dataset.f === '' ? null : +t.dataset.f; sync(); };
  $acc.onclick = () => sheetAccount();
  $q.addEventListener('input', search);
  $q.addEventListener('focus', search);
  $q.addEventListener('keydown', e => { if (e.key === 'Escape') { $q.value = ''; $res.hidden = true; } if (e.key === 'Enter') { const b = $res.querySelector('button'); if (b) b.click(); } });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.sc')) $res.hidden = true; });

  map.on('click', e => {
    const { x, y } = e.point;
    if (st.mode === 'pick') return setMe([e.lngLat.lng, e.lngLat.lat], 'il punto che hai indicato');
    const h = scene.pick(x, y);
    if (st.mode === 'add' || st.mode === 'move') {
      if (h && h.b === st.sel && (h.t === 'slab' || h.t === 'pt')) placeAt(model.byId.get(h.b), h.f, h.x, h.z);
      else toast('Tocca un piano dell\'edificio aperto');
      return;
    }
    if (h) {
      if (h.t === 'pt') { if (String(h.id).startsWith('auto')) toast('Posizione presunta: segnala quella vera con «+ Segna»'); else openPoint(h.id); }
      else if (h.t === 'slab') { st.focusF = st.focusF === h.f ? null : h.f; sync(); }
      return;
    }
    const f = map.queryRenderedFeatures([x, y], { layers: ['cb-3d'] })[0];
    if (f) return selectBuilding(f.properties.id);
    if (st.sel) closeBuilding();
  });
  map.on('mouseenter', 'cb-3d', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'cb-3d', () => { map.getCanvas().style.cursor = ''; });
}

start();
