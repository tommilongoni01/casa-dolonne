// Tasto "Aggiorna" e nuove versioni dell'app, senza doverla chiudere e riaprire.
//
// Tasto: chiede alla scheda dello chalet di rileggere subito caldaia, luci e pompa di calore (la scheda controlla
// ogni 20 secondi, aggiornamento 50), rilegge il fotovoltaico, ricarica i dati e, se c'è, carica la nuova versione.
// Nuova versione: quando si apre l'app o ci si torna, se è stata pubblicata una versione nuova la pagina si ricarica
// da sola, ma non mentre è aperto un modulo (un foglio): in quel caso al ritorno successivo o con il tasto.
import { reactive } from 'vue';
import { backend } from './backend.js';
import { stato, caricaTutto } from './store.js';

export const aggiornamento = reactive({ inCorso: false, fatto: null });

let registrazione = null;
let nuovaVersione = false;
const inizio = Date.now();
const moduloAperto = () => !!document.querySelector('.foglio');
const attendi = ms => new Promise(r => setTimeout(r, ms));

export function registraServizio() {
    if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
    let controllore = navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(r => { registrazione = r; }).catch(() => {});
    // Il servizio offline nuovo prende il posto del vecchio: è uscita una versione nuova.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        const prima = controllore;
        controllore = navigator.serviceWorker.controller;
        // Primo avvio, oppure appena aperta: i file sono già stati presi dalla rete, quindi sono già i nuovi.
        if (!prima || Date.now() - inizio < 10000) return;
        nuovaVersione = true;
        if (!moduloAperto()) location.reload();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (nuovaVersione && !moduloAperto()) return location.reload();
        registrazione?.update().catch(() => {});
    });
}

/// C'è una versione nuova dell'app? (la scarica e, se c'è, ricarica la pagina)
async function controllaVersione() {
    if (!registrazione) return false;
    try { await registrazione.update(); } catch { return false; }
    if (!nuovaVersione && !registrazione.installing && !registrazione.waiting) return false;
    await attendi(1500);   // il tempo di attivarsi (skipWaiting)
    location.reload();
    return true;
}

/// Tasto Aggiorna: letture nuove da tutti gli impianti e, se c'è, la versione nuova dell'app.
export async function aggiornaTutto() {
    if (aggiornamento.inCorso || !stato.utente) return;
    aggiornamento.inCorso = true;
    try {
        if (await controllaVersione()) return;
        let errore = null;
        await backend.aggiornaLetture(1).catch(e => { errore = e; });
        await caricaTutto();
        if (errore) throw new Error('Dati ricaricati, ma gli impianti non si possono rileggere adesso (' + errore.message + ')');
        // Il fotovoltaico risponde in pochi secondi; la scheda dello chalet entro 20 s, poi legge caldaia e luci
        // (qualche secondo) e la pompa di calore (fino a un minuto). I dati arrivano anche da soli (in tempo reale):
        // queste ricariche servono solo a non perderne nessuno.
        await attendi(8000);
        await backend.aggiornaLetture(2).catch(() => {});
        await caricaTutto();
        for (const ms of [20000, 25000, 30000]) { await attendi(ms); await caricaTutto(); }
        aggiornamento.fatto = new Date();
    } finally {
        aggiornamento.inCorso = false;
    }
}
