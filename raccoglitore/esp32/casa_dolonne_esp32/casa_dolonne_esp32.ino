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

const unsigned long INTERVALLO_MS = 10UL * 60 * 1000;          // una lettura ogni 10 minuti
const unsigned long RIAVVIO_MS = 24UL * 60 * 60 * 1000;        // un riavvio al giorno, per stare sempre "freschi"
const unsigned long CONFIGURAZIONE_MS = 5UL * 60 * 1000;       // rete di configurazione aperta 5 minuti, poi riprova
const char* RETE_CONFIGURAZIONE = "CasaDolonne-ESP32";
#ifndef IP_CAME
#define IP_CAME "192.168.1.35"                                  // server CAME Domotic nella rete dello chalet
#endif
const unsigned long INTERVALLO_LUCI_MS = 2UL * 60 * 1000;      // stato delle luci ogni 2 minuti
const unsigned long INVIO_LUCI_MS = 30UL * 60 * 1000;          // invio a Supabase anche senza cambi, ogni 30 minuti
const char* VERSIONE = "2026-12-19 luci";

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
// Un giro di lettura
// ---------------------------------------------------------------------
void giroDiLettura() {
  int codice = 0;
  // Siamo collegati alla rete dello chalet? Se la caldaia non risponde, si riprova al prossimo giro.
  leggiCaldaia("/user/api", 3000, codice);
  if (codice != 200) { registra("Caldaia non raggiungibile (codice " + String(codice) + ")"); return; }

  String elenco = chiamaSupabase("caldaia_elenco", String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\"}", codice);
  if (codice != 200) { registra("Supabase (elenco): " + String(codice) + " " + elenco.substring(0, 120)); return; }

  String corpo;
  corpo.reserve(50000);
  corpo = String("{\"chiave\":\"") + CHIAVE_CALDAIA + "\",\"fonte\":\"esp32\",\"letture\":[";
  int da = 0, letti = 0, mancati = 0;
  while (true) {
    String k = valoreJson(elenco, "k", da);
    if (k.length() == 0) break;
    String uri = valoreJson(elenco, "uri", da);
    String xml = leggiCaldaia("/user/var" + uri, 8000, codice);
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

  String esito = chiamaSupabase("caldaia_ricevi", corpo, codice);
  if (codice == 200) registra("Inviati " + String(letti) + " valori (" + String(mancati) + " non riusciti): " + esito);
  else registra("Supabase (invio): " + String(codice) + " " + esito.substring(0, 160));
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
    "<div class='c'><small>Programma " + VERSIONE + "</small><br><a href='/aggiorna'>Aggiorna il programma</a></div>"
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
  if (millis() > RIAVVIO_MS) ESP.restart();
  delay(20);
}
