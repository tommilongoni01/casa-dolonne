// Casa Dolonne – raccoglitore della caldaia ETA e delle luci CAME su ESP32 (caldaia: come raccoglitore/caldaia.py).
//
// Ogni 10 minuti, se la caldaia risponde nella rete dello chalet:
//   1. chiede a Supabase l'elenco dei valori da leggere (caldaia_elenco);
//   2. li legge dalla caldaia SOLO con richieste GET (il servizio ETA permetterebbe anche di modificare: qui mai);
//   3. invia le risposte a Supabase (caldaia_ricevi), che le interpreta e le salva.
//
// Wi-Fi: al primo avvio (o se non riesce a collegarsi) crea la rete "CasaDolonne-ESP32": collegandosi dall'iPhone
// si apre una pagina dove scegliere la rete dello chalet e scriverne la password (resta salvata nella scheda).
// Nella rete di casa, all'indirizzo della scheda, una pagina mostra l'esito dell'ultima lettura.
//
// Ogni 2 minuti, se nella scheda sono stati salvati utente e password dell'impianto CAME (pagina /luci):
//   accesso → elenco delle luci (light_list_req) → uscita. SOLO questi tre comandi: nessuna accensione o spegnimento.
//   La risposta va a Supabase (luci_ricevi) quando cambia qualcosa, e comunque ogni 30 minuti.
//   Utente e password CAME restano nella memoria della scheda: non sono nel programma né su GitHub.
//
// Ogni 10 minuti, se nella scheda è stata salvata la password VNC del pannello della pompa di calore (pagina /pdc):
//   si collega allo schermo remoto del pannello (connessione condivisa), riceve l'immagine dello schermo e legge i
//   numeri della pagina PANORAMICA confrontandoli con i modelli delle cifre (pdc_lettura.h). Invia a Supabase (pdc_ricevi).
//   Sicurezza (scelte della famiglia, dicembre 2026): MAI tasti; l'unico tocco è il risveglio dal salvaschermo,
//   al massimo 2 per collegamento (nero → logo → pagina), ciascuno solo se l'immagine appena ricevuta mostra ancora
//   il salvaschermo, sempre nello stesso punto vuoto in basso a sinistra (6, 474). Nessun cambio di pagina.
//   Se dopo i tocchi c'è ancora il salvaschermo ci si scollega e si riprova, al massimo 3 collegamenti per lettura
//   (quindi al massimo 6 tocchi, tutti nello stesso angolo e solo sul salvaschermo: "tocca finché compare la pagina").
//   Se il pannello rifiuta la password la scheda non riprova finché non se ne salva una nuova.
//
// Ogni 20 secondi chiede a Supabase se dall'app qualcuno ha premuto "Aggiorna" (letture_richiesta): in quel caso
// rilegge subito caldaia, luci e pompa di calore. La scheda non è raggiungibile da fuori: è sempre lei a chiedere.
//
// Aggiornamento senza cavo: nella rete di casa, pagina /aggiorna (protetta dalla password della configurazione).
//
// Serve solo il pacchetto "esp32" di Espressif (nessuna libreria in più). I dati privati sono in segreti.h.
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <ESPmDNS.h>
#include <Update.h>
#include "segreti.h"       // SUPABASE_URL, CHIAVE_PUBBLICA, CHIAVE_CALDAIA, IP_CALDAIA, PASSWORD_CONFIGURAZIONE
#include "certificati.h"   // CERTIFICATI_RADICE
#include "des_vnc.h"       // risposta alla password VNC
#include "pdc_lettura.h"   // lettura dei numeri della PANORAMICA (con i modelli di pdc_modelli.h)

const unsigned long INTERVALLO_MS = 10UL * 60 * 1000;          // una lettura ogni 10 minuti
const unsigned long RIAVVIO_MS = 24UL * 60 * 60 * 1000;        // un riavvio al giorno, per stare sempre "freschi"
const unsigned long CONFIGURAZIONE_MS = 5UL * 60 * 1000;       // rete di configurazione aperta 5 minuti, poi riprova
const char* RETE_CONFIGURAZIONE = "CasaDolonne-ESP32";
#ifndef IP_CAME
#define IP_CAME "192.168.1.35"                                  // server CAME Domotic nella rete dello chalet
#endif
const unsigned long INTERVALLO_LUCI_MS = 2UL * 60 * 1000;      // stato delle luci ogni 2 minuti
const unsigned long INVIO_LUCI_MS = 30UL * 60 * 1000;          // invio a Supabase anche senza cambi, ogni 30 minuti
#ifndef IP_PDC
#define IP_PDC "192.168.1.12"                                   // pannello della pompa di calore (Weintek)
#endif
const unsigned long INTERVALLO_PDC_MS = 10UL * 60 * 1000;      // pompa di calore: una lettura ogni 10 minuti
const int COLLEGAMENTI_PDC = 3;                                 // tentativi per lettura se resta il salvaschermo
const unsigned long INTERVALLO_RICHIESTE_MS = 20UL * 1000;     // "Aggiorna" dall'app: controllo ogni 20 secondi
const unsigned long PRIMA_PDC_MS = 3UL * 60 * 1000;            // la prima 3 minuti dopo l'accensione
const char* VERSIONE = "2026-12-27 caldaia memoria";

