#!/usr/bin/env python3
# Casa Dolonne – modelli delle cifre del pannello della pompa di calore, per la scheda ESP32.
#
# Dalle foto della pagina PANORAMICA (salvate da pdc-schermo.command) e dai valori che mostrano davvero,
# ricava i pixel di ogni carattere e scrive esp32/casa_dolonne_esp32/pdc_modelli.h. Poi verifica: compila
# pdc_prova_lettura.cpp con lo stesso codice della scheda (pdc_lettura.h) e rilegge tutte le foto.
#
# Foto e valori stanno in raccoglitore/pdc-foto/ (NON su GitHub): etichette.json associa a ogni foto
# i 25 valori così come si vedono sul pannello, nell'ordine di CAMPI (es. "0.190", "0", "---").
#
# Uso: python3 raccoglitore/pdc_modelli.py
import json, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image

QUI = Path(__file__).resolve().parent
FOTO = QUI / 'pdc-foto'
USCITA = QUI / 'esp32' / 'casa_dolonne_esp32' / 'pdc_modelli.h'

# Riquadri dei SOLI numeri (le unità di misura restano fuori): chiave, x, y, larghezza, altezza (schermo 800×480).
# I numeri sono allineati a destra: il bordo destro sta subito prima dell'unità di misura.
CAMPI = [
    ('mandata', 180, 106, 62, 34), ('ritorno', 180, 157, 62, 34), ('impianto', 180, 198, 62, 34),
    ('acs', 180, 245, 62, 34), ('b10', 180, 292, 62, 34), ('testa_comp', 180, 335, 62, 34),
    ('esterna', 420, 70, 69, 32), ('scarico', 420, 108, 69, 32), ('bassa_press', 420, 146, 69, 32),
    ('alta_press', 420, 184, 69, 32), ('evaporazione', 420, 222, 69, 32), ('condensazione', 420, 260, 69, 32),
    ('subcooling', 420, 298, 69, 32), ('delta_avvio', 420, 336, 60, 32),
    ('ventola_w', 660, 70, 78, 30), ('portata', 660, 103, 78, 30), ('eev', 660, 137, 78, 30),
    ('sh', 660, 170, 78, 30), ('inj', 660, 203, 78, 30), ('tj', 660, 236, 78, 30),
    ('kw_in', 660, 270, 78, 32), ('kw_out', 660, 303, 78, 32), ('cop', 660, 337, 78, 30),
    ('percentuale', 226, 410, 92, 42), ('giri_comp', 520, 410, 81, 42),
]
TITOLO = (250, 0, 300, 55)   # "PANORAMICA"


def bitmap(px, x, y, w, h):
    return [[1 if px[x + i, y + j] < 128 else 0 for i in range(w)] for j in range(h)]


def segmenti(B):
    w = len(B[0]); colonne = [any(r[i] for r in B) for i in range(w)]; r = []; s = None
    for i, c in enumerate(colonne + [False]):
        if c and s is None: s = i
        if not c and s is not None: r.append((s, i - 1)); s = None
    return r


def ritaglia(B, a, b):
    righe = [j for j, r in enumerate(B) if any(r[a:b + 1])]
    return tuple(tuple(B[j][a:b + 1]) for j in range(righe[0], righe[-1] + 1))


def pela(B, modelli, quanti=99):
    """Come pdc_lettura.h: da destra a sinistra, toglie il modello che spiega più pixel.
    Si ferma dopo "quanti" caratteri. Restituisce (testo letto, pixel rimasti o None se non resta nulla)."""
    h = len(B); w = len(B[0]); R = [r[:] for r in B]; testo = ''
    while True:
        if len(testo) >= quanti: return testo, R
        colonne = [i for i in range(w) if any(R[j][i] for j in range(h))]
        if not colonne: return testo, None
        x = colonne[-1]; migliore = None
        for c, t in modelli:
            th = len(t); tw = len(t[0]); x0 = x - tw + 1; ink = sum(map(sum, t))
            if x0 < 0 or th > h: continue
            for y0 in range(h - th + 1):
                ok = manca = extra = 0
                for j in range(th):
                    for i in range(tw):
                        tt = t[j][i]; bb = R[y0 + j][x0 + i]
                        if tt and bb: ok += 1
                        elif tt: manca += 1
                        elif bb: extra += 1
                if (ok - 2 * manca) * 100 < 85 * ink: continue
                p = 2 * ok - 4 * manca - extra
                if migliore is None or p > migliore[0]: migliore = (p, c, t, x0, y0)
        if migliore is None: return testo, R
        _, c, t, x0, y0 = migliore
        for j in range(len(t)):
            for i in range(len(t[0])):
                if t[j][i]: R[y0 + j][x0 + i] = 0
        testo = c + testo


