#!/bin/bash
# Casa Dolonne – lo storico registrato dal pannello K-TOUCH della pompa di calore (192.168.1.12). SOLA LETTURA.
# Si apre con un doppio clic (la prima volta: clic destro → Apri) su un Mac collegato al Wi-Fi dello chalet.
# Si collega allo scambio file (FTP) del pannello e fa solo due cose: guarda l'elenco delle cartelle e
# scarica una copia dell'ultimo file di ogni registrazione. Non carica, non cancella e non modifica niente.
# La password la digitate voi: non viene salvata da nessuna parte.
# Il risultato finisce sulla Scrivania: cartella "pannello-storico" (elenco.txt + i file scaricati).

IP="192.168.1.12"
DEST="$HOME/Desktop/pannello-storico"
clear
echo "Casa Dolonne – storico del pannello della pompa di calore (sola lettura)"
echo
echo "Utente dello scambio file del pannello: di solito è  uploadhis"
read -r -p "Utente [invio = uploadhis]: " UTENTE
UTENTE=${UTENTE:-uploadhis}
echo "Password: quella per lo storico del pannello. Se nessuno l'ha cambiata è quella di fabbrica, 111111."
read -r -s -p "Password (non si vede mentre scrivi): " PAROLA; echo
echo

rm -rf "$DEST"; mkdir -p "$DEST"
CONF=$(mktemp); chmod 600 "$CONF"
printf 'user = "%s:%s"\n' "$UTENTE" "$PAROLA" > "$CONF"; unset PAROLA
trap 'rm -f "$CONF"' EXIT

# Elenco di una cartella (comando LIST: sola lettura).
elenco() { curl -s --max-time 15 -K "$CONF" "ftp://$IP$1" | tr -d '\r'; }

RADICE=$(elenco /)
if [ -z "$RADICE" ]; then
    echo "Il pannello non ha accettato l'accesso (utente o password diversi), oppure non risponde."
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi

# Esplora le cartelle fino a 3 livelli e annota tutto in elenco.txt.
esplora() {  # cartella, livello
    local cartella=$1 livello=$2 righe nome
    righe=$(elenco "$cartella")
    echo "== $cartella =="; echo "$righe"; echo
    [ "$livello" -ge 3 ] && return
    echo "$righe" | grep '^d' | awk '{print $NF}' | grep -vE '^\.\.?$' | while read -r nome; do
        esplora "$cartella$nome/" $((livello + 1))
    done
}
{
    echo "Casa Dolonne – cartelle del pannello ($IP), lette il $(date '+%d/%m/%Y alle %H:%M')"
    echo
    esplora / 1
} > "$DEST/elenco.txt"

# Scarica l'ultimo file (per nome, cioè per data) di ogni cartella di registrazione dati (comando RETR: sola lettura).
grep '^== .*[Dd]ata[Ll]og' "$DEST/elenco.txt" | sed 's/^== \(.*\) ==$/\1/' | while read -r cartella; do
    ultimo=$(elenco "$cartella" | grep '^-' | awk '{print $NF}' | sort | tail -1)
    [ -z "$ultimo" ] && continue
    nome=$(echo "$cartella$ultimo" | sed 's#^/##; s#/#_#g')
    curl -s --max-time 60 -K "$CONF" "ftp://$IP$cartella$ultimo" -o "$DEST/$nome" && echo "Scaricato: $cartella$ultimo"
done

echo
cat "$DEST/elenco.txt" | head -80
echo
echo "Fatto. Sulla Scrivania c'è la cartella pannello-storico: comprimila (clic destro → Comprimi) e mandala."
read -n 1 -s -r -p "Premi un tasto per chiudere."
