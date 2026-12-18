#!/bin/bash
# Casa Dolonne – controllo della rete dello chalet per la pompa di calore Templari. SOLA LETTURA.
# Si apre con un doppio clic (la prima volta: clic destro → Apri) su un Mac collegato al Wi-Fi dello chalet.
# Usa solo strumenti già presenti nel Mac: non serve installare niente.
#
# Cosa fa:
#  1. elenca gli apparecchi della rete di casa (indirizzo e codice della scheda di rete, che dice il produttore);
#  2. guarda quali rispondono come Modbus (porta 502), OPC UA (4840), pagina web (80) o schermo remoto VNC (5900);
#  3. a chi risponde come Modbus chiede la "carta d'identità" (produttore e modello) e legge i primi 20 valori.
# Le richieste Modbus usate sono SOLO di lettura (codici 0x2B, 0x03, 0x04). Nessuna scrittura, nessun comando,
# nessuna password. Il risultato finisce sulla Scrivania: rete-chalet.txt

RISULTATO="$HOME/Desktop/rete-chalet.txt"
clear
echo "Casa Dolonne – controllo della rete dello chalet (sola lettura)"
echo

MIO_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null)
if [ -z "$MIO_IP" ]; then
    echo "Il Mac non sembra collegato a una rete."; read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi
RETE=${MIO_IP%.*}
echo "Rete: $RETE.x (questo Mac è $MIO_IP). Ci vogliono un paio di minuti…"

LAVORO=$(mktemp -d)
# 1. Si "bussa" a tutti gli indirizzi, così la tabella degli apparecchi si riempie.
for i in $(seq 1 254); do ping -c 1 -t 1 "$RETE.$i" >/dev/null 2>&1 & done; wait

# 2. Porte aperte (solo apertura della connessione, niente dati inviati).
controlla() {
    local ip=$1 porte=""
    for p in 502 4840 80 5900; do nc -z -G 1 -w 1 "$ip" $p >/dev/null 2>&1 && porte="$porte $p"; done
    [ -n "$porte" ] && echo "$ip$porte" > "$LAVORO/$ip"
}
for i in $(seq 1 254); do controlla "$RETE.$i" & if (( i % 40 == 0 )); then wait; fi; done; wait

# 3. Modbus: richieste di sola lettura.
modbus() {  # ip, byte della richiesta in esadecimale → risposta in esadecimale
    printf "$(echo "$2" | sed 's/../\\x&/g')" | nc -G 2 -w 2 "$1" 502 2>/dev/null | xxd -p | tr -d '\n'
}
testo() { echo "$1" | xxd -r -p | LC_ALL=C tr -c '[:print:]' ' ' | tr -s ' '; }

{
    echo "Casa Dolonne – rete dello chalet controllata il $(date '+%d/%m/%Y alle %H:%M') da $MIO_IP"
    echo
    echo "== Apparecchi trovati (indirizzo e codice della scheda di rete) =="
    arp -an | grep "($RETE\." | grep -v incomplete | sed 's/^? //'
    echo
    echo "== Porte aperte (502 Modbus · 4840 OPC UA · 80 pagina web · 5900 VNC) =="
    cat "$LAVORO"/* 2>/dev/null | sort -t . -k 4 -n || echo "nessuna"
    echo
    for f in "$LAVORO"/*; do
        [ -e "$f" ] || continue
        read -r ip porte < "$f"
        case " $porte " in *" 80 "*)
            titolo=$(curl -s --max-time 4 "http://$ip/" | grep -io '<title>[^<]*' | head -1 | sed 's/<title>//I')
            server=$(curl -s -I --max-time 4 "http://$ip/" | grep -i '^server:' | tr -d '\r')
            echo "Pagina web di $ip: ${titolo:-senza titolo} ${server}";;
        esac
        case " $porte " in *" 502 "*)
            echo
            echo "== Modbus su $ip =="
            for unita in 01 FF 00; do
                id=$(modbus "$ip" "000100000005${unita}2B0E0100")
                [ -n "$id" ] && echo "Identità (unità $unita): $(testo "$id")   [$id]"
                for fc in 03 04; do
                    r=$(modbus "$ip" "000200000006${unita}${fc}00000014")
                    [ -n "$r" ] && echo "Primi 20 valori, funzione $fc (unità $unita): $r"
                done
            done;;
        esac
    done
} > "$RISULTATO"
rm -rf "$LAVORO"

echo
cat "$RISULTATO"
echo
echo "Fatto. Il risultato è sulla Scrivania: rete-chalet.txt"
read -n 1 -s -r -p "Premi un tasto per chiudere."
