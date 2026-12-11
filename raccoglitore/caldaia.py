#!/usr/bin/env python3
"""Raccoglitore della caldaia ETA per Casa Dolonne (Mac oggi, Raspberry Pi domani).

Se il dispositivo è nella rete dello chalet: chiede a Supabase l'elenco dei valori, li legge dalla caldaia
SOLO con richieste GET (sola lettura) e invia le risposte a Supabase. Fuori casa non fa niente.

Configurazione (non va su GitHub): ~/.casa-dolonne/caldaia.json
  { "supabase_url": "https://….supabase.co", "chiave_pubblica": "sb_publishable_…",
    "chiave_caldaia": "…chiave del raccoglitore…", "ip_caldaia": "192.168.1.10" }

Uso:  python3 caldaia.py          (una lettura; da launchd ogni 10 minuti)
      python3 caldaia.py --prova  (legge la caldaia ma non invia niente)
"""
import json, socket, sys, time, urllib.error, urllib.request
from pathlib import Path

CARTELLA = Path.home() / '.casa-dolonne'
REGISTRO = CARTELLA / 'caldaia.log'


def registra(testo):
    """Tiene le ultime 300 righe di registro."""
    CARTELLA.mkdir(exist_ok=True)
    righe = REGISTRO.read_text(encoding='utf-8').splitlines()[-299:] if REGISTRO.exists() else []
    righe.append(time.strftime('%Y-%m-%d %H:%M:%S ') + testo)
    REGISTRO.write_text('\n'.join(righe) + '\n', encoding='utf-8')
    print(testo)


def leggi_caldaia(ip, percorso, attesa=8):
    """Lettura dalla caldaia: SOLO GET. Il servizio ETA permette anche di modificare i valori, qui non si fa mai."""
    richiesta = urllib.request.Request(f'http://{ip}:8080{percorso}', method='GET')
    assert richiesta.get_method() == 'GET'
    with urllib.request.urlopen(richiesta, timeout=attesa) as risposta:
        return risposta.read().decode('utf-8', 'replace')


def chiama_supabase(conf, funzione, dati):
    corpo = json.dumps(dati).encode('utf-8')
    richiesta = urllib.request.Request(
        f"{conf['supabase_url'].rstrip('/')}/rest/v1/rpc/{funzione}", data=corpo, method='POST',
        headers={'apikey': conf['chiave_pubblica'], 'Authorization': f"Bearer {conf['chiave_pubblica']}",
                 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(richiesta, timeout=30) as risposta:
            return json.loads(risposta.read().decode('utf-8') or 'null')
    except urllib.error.HTTPError as e:   # il messaggio di Supabase spiega cosa non va
        raise RuntimeError(f'Supabase {funzione}: {e.code} {e.read().decode("utf-8", "replace")[:300]}') from None


def main():
    prova = '--prova' in sys.argv
    conf = json.loads((CARTELLA / 'caldaia.json').read_text(encoding='utf-8'))
    ip = conf.get('ip_caldaia', '192.168.1.10')

    # Siamo allo chalet? Se la caldaia non risponde in 3 secondi, si riprova al prossimo giro.
    try:
        leggi_caldaia(ip, '/user/api', attesa=3)
    except (OSError, socket.timeout) as e:
        # Fuori casa è normale: si annota solo la prima volta, per non riempire il registro.
        ultima = REGISTRO.read_text(encoding='utf-8').splitlines()[-1] if REGISTRO.exists() else ''
        if 'non raggiungibile' not in ultima:
            registra(f'caldaia non raggiungibile ({e}): fuori dallo chalet o rete diversa')
        return

    elenco = chiama_supabase(conf, 'caldaia_elenco', {'chiave': conf['chiave_caldaia']})
    letture, mancati = [], 0
    for voce in elenco:
        try:
            letture.append({'k': voce['k'], 'x': leggi_caldaia(ip, '/user/var' + voce['uri'])})
        except (OSError, socket.timeout):
            mancati += 1
        time.sleep(0.05)   # con calma: il pannello serve anche ad altro
    try:
        errori = leggi_caldaia(ip, '/user/errors')
    except (OSError, socket.timeout):
        errori = None

    if prova:
        registra(f'prova: letti {len(letture)} valori ({mancati} non riusciti), errori {"sì" if errori else "no"}; niente inviato')
        return
    esito = chiama_supabase(conf, 'caldaia_ricevi', {'chiave': conf['chiave_caldaia'], 'letture': letture,
                                                     'errori': errori, 'fonte': socket.gethostname()[:40]})
    registra(f'{esito} ({len(letture)} letti, {mancati} non riusciti)')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:   # il registro serve a capire cosa non va, senza fermare i giri successivi
        registra(f'errore: {e}')
