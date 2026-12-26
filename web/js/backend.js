// Accesso ai dati: Supabase (dati condivisi), modalità prova (localStorage) oppure un backup aperto in sola lettura.
// Entrambi espongono la stessa interfaccia, così il resto dell'app non sa dove sono i dati.
import { CONFIG } from './config.js';

export const TABELLE = [
    'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
    'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua',
    'svuotamenti_cenere', 'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
    'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato', 'chiusura_voci', 'luci', 'pdc_stato',
    'contatori', 'letture_contatori', 'bollette_acqua'
];

/// Tabelle con lo storico lungo: non si caricano all'avvio ma per periodo (leggiDal) e vanno nel backup.
export const TABELLE_STORICO = ['caldaia_letture', 'luci_eventi', 'pdc_letture'];

const BUCKET = 'file';

export function nuovoId() {
    return crypto.randomUUID ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
}

// Chiave della tabella "membri" è l'email, per le altre è l'id.
const chiave = tabella => tabella === 'membri' ? 'email' : 'id';

// Supabase restituisce al massimo 1000 righe per richiesta: le tabelle che crescono (letture del silo ogni 3 ore,
// storico della caldaia, eventi delle luci) si leggono a pagine, in un ordine stabile, finché arrivano tutte.
const PAGINA = 1000;
// Colonne del fotovoltaico senza la curva (se se ne aggiungono altre alla tabella, vanno aggiunte anche qui).
const COLONNE_FV = 'giorno, kwh, autoconsumo, immessa, prelevata, consumo, carica, scarica, picco_kw, aggiornato';
const CHIAVE_PRIMARIA = { membri: 'email', fotovoltaico_giorni: 'giorno', fotovoltaico_mesi: 'mese', caldaia_variabili: 'chiave', luci: 'act_id' };
async function tuttaLaTabella(costruisci) {
    const righe = [];
    for (let da = 0; ; da += PAGINA) {
        const { data, error } = await costruisci().range(da, da + PAGINA - 1);
        if (error) throw new Error(error.message);
        righe.push(...(data ?? []));
        if (!data || data.length < PAGINA) return righe;
    }
}

