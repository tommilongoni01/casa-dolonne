# Raccoglitore della caldaia su ESP32

Una scheda ESP32 (ESP32-DevKitC V4) lasciata allo chalet, sempre accesa con un caricatore USB, che ogni 10 minuti legge la caldaia **solo in lettura** e invia i valori a Supabase. Fa lo stesso lavoro del raccoglitore sul Mac (`../caldaia.py`).

La cartella `casa_dolonne_esp32/` contiene il programma. Il file `segreti.h` (chiavi e password) **non** è su GitHub: si crea copiando `segreti.h.esempio`.

## 1. Caricare il programma (una volta sola, da un Mac qualsiasi)

1. **Antenna:** avvita l'antenna al cavetto e aggancia il cavetto al connettore dorato del modulo, *prima* di alimentare la scheda.
2. Installa **Arduino IDE 2** da https://www.arduino.cc/en/software (gratuito).
3. In Arduino IDE: **Impostazioni** → in "URL aggiuntive per il Gestore schede" incolla
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json` → OK.
   Poi **Strumenti → Scheda → Gestore schede**, cerca **esp32** (di Espressif Systems) e premi **Installa**.
4. **File → Apri** → `casa_dolonne_esp32/casa_dolonne_esp32.ino` (nella stessa cartella devono esserci `segreti.h` e `certificati.h`).
5. Collega la scheda con un cavo USB-C **dati**. **Strumenti → Scheda → esp32 → ESP32 Dev Module**; **Strumenti → Porta** → quella che contiene `usbserial` o `wchusbserial`.
   Se non compare nessuna porta: serve il driver del chip USB della scheda (CP210x: https://www.silabs.com/developer-tools/usb-to-uart-bridge-vcp-drivers · CH340/CH9102: di solito già incluso in macOS).
6. Premi **Carica** (la freccia →). Se resta su "Connecting….", tieni premuto il tasto **BOOT** della scheda finché non parte.
7. Per controllare: **Strumenti → Monitor seriale** a 115200 baud: deve comparire "Rete di configurazione aperta: CasaDolonne-ESP32".

## 2. Allo chalet

1. Attacca la scheda a un caricatore USB in una presa vicino a un access point (il Wi-Fi a 2,4 GHz deve arrivare bene).
2. Dall'iPhone: **Impostazioni → Wi-Fi → CasaDolonne-ESP32** (password: quella in `segreti.h`, `PASSWORD_CONFIGURAZIONE`). Si apre da sola una pagina (se no, apri Safari su qualunque indirizzo).
3. Scegli la rete dello chalet, scrivi la password, **Salva e collega**. La scheda si riavvia, si collega e fa subito la prima lettura.
4. Nella web app, **Caldaia**: "Ultima lettura adesso" (fonte esp32).

## Se qualcosa non va

- Nella rete dello chalet, la scheda ha una pagina di stato su `http://casa-dolonne-esp32.local` (oppure all'indirizzo che compare nel router): mostra l'esito dell'ultima lettura, la rete e il segnale, e permette di cambiare rete Wi-Fi.
- Se la rete salvata non risponde (router spento, password cambiata), dopo 30 secondi la scheda riapre **CasaDolonne-ESP32** per 5 minuti, poi riprova.
- La scheda si riavvia da sola una volta al giorno.
- Nella web app compare "Caldaia: nessuna lettura da X ore" se la scheda smette di inviare per più di 2 ore.

## Sicurezza

- Verso la caldaia solo richieste `GET`; nessuna porta aperta sul router: è la scheda a contattare Supabase, con collegamento cifrato.
- La chiave del raccoglitore permette solo di inviare letture della caldaia. Per cambiarla: in Supabase `delete from vault.secrets where name = 'caldaia_chiave';`, riesegui l'aggiornamento 32 e aggiorna `segreti.h` (e `~/.casa-dolonne/caldaia.json` sul Mac).

## Luci CAME (sola lettura)

Ogni 2 minuti la scheda chiede al server CAME Domotic (`192.168.1.35`) **solo** l'elenco delle luci: accesso, `light_list_req`, uscita. Nessun comando di accensione o spegnimento è nel programma. La risposta va a Supabase (`luci_ricevi`, aggiornamento 36) quando cambia qualcosa e comunque ogni 30 minuti.

Utente e password **dell'impianto** CAME (quelli scritti nell'app CAME Domotic dentro l'impianto, non l'account CAME) si salvano nella scheda dalla pagina `http://casa-dolonne-esp32.local/luci` (utente `casa`, password: quella della rete CasaDolonne-ESP32). Non sono nel programma né su GitHub.

## Aggiornare il programma senza cavo

Dalla versione "2026-12-19 luci": nella rete dello chalet apri `http://casa-dolonne-esp32.local/aggiorna` (utente `casa`, password della rete CasaDolonne-ESP32), scegli il file `.bin` preparato sul Mac (`casa_dolonne_esp32.ino.bin`, non il `merged`) e premi **Carica e riavvia**. Il Wi-Fi e le credenziali CAME salvati restano.

Per passare a questa versione da quella precedente serve ancora il cavo, una volta: con esptool-js in Chrome si scrive **solo** `casa_dolonne_esp32.ino.bin` all'indirizzo **0x10000** (così il Wi-Fi salvato resta).
