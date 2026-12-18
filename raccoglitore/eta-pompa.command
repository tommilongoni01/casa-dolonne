#!/bin/bash
# Casa Dolonne – cosa sa la caldaia ETA della pompa di calore. SOLA LETTURA (solo richieste GET).
# Si apre con un doppio clic (la prima volta: clic destro → Apri) su un Mac collegato al Wi-Fi dello chalet.
# Legge la mappa del pannello della caldaia e il valore attuale di ogni voce del blocco della pompa di calore
# (e di ogni voce che nel nome parla di pompa di calore). Il risultato finisce sulla Scrivania: eta-pompa.txt

IP="192.168.1.10"
BASE="http://$IP:8080"
RISULTATO="$HOME/Desktop/eta-pompa.txt"
clear
echo "Casa Dolonne – la caldaia e la pompa di calore (sola lettura)"
echo

# Solo GET: curl senza dati da inviare fa sempre una richiesta GET.
leggi() { curl -s --max-time 8 "$BASE$1"; }

MENU=$(leggi /user/menu)
if [ -z "$MENU" ]; then
    echo "La caldaia ($IP) non risponde: il Mac è collegato al Wi-Fi dello chalet?"
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi

# Voci da leggere: tutto il blocco 10281 (dove sta "Pompa di calore") e le voci con "pompa di calore" / "PdC" nel nome.
VOCI=$(printf '%s' "$MENU" | tr '>' '\n' | grep -i 'uri="' | grep -iE 'uri="/[0-9]+/10281/|pompa di calore|pdc|w(ae|ä)rmepumpe' \
       | sed -n 's/.*uri="\([^"]*\)".*name="\([^"]*\)".*/\1|\2/p; s/.*name="\([^"]*\)".*uri="\([^"]*\)".*/\2|\1/p' | sort -u)

{
    echo "Casa Dolonne – voci della caldaia ETA legate alla pompa di calore, lette il $(date '+%d/%m/%Y alle %H:%M')"
    echo
    if [ -z "$VOCI" ]; then echo "Nessuna voce trovata."; fi
    printf '%s\n' "$VOCI" | while IFS='|' read -r uri nome; do
        [ -z "$uri" ] && continue
        valore=$(leggi "/user/var$uri" | tr '>' '\n' | grep -i '<value' | sed -n -e 's/.*strValue="\([^"]*\)".*unit="\([^"]*\)".*/\1 \2/p' -e 't' -e 's/.*strValue="\([^"]*\)".*/\1/p' | head -1)
        echo "$nome = ${valore:-–}   [$uri]"
    done
    echo
    echo "----- mappa completa del pannello -----"
    printf '%s\n' "$MENU"
} > "$RISULTATO"

echo
head -60 "$RISULTATO"
echo
echo "Fatto. Il risultato è sulla Scrivania: eta-pompa.txt"
read -n 1 -s -r -p "Premi un tasto per chiudere."