// ---------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------
function creaSupabase() {
    const client = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseChiave, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'casaDolonne.sessione' }
    });
    const cacheUrl = new Map();

    const controlla = ({ data, error }) => {
        if (error) throw new Error(error.message);
        return data;
    };

    return {
        modo: 'supabase',
        async sessione() {
            const { data } = await client.auth.getSession();
            return data.session ? { email: data.session.user.email.toLowerCase() } : null;
        },
        async inviaCodice(email) {
            controlla(await client.auth.signInWithOtp({ email, options: { shouldCreateUser: true } }));
        },
        async verificaCodice(email, codice) {
            controlla(await client.auth.verifyOtp({ email, token: codice, type: 'email' }));
        },
        async esci() {
            await client.auth.signOut();
        },
        async leggi(tabella, completa = false) {
            if (tabella === 'fotovoltaico_giorni' && !completa) {
                // La curva di potenza (288 valori al giorno) pesa più di tutto il resto: all'avvio solo quella degli ultimi
                // giorni; le altre si scaricano quando si apre quel giorno (curvaFotovoltaico).
                const recenti = f => f.toISOString().slice(0, 10), da = recenti(new Date(Date.now() - 2 * 86400000));
                const [tutti, ultimi] = await Promise.all([
                    tuttaLaTabella(() => client.from(tabella).select(COLONNE_FV).order('giorno')),
                    tuttaLaTabella(() => client.from(tabella).select('giorno, curva').gte('giorno', da).order('giorno'))
                ]);
                const curve = new Map(ultimi.map(r => [r.giorno, r.curva]));
                return tutti.map(r => curve.has(r.giorno) ? { ...r, curva: curve.get(r.giorno) } : r);
            }
            return tuttaLaTabella(() => client.from(tabella).select('*').order(CHIAVE_PRIMARIA[tabella] ?? 'id'));
        },
        async curvaFotovoltaico(giorno) {
            return controlla(await client.from('fotovoltaico_giorni').select('curva').eq('giorno', giorno).maybeSingle())?.curva ?? [];
        },
        /// Righe con colonna >= da (es. letture degli ultimi 7 giorni), in ordine.
        async leggiDal(tabella, colonna, da) {
            return tuttaLaTabella(() => client.from(tabella).select('*').gte(colonna, da).order(colonna).order('id'));
        },
        /// Storico della caldaia diradato dal server (aggiornamento 47): una lettura ogni "minuti" minuti.
        async storico(da, minuti) {
            return tuttaLaTabella(() => client.rpc('caldaia_storico', { da, minuti }).order('momento').order('id'));
        },
        /// Spazio usato e ultimi dati arrivati (Impostazioni → Stato del sistema).
        async statoSistema() { return controlla(await client.rpc('stato_sistema')); },
        /// Tasto Aggiorna (aggiornamento 50): fase 1 chiede alla scheda dello chalet di rileggere tutto e rilegge il
        /// fotovoltaico; fase 2, qualche secondo dopo, salva la risposta di FusionSolar appena arrivata.
        async aggiornaLetture(fase = 1) { return controlla(await client.rpc('letture_aggiorna', { fase })); },
        /// Backup automatici salvati dal server ogni 15 minuti (senza i dati, solo l'elenco), dal più recente.
        async elencoBackupAutomatici() {
            return controlla(await client.from('backup_automatici').select('id, momento, righe').order('momento', { ascending: false }).limit(500));
        },
        async backupAutomatico(id) {
            return controlla(await client.from('backup_automatici').select('momento, dati').eq('id', id).single());
        },
        async salva(tabella, riga) {
            const record = { ...riga };
            if (tabella !== 'membri' && !record.id) record.id = nuovoId();
            const [salvata] = controlla(await client.from(tabella).upsert(record).select());
            return salvata ?? record;
        },
        async salvaMolti(tabella, righe) {
            if (!righe.length) return [];
            const record = righe.map(r => (tabella !== 'membri' && !r.id) ? { ...r, id: nuovoId() } : r);
            return controlla(await client.from(tabella).upsert(record).select());
        },
        async elimina(tabella, id) {
            controlla(await client.from(tabella).delete().eq(chiave(tabella), id));
        },
        /// Chiusura della casa: spuntare e ricominciare lo può fare ogni familiare (funzioni del server),
        /// modificare le voci solo chi può modificare. Il nome di chi spunta lo mette il server.
        /// Notifiche push: iscrizione di questo dispositivo (una riga per endpoint) e funzione che invia.
        async salvaIscrizione(r) { controlla(await client.from('notifiche_iscrizioni').upsert(r, { onConflict: 'endpoint' })); },
        async togliIscrizione(endpoint) { controlla(await client.from('notifiche_iscrizioni').delete().eq('endpoint', endpoint)); },
        async invoca(nome, corpo) {
            const { data, error } = await client.functions.invoke(nome, { body: corpo });
            if (error) {
                // Messaggi comprensibili per i due casi tipici: funzione non raggiungibile o risposta d'errore.
                if (error.name === 'FunctionsFetchError') throw new Error(`La funzione "${nome}" non risponde: controlla in Supabase → Edge Functions che sia distribuita con questo nome.`);
                const testo = await error.context?.text?.().catch(() => '') ?? '';
                throw new Error(error.message + (testo ? ' · ' + testo.slice(0, 200) : ''));
            }
            return data;
        },
        async segnaChiusura(id, fatta) { controlla(await client.rpc('chiusura_segna', { voce: id, fatta })); },
        async azzeraChiusura() { controlla(await client.rpc('chiusura_azzera')); },
        async carica(file, percorso) {
            controlla(await client.storage.from(BUCKET).upload(percorso, file, {
                upsert: true, contentType: file.type || undefined
            }));
            return percorso;
        },
        async url(percorso) {
            if (!percorso) return '';
            const salvato = cacheUrl.get(percorso);
            if (salvato && salvato.scade > Date.now()) return salvato.url;
            const dati = controlla(await client.storage.from(BUCKET).createSignedUrl(percorso, 60 * 60 * 6));
            cacheUrl.set(percorso, { url: dati.signedUrl, scade: Date.now() + 1000 * 60 * 60 * 5 });
            return dati.signedUrl;
        },
        async rimuoviFile(percorso) {
            if (percorso) await client.storage.from(BUCKET).remove([percorso]);
        },
        /// Tutti i file dello spazio condiviso (per il backup), cartella per cartella.
        async elencaFile(cartella = '') {
            const elenco = [];
            for (let da = 0; ; da += 1000) {
                const voci = controlla(await client.storage.from(BUCKET).list(cartella, { limit: 1000, offset: da, sortBy: { column: 'name', order: 'asc' } }));
                for (const v of voci) {
                    const percorso = cartella ? `${cartella}/${v.name}` : v.name;
                    // Le cartelle non hanno id; ".emptyFolderPlaceholder" è un segnaposto di Supabase.
                    if (v.id === null) elenco.push(...await this.elencaFile(percorso));
                    else if (v.name !== '.emptyFolderPlaceholder') elenco.push(percorso);
                }
                if (voci.length < 1000) return elenco;
            }
        },
        async scaricaFile(percorso) {
            return controlla(await client.storage.from(BUCKET).download(percorso));
        },
        // Avvisa quando un'altra persona (o un altro dispositivo) modifica una tabella.
        ascolta(callback) {
            const canale = client.channel('casa-dolonne');
            for (const tabella of TABELLE) {
                canale.on('postgres_changes', { event: '*', schema: 'public', table: tabella }, () => callback(tabella));
            }
            canale.subscribe();
            return () => client.removeChannel(canale);
        }
    };
}

