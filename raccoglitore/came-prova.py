#!/usr/bin/env python3
"""Prova di lettura delle luci CAME Domotic (server ETI/Domo) per Casa Dolonne. SOLA LETTURA.

Da lanciare sul Mac quando è collegato alla rete dello chalet:
    python3 came-prova.py              (server 192.168.1.35)
    python3 came-prova.py 192.168.1.x  (altro indirizzo)

Chiede nome utente e password dell'app CAME (non li salva da nessuna parte), legge l'elenco delle luci
con il loro stato e lo salva in ~/.casa-dolonne/came-luci.json (file privato, non va su GitHub).

Il server CAME riceve tutte le richieste con POST, anche le letture: per questo il programma accetta
SOLO i comandi di accesso, di elenco delle luci e di uscita (vedi COMANDI_PERMESSI). Qualsiasi altro
comando (per esempio accendere o spegnere) viene bloccato prima di partire.
"""
import getpass, json, sys, urllib.error, urllib.parse, urllib.request
from pathlib import Path

IP = sys.argv[1] if len(sys.argv) > 1 else '192.168.1.35'
URL = f'http://{IP}/domo/'
CARTELLA = Path.home() / '.casa-dolonne'

COMANDI_PERMESSI = {'sl_registration_req', 'sl_logout_req'}
LETTURE_PERMESSE = {'nested_light_list_req', 'light_list_req'}


def invia(comando):
    """Invia un comando al server CAME, solo se è tra quelli di sola lettura."""
    sl = comando.get('sl_cmd')
    if sl == 'sl_data_req':
        nome = comando.get('sl_appl_msg', {}).get('cmd_name')
        if nome not in LETTURE_PERMESSE:
            raise PermissionError(f'comando non permesso: {nome}')
    elif sl not in COMANDI_PERMESSI:
        raise PermissionError(f'comando non permesso: {sl}')
    corpo = urllib.parse.urlencode({'command': json.dumps(comando)}).encode()
    with urllib.request.urlopen(urllib.request.Request(URL, data=corpo, method='POST'), timeout=10) as r:
        return json.loads(r.read().decode('utf-8', 'replace'))


def main():
    try:
        urllib.request.urlopen(f'http://{IP}/', timeout=4)
    except urllib.error.HTTPError:
        pass                                   # risponde (anche con un errore): il server c'è
    except OSError as e:
        sys.exit(f'Il server CAME ({IP}) non risponde: sei nella rete dello chalet? ({e})')

    utente = input('Nome utente CAME: ').strip()
    password = getpass.getpass('Password CAME (non si vede mentre scrivi): ')
    accesso = invia({'sl_cmd': 'sl_registration_req', 'sl_login': utente, 'sl_pwd': password})
    cliente = accesso.get('sl_client_id')
    if not cliente:
        sys.exit(f'Accesso non riuscito: {accesso}')

    risposte = {}
    try:
        for nome in ('nested_light_list_req', 'light_list_req'):
            try:
                risposte[nome] = invia({'sl_appl_msg': {'client': cliente, 'cmd_name': nome, 'cseq': 1,
                                                        'topologic_scope': 'plant', 'value': 0},
                                        'sl_appl_msg_type': 'domo', 'sl_client_id': cliente, 'sl_cmd': 'sl_data_req'})
            except Exception as e:   # una delle due può non esistere su questo modello di server
                risposte[nome] = {'errore': str(e)}
    finally:
        try:
            invia({'sl_cmd': 'sl_logout_req', 'sl_client_id': cliente})
        except Exception:
            pass

    CARTELLA.mkdir(exist_ok=True)
    file = CARTELLA / 'came-luci.json'
    file.write_text(json.dumps(risposte, indent=2, ensure_ascii=False), encoding='utf-8')

    # Riassunto: nome della luce e stato (cerca le luci a qualsiasi livello della risposta).
    luci = []
    def cerca(v):
        if isinstance(v, dict):
            if 'name' in v and 'status' in v and ('act_id' in v or 'id' in v):
                luci.append(v)
            for x in v.values():
                cerca(x)
        elif isinstance(v, list):
            for x in v:
                cerca(x)
    cerca(risposte)
    visti = set()
    print(f'\nLuci trovate: {len(luci)}')
    for l in luci:
        chiave = l.get('act_id', l.get('id'))
        if chiave in visti:
            continue
        visti.add(chiave)
        print(f"  {'ACCESA ' if l.get('status') else 'spenta '}  {l.get('name')}  (id {chiave})")
    print(f'\nRisposta completa salvata in {file} (privata: non condividerla, non contiene password).')


if __name__ == '__main__':
    main()
