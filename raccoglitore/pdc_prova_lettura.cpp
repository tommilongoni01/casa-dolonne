// Casa Dolonne – prova sul Mac della lettura della scheda ESP32 (pdc_lettura.h) e della sua cifratura DES.
// La lancia pdc_modelli.py: rilegge ogni foto con lo stesso codice della scheda e confronta con i valori giusti.
#include "pdc_lettura.h"
#include "des_vnc.h"
#include <CommonCrypto/CommonCrypto.h>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

static pdc::Schermo schermo;

static void passa(const std::vector<uint8_t>& rgb) {
  schermo.azzera();
  for (int y = 0; y < pdc::ALTEZZA; y++)
    for (int x = 0; x < pdc::LARGHEZZA; x++) {
      const uint8_t* p = &rgb[(y * pdc::LARGHEZZA + x) * 3];
      schermo.pixel(x, y, p[0], p[1], p[2]);
    }
}

int main(int argc, char** argv) {
  int errori = 0;

  // DES della scheda contro quella di macOS.
  srand(7);
  for (int t = 0; t < 500; t++) {
    uint8_t k[8], in[8], a[8], b[8];
    size_t n;
    for (int i = 0; i < 8; i++) { k[i] = rand(); in[i] = rand(); }
    des_vnc::cifraBlocco(k, in, a);
    CCCrypt(kCCEncrypt, kCCAlgorithmDES, kCCOptionECBMode, k, 8, nullptr, in, 8, b, 8, &n);
    if (memcmp(a, b, 8)) errori++;
  }
  std::cout << (errori ? "DES: ERRORE\n" : "DES: uguale a quella di macOS\n");

  // Schermo nero: salvaschermo, non PANORAMICA.
  std::vector<uint8_t> nero(pdc::LARGHEZZA * pdc::ALTEZZA * 3, 0);
  passa(nero);
  if (!schermo.salvaschermo() || schermo.panoramica()) { std::cout << "Schermo nero: ERRORE\n"; errori++; }
  else std::cout << "Schermo nero: salvaschermo riconosciuto\n";

  std::ifstream elenco(argv[1]);
  std::string riga;
  int campi = 0, giusti = 0;
  while (std::getline(elenco, riga)) {
    std::istringstream r(riga);
    std::string file, nome, valori;
    std::getline(r, file, '\t'); std::getline(r, nome, '\t'); std::getline(r, valori);
    std::ifstream f(file, std::ios::binary);
    std::vector<uint8_t> rgb((std::istreambuf_iterator<char>(f)), {});
    passa(rgb);
    if (schermo.salvaschermo() || !schermo.panoramica()) { std::cout << nome << ": PANORAMICA non riconosciuta\n"; errori++; continue; }
    std::istringstream attesi(valori);
    for (int c = 0; c < N_CAMPI_PDC; c++) {
      std::string atteso; attesi >> atteso;
      char letto[16];
      bool ok = schermo.leggiCampo(c, letto, sizeof letto);
      bool numero = atteso.find_first_of("0123456789") != std::string::npos;
      campi++;
      if ((ok && atteso == letto) || (!ok && !numero)) giusti++;
      else { errori++; std::cout << nome << " " << CAMPI_PDC[c].chiave << ": atteso " << atteso << ", letto " << (ok ? letto : "(niente)") << "\n"; }
    }
  }
  std::cout << "Campi letti giusti: " << giusti << " su " << campi << (errori ? "  → ERRORI" : "  → tutto giusto") << "\n";
  return errori ? 1 : 0;
}
