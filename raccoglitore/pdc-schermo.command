#!/bin/bash
# Casa Dolonne – foto e lettura dello schermo del pannello della pompa di calore (sola lettura dei dati).
# Doppio clic (la prima volta: clic destro → Apri).
#  - allo chalet usa il pannello in rete locale (192.168.1.12);
#  - da fuori serve EasyAccess 2.0 collegato al pannello (indirizzo virtuale 10.7.4.245).
# Il programma (pdc_schermo.swift) non preme tasti; tocca una sola volta l'angolo vuoto in basso
# a sinistra solo se c'è il salvaschermo, poi salva pdc-schermo.png sulla Scrivania, legge i valori e si scollega.
# La password VNC si digita ogni volta e non viene salvata.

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
"$CACHE/pdc_schermo" "$IP"
rm -rf "$CACHE"
echo
read -n 1 -s -r -p "Premi un tasto per chiudere."