// ---------------------------------------------------------------------
// Modalità prova: tutto nel localStorage di questo browser.
// ---------------------------------------------------------------------
function creaProva() {
    const CHIAVE = 'casaDolonne.prova';
    const fileTemporanei = new Map();
    let dati = {};
    try { dati = JSON.parse(localStorage.getItem(CHIAVE) || '{}'); } catch { dati = {}; }
    const scrivi = () => {
        try { localStorage.setItem(CHIAVE, JSON.stringify(dati)); } catch (e) { console.warn('Spazio esaurito', e); }
    };
    const righe = tabella => (dati[tabella] ??= []);

    return {
        modo: 'prova',
        async sessione() { return { email: 'prova@casadolonne' }; },
        async inviaCodice() {},
        async verificaCodice() {},
        async esci() {},
        async leggi(tabella) {
            if (tabella === 'membri' && !righe('membri').length) {
                righe('membri').push({ email: 'prova@casadolonne', nome: 'Prova', ruolo: 'editor' });
            }
            return structuredClone(righe(tabella));
        },
        async leggiDal(tabella, colonna, da) {
            return structuredClone(righe(tabella).filter(r => r[colonna] >= da).sort((a, b) => String(a[colonna]).localeCompare(String(b[colonna]))));
        },
        async salva(tabella, riga) {
            // Copia semplice: i dati dell'app sono "reattivi" e structuredClone non li accetta.
            const record = JSON.parse(JSON.stringify(riga));
            const k = chiave(tabella);
            if (!record[k]) record[k] = nuovoId();
            const elenco = righe(tabella);
            const indice = elenco.findIndex(r => r[k] === record[k]);
            if (indice >= 0) elenco[indice] = { ...elenco[indice], ...record };
            else elenco.push(record);
            scrivi();
            return structuredClone(indice >= 0 ? elenco[indice] : record);
        },
        async salvaMolti(tabella, nuove) {
            const salvate = [];
            for (const riga of nuove) salvate.push(await this.salva(tabella, riga));
            return salvate;
        },
        async elimina(tabella, id) {
            const k = chiave(tabella);
            dati[tabella] = righe(tabella).filter(r => r[k] !== id);
            // Cancellazioni a cascata principali, come nel database vero.
            const figli = {
                sezioni: [['operazioni', 'sezione_id']],
                prodotti: [['movimenti', 'prodotto_id'], ['letture_deposito', 'prodotto_id']],
                operazioni: [['tipologie', 'operazione_id'], ['interventi', 'operazione_id'], ['bollette', 'operazione_id'], ['contatori', 'operazione_id'], ['bollette_acqua', 'operazione_id']],
                contatori: [['letture_contatori', 'contatore_id']]
            }[tabella] ?? [];
            for (const [figlia, campo] of figli) dati[figlia] = righe(figlia).filter(r => r[campo] !== id);
            scrivi();
        },
        async salvaIscrizione() { throw new Error('In modalità prova le notifiche non sono disponibili.'); },
        async togliIscrizione() {},
        async invoca() { throw new Error('In modalità prova le notifiche non sono disponibili.'); },
        async segnaChiusura(id, fatta) {
            const voce = righe('chiusura_voci').find(r => r.id === id);
            if (voce) Object.assign(voce, { fatta_il: fatta ? new Date().toISOString() : null, fatta_da: fatta ? 'Prova' : '' });
            scrivi();
        },
        async azzeraChiusura() {
            for (const voce of righe('chiusura_voci')) Object.assign(voce, { fatta_il: null, fatta_da: '' });
            scrivi();
        },
        async carica(file, percorso) {
            // In prova i file caricati restano solo finché la pagina è aperta.
            fileTemporanei.set(percorso, URL.createObjectURL(file));
            return percorso;
        },
        async url(percorso) {
            if (!percorso) return '';
            return fileTemporanei.get(percorso) ?? (percorso.startsWith('seed/') ? percorso : '');
        },
        async rimuoviFile(percorso) { fileTemporanei.delete(percorso); },
        // In prova i file sono solo quelli iniziali (cartella seed) e quelli caricati finché la pagina è aperta.
        async elencaFile() {
            const percorsi = new Set([...fileTemporanei.keys()]);
            for (const r of [...righe('documenti'), ...righe('contratti')]) for (const p of [r.percorso, r.allegato]) if (p?.startsWith('seed/')) percorsi.add(p);
            return [...percorsi];
        },
        async scaricaFile(percorso) {
            const risposta = await fetch(await this.url(percorso));
            if (!risposta.ok) throw new Error(`File non trovato: ${percorso}`);
            return risposta.blob();
        },
        async aggiornaLetture() { return null; },
        ascolta() { return () => {}; },
        azzera() { dati = {}; scrivi(); }
    };
}

