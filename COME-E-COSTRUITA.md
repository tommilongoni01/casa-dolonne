# Come è costruita la web app (da riusare per un'altra app)

Questo file descrive **come** è stata sviluppata Casa Dolonne, così da poter costruire un'altra applicazione con lo stesso metodo, anche con un altro assistente AI.
La parte 1 è un prompt pronto da incollare; il resto è il riferimento tecnico che l'assistente può leggere.

Per installare e mantenere *questa* app vedi invece `web/LEGGIMI.md`.

---

## 1. Prompt da incollare all'inizio

Sostituisci le parti tra `[…]`, poi allega anche questo file.

```text
Voglio costruire una web app chiamata [NOME] per [CHI LA USA, es. la mia famiglia / il mio studio / 5 colleghi].
Serve a [SCOPO IN UNA RIGA]. Le sezioni principali sono: [ELENCO, es. Clienti, Appuntamenti, Magazzino, Documenti, Impostazioni].

Vincoli (non negoziabili):
- Costo zero e niente da mantenere: hosting statico su GitHub Pages, dati su Supabase (piano gratuito).
- Nessun passaggio di build: HTML + CSS + JavaScript (moduli ES) con Vue 3 caricato da file locale (vendor/), niente npm/Vite.
- Installabile sulla Home di iPhone/iPad (PWA con manifest e service worker), funziona anche offline in lettura.
- Accesso con email e codice a 6 cifre (OTP di Supabase), solo per le persone registrate in una tabella "membri"
  con ruolo "editor" (modifica) o "lettore" (sola lettura). Sicurezza con le regole RLS del database, non nel codice.
- Stile Apple moderno (come le app di sistema iOS): elenchi raggruppati, fogli dal basso, chiaro/scuro automatico.
- Tutto in italiano: interfaccia, nomi di variabili e funzioni, commenti, messaggi dei commit.
- Modalità prova: se config.js è vuoto l'app funziona con i dati nel browser (localStorage), per provarla subito.
- Backup: un pulsante che scarica uno ZIP con tutti i dati e i file, e la possibilità di riaprirlo in sola lettura.

Come lavorare con me:
- Fammi domande quando una scelta è mia (impaginazione, cosa mostrare), ma decidi tu i dettagli tecnici.
- Modifiche piccole e mirate: cambia solo quello che chiedo.
- Ogni modifica al database è un file SQL numerato (supabase/aggiornamento-NN-descrizione.sql) da eseguire a mano,
  ripetibile senza danni; tieni aggiornato anche supabase/schema.sql (struttura completa).
- Dopo ogni modifica ai file web aumenta i numeri di versione (vedi "Versioni" nel file allegato).
- Prova le modifiche (modalità prova con dati inventati) prima di dirmi che sono fatte; mai dati veri nei test.
- Niente segreti nel repository (è pubblico): chiavi private solo nel Vault di Supabase o sui dispositivi.
- Fai un commit per ogni modifica completata, con un messaggio che spiega cosa cambia per chi usa l'app.

Segui l'architettura e le convenzioni descritte nel file allegato "COME-E-COSTRUITA.md".
Inizia proponendomi la struttura delle tabelle e delle pagine, poi costruisci la base (accesso, navigazione, una sezione) e la proviamo.
```

---

## 2. Principi che hanno guidato tutto

1. **Gratis e senza manutenzione.** Nessun server proprio, nessun abbonamento, nessuna dipendenza da aggiornare. Le librerie (Vue, client Supabase, pdf.js) sono copiate in `web/vendor/`, così l'app non si rompe se cambia una CDN.
2. **Semplice da modificare.** Niente compilazione: si modifica un file, si ricarica la pagina. Qualunque assistente AI (o persona) può intervenire.
3. **I dati sono al sicuro anche se un servizio sparisce.** Backup ZIP completo (JSON + un CSV per tabella + tutti i file), più copie automatiche sul server ogni 15 giorni. Un backup si riapre nell'app in sola lettura, anche offline.
4. **Sicurezza nel database.** Il codice web è pubblico; chi può leggere o scrivere lo decidono le regole RLS di Postgres.
5. **Integrazioni in sola lettura.** Gli impianti esterni (caldaia, luci, fotovoltaico…) si leggono e basta: nessun comando. Ogni nuova integrazione parte con una prova separata e solo dopo diventa parte dell'app.
6. **Semplificare spesso.** Le funzioni poco usate si tolgono (es. codici QR, pagine doppie): meno codice, meno guasti.

