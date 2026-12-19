#!/bin/bash
# Casa Dolonne – prova di lettura delle luci CAME Domotic. SOLA LETTURA.
# Si apre con un doppio clic (la prima volta: clic destro → Apri) su un Mac collegato al Wi-Fi dello chalet.
# Usa solo strumenti già presenti nel Mac (curl e osascript): non serve installare niente.
#
# Invia al server CAME soltanto questi comandi, scritti qui sotto e non modificabili da chi lo usa:
#   accesso (sl_registration_req) → elenco luci (light_list_req / nested_light_list_req) → uscita (sl_logout_req).
# Nessun comando per accendere o spegnere. Utente e password dell'impianto si scrivono qui e non vengono salvati.
# Il risultato (nomi e stato delle luci, niente password) finisce sulla Scrivania: came-luci.txt

IP="192.168.1.35"
URL="http://$IP/domo/"
RISULTATO="$HOME/Desktop/came-luci.txt"

clear
echo "Casa Dolonne – lettura delle luci CAME (sola lettura)"
echo
if ! curl -s -o /dev/null --max-time 5 "http://$IP/"; then
    echo "Il server CAME ($IP) non risponde: il Mac è collegato al Wi-Fi dello chalet?"
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi

echo "Servono utente e password dell'IMPIANTO (quelli scritti nell'app CAME Domotic dentro l'impianto),"
echo "non l'email e la password dell'account CAME. Se nessuno li ha cambiati potrebbero essere quelli di fabbrica (di solito admin / admin)."
echo
# Virgolette e barre nella password: come vanno scritte dentro il testo JSON.
esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
invia() { curl -s --max-time 15 --data-urlencode "command=$1" "$URL"; }

# Fino a tre tentativi, senza dover riaprire il file.
CLIENTE=""
for tentativo in 1 2 3; do
    read -r -p "Nome utente dell'impianto: " UTENTE
    read -r -s -p "Password dell'impianto (non si vede mentre scrivi): " PASSWORD; echo
    ACCESSO=$(invia "{\"sl_cmd\":\"sl_registration_req\",\"sl_login\":\"$(esc "$UTENTE")\",\"sl_pwd\":\"$(esc "$PASSWORD")\"}")
    PASSWORD=""
    CLIENTE=$(printf '%s' "$ACCESSO" | sed -n 's/.*"sl_client_id"[[:space:]]*:[[:space:]]*"\{0,1\}\([^",}]*\).*/\1/p')
    [ -n "$CLIENTE" ] && break
    echo "Accesso rifiutato dal server (utente o password non validi). Risposta: $ACCESSO"
    echo
done
if [ -z "$CLIENTE" ]; then
    echo "Nessun accesso riuscito: servono utente e password dell'impianto dall'installatore."
    read -n 1 -s -r -p "Premi un tasto per chiudere."; exit 1
fi
echo "Accesso riuscito: leggo l'elenco delle luci…"

richiesta() {
    invia "{\"sl_appl_msg\":{\"client\":\"$CLIENTE\",\"cmd_name\":\"$1\",\"cseq\":1,\"topologic_scope\":\"plant\",\"value\":0},\"sl_appl_msg_type\":\"domo\",\"sl_client_id\":\"$CLIENTE\",\"sl_cmd\":\"sl_data_req\"}"
}
LUCI=$(richiesta "light_list_req")
LUCI_PIANI=$(richiesta "nested_light_list_req")
invia "{\"sl_cmd\":\"sl_logout_req\",\"sl_client_id\":\"$CLIENTE\"}" > /dev/null

# Riassunto leggibile: nome e stato di ogni luce trovata nelle risposte.
RIASSUNTO=$(LUCI="$LUCI" LUCI_PIANI="$LUCI_PIANI" osascript -l JavaScript -e '
    ObjC.import("stdlib");
    const testi = [$.getenv("LUCI"), $.getenv("LUCI_PIANI")];
    const luci = new Map();
    const cerca = v => {
        if (Array.isArray(v)) v.forEach(cerca);
        else if (v && typeof v === "object") {
            if ("name" in v && "status" in v) luci.set(v.act_id ?? v.id ?? v.name, v);
            Object.values(v).forEach(cerca);
        }
    };
    for (const t of testi) { try { cerca(JSON.parse(t)); } catch (e) {} }
    [...luci.values()].map(l => (l.status ? "ACCESA  " : "spenta  ") + l.name + "  (id " + (l.act_id ?? l.id ?? "?") + ")").join("\n") || "Nessuna luce riconosciuta: serve la risposta completa qui sotto."
' 2>&1)

{
    echo "Casa Dolonne – luci CAME lette il $(date '+%d/%m/%Y alle %H:%M')"
    echo
    echo "$RIASSUNTO"
    echo
    echo "----- risposta completa: elenco luci -----"
    echo "$LUCI"
    echo
    echo "----- risposta completa: elenco per piani -----"
    echo "$LUCI_PIANI"
} > "$RISULTATO"

echo
echo "$RIASSUNTO"
echo
echo "Fatto. Il risultato è sulla Scrivania: came-luci.txt (contiene solo nomi e stato delle luci)."
read -n 1 -s -r -p "Premi un tasto per chiudere."