// ---------------------------------------------------------------------
// Backup aperto da un file ZIP: tutto in sola lettura, niente internet.
// ---------------------------------------------------------------------
export const EMAIL_BACKUP = 'backup@casa-dolonne';

function creaBackup(tabelle, file) {
    const url = new Map();
    const solaLettura = async () => { throw new Error('Stai consultando un backup: i dati non si possono modificare.'); };
    return {
        modo: 'backup',
        async sessione() { return { email: EMAIL_BACKUP }; },
        async leggi(tabella) {
            const elenco = structuredClone(tabelle[tabella] ?? []);
            // Chi consulta il backup entra come familiare in sola lettura.
            if (tabella === 'membri') elenco.push({ email: EMAIL_BACKUP, nome: 'Backup', ruolo: 'lettore' });
            return elenco;
        },
        async leggiDal(tabella, colonna, da) {
            return structuredClone((tabelle[tabella] ?? []).filter(r => r[colonna] >= da).sort((a, b) => String(a[colonna]).localeCompare(String(b[colonna]))));
        },
        salva: solaLettura, salvaMolti: solaLettura, elimina: solaLettura, carica: solaLettura, rimuoviFile: solaLettura,
        segnaChiusura: solaLettura, azzeraChiusura: solaLettura, salvaIscrizione: solaLettura, togliIscrizione: solaLettura, invoca: solaLettura,
        inviaCodice: solaLettura, verificaCodice: solaLettura,
        async esci() {},
        async url(percorso) {
            if (!percorso) return '';
            if (!url.has(percorso)) {
                const voce = file.get(percorso);
                if (!voce) throw new Error('Questo file non è nel backup.');
                url.set(percorso, URL.createObjectURL(await voce.blob()));
            }
            return url.get(percorso);
        },
        async elencaFile() { return [...file.keys()]; },
        async scaricaFile(percorso) { return file.get(percorso).blob(); },
        async aggiornaLetture() { return null; },
        ascolta() { return () => {}; }
    };
}

export let backend = CONFIG.supabaseUrl && CONFIG.supabaseChiave ? creaSupabase() : creaProva();

/// Storico della caldaia dal momento "da" (ISO), una lettura ogni "minuti" minuti: basta per i grafici
/// e scarica molto meno di tutte le letture (una ogni 10 minuti). Senza l'aggiornamento 47 si legge tutto e si dirada qui.
export async function storicoCaldaia(da, minuti = 20) {
    if (backend.storico) {
        try { return await backend.storico(da, minuti); } catch (e) { console.warn('Storico diradato non disponibile', e); }
    }
    const passo = minuti * 60000, visti = new Set();
    return (await backend.leggiDal('caldaia_letture', 'momento', da)).filter(l => {
        const b = Math.floor(new Date(l.momento).getTime() / passo);
        if (visti.has(b)) return false;
        visti.add(b);
        return true;
    });
}

/// Passa a consultare un backup (tabelle: { nome: [righe] }, file: Map percorso → { blob() }).
export function usaBackup(tabelle, file) { backend = creaBackup(tabelle, file); }