---

## 3. Architettura

| Parte | Tecnologia | Perché |
|---|---|---|
| Interfaccia | Vue 3 (`vendor/vue.esm-browser.prod.js`) con template nelle stringhe dei componenti | Niente build; reattività semplice |
| Moduli | ES modules nativi + `importmap` in `index.html` (`"vue": "./vendor/…"`) | `import { ref } from 'vue'` funziona senza bundler |
| Dati, accesso, file | Supabase: Postgres + Auth (OTP via email) + Storage + Realtime | Piano gratuito sufficiente per una famiglia/piccolo gruppo |
| Lavori pianificati | `pg_cron` + `pg_net` in Supabase (letture da servizi esterni, pulizia notturna, backup) | Niente server da tenere acceso |
| Notifiche push | Edge Function Supabase (`supabase/functions/notifiche`) + Web Push (chiavi VAPID) | Funziona sulle PWA iOS installate |
| Pubblicazione | GitHub Pages con GitHub Actions (`.github/workflows/pubblica.yml`) a ogni push su `web/` | Gratis, automatico |
| Tenere sveglio Supabase | Action `risveglio.yml` due volte a settimana | I progetti gratuiti si sospendono dopo 7 giorni senza attività |
| Email di accesso | SMTP di Gmail con "password per le app" | Supabase gratuito permette di cambiare il modello email solo con SMTP proprio |

### Cartelle

```
web/
  index.html            importmap, tema prima del disegno, carica js/main.js?v=N
  manifest.webmanifest  nome, icone, display standalone
  sw.js                 service worker: rete prima, copia locale se offline; VERSIONE = nome della cache
  css/app.css           tutto lo stile (variabili colore, chiaro/scuro, componenti)
  vendor/               librerie copiate (vue, supabase, pdf.js)
  icone/                icone PWA 180/192/512
  js/
    config.js           indirizzo Supabase e chiave PUBBLICA (vuoto = modalità prova)
    backend.js          accesso ai dati: Supabase, prova (localStorage) o backup aperto — stessa interfaccia
    store.js            stato reattivo: db (una lista per tabella), utente, ruolo, salva/elimina
    nav.js              navigazione a schede con una "pila" di pagine per scheda, sincronizzata con l'indirizzo (#)
    main.js             app Vue, registro delle pagine, componenti globali
    components.js       componenti base riusabili (vedi §5)
    logic.js            calcoli puri (scadenze, scorte, avvisi…), senza interfaccia: riusati anche dalla Edge Function
    format.js           date, numeri, euro in italiano
    icone.js            icone SVG come stringhe (stile SF Symbols)
    backup.js, zip.js   creazione e apertura del backup ZIP
    views/              una pagina (o famiglia di pagine) per file
supabase/
  schema.sql            struttura COMPLETA del database (per ripartire da zero)
  aggiornamento-NN-….sql  modifiche successive, numerate, rieseguibili
  functions/notifiche/  Edge Function delle notifiche
raccoglitore/           programmi che leggono gli impianti e inviano a Supabase (Mac, ESP32)
```

---

## 4. Schemi ricorrenti nel codice

**Backend intercambiabile.** `backend.js` crea uno di tre oggetti con gli stessi metodi (`sessione`, `leggi`, `leggiDal`, `salva`, `salvaMolti`, `elimina`, `carica`, `ascolta`…):
- `supabase` quando `config.js` è compilato;
- `prova` quando è vuoto: tutto in `localStorage`, utile per sviluppare e per i test;
- `backup` quando si apre un file ZIP: sola lettura, offline.
Il resto dell'app non sa dove sono i dati.

**Store semplice.** All'avvio si caricano tutte le tabelle "piccole" in `db` (oggetto reattivo, una lista per tabella). Le tabelle che crescono (letture automatiche) stanno in `TABELLE_STORICO` e si leggono per periodo (`leggiDal`). Realtime di Supabase ricarica una tabella quando un altro utente la modifica. Supabase restituisce al massimo 1000 righe per richiesta: le letture lunghe vanno fatte a pagine.

