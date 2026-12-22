# Casa Dolonne – web app

Manutenzione, manuali e contatti dello chalet, condivisi con tutta la famiglia.
Si apre dal browser e si installa sulla Home di iPad e iPhone ("Aggiungi a Home"); non scade mai ed è gratuita.

- **Dati condivisi:** [Supabase](https://supabase.com) (piano gratuito: database, accesso via email, file).
- **Pubblicazione:** [GitHub Pages](https://pages.github.com) (gratuito).
- **Finché Supabase non è configurato** l'app funziona in *modalità prova*, con dati salvati solo nel browser.

---

## 1. Supabase (dati e accesso) – circa 10 minuti

1. Crea un account gratuito su **supabase.com** → **New project**.
   - Nome: `casa-dolonne` · Regione: *Central EU (Frankfurt)* · scegli una password del database e conservala.
2. Apri **SQL Editor → New query**, incolla tutto il file [`supabase/schema.sql`](../supabase/schema.sql) e premi **Run**. È la struttura completa del database, comprese le tabelle del fotovoltaico e la sua lettura automatica.
3. Sempre nel SQL Editor registra il primo familiare che potrà modificare (es. tuo padre), poi **Run**:
   ```sql
   insert into membri (email, nome, ruolo) values ('email.di.papa@esempio.it', 'Papà', 'editor');
   ```
   Se vuoi poter modificare anche tu, aggiungi una seconda riga con la tua email.
4. Supabase permette di modificare i modelli email solo con un server email proprio. Si usa Gmail, gratis:
   - Sul tuo account Google attiva la *Verifica in due passaggi*, poi apri **myaccount.google.com/apppasswords**, crea una password per l'app "Supabase" e copia le 16 lettere.
   - Su Supabase: **Authentication → Emails → SMTP Settings → Enable custom SMTP**:
     Sender email = il tuo indirizzo Gmail · Sender name = `Casa Dolonne` · Host = `smtp.gmail.com` · Port = `587` · Username = il tuo indirizzo Gmail · Password = le 16 lettere senza spazi → **Save**.

   Poi in **Authentication → Emails → Templates → Magic Link** sostituisci il testo con questo, così l'email contiene il codice a 6 cifre (sulle web app installate sulla Home i link di accesso non funzionano):
   ```html
   <h2>Casa Dolonne</h2>
   <p>Il tuo codice di accesso è:</p>
   <h1 style="letter-spacing:4px">{{ .Token }}</h1>
   <p>Scade tra un'ora.</p>
   ```
   Fai lo stesso nel modello **Confirm signup** (serve al primo accesso di ogni persona).
5. Copia l'indirizzo e la chiave del progetto e incollali in [`web/js/config.js`](js/config.js):
   - **Project URL**: pulsante verde **Connect** in alto (oppure **Settings → Data API**), del tipo `https://xxxxxxxx.supabase.co`.
   - **Publishable key**: **Settings → API Keys**, riga *default*, inizia con `sb_publishable_`. **Non** usare la *Secret key*.
   ```js
   export const CONFIG = {
       supabaseUrl: 'https://xxxxxxxx.supabase.co',
       supabaseChiave: 'sb_publishable_...'
   };
   ```
   La chiave *publishable* è pubblica per natura: i dati sono protetti dalle regole del database (solo i familiari registrati leggono, solo gli editor modificano).

## 2. GitHub (pubblicazione) – circa 10 minuti

1. Crea un account gratuito su **github.com** e un repository nuovo, per esempio `casa-dolonne` (può essere privato solo con piano a pagamento per Pages: lascialo **pubblico**; i dati restano privati in Supabase).
2. Collega e carica il progetto dal Terminale, nella cartella `App_Dolonne`:
   ```bash
   git remote add origin https://github.com/TUO-NOME/casa-dolonne.git
   git push -u origin main
   ```
3. Nel repository: **Settings → Pages → Source: GitHub Actions**.
4. La pubblicazione parte da sola a ogni modifica della cartella `web/`. Dopo un paio di minuti l'app è su
   `https://TUO-NOME.github.io/casa-dolonne/`.
5. Torna su Supabase → **Authentication → URL Configuration** e imposta **Site URL** con quell'indirizzo.

Il file `.github/workflows/risveglio.yml` fa una piccola richiesta due volte a settimana: Supabase gratuito sospende i progetti dopo 7 giorni senza attività.

## 3. Primo avvio (dal Mac, una volta sola)

La scheda tecnica della caldaia e i carichi pellet iniziali stanno nella cartella `web/seed/`, che **non** viene pubblicata su GitHub (vedi `.gitignore`). Si caricano in Supabase dal Mac, dove restano visibili solo ai familiari registrati.

1. Nel Terminale: `cd ~/Documents/App_Dolonne/web && python3 -m http.server 8765`
2. Apri **http://127.0.0.1:8765** in Safari sul Mac, inserisci l'email *editor* e il codice ricevuto.
3. **Impostazioni → Carica contenuti iniziali**: crea impianti, operazioni, la scheda tecnica della Caldaia (PDF) e i 16 carichi di pellet. Le altre guide si caricano come PDF dal menu **Guide**.
4. **Impostazioni → Famiglia → +**: aggiungi gli altri familiari con *Sola lettura* (o *Può modificare*).
5. Chiudi il Terminale (Ctrl+C). Da qui in poi tutti usano l'indirizzo pubblicato.

## 4. Sui dispositivi della famiglia

Apri `https://TUO-NOME.github.io/casa-dolonne/` in Safari → pulsante **Condividi** → **Aggiungi alla schermata Home**.
Al primo avvio ognuno inserisce la propria email e il codice ricevuto; poi resta collegato.

## 5. Notifiche push sull'iPhone (una volta sola)

Gli avvisi della casa (gelo, errori della caldaia, raccoglitore fermo, silo in riserva, scorte basse, scadenze) arrivano come notifiche, ognuno una volta sola. Si leggono solo i dati già salvati: nessun comando agli impianti.

1. **SQL Editor** di Supabase: esegui `supabase/aggiornamento-45-notifiche.sql`.
2. Nell'app (da editor): **Impostazioni → Notifiche → Prepara le notifiche**. Compaiono tre valori: copiali subito, la chiave privata non si rivede.
3. Supabase → **Edge Functions → Deploy a new function → Via Editor**, nome `notifiche`. Crea i file `index.ts`, `store.js`, `logic.js`, `format.js` e `icone.js` copiandoli da `supabase/functions/notifiche/`. Nelle impostazioni della funzione **disattiva "Enforce JWT verification"**: il controllo lo fa la funzione.
4. **Edge Functions → Secrets**: aggiungi `VAPID_PUBBLICA`, `VAPID_PRIVATA` e `NOTIFICHE_SEGRETO` con i valori del punto 2.
5. **Database → Extensions**: attiva `pg_cron` e `pg_net`. Poi nel SQL Editor esegui la parte finale di `aggiornamento-45-notifiche.sql` (togli i `--`, metti l'indirizzo del progetto e il segreto).
6. Su ogni iPhone: Safari → Condividi → **Aggiungi alla schermata Home**, apri l'app da lì → Impostazioni → **Attiva le notifiche** → **Invia una notifica di prova**.

Se il telefono dice **"Failed to send a request to the Edge Function"** (o "la funzione non risponde"): la funzione non è distribuita con il nome esatto `notifiche`, oppure è una versione vecchia (ricopia `index.ts`, che ora risponde anche alle richieste preliminari del browser). In **Edge Functions → notifiche → Logs** si vede l'errore preciso, per esempio i secrets mancanti.

Quando cambiano gli avvisi dell'app, lancia `supabase/functions/notifiche/prepara.command` e ricopia `logic.js` nella funzione.

### Widget sulla schermata Home (facoltativo)

Con l'app gratuita **Scriptable**: aggiungi il secret `WIDGET_GETTONE` alla funzione `notifiche` (una parola lunga a caso), poi segui le istruzioni in cima a `widget/casa-dolonne-scriptable.js`. Il widget mostra pellet, sole, esterno e gli avvisi principali; toccandolo si apre l'app.

## Modifiche all'app

1. Le modifiche si fanno nei file della cartella `web/` (anche chiedendole a Claude in Xcode).
2. **Prova sul Mac** prima di pubblicare: `cd ~/Documents/App_Dolonne/web && python3 -m http.server 8765` e apri http://127.0.0.1:8765.
3. **Se la modifica richiede nuovi campi nel database** c'è un file `supabase/aggiornamento-….sql`: va eseguito una volta nel SQL Editor di Supabase **prima** di pubblicare. Le stesse modifiche sono già anche in `schema.sql`, che resta sempre la struttura completa: una volta eseguito, l'aggiornamento si può eliminare.
4. **Pubblica** dal Terminale: `cd ~/Documents/App_Dolonne && git push`. Dopo un paio di minuti tutti i dispositivi ricevono la nuova versione alla prossima apertura dell'app (eventualmente chiudila e riaprila).

I dati (letture, acquisti, guide…) non passano da qui: sono in Supabase e si aggiornano subito per tutti.

## Backup

**Impostazioni → Backup → Crea il backup** scarica un file ZIP con tutti i dati (`dati.json` e un foglio CSV per tabella) e tutti i file caricati (PDF, foto, allegati). Conservalo sul Mac o in iCloud Drive; dopo 30 giorni dall'ultimo, la home lo ricorda a chi può modificare.

Se Supabase non funzionasse più: **Apri un backup** (in Impostazioni o nella schermata di accesso) mostra tutto in sola lettura, anche senza internet. Per ripartire su un progetto Supabase nuovo si esegue `supabase/schema.sql`; i dati del backup vanno poi ricaricati (l'app non ha ancora un pulsante per farlo: si fa a mano, per esempio chiedendolo a Claude).

## Limiti del piano gratuito

| Servizio | Limite | Per noi |
|---|---|---|
| Supabase database | 500 MB | Ampiamente sufficiente (testi e numeri) |
| Supabase file | 1 GB | Guide in PDF, foto e allegati: alcune decine di MB |
| Email di accesso (Gmail) | 500 al giorno | Si entra una volta per dispositivo |
| GitHub Pages | 1 GB, 100 GB di traffico al mese | Ampiamente sufficiente |

Le letture automatiche (caldaia ogni 10 minuti, silo, fotovoltaico, luci) sono la parte che cresce. Dall'aggiornamento 47 ogni notte alle 3:30 la pulizia le dirada da sola: caldaia una all'ora oltre i 60 giorni, silo una al giorno oltre i 400 giorni, eventi delle luci tolti oltre i 400 giorni. I dati inseriti a mano non vengono mai toccati. Lo spazio usato si vede in **Impostazioni → Stato del sistema**.

## Manutenzione nel tempo (senza assistente)

L'app è fatta per andare avanti da sola: niente da aggiornare, niente abbonamenti. Gli impianti sono letti e basta, nessun comando.

**Una volta al mese (2 minuti):** apri **Impostazioni → Stato del sistema**. Tutto verde: a posto. Una riga arancione o rossa dice cosa guardare:

| Riga | Se è arancione o rossa | Cosa fare |
|---|---|---|
| Database | oltre 300 MB (rosso oltre 400) | Controlla che la pulizia notturna giri: Supabase → **Integrations → Cron → Jobs**, `pulizia` deve risultare *succeeded*. Le tabelle più pesanti sono scritte sotto. Se serve, nel SQL Editor `select pulizia_storici();` |
| Foto e PDF | oltre 600 MB | Elimina allegati o foto doppi o molto grandi dalle guide e dai documenti |
| Backup automatico | ultimo più vecchio di 20 giorni | Supabase → Cron → Jobs, `backup` deve risultare *succeeded*. Intanto fai un backup a mano (sotto) |
| Caldaia | nessun dato da più di 2 ore | La scheda ESP32 allo chalet è spenta o senza Wi-Fi (o è saltata la corrente): staccala e riattaccala |
| Fotovoltaico | nessun dato da un giorno | Supabase → Cron → Jobs, `fotovoltaico`. Se il link kiosk di FusionSolar è cambiato o scaduto, crealo di nuovo e aggiornalo in Supabase → **Vault** (`fusionsolar_kiosk`) |
| Luci esterne | nessun dato da più di 2 ore | Come per la caldaia: scheda ESP32 o centralina allo chalet |

Con le notifiche attive arrivano anche da sole: spazio quasi pieno, backup fermo, raccoglitore fermo.

**Ogni 2–3 mesi:** **Impostazioni → Backup → Crea il backup** e metti il file ZIP in iCloud Drive. È l'unica copia fuori da Supabase.

**Se qualcosa smette di funzionare:**

- **L'app non carica i dati / "progetto in pausa":** Supabase sospende i progetti gratuiti dopo una settimana senza attività (non dovrebbe succedere: il raccoglitore scrive ogni 10 minuti e l'azione *Risveglio* bussa due volte a settimana). Entra in supabase.com → progetto → **Restore project**. I dati restano.
- **GitHub disattiva l'azione "Risveglio Supabase"** se il repository non riceve modifiche per 60 giorni (arriva un'email da GitHub). Su github.com → repository → **Actions → Risveglio Supabase → Enable workflow**.
- **Non arriva più l'email per entrare:** di solito è cambiata la password del Gmail o è stata revocata la *password per le app*. Creane una nuova (Account Google → Sicurezza → Password per le app) e incollala in Supabase → **Authentication → Emails → SMTP Settings**. Chi è già dentro su un dispositivo resta dentro.
- **Le notifiche non arrivano più:** Impostazioni → Notifiche → *Invia una notifica di prova*. Se dà errore, guarda Supabase → **Edge Functions → notifiche → Logs**. Se il telefono è stato cambiato, va riattivato su quel telefono.
- **Il meteo non compare:** viene da Open-Meteo (gratuito, senza chiave). Di solito torna da solo; il resto dell'app funziona comunque.
- **Supabase non c'è più del tutto:** Impostazioni → **Apri un backup** mostra tutto in sola lettura, anche offline. Per ripartire: nuovo progetto Supabase, `supabase/schema.sql` nel SQL Editor, poi i dati del backup vanno ricaricati.

**Se modifichi l'app** (a mano o con un assistente): dopo ogni modifica ai file di `web/` aumenta di uno i numeri di versione, altrimenti i telefoni continuano a usare la copia vecchia salvata:
`?v=` di `css/app.css` e di `js/main.js` in `index.html`, e `VERSIONE` in `sw.js`. Se cambi `logic.js`, `format.js` o `icone.js`, lancia `supabase/functions/notifiche/prepara.command` e ricopia quei file nella funzione `notifiche` su Supabase (Edge Functions → notifiche → Code → Deploy).

**Cosa non va mai su GitHub:** password, chiavi, i file `*-privato.sql`, la cartella `web/seed/` e la configurazione del raccoglitore (`~/.casa-dolonne`). Il repository è pubblico come il sito.

## Struttura

```
web/
├── index.html, manifest.webmanifest, sw.js   pagina, installazione sulla Home, funzionamento offline
├── css/app.css                                stile iOS, tema chiaro e scuro
├── js/
│   ├── config.js        indirizzo e chiave di Supabase
│   ├── backend.js       Supabase, modalità prova o backup aperto in sola lettura
│   ├── backup.js        backup ZIP di dati e file, apertura di un backup
│   ├── zip.js           creazione e lettura degli archivi ZIP
│   ├── store.js         dati condivisi, aggiornamento in tempo reale
│   ├── logic.js         scorte, allarmi, stato della casa, pellet, cenere, cambio acqua
│   ├── seed.js          contenuti iniziali
│   └── views/           schermate (casa e impianti, operazioni, magazzino, guide, contatti, impostazioni)
├── seed/                scheda tecnica della caldaia e carichi pellet iniziali (privati)
└── vendor/              Vue 3 e Supabase JS (copie locali)
```

Per provarla sul Mac: `python3 -m http.server 8765` nella cartella `web`, poi apri `http://127.0.0.1:8765`.
