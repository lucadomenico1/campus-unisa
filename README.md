# Campus 3D · Fisciano

Questa è una web app per orientarsi nel campus UNISA di Fisciano:

- **Mappa 3D vera** del campus, con edifici e viali presi da OpenStreetMap.
- **Piani separati in 3D:** tocchi un edificio e i piani si separano in verticale.
- **Aule segnate dagli studenti:** aule, laboratori, scale, ascensori, ingressi e bagni. Ogni punto può essere confermato, spostato o corretto da altri studenti.
- **Percorso a piedi:** viali, ingresso, corridoio e scale, con le indicazioni passo passo. Puoi chiedere di evitare le scale.
- **Partenza anche senza GPS:** tocchi la mappa, scegli una fermata o parti da un'aula.
- **Funziona offline:** dopo la prima visita, mappa, aule e percorsi restano consultabili anche senza rete.
- **QR code stampabili:** per ogni aula c'è un QR «Portami qui»; per ogni ingresso anche un QR «Sei qui», che imposta la partenza quando lo scansioni.
- **Memoria:** il sito ricorda la partenza e mostra le aule aperte di recente.
- **Costo zero:** GitHub Pages, Supabase (piano gratuito), OpenFreeMap e OpenStreetMap.

Il sito è statico: niente da compilare e nessun server da gestire.

---

## 1. Provalo sul tuo computer (5 minuti)