Preferences preferenze;
WebServer server(80);
DNSServer dns;
bool inConfigurazione = false;
unsigned long inizioConfigurazione = 0;
unsigned long ultimoGiro = 0;
bool primoGiro = true;
String ultimoEsito = "Nessuna lettura ancora";
String ultimoMomento = "";
unsigned long ultimoGiroLuci = 0;
bool primoGiroLuci = true;
unsigned long ultimoInvioLuci = 0;
String ultimaRispostaLuci = "";
String esitoLuci = "Utente e password CAME non ancora salvati";
unsigned long ultimoGiroPdc = 0;
bool giroPdcSubito = false;
String esitoPdc = "Password VNC del pannello non ancora salvata";
unsigned long ultimoControlloRichieste = 0;
bool richiesteLette = false;  // la prima risposta dopo l'accensione serve solo a sapere da dove si parte
String ultimaRichiesta = "";
String esitoRichieste = "Nessuna richiesta dall'app";
String valoriPdc = "";        // ultimi valori letti, per la pagina /pdc
pdc::Schermo schermoPdc;

// ---------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------
void registra(const String& testo) {
  ultimoEsito = testo;
  ultimoMomento = String(millis() / 60000) + " min dall'accensione";
  Serial.println(testo);
}

/// Testo dentro una stringa JSON: virgolette, barre e a capo protetti.
String testoJson(const String& s) {
  String r;
  r.reserve(s.length() + s.length() / 8 + 8);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"') r += "\\\"";
    else if (c == '\\') r += "\\\\";
    else if (c == '\n') r += "\\n";
    else if (c == '\r') r += "\\r";
    else if (c == '\t') r += "\\t";
    else if ((unsigned char)c < 0x20) r += ' ';
    else r += c;
  }
  return r;
}

/// Valore di testo della prossima chiave "nome" nel JSON, a partire da da; aggiorna da. Vuoto se non c'è.
String valoreJson(const String& json, const char* nome, int& da) {
  String cerca = String("\"") + nome + "\"";
  int p = json.indexOf(cerca, da);
  if (p < 0) return "";
  p = json.indexOf(':', p + cerca.length());
  if (p < 0) return "";
  int inizio = json.indexOf('"', p + 1);
  if (inizio < 0) return "";
  int fine = json.indexOf('"', inizio + 1);
  if (fine < 0) return "";
  da = fine + 1;
  return json.substring(inizio + 1, fine);
}

// ---------------------------------------------------------------------
// Caldaia: SOLO GET
// ---------------------------------------------------------------------
String leggiCaldaia(const String& percorso, int attesaMs, int& codice) {
  WiFiClient client;
  HTTPClient http;
  http.setConnectTimeout(attesaMs);
  http.setTimeout(attesaMs);
  if (!http.begin(client, String("http://") + IP_CALDAIA + ":8080" + percorso)) { codice = -1; return ""; }
  codice = http.GET();
  String risposta = codice == 200 ? http.getString() : "";
  http.end();
  return risposta;
}

// ---------------------------------------------------------------------
// Supabase: collegamento cifrato con i certificati radice
// ---------------------------------------------------------------------
String chiamaSupabase(const char* funzione, const String& corpo, int& codice) {
  WiFiClientSecure client;
  client.setCACert(CERTIFICATI_RADICE);
  HTTPClient http;
  http.setConnectTimeout(15000);
  http.setTimeout(30000);
  if (!http.begin(client, String(SUPABASE_URL) + "/rest/v1/rpc/" + funzione)) { codice = -1; return ""; }
  http.addHeader("apikey", CHIAVE_PUBBLICA);
  http.addHeader("Authorization", String("Bearer ") + CHIAVE_PUBBLICA);
  http.addHeader("Content-Type", "application/json");
  codice = http.POST(corpo);
  String risposta = http.getString();
  http.end();
  return risposta;
}

// ---------------------------------------------------------------------
// Luci CAME: solo accesso, elenco delle luci e uscita
// ---------------------------------------------------------------------
/// Testo dentro un attributo HTML tra apici.
String attributo(String s) {
  s.replace("&", "&amp;"); s.replace("'", "&#39;"); s.replace("<", "&lt;");
  return s;
}

