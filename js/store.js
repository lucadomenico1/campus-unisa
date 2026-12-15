// Archivio dei punti segnati dagli studenti.
// "cloud": Supabase, condiviso tra tutti. "local": solo nel browser (modalità prova).

const emailOk = (email, domains) => !!email && domains.some(d => email.toLowerCase().endsWith('@' + d));

export async function createStore(CONFIG, onChange) {
  return CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY ? cloudStore(CONFIG, onChange) : localStore(CONFIG, onChange);
}

function localStore(CONFIG, onChange) {
  const KEY = 'campus3d.punti.v1';
  let S = { points: [], conf: {}, edifici: {} };
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.points)) S = { points: s.points, conf: s.conf || {}, edifici: s.edifici || {} }; } catch (e) { /* vuoto */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* pieno */ } onChange(); };
  const decorate = p => ({ ...p, conferme: (p.conferme0 || 1) + (S.conf[p.id] ? 1 : 0), mine: !!S.conf[p.id], own: true });
  return {
    mode: 'local', user: { email: 'prova@locale' }, canEdit: () => true,
    async load() {},
    get points() { return S.points.map(decorate); },
    get edifici() { return S.edifici; },
    async addPoint(p) { const n = { ...p, id: 'l' + Date.now().toString(36), conferme0: 1 }; S.points.push(n); save(); return decorate(n); },
    async updatePoint(id, patch) { S.points = S.points.map(p => (p.id === id ? { ...p, ...patch } : p)); save(); },
    async deletePoint(id) { S.points = S.points.filter(p => p.id !== id); delete S.conf[id]; save(); },
    async confirm(id) { S.conf[id] = true; save(); },
    async saveEdificio(id, v) { S.edifici[id] = { ...S.edifici[id], ...v }; save(); },
    async signIn() {}, async signOut() {},
  };
}

async function cloudStore(CONFIG, onChange) {
  const { createClient } = await import('../vendor/supabase.mjs');
  const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  let points = [], edifici = {}, mine = new Set(), user = null, offline = null;
  const COPIA = 'campus3d.copia.v1';
  const err = r => { if (r.error) throw new Error(r.error.message); return r.data; };

  async function load() {
    try {
      const [p, e] = await Promise.all([sb.from('punti_con_conferme').select('*'), sb.from('edifici').select('*')]);
      points = err(p); edifici = Object.fromEntries(err(e).map(x => [x.osm_id, x]));
      mine = new Set();
      if (user) mine = new Set(err(await sb.from('conferme').select('punto_id').eq('utente', user.id)).map(r => r.punto_id));
      offline = null;
      try { localStorage.setItem(COPIA, JSON.stringify({ points, edifici, il: Date.now() })); } catch (x) { /* spazio pieno */ }
    } catch (e) {
      // Senza rete: si usa l'ultima copia salvata, se c'è
      let c = null;
      try { c = JSON.parse(localStorage.getItem(COPIA)); } catch (x) { /* niente copia */ }
      if (!c) throw e;
      points = c.points; edifici = c.edifici; offline = c.il;
    }
    onChange();
  }

  const { data } = await sb.auth.getSession();
  user = data.session ? data.session.user : null;
  sb.auth.onAuthStateChange((_ev, session) => {
    const u = session ? session.user : null;
    if ((u && u.id) !== (user && user.id)) { user = u; load().catch(() => {}); }
  });

  // Aggiornamenti in tempo reale quando qualcun altro modifica qualcosa
  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(() => load().catch(() => {}), 400); };
  sb.channel('campus').on('postgres_changes', { event: '*', schema: 'public', table: 'punti' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'conferme' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'edifici' }, later).subscribe();

  return {
    mode: 'cloud',
    get user() { return user; },
    get offline() { return offline; },
    canEdit: () => !!user && emailOk(user.email, CONFIG.EMAIL_DOMAINS),
    load,
    get points() { return points.map(p => ({ ...p, mine: mine.has(p.id), own: !!user && p.creato_da === user.id })); },
    get edifici() { return edifici; },
    async addPoint(p) {
      const row = err(await sb.from('punti').insert({ osm_id: p.osm_id, piano: p.piano, tipo: p.tipo, nome: p.nome, u: p.u, v: p.v }).select().single());
      await sb.from('conferme').insert({ punto_id: row.id });
      await load(); return { ...row, conferme: 1 };
    },
    async updatePoint(id, patch) { err(await sb.from('punti').update(patch).eq('id', id)); await load(); },
    async deletePoint(id) { err(await sb.from('punti').delete().eq('id', id)); await load(); },
    async confirm(id) { err(await sb.from('conferme').insert({ punto_id: id })); await load(); },
    async saveEdificio(id, v) { err(await sb.from('edifici').upsert({ osm_id: id, ...v })); await load(); },
    async signIn(email) {
      if (!emailOk(email, CONFIG.EMAIL_DOMAINS)) throw new Error('Usa la tua mail universitaria (' + CONFIG.EMAIL_DOMAINS.map(d => '@' + d).join(' o ') + ')');
      err(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split('#')[0] } }));
    },
    async signOut() { await sb.auth.signOut(); },
  };
}
