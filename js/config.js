// Configurazione dell'app. È l'unico file da modificare per collegare il tuo progetto.
export const CONFIG = {
  // Da Supabase → Project Settings → API. Lasciali vuoti per la "modalità prova":
  // l'app funziona lo stesso, ma le aule restano solo nel browser di chi le segna.
  SUPABASE_URL: 'https://nkntpyveaiivzqlpynwz.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_kuE2_Kdhhp9tYZqkmwsPLA_F-QjTmpn',

  // Solo chi ha una di queste mail può segnare, spostare o confermare le aule.
  EMAIL_DOMAINS: ['studenti.unisa.it', 'unisa.it'],

  CAMPUS: {
    name: 'Campus di Fisciano',
    center: [14.7906, 40.7711],          // [longitudine, latitudine]
    bbox: [14.776, 40.762, 14.805, 40.781], // [ovest, sud, est, nord] in cui cercare i dati OSM
    zoom: 16.2,
  },

  // Mappa di base gratuita, senza chiave (https://openfreemap.org)
  MAP_STYLE: 'https://tiles.openfreemap.org/styles/liberty',
  LABEL_FONT: ['Noto Sans Bold'],

  // Server pubblico di OpenStreetMap da cui leggere edifici e viali
  OVERPASS: 'https://overpass-api.de/api/interpreter',

  DEFAULT_LEVELS: 3, // piani da usare se OSM non li conosce
};