**Navigazione.** Schede in basso (tab bar) su iPhone, barra laterale su iPad/Mac. Ogni scheda ha una pila di pagine `{ nome, id }`; l'indirizzo è `#scheda/pagina:id/pagina:id`, così il tasto indietro e i link funzionano. Le pagine sono registrate in `PAGINE` in `main.js`.

**Pagine come componenti.** Ogni pagina è un oggetto Vue con `props: { id }`, `template` (stringa), `computed` che leggono da `db`, `methods` che chiamano `salva()`. I calcoli non banali vanno in `logic.js` come funzioni pure.

**Fogli per modificare.** Inserimenti e modifiche avvengono in un `Foglio` (pannello dal basso) con i campi; il salvataggio invia solo colonne che esistono nel database.

**Avvisi centralizzati.** `logic.js` calcola un'unica lista di avvisi (scadenze, scorte basse, letture ferme…) usata dalla home, dai badge e dalla Edge Function delle notifiche: la stessa regola in un solo posto.

---

## 5. Stile Apple

- **Variabili CSS** in `:root` per colori e misure (`--accento`, `--sfondo`, `--cella`, `--testo`, `--secondario`, `--separatore`, `--rosso`, `--verde`, `--raggio`…), ridefinite per lo scuro con `@media (prefers-color-scheme: dark)` e con `[data-tema="scuro"]` (scelta manuale nelle Impostazioni, applicata in `index.html` prima del disegno).
- **Font di sistema** (`-apple-system`), dimensioni in `rem` per rispettare il testo grande.
- **Componenti base** (in `components.js`), da riusare sempre invece di HTML nuovo:
  `Pagina` (titolo grande, indietro), `Gruppo` + `Riga` (elenchi raggruppati come Impostazioni di iOS), `Foglio` (pannello modale), `CampoTesto`, `CampoNumero`, `CampoData`, `CampoScelta`, `Interruttore`, `Passo`, `Segnaposto` (scheletro durante il caricamento), `Vuoto` (stato vuoto con icona), `BadgeScadenza`, `Icona`/`IconaQuadrata`, grafici `GraficoBorsa` (linea con area, tocco per leggere), `Barre`, `BarreImpilate`.