String codificaUrl(const String& s) {
  const char* cifre = "0123456789ABCDEF";
  String r;
  r.reserve(s.length() * 3);
  for (size_t i = 0; i < s.length(); i++) {
    unsigned char c = s[i];
    if (isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') r += (char)c;
    else { r += '%'; r += cifre[c >> 4]; r += cifre[c & 15]; }
  }
  return r;
}

/// Valore della chiave "nome" nel JSON, tra virgolette o no (es. "sl_client_id": "ab12" oppure 1234).
String valoreSemplice(const String& json, const char* nome) {
  String cerca = String("\"") + nome + "\"";
  int p = json.indexOf(cerca);
  if (p < 0) return "";
  p = json.indexOf(':', p + cerca.length());
  if (p < 0) return "";
  p++;
  while (p < (int)json.length() && (json[p] == ' ' || json[p] == '\t' || json[p] == '\n' || json[p] == '\r')) p++;
  if (p < (int)json.length() && json[p] == '"') {
    int fine = json.indexOf('"', p + 1);
    return fine < 0 ? "" : json.substring(p + 1, fine);
  }
  int fine = p;
  while (fine < (int)json.length() && json[fine] != ',' && json[fine] != '}' && json[fine] != ' ' && json[fine] != '\n' && json[fine] != '\r' && json[fine] != '\t') fine++;
  return json.substring(p, fine);
}

String chiamaCame(const String& comando, int& codice) {
  WiFiClient client;
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(15000);
  if (!http.begin(client, String("http://") + IP_CAME + "/domo/")) { codice = -1; return ""; }
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");
  codice = http.POST("command=" + codificaUrl(comando));
  String risposta = codice == 200 ? http.getString() : "";
  http.end();
  return risposta;
}

void giroLuci() {
  String utente = preferenze.getString("came_utente", "");
  if (utente.length() == 0) { esitoLuci = "Utente e password CAME non ancora salvati (pagina Luci)"; return; }
  int codice = 0;
  String accesso = chiamaCame(String("{\"sl_cmd\":\"sl_registration_req\",\"sl_login\":\"") + testoJson(utente) +
                              "\",\"sl_pwd\":\"" + testoJson(preferenze.getString("came_password", "")) + "\"}", codice);
  String cliente = valoreSemplice(accesso, "sl_client_id");
  if (codice != 200 || cliente.length() == 0) {
    esitoLuci = codice == 200 ? "Accesso CAME rifiutato: controlla utente e password (pagina Luci)" : "Server CAME non raggiungibile (codice " + String(codice) + ")";
    return;
  }
  String luci = chiamaCame(String("{\"sl_appl_msg\":{\"client\":\"") + cliente + "\",\"cmd_name\":\"light_list_req\",\"cseq\":1,"
                           "\"topologic_scope\":\"plant\",\"value\":0},\"sl_appl_msg_type\":\"domo\",\"sl_client_id\":\"" + cliente +
                           "\",\"sl_cmd\":\"sl_data_req\"}", codice);
  int codiceLista = codice;
  chiamaCame(String("{\"sl_cmd\":\"sl_logout_req\",\"sl_client_id\":\"") + cliente + "\"}", codice);
  if (codiceLista != 200 || luci.indexOf("light_list_resp") < 0) { esitoLuci = "Elenco delle luci non ricevuto (codice " + String(codiceLista) + ")"; return; }

  // A Supabase solo se è cambiato qualcosa, oppure ogni 30 minuti (così l'app sa che la lettura è viva).
  if (luci == ultimaRispostaLuci && ultimoInvioLuci && millis() - ultimoInvioLuci < INVIO_LUCI_MS) { esitoLuci = "Luci lette, nessun cambio"; return; }
  String esito = chiamaSupabase("luci_ricevi", String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\",\"fonte\":\"esp32\",\"risposta\":" + luci + "}", codice);
  if (codice == 200) {
    ultimaRispostaLuci = luci;
    ultimoInvioLuci = millis();
    esitoLuci = "Luci inviate: " + esito;
  } else {
    esitoLuci = "Supabase (luci): " + String(codice) + " " + esito.substring(0, 120);
  }
}

// ---------------------------------------------------------------------
// Pompa di calore: schermo remoto (VNC, protocollo RFB 3.8) in sola lettura
// ---------------------------------------------------------------------
WiFiClient vnc;

bool vncLeggi(uint8_t* dati, size_t n) { return vnc.readBytes(dati, n) == n; }
bool vncManda(const uint8_t* dati, size_t n) { return vnc.write(dati, n) == n; }
uint16_t be16(const uint8_t* b) { return (uint16_t)(b[0] << 8 | b[1]); }
uint32_t be32(const uint8_t* b) { return (uint32_t)b[0] << 24 | (uint32_t)b[1] << 16 | (uint32_t)b[2] << 8 | b[3]; }
bool vncSalta(uint32_t n) { uint8_t b[64]; while (n) { size_t k = n > sizeof b ? sizeof b : n; if (!vncLeggi(b, k)) return false; n -= k; } return true; }

/// Chiede l'immagine di tutto lo schermo e la passa, pixel per pixel, a schermoPdc (niente copia in memoria).
bool vncFoto() {
  uint8_t richiesta[10] = {3, 0, 0, 0, 0, 0, pdc::LARGHEZZA >> 8, pdc::LARGHEZZA & 0xFF, pdc::ALTEZZA >> 8, pdc::ALTEZZA & 0xFF};
  if (!vncManda(richiesta, sizeof richiesta)) return false;
  schermoPdc.azzera();
  static uint8_t riga[pdc::LARGHEZZA * 4];
  while (true) {
    uint8_t tipo;
    if (!vncLeggi(&tipo, 1)) return false;
    if (tipo == 2) continue;                                       // Bell
    if (tipo == 3) { uint8_t t[7]; if (!vncLeggi(t, 7) || !vncSalta(be32(t + 3))) return false; continue; }   // testo copiato
    if (tipo == 1) { uint8_t t[5]; if (!vncLeggi(t, 5) || !vncSalta(6UL * be16(t + 3))) return false; continue; }  // colori
    if (tipo != 0) return false;                                   // messaggio sconosciuto
    uint8_t t[3];
    if (!vncLeggi(t, 3)) return false;
    for (uint16_t n = be16(t + 1); n > 0; n--) {
      uint8_t r[12];
      if (!vncLeggi(r, 12) || be32(r + 8) != 0) return false;      // solo immagini "Raw"
      uint16_t x = be16(r), y = be16(r + 2), w = be16(r + 4), h = be16(r + 6);
      if (w > pdc::LARGHEZZA) return false;
      for (uint16_t j = 0; j < h; j++) {
        if (!vncLeggi(riga, w * 4UL)) return false;
        for (uint16_t i = 0; i < w; i++)
          if (x + i < pdc::LARGHEZZA && y + j < pdc::ALTEZZA)
            schermoPdc.pixel(x + i, y + j, riga[i * 4 + 2], riga[i * 4 + 1], riga[i * 4]);   // blu, verde, rosso, vuoto
        if ((j & 15) == 0) yield();
      }
    }
    return true;
  }
}

/// Un tocco di risveglio nell'angolo in basso a sinistra: dito appoggiato 0,2 s, poi sollevato.
bool vncTocco() {
  const uint16_t x = 6, y = pdc::ALTEZZA - 6;
  uint8_t giu[6] = {5, 1, x >> 8, x & 0xFF, y >> 8, y & 0xFF}, su[6] = {5, 0, x >> 8, x & 0xFF, y >> 8, y & 0xFF};
  if (!vncManda(giu, 6)) return false;
  delay(200);
  return vncManda(su, 6);
}

/// Collegamento, password, eventuale risveglio, foto dello schermo. Lascia il risultato in schermoPdc.
/// Restituisce "" se è andato tutto bene, altrimenti il motivo.
String vncCollegaEFoto(const String& password) {
  vnc.setTimeout(10000);
  if (!vnc.connect(IP_PDC, 5900, 5000)) return "Pannello della pompa di calore non raggiungibile";
  uint8_t b[24];
  if (!vncLeggi(b, 12) || memcmp(b, "RFB 003.", 8) != 0) return "Il pannello non risponde come uno schermo remoto";
  if (!vncManda((const uint8_t*)"RFB 003.008\n", 12)) return "Invio non riuscito";
  uint8_t n;
  if (!vncLeggi(&n, 1) || n == 0 || n > 16 || !vncLeggi(b, n)) return "Il pannello ha rifiutato il collegamento";
  if (!memchr(b, 2, n)) return "Il pannello non chiede la password VNC classica";
  uint8_t tipo = 2, sfida[16], risposta[16];
  if (!vncManda(&tipo, 1) || !vncLeggi(sfida, 16)) return "Collegamento interrotto";
  des_vnc::rispostaVnc(password.c_str(), sfida, risposta);
  if (!vncManda(risposta, 16) || !vncLeggi(b, 4)) return "Collegamento interrotto";
  if (be32(b) != 0) { preferenze.putBool("pdc_ko", true); return "Password VNC non accettata: salvane una nuova (la scheda non riprova da sola)"; }
  uint8_t condivisa = 1;                                           // non butta fuori chi sta già guardando
  if (!vncManda(&condivisa, 1) || !vncLeggi(b, 24)) return "Collegamento interrotto";
  if (be16(b) != pdc::LARGHEZZA || be16(b + 2) != pdc::ALTEZZA) return "Schermo del pannello di misura inattesa";
  if (!vncSalta(be32(b + 20))) return "Collegamento interrotto";
  const uint8_t formato[20] = {0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0};   // 32 bit: blu, verde, rosso
  const uint8_t codifiche[8] = {2, 0, 0, 1, 0, 0, 0, 0};                                              // solo "Raw"
  if (!vncManda(formato, 20) || !vncManda(codifiche, 8)) return "Invio non riuscito";
  if (!vncFoto()) return "Immagine dello schermo non ricevuta";

  // Risveglio: al massimo 2 tocchi, ciascuno solo se l'immagine appena ricevuta è ancora il salvaschermo.
  if (schermoPdc.salvaschermo()) {
    if (!vncFoto()) return "Immagine dello schermo non ricevuta";   // ricontrollo prima di toccare
    for (int tocco = 1; tocco <= 2 && schermoPdc.salvaschermo(); tocco++) {
      uint32_t prima = schermoPdc.pixelAccesi();
      if (!vncTocco()) return "Invio non riuscito";
      // Si aspetta che lo schermo cambi davvero (nero → logo può richiedere qualche secondo) prima di decidere
      // se serve il secondo tocco: un tocco durante il cambio il pannello lo ignora.
      for (int attesa = 0; attesa < 7; attesa++) {
        delay(1500);
        if (!vncFoto()) return "Immagine dello schermo non ricevuta";
        uint32_t ora = schermoPdc.pixelAccesi();
        if (!schermoPdc.salvaschermo() || (ora > prima ? ora - prima : prima - ora) > 2000) break;
      }
      delay(500);
      if (!vncFoto()) return "Immagine dello schermo non ricevuta";
    }
    for (int attesa = 0; attesa < 2 && schermoPdc.salvaschermo(); attesa++) {   // senza altri tocchi
      delay(3000);
      if (!vncFoto()) return "Immagine dello schermo non ricevuta";
    }
  }
  return "";
}

/// Una lettura della pompa di calore: schermo → numeri → Supabase.
void giroPdc() {
  String password = preferenze.getString("pdc_password", "");
  if (password.length() == 0) { esitoPdc = "Password VNC del pannello non ancora salvata (pagina Pompa di calore)"; return; }
  if (preferenze.getBool("pdc_ko", false)) { esitoPdc = "Password VNC non accettata dal pannello: salvane una nuova"; return; }
  // Se dopo i tocchi resta il salvaschermo ci si scollega e si riprova con un nuovo collegamento (il pannello a volte
  // si sveglia in ritardo, oppure mostra la pagina solo a un collegamento nuovo): al massimo COLLEGAMENTI_PDC volte.
  String errore;
  for (int tentativo = 1; tentativo <= COLLEGAMENTI_PDC; tentativo++) {
    errore = vncCollegaEFoto(password);
    vnc.stop();                                                    // scollegati prima di parlare con Supabase
    if (errore.length() || !schermoPdc.salvaschermo() || preferenze.getBool("pdc_ko", false)) break;
    if (tentativo < COLLEGAMENTI_PDC) delay(4000);
  }
  if (errore.length()) { esitoPdc = errore; return; }
  if (schermoPdc.salvaschermo()) { esitoPdc = "Sul pannello c'è ancora il salvaschermo: nessun valore letto"; return; }
  if (!schermoPdc.panoramica()) { esitoPdc = "Sul pannello non è aperta la pagina PANORAMICA: nessun valore letto"; return; }

  String valori, elenco, mancanti;
  int letti = 0;
  for (int c = 0; c < N_CAMPI_PDC; c++) {
    char testo[16];
    if (schermoPdc.leggiCampo(c, testo, sizeof testo)) {
      if (letti++) valori += ',';
      valori += String("\"") + CAMPI_PDC[c].chiave + "\":" + testo;
      elenco += String(CAMPI_PDC[c].chiave) + " " + testo + "<br>";
    } else {
      mancanti += String(mancanti.length() ? ", " : "") + CAMPI_PDC[c].chiave;
    }
  }
  valoriPdc = elenco + (mancanti.length() ? "<small>Non letti: " + mancanti + "</small>" : "");
  if (letti < 10) { esitoPdc = "Letti solo " + String(letti) + " valori: non inviati"; return; }
  int codice = 0;
  String esito = chiamaSupabase("pdc_ricevi", String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\",\"fonte\":\"esp32\",\"valori\":{" + valori + "}}", codice);
  esitoPdc = codice == 200 ? "Letti " + String(letti) + " valori, inviati: " + esito
                           : "Supabase (pompa di calore): " + String(codice) + " " + esito.substring(0, 120);
}

// ---------------------------------------------------------------------
// Tasto "Aggiorna" dell'app: la scheda chiede a Supabase se c'è una richiesta nuova
// ---------------------------------------------------------------------
void controllaRichieste() {
  int codice = 0;
  String r = chiamaSupabase("letture_richiesta", String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\"}", codice);
  r.trim();
  if (codice != 200) { esitoRichieste = "Supabase (richieste): " + String(codice); return; }
  if (!richiesteLette) { richiesteLette = true; ultimaRichiesta = r; esitoRichieste = "In ascolto del tasto Aggiorna"; return; }
  if (r == ultimaRichiesta || r == "null" || r.length() == 0) return;
  ultimaRichiesta = r;
  esitoRichieste = "Aggiorna premuto nell'app: lettura di tutti gli impianti (" + String(millis() / 60000) + " min dall'accensione)";
  primoGiro = true;                                                // caldaia
  primoGiroLuci = true;                                            // luci, inviate anche se uguali
  ultimaRispostaLuci = "";
  if (ultimoGiroPdc == 0 || millis() - ultimoGiroPdc >= 60000UL) giroPdcSubito = true;   // pannello: non più di una volta al minuto
}

// ---------------------------------------------------------------------
// Un giro di lettura
// ---------------------------------------------------------------------
void giroDiLettura() {
  int codice = 0;
  // Siamo collegati alla rete dello chalet? Se la caldaia non risponde, si riprova al prossimo giro.
  leggiCaldaia("/user/api", 3000, codice);
  if (codice != 200) { registra("Caldaia non raggiungibile (codice " + String(codice) + ")"); return; }

  String elenco = chiamaSupabase("caldaia_elenco", String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\"}", codice);
  if (codice != 200) { registra("Supabase (elenco): " + String(codice) + " " + elenco.substring(0, 120)); return; }

  // Memoria: la connessione sicura con Supabase ha bisogno di molto spazio libero (circa 40 KB). Per questo il
  // testo da inviare si tiene piccolo (di ogni risposta della caldaia solo il pezzo <value …>…</value>, l'unico che
  // Supabase legge) e senza riservare in anticipo un blocco grande, che con il tempo la memoria non ha più.
  String corpo = String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\",\"fonte\":\"esp32\",\"letture\":[";
  int da = 0, letti = 0, mancati = 0;
  while (true) {
    String k = valoreJson(elenco, "k", da);
    if (k.length() == 0) break;
    String uri = valoreJson(elenco, "uri", da);
    String xml = leggiCaldaia("/user/var" + uri, 8000, codice);
    int inizio = xml.indexOf("<value"), fine = xml.indexOf("</value>");
    if (inizio >= 0 && fine > inizio) xml = xml.substring(inizio, fine + 8);
    if (codice == 200) {
      if (letti > 0) corpo += ',';
      corpo += "{\"k\":\"" + k + "\",\"x\":\"" + testoJson(xml) + "\"}";
      letti++;
    } else {
      mancati++;
    }
    delay(50);   // con calma: il pannello serve anche ad altro
  }
  String errori = leggiCaldaia("/user/errors", 8000, codice);
  corpo += "],\"errori\":";
  if (codice == 200) corpo += String("\"") + testoJson(errori) + "\"";
  else corpo += "null";
  corpo += '}';
  elenco = String();                                               // libera memoria prima di collegarsi
  errori = String();

  String esito = chiamaSupabase("caldaia_ricevi", corpo, codice);
  if (codice < 0) { delay(3000); esito = chiamaSupabase("caldaia_ricevi", corpo, codice); }   // un secondo tentativo
  // Se l'invio non riesce nemmeno al giro successivo, la scheda si riavvia da sola: la memoria torna in ordine e
  // la caldaia si rilegge subito (un riavvio dura pochi secondi e non tocca nulla degli impianti).
  static int invioFallito = 0;
  if (codice < 0 && ++invioFallito >= 2) { delay(500); ESP.restart(); }
  if (codice >= 0) invioFallito = 0;
  if (codice == 200) registra("Inviati " + String(letti) + " valori (" + String(mancati) + " non riusciti): " + esito);
  else registra("Supabase (invio): " + String(codice) + " " + esito.substring(0, 160) + " · testo " + String(corpo.length() / 1024) +
                " KB, memoria libera " + String(ESP.getFreeHeap() / 1024) + " KB (blocco più grande " + String(ESP.getMaxAllocHeap() / 1024) + " KB)");
}

// ---------------------------------------------------------------------
// Pagine: configurazione del Wi-Fi e stato
// ---------------------------------------------------------------------
const char* STILE = "<meta name='viewport' content='width=device-width,initial-scale=1'><style>"
  "body{font-family:-apple-system,system-ui,sans-serif;background:#f2f2f7;margin:0;padding:24px;color:#000}"
  "h1{font-size:24px}.c{background:#fff;border-radius:14px;padding:16px;margin:12px 0}"
  "input,select,button{font-size:17px;width:100%;padding:12px;margin:6px 0;border-radius:10px;border:1px solid #ccc;box-sizing:border-box}"
  "button{background:#1D7288;color:#fff;border:0;font-weight:600}small{color:#666}</style>";

String paginaConfigurazione() {
  String reti;
  int n = WiFi.scanNetworks();
  for (int i = 0; i < n; i++) {
    String nome = WiFi.SSID(i);
    if (nome.length() == 0 || reti.indexOf(">" + nome + "<") >= 0) continue;
    reti += "<option>" + nome + "</option>";
  }
  return String("<!doctype html><html><head><meta charset='utf-8'><title>Casa Dolonne</title>") + STILE + "</head><body>"
    "<h1>Casa Dolonne · Wi-Fi</h1><div class='c'><form method='post' action='/salva'>"
    "<label>Rete dello chalet</label><select name='nome'>" + reti + "</select>"
    "<label>Password</label><input name='password' type='password' autocomplete='off'>"
    "<button>Salva e collega</button></form></div>"
    "<p><small>Serve la rete a 2,4 GHz. Dopo il salvataggio la scheda si riavvia e si collega da sola.</small></p></body></html>";
}

String paginaStato() {
  return String("<!doctype html><html><head><meta charset='utf-8'><title>Casa Dolonne</title><meta http-equiv='refresh' content='60'>") + STILE +
    "</head><body><h1>Raccoglitore Casa Dolonne</h1><div class='c'><small>Caldaia</small><br><b>" + ultimoEsito + "</b><br><small>" + ultimoMomento + "</small></div>"
    "<div class='c'><small>Luci CAME</small><br><b>" + esitoLuci + "</b><br><a href='/luci'>Utente e password CAME</a></div>"
    "<div class='c'><small>Pompa di calore</small><br><b>" + esitoPdc + "</b><br><a href='/pdc'>Password del pannello e prova</a></div>"
    "<div class='c'><small>Tasto Aggiorna dell'app</small><br><b>" + esitoRichieste + "</b></div>"
    "<div class='c'><small>Programma " + VERSIONE + "</small><br><a href='/aggiorna'>Aggiorna il programma</a></div>"
    "<div class='c'><small>Memoria libera " + String(ESP.getFreeHeap() / 1024) + " KB · blocco più grande " + String(ESP.getMaxAllocHeap() / 1024) + " KB</small></div>"
    "<div class='c'><small>Rete: " + WiFi.SSID() + " · segnale " + String(WiFi.RSSI()) + " dBm · indirizzo " + WiFi.localIP().toString() + "</small></div>"
    "<form method='post' action='/cambia-wifi' onsubmit=\"return confirm('Cancellare il Wi-Fi salvato? La scheda riaprirà la rete CasaDolonne-ESP32.')\">"
    "<button style='background:#8e8e93'>Cambia rete Wi-Fi</button></form></body></html>";
}

void avviaConfigurazione() {
  inConfigurazione = true;
  inizioConfigurazione = millis();
  WiFi.disconnect(true);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(RETE_CONFIGURAZIONE, PASSWORD_CONFIGURAZIONE);
  dns.start(53, "*", WiFi.softAPIP());   // ogni indirizzo porta alla pagina di configurazione
  server.on("/salva", HTTP_POST, []() {
    preferenze.putString("nome", server.arg("nome"));
    preferenze.putString("password", server.arg("password"));
    server.send(200, "text/html; charset=utf-8", String("<!doctype html><html><head><meta charset='utf-8'>") + STILE +
      "</head><body><h1>Salvato</h1><p>La scheda si riavvia e si collega a " + server.arg("nome") + ".</p></body></html>");
    delay(1500);
    ESP.restart();
  });
  server.onNotFound([]() { server.send(200, "text/html; charset=utf-8", paginaConfigurazione()); });
  server.begin();
  Serial.println("Rete di configurazione aperta: " + String(RETE_CONFIGURAZIONE));
}

bool collegaWiFi() {
  String nome = preferenze.getString("nome", "");
  if (nome.length() == 0) return false;
  WiFi.mode(WIFI_STA);
  WiFi.setHostname("casa-dolonne-esp32");
  WiFi.begin(nome.c_str(), preferenze.getString("password", "").c_str());
  for (int i = 0; i < 60 && WiFi.status() != WL_CONNECTED; i++) delay(500);   // fino a 30 secondi
  return WiFi.status() == WL_CONNECTED;
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("Casa Dolonne – raccoglitore caldaia");
  preferenze.begin("casadolonne", false);
  if (!collegaWiFi()) { avviaConfigurazione(); return; }
  Serial.println("Collegato a " + WiFi.SSID() + ", indirizzo " + WiFi.localIP().toString());
  MDNS.begin("casa-dolonne-esp32");   // pagina di stato su http://casa-dolonne-esp32.local
  server.on("/", HTTP_GET, []() { server.send(200, "text/html; charset=utf-8", paginaStato()); });
  // Utente e password dell'impianto CAME: si scrivono qui, restano solo nella scheda.
  server.on("/luci", HTTP_GET, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    server.send(200, "text/html; charset=utf-8", String("<!doctype html><html><head><meta charset='utf-8'><title>Luci CAME</title>") + STILE +
      "</head><body><h1>Luci CAME</h1><div class='c'><form method='post' action='/luci'>"
      "<label>Utente dell'impianto</label><input name='utente' autocomplete='off' autocapitalize='none' value='" + attributo(preferenze.getString("came_utente", "")) + "'>"
      "<label>Password dell'impianto</label><input name='password' type='password' autocomplete='off'>"
      "<button>Salva</button></form></div><p><small>Servono solo per leggere lo stato delle luci: la scheda non accende né spegne niente. "
      "Lascia vuoto l'utente per smettere di leggere le luci.</small></p><p><a href='/'>Indietro</a></p></body></html>");
  });
  server.on("/luci", HTTP_POST, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    preferenze.putString("came_utente", server.arg("utente"));
    preferenze.putString("came_password", server.arg("password"));
    primoGiroLuci = true;            // prova subito
    ultimaRispostaLuci = "";
    server.sendHeader("Location", "/");
    server.send(303);
  });
  // Pompa di calore: password VNC del pannello (resta solo nella scheda) e lettura di prova.
  server.on("/pdc", HTTP_GET, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    bool salvata = preferenze.getString("pdc_password", "").length() > 0;
    server.send(200, "text/html; charset=utf-8", String("<!doctype html><html><head><meta charset='utf-8'><title>Pompa di calore</title>") + STILE +
      "</head><body><h1>Pompa di calore</h1><div class='c'><small>Ultima lettura</small><br><b>" + esitoPdc + "</b><br><small>" + valoriPdc + "</small>"
      "<form method='post' action='/pdc/prova'><button>Leggi adesso</button></form></div>"
      "<div class='c'><form method='post' action='/pdc'><label>Password dello schermo remoto (VNC) del pannello</label>"
      "<input name='password' type='password' autocomplete='off' placeholder='" + String(salvata ? "salvata (scrivi per cambiarla)" : "non ancora salvata") + "'>"
      "<button>Salva</button></form></div>"
      "<p><small>La scheda legge solo lo schermo della pagina PANORAMICA, una volta all'ora: nessun tasto. Se c'è il salvaschermo "
      "lo toglie con al massimo 2 tocchi nell'angolo in basso a sinistra. La password resta solo nella scheda.</small></p>"
      "<p><a href='/'>Indietro</a></p></body></html>");
  });
  server.on("/pdc", HTTP_POST, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    if (server.arg("password").length()) {
      preferenze.putString("pdc_password", server.arg("password"));
      preferenze.putBool("pdc_ko", false);
      esitoPdc = "Password salvata: lettura tra pochi secondi";
      giroPdcSubito = true;
    }
    server.sendHeader("Location", "/pdc");
    server.send(303);
  });
  server.on("/pdc/prova", HTTP_POST, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    giroPdc();
    ultimoGiroPdc = millis();
    server.sendHeader("Location", "/pdc");
    server.send(303);
  });
  // Aggiornamento del programma senza cavo: si carica il file .bin preparato sul Mac.
  server.on("/aggiorna", HTTP_GET, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    server.send(200, "text/html; charset=utf-8", String("<!doctype html><html><head><meta charset='utf-8'><title>Aggiorna</title>") + STILE +
      "</head><body><h1>Aggiorna il programma</h1><div class='c'><form method='post' action='/aggiorna' enctype='multipart/form-data'>"
      "<input type='file' name='programma' accept='.bin'><button>Carica e riavvia</button></form></div>"
      "<p><small>Versione attuale: " + VERSIONE + ". Non staccare la corrente durante il caricamento (circa un minuto).</small></p></body></html>");
  });
  server.on("/aggiorna", HTTP_POST, []() {
    if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) return server.requestAuthentication();
    bool ok = !Update.hasError();
    server.send(200, "text/html; charset=utf-8", String("<!doctype html><html><head><meta charset='utf-8'>") + STILE + "</head><body><h1>" +
      (ok ? "Fatto: la scheda si riavvia" : "Aggiornamento non riuscito") + "</h1><p><a href='/'>Torna alla pagina di stato</a> tra un minuto.</p></body></html>");
    delay(1500);
    if (ok) ESP.restart();
  }, []() {
    HTTPUpload& caricamento = server.upload();
    if (caricamento.status == UPLOAD_FILE_START) {
      if (!server.authenticate("casa", PASSWORD_CONFIGURAZIONE)) { Update.abort(); return; }
      Update.begin(UPDATE_SIZE_UNKNOWN);
    } else if (caricamento.status == UPLOAD_FILE_WRITE) {
      if (Update.isRunning()) Update.write(caricamento.buf, caricamento.currentSize);
    } else if (caricamento.status == UPLOAD_FILE_END) {
      if (Update.isRunning()) Update.end(true);
    }
  });
  server.on("/cambia-wifi", HTTP_POST, []() {
    preferenze.remove("nome");
    preferenze.remove("password");
    server.send(200, "text/plain; charset=utf-8", "Wi-Fi cancellato: la scheda si riavvia.");
    delay(1000);
    ESP.restart();
  });
  server.begin();
}

