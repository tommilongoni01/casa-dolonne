// Casa Dolonne – lettura dei numeri della pagina PANORAMICA del pannello della pompa di calore (Weintek, 800×480).
//
// Il pannello disegna ogni carattere sempre con gli stessi identici pixel: i "modelli" (pdc_modelli.h, creati sul Mac
// da foto vere con raccoglitore/pdc_modelli.py) si confrontano pixel per pixel. Le cifre possono toccarsi (es. ".4"):
// si riconoscono da destra a sinistra e ogni carattere riconosciuto si "toglie" prima di cercare il successivo.
// Se in un campo c'è anche un solo carattere sconosciuto il campo NON si legge: meglio nessun valore che uno sbagliato.
//
// Non dipende da Arduino: lo stesso file si prova sul Mac (raccoglitore/pdc_prova_lettura.cpp).
#pragma once
#include <stdint.h>
#include <string.h>

struct ModelloPdc { char c; uint8_t w, h; uint16_t inchiostro; const uint8_t* bit; };  // bit: righe da (w+7)/8 byte
struct CampoPdc { const char* chiave; uint16_t x, y, w, h; };

#include "pdc_modelli.h"   // MODELLI_PDC, N_MODELLI_PDC, CAMPI_PDC, N_CAMPI_PDC, TITOLO_PDC_*

namespace pdc {

const int LARGHEZZA = 800, ALTEZZA = 480;
const int MAX_CAMPO = 96 * 48;   // area massima di un campo (pixel)

/// Pixel "inchiostro": scuro. Stessa formula della conversione in grigi usata sul Mac (PIL, ITU-R 601).
inline bool scuro(uint8_t r, uint8_t g, uint8_t b) { return ((r * 19595 + g * 38470 + b * 7471 + 0x8000) >> 16) < 128; }
inline bool bitModello(const ModelloPdc& m, int x, int y) { return (m.bit[y * ((m.w + 7) / 8) + x / 8] >> (7 - x % 8)) & 1; }

/// Raccoglie, pixel per pixel mentre arriva l'immagine dello schermo, solo quello che serve:
/// quanti pixel sono accesi (salvaschermo), l'angolo dove si tocca, il titolo e i campi dei numeri.
class Schermo {
 public:
  void azzera() {
    accesi = 0; ricevuti = 0; angoloAcceso = false; diversiTitolo = 0;
    memset(campi, 0, sizeof campi);
  }

  void pixel(int x, int y, uint8_t r, uint8_t g, uint8_t b) {
    ricevuti++;
    uint8_t mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    if (mx > 24) {
      accesi++;
      if (x < 40 && y >= ALTEZZA - 40) angoloAcceso = true;
    }
    bool s = scuro(r, g, b);
    if (x >= TITOLO_PDC_X && x < TITOLO_PDC_X + TITOLO_PDC_W && y >= TITOLO_PDC_Y && y < TITOLO_PDC_Y + TITOLO_PDC_H) {
      int i = (y - TITOLO_PDC_Y) * TITOLO_PDC_W + (x - TITOLO_PDC_X);
      bool atteso = (TITOLO_PDC_BIT[i / 8] >> (7 - i % 8)) & 1;
      if (atteso != s) diversiTitolo++;
    }
    if (!s) return;
    for (int c = 0; c < N_CAMPI_PDC; c++) {
      const CampoPdc& k = CAMPI_PDC[c];
      if (x >= k.x && x < k.x + k.w && y >= k.y && y < k.y + k.h) {
        int i = (y - k.y) * k.w + (x - k.x);
        campi[c][i / 8] |= (uint8_t)(0x80 >> (i % 8));
      }
    }
  }

