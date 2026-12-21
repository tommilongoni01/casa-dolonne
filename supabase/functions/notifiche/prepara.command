#!/bin/zsh
# Copia nella funzione la stessa logica degli avvisi della web app (logic.js, format.js, icone.js),
# con store.js sostituito da una versione da server. Da rilanciare quando cambiano gli avvisi, poi ridistribuire la funzione.
cd "$(dirname "$0")"
WEB=../../../web/js
cp "$WEB/format.js" format.js
cp "$WEB/icone.js" icone.js
cp "$WEB/logic.js" logic.js
echo "Logica copiata: ora ridistribuisci la funzione 'notifiche' (vedi LEGGIMI)."
