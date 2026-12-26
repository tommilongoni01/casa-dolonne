#!/bin/bash
# Casa Dolonne – foto e lettura dello schermo del pannello della pompa di calore (sola lettura dei dati).
# Doppio clic (la prima volta: clic destro → Apri).
#  - allo chalet usa il pannello in rete locale (192.168.1.12);
#  - da fuori serve EasyAccess 2.0 collegato al pannello (indirizzo virtuale 10.7.4.245).
# Il programma (pdc_schermo.swift) non preme tasti; tocca al massimo 2 volte l'angolo vuoto in basso
# a sinistra, ogni volta solo se c'è ancora il salvaschermo (nero, poi logo), poi salva pdc-schermo.png sulla Scrivania, legge i valori e si scollega.
# La password VNC si digita ogni volta e non viene salvata. I valori letti vanno all'app (pdc_ricevi su Supabase).

cd "$(dirname "$0")"
clear
echo "Casa Dolonne – schermo della pompa di calore (sola lettura)"
echo

IP=""
for prova in 192.168.1.12 10.7.4.245; do
    if nc -z -G 2 -w 2 "$prova" 5900 >/dev/null 2>&1; then IP="$prova"; break; fi
done
if [ -z "$IP" ]; then
    echo "Pannello non raggiungibile: sei allo chalet, oppure EasyAccess è collegato al pannello?"
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi
echo "Pannello trovato su $IP"
echo

CACHE="$(mktemp -d)"
swiftc -O -module-cache-path "$CACHE" pdc_schermo.swift -o "$CACHE/pdc_schermo" 2>&1 | grep -v warning
"$CACHE/pdc_schermo" "$IP" "$CACHE/valori.json"

# Invio all'app: stessa configurazione e chiave del raccoglitore della caldaia (~/.casa-dolonne/caldaia.json, fuori da GitHub).
if [ -s "$CACHE/valori.json" ]; then
    echo
    python3 -I - "$CACHE/valori.json" <<'PY'
import json, sys, socket, urllib.request, urllib.error
from pathlib import Path
conf = json.loads((Path.home() / '.casa-dolonne' / 'caldaia.json').read_text(encoding='utf-8'))
valori = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
corpo = json.dumps({'chiave': conf['chiave_caldaia'], 'valori': valori, 'fonte': socket.gethostname()[:40]}).encode('utf-8')
richiesta = urllib.request.Request(f"{conf['supabase_url'].rstrip('/')}/rest/v1/rpc/pdc_ricevi", data=corpo, method='POST',
    headers={'apikey': conf['chiave_pubblica'], 'Authorization': f"Bearer {conf['chiave_pubblica']}", 'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(richiesta, timeout=30) as r:
        print('Inviato all’app:', json.loads(r.read().decode('utf-8') or 'null'))
except urllib.error.HTTPError as e:
    print('Invio non riuscito:', e.code, e.read().decode('utf-8', 'replace')[:300])
except OSError as e:
    print('Invio non riuscito (rete):', e)
PY
else
    echo
    echo "Niente da inviare all'app."
fi
rm -rf "$CACHE"
echo
read -n 1 -s -r -p "Premi un tasto per chiudere."