void loop() {
  if (inConfigurazione) {
    dns.processNextRequest();
    server.handleClient();
    // Con una rete già salvata (es. router spento per un po') dopo 5 minuti si riprova a collegarsi.
    if (preferenze.getString("nome", "").length() > 0 && millis() - inizioConfigurazione > CONFIGURAZIONE_MS) ESP.restart();
    return;
  }
  server.handleClient();
  if (WiFi.status() != WL_CONNECTED) { WiFi.reconnect(); delay(5000); return; }
  if (primoGiro || millis() - ultimoGiro >= INTERVALLO_MS) {
    primoGiro = false;
    ultimoGiro = millis();
    giroDiLettura();
  }
  if (primoGiroLuci || millis() - ultimoGiroLuci >= INTERVALLO_LUCI_MS) {
    primoGiroLuci = false;
    ultimoGiroLuci = millis();
    giroLuci();
  }
  if (giroPdcSubito || (ultimoGiroPdc == 0 ? millis() >= PRIMA_PDC_MS : millis() - ultimoGiroPdc >= INTERVALLO_PDC_MS)) {
    giroPdcSubito = false;
    ultimoGiroPdc = millis();
    giroPdc();
  }
  if (millis() - ultimoControlloRichieste >= INTERVALLO_RICHIESTE_MS) {
    ultimoControlloRichieste = millis();
    controllaRichieste();
  }
  if (millis() > RIAVVIO_MS) ESP.restart();
  delay(20);
}
