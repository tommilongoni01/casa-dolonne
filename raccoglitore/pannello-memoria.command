#!/bin/bash
# Casa Dolonne – copia della memoria del pannello K-TOUCH della pompa di calore (192.168.1.12). SOLA LETTURA.
# Si apre con un doppio clic (la prima volta: clic destro → Apri) su un Mac collegato al Wi-Fi dello chalet.
# Scarica soltanto COPIE (comando RETR dello scambio file): i file della memoria del pannello
# (recipe.rcp, recipe_a.rcp) tre volte a 3 minuti di distanza, per vedere quali numeri cambiano,
# e il registro degli allarmi (eventlog). Non carica, non cancella e non modifica niente sul pannello.
# La password la digitate voi: non viene salvata da nessuna parte.
# Il risultato finisce sulla Scrivania: cartella "pannello-memoria".

IP="192.168.1.12"
DEST="$HOME/Desktop/pannello-memoria"
clear
echo "Casa Dolonne – memoria del pannello della pompa di calore (sola lettura)"
echo
read -r -p "Utente [invio = uploadhis]: " UTENTE
UTENTE=${UTENTE:-uploadhis}
read -r -s -p "Password (la stessa di prima, non si vede mentre scrivi): " PAROLA; echo
echo

rm -rf "$DEST"; mkdir -p "$DEST/eventlog"
CONF=$(mktemp); chmod 600 "$CONF"
printf 'user = "%s:%s"\n' "$UTENTE" "$PAROLA" > "$CONF"; unset PAROLA
trap 'rm -f "$CONF"' EXIT

copia() { curl -s --max-time 60 -K "$CONF" "ftp://$IP$1" -o "$2"; }   # RETR: solo lettura

if ! curl -s --max-time 15 -K "$CONF" "ftp://$IP/" >/dev/null; then
    echo "Il pannello non ha accettato l'accesso, oppure non risponde."
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi

# Registro degli allarmi: tutti i file.
for f in $(curl -s --max-time 15 -K "$CONF" --list-only "ftp://$IP/eventlog/" | tr -d '\r'); do
    copia "/eventlog/$f" "$DEST/eventlog/$f"
done
copia /recipe/recipe.db "$DEST/recipe.db"

# Memoria: tre copie a 3 minuti di distanza.
for giro in 1 2 3; do
    ora=$(date '+%H%M%S')
    copia /recipe/recipe.rcp   "$DEST/recipe_${giro}_$ora.rcp"
    copia /recipe/recipe_a.rcp "$DEST/recipe_a_${giro}_$ora.rcp"
    echo "Copia $giro di 3 fatta alle $(date '+%H:%M:%S')"
    [ $giro -lt 3 ] && sleep 180
done

echo
echo "Fatto. Sulla Scrivania c'è la cartella pannello-memoria: comprimila (clic destro → Comprimi) e mandala."
read -n 1 -s -r -p "Premi un tasto per chiudere."
