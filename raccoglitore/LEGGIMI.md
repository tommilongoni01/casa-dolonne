# Raccoglitore della caldaia ETA

La caldaia risponde solo nella rete dello chalet. Questo programmino gira su un dispositivo collegato lì (oggi il Mac, in futuro un Raspberry Pi): ogni 10 minuti legge i valori della caldaia **solo in lettura** e li invia a Supabase. Fuori dallo chalet non fa niente.

## Mac

1. Crea la configurazione (la chiave del raccoglitore la restituisce `supabase/aggiornamento-32-caldaia.sql`):
   ```bash
   mkdir -p ~/.casa-dolonne && open -e ~/.casa-dolonne/caldaia.json
   ```
   ```json
   { "supabase_url": "https://….supabase.co", "chiave_pubblica": "sb_publishable_…",
     "chiave_caldaia": "…", "ip_caldaia": "192.168.1.10" }
   ```
2. Prova (legge senza inviare): `python3 ~/Documents/App_Dolonne/raccoglitore/caldaia.py --prova`
3. Avvio automatico ogni 10 minuti: `bash ~/Documents/App_Dolonne/raccoglitore/installa-mac.sh`
   (copia il raccoglitore in `~/.casa-dolonne`, perché macOS non lascia leggere Documenti ai programmi automatici: dopo ogni modifica di `caldaia.py` va rieseguito)
   Per toglierlo: `launchctl bootout gui/$(id -u)/it.casadolonne.caldaia && rm ~/Library/LaunchAgents/it.casadolonne.caldaia.plist`

Registro delle letture: `~/.casa-dolonne/caldaia.log`.

## Sicurezza

- Verso la caldaia solo richieste `GET` (il servizio ETA non ha password e permetterebbe anche di modificare: qui non si fa mai).
- Nessuna porta aperta sul router: è il raccoglitore a contattare Supabase.
- La chiave del raccoglitore permette solo di inviare letture della caldaia. Per cambiarla: in Supabase `delete from vault.secrets where name = 'caldaia_chiave';` e riesegui l'aggiornamento 32.