Ti serve [Node.js](https://nodejs.org) 18 o più recente.

```bash
cd campus-unisa
npm run importa-osm   # scarica edifici e viali da OpenStreetMap in data/campus.json
npm run avvia         # apre un server su http://localhost:5173
```

Apri `http://localhost:5173` nel browser.

- Non aprire `index.html` con un doppio clic: i moduli JavaScript funzionano solo tramite un server.
- Senza le chiavi di Supabase l'app è in **modalità prova** (lo indica il pulsante arancione «prova» in alto). Tutto funziona, ma le aule che segni restano nel tuo browser.
- Se salti `importa-osm`, alla prima apertura l'app scarica i dati da OpenStreetMap da sola e li tiene in memoria per una settimana. È più lento: conviene comunque salvare il file.

**Controlla i dati scaricati.** Lo script stampa quanti edifici ha trovato e quanti hanno un nome. Se il numero ti sembra sbagliato, modifica il rettangolo `CAMPUS.bbox` in `js/config.js` e rilancialo.

## 2. Database condiviso con Supabase

1. Crea un account su [supabase.com](https://supabase.com) e poi un nuovo progetto. Come regione scegli quella europea più vicina (es. Frankfurt).
2. Vai su **SQL Editor → New query**, incolla tutto il contenuto di `supabase/schema.sql` e premi **Run**.
   Poi fai lo stesso con `supabase/sicurezza.sql`, che aggiunge le protezioni descritte più sotto.
   Infine vai su **Authentication → Auth Hooks → Add hook → Before User Created hook**, scegli **Postgres**, lo schema `public` e la funzione `hook_solo_unisa`, e premi **Create hook**: da quel momento si possono registrare solo mail universitarie.
3. Vai su **Project Settings → API** e copia **Project URL** e la chiave **anon public** in `js/config.js`:
   ```js
   SUPABASE_URL: 'https://xxxx.supabase.co',
   SUPABASE_ANON_KEY: 'eyJ...',
   ```
   La chiave *anon* è fatta apposta per stare nel sito pubblico. La sicurezza la garantiscono le regole del database: solo chi ha una mail `@studenti.unisa.it` o `@unisa.it` può scrivere. Non usare mai la chiave *service_role*.
4. Vai su **Authentication → URL Configuration**:
   - **Site URL:** l'indirizzo del sito, es. `https://tuonome.github.io/campus-unisa/`;
   - **Redirect URLs:** lo stesso indirizzo, più `http://localhost:5173` per le prove.
5. **Email di accesso (importante).** Il servizio email integrato di Supabase è solo per i test: spedisce pochissime mail all'ora e solo agli indirizzi del team del progetto. Per far entrare gli altri studenti collega un servizio SMTP gratuito (per esempio Brevo, Resend o Mailtrap) in **Authentication → Emails → SMTP Settings**. Poi alza il limite in **Authentication → Rate Limits**.

### Come sono fatti i dati

| Tabella | Cosa contiene |
|---|---|
| `punti` | aule, scale, ingressi…: edificio (id OSM), piano, tipo, nome, posizione `u`/`v` in metri lungo l'edificio |
| `conferme` | una conferma per studente per punto; a 3 conferme il punto è «verificato» |
| `edifici` | nome e numero di piani corretti dagli studenti |
| `storico` | ogni creazione, modifica ed eliminazione, per rimediare a errori o scherzi |

Regole: tutti possono leggere. Chi ha la mail universitaria può aggiungere, spostare, rinominare e confermare. Si possono eliminare solo i propri punti, e solo finché hanno meno di 3 conferme.

## 3. Pubblicalo gratis su GitHub Pages

1. Su GitHub crea un repository, per esempio `campus-unisa`.
2. Carica tutti i file del progetto, compreso `data/campus.json`.
   - Dal sito: **Add file → Upload files**.
   - Da terminale: `git init && git add . && git commit -m "Prima versione" && git branch -M main && git remote add origin https://github.com/TUONOME/campus-unisa.git && git push -u origin main`.
3. Vai su **Settings → Pages → Build and deployment**, scegli **Deploy from a branch**, poi `main` e `/ (root)`, e salva.
4. Dopo un minuto il sito è online su `https://TUONOME.github.io/campus-unisa/`. Ricordati di metterlo anche nella Site URL di Supabase.

### Tenere sveglio il database

Sul piano gratuito, Supabase mette in pausa un progetto se resta inattivo per una settimana. In `.github/workflows/` c'è un job che lo interroga due volte a settimana. Legge indirizzo e chiave pubblica da `js/config.js`, quindi non serve configurare nulla.

GitHub sospende i job programmati nei repository fermi da 60 giorni: basta un commit ogni tanto, oppure riattivarlo dalla scheda **Actions**.

## Sicurezza

- **Iscrizioni:** sono accettate solo le mail `@studenti.unisa.it` e `@unisa.it`. Il filtro sta sul server (hook `hook_solo_unisa`), quindi non si aggira chiamando Supabase direttamente.
- **Regole del database (RLS):** tutti leggono, solo gli studenti scrivono, e ognuno può eliminare soltanto i propri punti con meno di 3 conferme.
- **Autore protetto:** l'autore e la data di creazione di un punto non si possono modificare.
- **Limiti per persona:** al massimo 30 nuovi punti e 60 modifiche all'ora.
- **Storico:** ogni creazione, modifica ed eliminazione di punti ed edifici finisce in `storico`, che si può solo leggere.
- **Content Security Policy:** in `index.html` c'è una policy che permette alla pagina di caricare codice solo da sé stessa e da cdn.jsdelivr.net, e di collegarsi solo a OpenFreeMap, Supabase e Overpass. Se aggiungi un servizio esterno, ricordati di autorizzarlo lì.
- **Chiavi:** nel sito va solo la chiave *publishable*, mai quella *secret*.

## Come funziona

```
index.html, css/app.css
js/config.js   impostazioni (chiavi, area del campus)
js/osm.js      query a OpenStreetMap e conversione dei dati
js/data.js     carica data/campus.json (o scarica da OSM)
js/geo.js      metri ↔ coordinate, asse principale degli edifici
js/model.js    edifici, piani, tipi di punto
js/graph.js    grafo dei percorsi e algoritmo di Dijkstra, testo delle indicazioni
js/scene.js    livello Three.js sopra MapLibre: piani esplosi, aule, percorso
js/store.js    salvataggio su Supabase o nel browser
js/main.js     interfaccia
js/qr.js       QR code
sw.js          funzionamento offline (service worker)
vendor/        MapLibre, Three.js (solo le parti usate), supabase-js, qrcode-generator
fonts/         Inter e Space Grotesk (licenza OFL)
```

Tutte le librerie e i font sono serviti dal sito stesso: nessun CDN esterno e nessuna richiesta a Google Fonts.
**Quando modifichi i file del sito, aumenta `VERSIONE` in `sw.js`** (es. `campus3d-v4`): così i telefoni scaricano la nuova versione invece di tenere quella salvata.

- **Esterno:** i viali e i sentieri di OSM diventano un grafo. Le gradinate (`highway=steps`) si saltano se scegli «Evita le scale».
- **Interno:** ogni edificio ha un corridoio immaginario lungo il suo asse principale. Ogni punto segnato si aggancia al corridoio, e scale e ascensori collegano i piani.
- **Dati stimati:** finché nessuno li segna, le scale sono «presunte» (a un'estremità del corridoio) e l'ingresso è il punto del perimetro più vicino a un viale. Segnarli migliora subito i percorsi.
- **Link diretti:** `#p-<id>` apre un punto, mentre `#da-<id>` imposta la partenza da quel punto (è il link del QR «Sei qui»).
- **Link condivisibili:** ogni aula ha un link diretto (pulsante «Condividi»), da mandare ai compagni o da stampare come QR code accanto alla porta.

## Limiti noti e prossimi passi

- I piani interrati non sono ancora gestiti (il piano più basso è il piano terra).
- Il corridoio è un'approssimazione. Per edifici molto articolati si potranno disegnare i corridoi veri piano per piano.
- I nomi degli edifici dipendono da OpenStreetMap. Se mancano, puoi correggerli dall'app («Modifica edificio») oppure aggiungerli direttamente su [openstreetmap.org](https://www.openstreetmap.org): così migliorano per tutti.
- Idee: orari delle lezioni per aula, pagina di moderazione basata su `storico`, piani interrati.

## Licenze e crediti

- Dati della mappa © [contributori di OpenStreetMap](https://www.openstreetmap.org/copyright), licenza ODbL. L'attribuzione è già visibile nell'app.
- Tile di [OpenFreeMap](https://openfreemap.org).
- Librerie: MapLibre GL JS (BSD-3), Three.js (MIT), supabase-js (MIT), qrcode-generator (MIT). Font: Inter e Space Grotesk (SIL OFL 1.1).
- Il progetto non è affiliato all'Università degli Studi di Salerno: non usare logo e nome ufficiale senza autorizzazione.
