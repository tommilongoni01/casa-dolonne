#!/bin/bash
# Casa Dolonne – controllo del pannello K-TOUCH della pompa di calore (192.168.1.12). SOLA LETTURA.
# Si apre con un doppio clic (la prima volta: clic destro → Apri) su un Mac collegato al Wi-Fi dello chalet.
# Non usa password, non fa login, non preme niente sul pannello:
#  1. guarda quali "porte" del pannello rispondono (FTP, web, VNC, Modbus…);
#  2. legge la presentazione che il pannello manda da solo (FTP e VNC dicono chi sono appena ci si collega);
#  3. scarica l'inizio della sua pagina web, per capire il modello.
# Il risultato finisce sulla Scrivania: pannello-pdc.txt

IP="192.168.1.12"
RISULTATO="$HOME/Desktop/pannello-pdc.txt"
clear
echo "Casa Dolonne – il pannello della pompa di calore (sola lettura)"
echo

if ! ping -c 1 -t 2 "$IP" >/dev/null 2>&1; then
    echo "Il pannello ($IP) non risponde: il Mac è collegato al Wi-Fi dello chalet?"
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi

{
    echo "Casa Dolonne – pannello della pompa di calore ($IP), controllato il $(date '+%d/%m/%Y alle %H:%M')"
    echo
    echo "== Porte aperte =="
    for p in 21 22 23 80 443 502 4840 5800 5900 5901 8000 8080 8081 8443 9999 20248 44818 48000; do
        nc -z -G 1 -w 1 "$IP" $p >/dev/null 2>&1 && echo "porta $p aperta"
    done
    echo
    echo "== Presentazione FTP (se c'è) =="
    nc -G 2 -w 3 "$IP" 21 < /dev/null 2>/dev/null | head -3
    echo
    echo "== Presentazione VNC (solo il saluto iniziale, nessuna password inviata) =="
    # Il pannello saluta con la sua versione; rispondiamo con la stessa versione e lui elenca
    # i tipi di accesso che accetta (1 = senza password, 2 = con password). Poi ci si scollega.
    printf 'RFB 003.008\n' | nc -G 2 -w 3 "$IP" 5900 2>/dev/null | xxd | head -4
    echo
    echo "== Intestazioni della pagina web =="
    curl -s -I --max-time 5 "http://$IP/" | tr -d '\r'
    echo
    echo "== Inizio della pagina web =="
    curl -s --max-time 5 "http://$IP/" | head -c 3000
    echo
} > "$RISULTATO"

echo
cat "$RISULTATO"
echo
echo "Fatto. Il risultato è sulla Scrivania: pannello-pdc.txt"
read -n 1 -s -r -p "Premi un tasto per chiudere."