def main():
    etichette = json.loads((FOTO / 'etichette.json').read_text(encoding='utf-8'))
    foto = {}
    for nome, valori in etichette.items():
        valori = valori.split()
        if len(valori) != len(CAMPI): sys.exit(f'{nome}: servono {len(CAMPI)} valori, ce ne sono {len(valori)}')
        im = Image.open(FOTO / nome).convert('RGB')
        if im.size != (800, 480): sys.exit(f'{nome}: non è una foto 800×480 del pannello')
        foto[nome] = (im, valori)

    # 1. Caratteri ben separati: un segmento per carattere.
    modelli = {}
    def aggiungi(bm, c, dove):
        if modelli.get(bm, c) != c: sys.exit(f'Stessi pixel per "{modelli[bm]}" e "{c}" ({dove}): controlla le etichette')
        modelli[bm] = c
    for nome, (im, valori) in foto.items():
        px = im.convert('L').load()
        for (k, x, y, w, h), v in zip(CAMPI, valori):
            s = segmenti(bitmap(px, x, y, w, h))
            if len(s) == len(v):
                for (a, b), c in zip(s, v): aggiungi(ritaglia(bitmap(px, x, y, w, h), a, b), c, f'{nome} {k}')
    # 2. Caratteri attaccati (es. "-1", ".4") o varianti (il meno del Subcooling è più largo dei trattini del COP):
    #    si riconoscono tutti i caratteri tranne il primo da sinistra; i pixel che restano sono il suo modello.
    #    Si ripete finché si impara qualcosa.
    while True:
        nuovi = 0
        for nome, (im, valori) in foto.items():
            px = im.convert('L').load()
            for (k, x, y, w, h), v in zip(CAMPI, valori):
                B = bitmap(px, x, y, w, h)
                letto, resto = pela(B, list((c, t) for t, c in modelli.items()), len(v) - 1)
                if resto is None or letto != v[1:]: continue
                s = segmenti(resto)
                if len(s) != 1: continue
                bm = ritaglia(resto, *s[0])
                if bm not in modelli: aggiungi(bm, v[0], f'{nome} {k}'); nuovi += 1
        if not nuovi: break

    # Titolo di riferimento dalla prima foto; tutte le altre devono coincidere.
    tx, ty, tw, th = TITOLO
    titoli = [bitmap(im.convert('L').load(), tx, ty, tw, th) for im, _ in foto.values()]
    for nome, t in zip(foto, titoli):
        diversi = sum(a != b for r1, r2 in zip(titoli[0], t) for a, b in zip(r1, r2))
        if diversi * 50 > tw * th: sys.exit(f'{nome}: il titolo non è quello della PANORAMICA')

    def bytes_righe(bm):
        out = []
        for r in bm:
            for i in range(0, len(r), 8):
                b = 0
                for k, v in enumerate(r[i:i + 8]): b |= v << (7 - k)
                out.append(b)
        return out

    ordinati = sorted(modelli.items(), key=lambda m: (m[1], len(m[0]), len(m[0][0])))
    righe = ['// Creato da raccoglitore/pdc_modelli.py: non modificare a mano.',
             f'// Modelli ricavati da {len(foto)} foto della pagina PANORAMICA.', '#pragma once', '']
    for n, (bm, c) in enumerate(ordinati):
        righe.append(f'static const uint8_t MODELLO_PDC_{n}[] = {{{", ".join(str(b) for b in bytes_righe(bm))}}};  // "{c}" {len(bm[0])}x{len(bm)}')
    righe.append('static const ModelloPdc MODELLI_PDC[] = {')
    for n, (bm, c) in enumerate(ordinati):
        righe.append(f"  {{'{c}', {len(bm[0])}, {len(bm)}, {sum(map(sum, bm))}, MODELLO_PDC_{n}}},")
    righe += ['};', f'static const int N_MODELLI_PDC = {len(ordinati)};', '', 'static const CampoPdc CAMPI_PDC[] = {']
    righe += [f'  {{"{k}", {x}, {y}, {w}, {h}}},' for k, x, y, w, h in CAMPI]
    righe += ['};', f'static const int N_CAMPI_PDC = {len(CAMPI)};', '',
              f'static const int TITOLO_PDC_X = {tx}, TITOLO_PDC_Y = {ty}, TITOLO_PDC_W = {tw}, TITOLO_PDC_H = {th};']
    piatto = [v for r in titoli[0] for v in r]
    titolo = [sum(v << (7 - k) for k, v in enumerate(piatto[i:i + 8])) for i in range(0, len(piatto), 8)]
    righe.append(f'static const uint8_t TITOLO_PDC_BIT[] = {{{", ".join(map(str, titolo))}}};')
    USCITA.write_text('\n'.join(righe) + '\n', encoding='utf-8')
    conta = {}
    for bm, c in modelli.items(): conta.setdefault(c, []).append(f'{len(bm[0])}x{len(bm)}')
    print(f'{len(modelli)} modelli scritti in {USCITA.relative_to(QUI.parent)}:')
    for c in sorted(conta): print(f'  "{c}": {", ".join(sorted(conta[c]))}')

    # 3. Verifica con il codice della scheda.
    with tempfile.TemporaryDirectory() as cartella:
        cartella = Path(cartella); elenco = []
        for n, (nome, (im, valori)) in enumerate(foto.items()):
            grezzo = cartella / f'{n}.raw'
            grezzo.write_bytes(im.tobytes())                # RGB, 3 byte per pixel
            elenco.append(f'{grezzo}\t{nome}\t{" ".join(valori)}')
        (cartella / 'elenco.txt').write_text('\n'.join(elenco) + '\n', encoding='utf-8')
        prova = cartella / 'prova'
        subprocess.run(['clang++', '-std=c++17', '-O2', f'-I{USCITA.parent}', str(QUI / 'pdc_prova_lettura.cpp'), '-o', str(prova)], check=True)
        sys.exit(subprocess.run([str(prova), str(cartella / 'elenco.txt')]).returncode)


if __name__ == '__main__':
    main()