  /// Pixel accesi nell'ultima immagine: serve a capire se dopo un tocco lo schermo è cambiato.
  uint32_t pixelAccesi() const { return accesi; }
  /// Immagine completa ricevuta (tutti i pixel dello schermo).
  bool completo() const { return ricevuti >= (uint32_t)LARGHEZZA * ALTEZZA; }
  /// Salvaschermo (nero, oppure logo Templari su fondo nero): almeno il 95% dei pixel spenti e
  /// l'angolo in basso a sinistra, dove si tocca, completamente spento. Stessa regola dello script del Mac.
  bool salvaschermo() const { return completo() && accesi * 20 < (uint32_t)LARGHEZZA * ALTEZZA && !angoloAcceso; }
  /// Pagina PANORAMICA: il titolo coincide con quello delle foto (al massimo il 2% di pixel diversi).
  bool panoramica() const { return completo() && diversiTitolo * 50 <= (uint32_t)TITOLO_PDC_W * TITOLO_PDC_H; }

  /// Testo del numero del campo "c" (es. "-11.8"), oppure false se non si riesce a leggerlo con certezza.
  bool leggiCampo(int c, char* testo, int spazio) const {
    const CampoPdc& k = CAMPI_PDC[c];
    static uint8_t resto[MAX_CAMPO];
    if (k.w * k.h > MAX_CAMPO) return false;
    for (int i = 0; i < k.w * k.h; i++) resto[i] = (campi[c][i / 8] >> (7 - i % 8)) & 1;
    char letti[16];
    int n = 0;
    while (true) {
      // Colonna più a destra con ancora inchiostro.
      int x = -1;
      for (int i = k.w - 1; i >= 0 && x < 0; i--)
        for (int j = 0; j < k.h; j++) if (resto[j * k.w + i]) { x = i; break; }
      if (x < 0) break;
      if (n >= (int)sizeof letti - 1) return false;
      // Il modello che spiega più pixel, con il bordo destro su quella colonna e a qualunque altezza.
      int migliore = -1, migliorY = 0;
      long migliorPunteggio = 0;
      for (int m = 0; m < N_MODELLI_PDC; m++) {
        const ModelloPdc& t = MODELLI_PDC[m];
        int x0 = x - t.w + 1;
        if (x0 < 0 || t.h > k.h) continue;
        for (int y0 = 0; y0 + t.h <= k.h; y0++) {
          int ok = 0, manca = 0, extra = 0;
          for (int j = 0; j < t.h; j++)
            for (int i = 0; i < t.w; i++) {
              bool tt = bitModello(t, i, j), bb = resto[(y0 + j) * k.w + x0 + i];
              if (tt && bb) ok++; else if (tt) manca++; else if (bb) extra++;
            }
          if ((long)(ok - 2 * manca) * 100 < 85L * t.inchiostro) continue;   // il modello deve esserci quasi tutto
          long punteggio = 2L * ok - 4L * manca - extra;
          if (migliore < 0 || punteggio > migliorPunteggio) { migliore = m; migliorY = y0; migliorPunteggio = punteggio; }
        }
      }
      if (migliore < 0) return false;   // carattere sconosciuto: il campo non si legge
      const ModelloPdc& t = MODELLI_PDC[migliore];
      int x0 = x - t.w + 1;
      for (int j = 0; j < t.h; j++)
        for (int i = 0; i < t.w; i++) if (bitModello(t, i, j)) resto[(migliorY + j) * k.w + x0 + i] = 0;
      letti[n++] = t.c;
    }
    if (n == 0 || n + 1 > spazio) return false;
    for (int i = 0; i < n; i++) testo[i] = letti[n - 1 - i];   // erano da destra a sinistra
    testo[n] = 0;
    return numeroValido(testo);
  }

 private:
  /// Solo numeri scritti come in JSON: -?(0|[1-9][0-9]*)(.[0-9]+)?  (es. "---" del COP non vale).
  static bool numeroValido(const char* s) {
    if (*s == '-') s++;
    if (*s == '0') s++;
    else if (*s >= '1' && *s <= '9') { while (*s >= '0' && *s <= '9') s++; }
    else return false;
    if (*s == '.') {
      s++;
      if (!(*s >= '0' && *s <= '9')) return false;
      while (*s >= '0' && *s <= '9') s++;
    }
    return *s == 0;
  }

  uint32_t accesi = 0, ricevuti = 0, diversiTitolo = 0;
  bool angoloAcceso = false;
  uint8_t campi[N_CAMPI_PDC][(MAX_CAMPO + 7) / 8];
};

}  // namespace pdc