- **Riquadri a widget** (come l'app Salute) per i numeri principali in cima alle pagine.
- **Segmenti** (controllo a pillole) per cambiare periodo o serie di un grafico.
- **Grafici onesti:** medie a intervalli regolari; la linea si interrompe dove mancano dati invece di unire punti lontani.

---

## 6. Database e sicurezza

- Tabella `membri (email, nome, ruolo)`; funzioni SQL `is_membro()` e `is_editor()` basate sull'email dell'utente collegato.
- Su ogni tabella: policy "lettura familiari" (`select using (is_membro())`) e "modifica editor" (`for all using (is_editor())`). Stesse regole per i file in Storage (un bucket privato `file`, link firmati a tempo).
- Accesso: email + **codice a 6 cifre** (il link magico non funziona nelle PWA installate su iOS). Modello email modificato per mostrare `{{ .Token }}`.
- Chiave nel codice: solo la **publishable/anon** (pubblica per natura). Le chiavi private stanno nel **Vault** di Supabase o nei secrets della Edge Function.
- Dati in arrivo da dispositivi esterni: una funzione SQL `…_ricevi(chiave, valori)` (security definer) che controlla una chiave dedicata salvata nel Vault, accetta solo campi noti con limiti di valore e limita la frequenza. Il dispositivo non ha mai accesso diretto alle tabelle.
- Migrazioni: `aggiornamento-NN-descrizione.sql`, con in testa cosa fa e come eseguirlo; scritte per essere rieseguibili (`if not exists`, controlli prima di spostare dati); per le operazioni rischiose si consiglia prima un backup dall'app.
- Crescita: una pulizia notturna (`pg_cron`) dirada le letture automatiche vecchie; i dati inseriti a mano non si toccano mai. Una pagina "Stato del sistema" mostra spazio usato, ultimo backup, ultimi dati ricevuti.

---

## 7. PWA, versioni e aggiornamenti

- `sw.js`: per le richieste GET dello stesso sito chiede **prima alla rete** (`cache: 'no-cache'`) e salva una copia; offline usa la copia.
- **Versioni:** a ogni modifica dei file web si aumentano di uno `?v=` di `css/app.css` e di `js/main.js` in `index.html` e la costante `VERSIONE` in `sw.js`. Senza questo i telefoni continuano a usare i file vecchi.
- Pubblicazione: `git push` → GitHub Actions copia `web/` su Pages → al successivo avvio tutti hanno la nuova versione.

---

## 8. Come si lavorava con l'assistente

- **Richieste brevi e concrete** dall'utente; l'assistente propone, fa domande a scelta multipla quando la decisione è dell'utente (es. "togliere Esterno o metterlo a tutta larghezza?"), poi implementa.
- **Una modifica = un commit**, con messaggio in italiano che descrive l'effetto per chi usa l'app.
- **Verifica prima di dire "fatto":**
  1. controllo sintassi di ogni file JS modificato;
  2. copia della cartella `web/` in una cartella temporanea con `config.js` vuoto (modalità prova) e dati **inventati** nel `localStorage`;
  3. server locale (`python3 -m http.server`) e Chrome headless per screenshot (larghezza minima 500 px) o per aprire tutte le pagine raccogliendo errori e avvisi di Vue;
  4. controllo che i campi salvati corrispondano alle colonne del database (ricostruite da `schema.sql` + aggiornamenti);
  5. pulizia delle cartelle temporanee.
- **Memoria delle decisioni:** le scelte importanti (cosa l'utente vuole e cosa no, vincoli di sicurezza) si annotano, così non si ridiscutono a ogni sessione.
- **Integrazioni nuove:** prima uno script di prova separato (`*.command` sul Mac) che legge e stampa; l'utente lo lancia e manda l'output; solo dopo si collega all'app.

### Errori già incontrati (da evitare subito)

| Problema | Regola |
|---|---|
| `\'` dentro i template Vue scritti come stringhe rompe il template | Usare l'apostrofo tipografico `'` o `’` |
| Salvataggio fallito: "colonna non trovata" dopo che una colonna è stata tolta | Quando si toglie una colonna, cercare nel codice ogni punto che la invia (anche dentro oggetti copiati con `...`) |
| I telefoni non vedono le modifiche | Aumentare le versioni (§7) |
| Elenchi lunghi troncati a 1000 righe | Leggere a pagine (`range`) |
| Import circolari tra moduli ES (A importa B e B importa A) | Spostare le parti comuni in un terzo file |
| Grafici con dati radi che "inventano" linee | Medie su intervalli ≥ della frequenza delle letture e linea interrotta oltre una pausa |
| Progetto Supabase sospeso | Action di risveglio + scrittura periodica |
| Email di accesso non arrivano | SMTP proprio (Gmail con password per le app) e codice OTP |
| Segreti finiti nel repository pubblico | `.gitignore` per `seed/` e file di configurazione privati; chiavi solo in Vault/dispositivi |

---

## 9. Lista di partenza per una nuova app

1. Copia la struttura di `web/` tenendo: `index.html`, `manifest.webmanifest`, `sw.js`, `vendor/`, `css/app.css`, `js/backend.js`, `store.js`, `nav.js`, `main.js`, `components.js`, `format.js`, `icone.js`, `backup.js`, `zip.js`, `views/accesso.js`, `views/impostazioni.js`. Togli le pagine specifiche della casa.
2. Cambia nome, colori (`--accento`), icone e testi.
3. Scrivi `supabase/schema.sql` con `membri`, `is_membro()`, `is_editor()`, le tue tabelle e le policy (ciclo su tutte le tabelle come in questo progetto), il bucket `file`.
4. Aggiorna `TABELLE` in `backend.js` con le nuove tabelle.
5. Crea una pagina alla volta in `views/`, registrala in `PAGINE` e nella navigazione.
6. Provala in modalità prova, poi crea il progetto Supabase, compila `config.js`, configura SMTP e modello email, pubblica su GitHub Pages, imposta Site URL in Supabase.
7. Aggiungi dopo, se servono: notifiche push, backup automatici, pagina "Stato del sistema", integrazioni.
