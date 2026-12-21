// Notifiche push sull'iPhone: iscrizione di questo dispositivo, prova e chiavi (VAPID).
// Su iPhone funzionano solo con l'app aggiunta alla schermata Home (Condividi → Aggiungi alla schermata Home).
// La funzione Supabase "notifiche" controlla gli avvisi e invia le notifiche (vedi supabase/aggiornamento-45-notifiche.sql).
import { db, stato, salva } from './store.js';
import { backend } from './backend.js';

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const daB64url = testo => Uint8Array.from(atob(testo.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - testo.length % 4) % 4)), c => c.charCodeAt(0));

/// Chiave pubblica salvata dagli editor nelle impostazioni condivise.
export const chiavePubblica = () => db.impostazioni.find(r => r.chiave === 'vapid_pubblica')?.valore?.chiave ?? '';

/// 'nonSupportate' | 'daInstallare' (iPhone fuori dalla schermata Home) | 'bloccate' | 'attive' | 'spente'
export async function statoNotifiche() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return standalone || !/iP(hone|ad)/.test(navigator.userAgent) ? 'nonSupportate' : 'daInstallare';
    if (Notification.permission === 'denied') return 'bloccate';
    const reg = await navigator.serviceWorker.getRegistration();
    return (await reg?.pushManager.getSubscription()) ? 'attive' : 'spente';
}

/// Chiede il permesso e iscrive questo dispositivo.
export async function attivaNotifiche() {
    const chiave = chiavePubblica();
    if (!chiave) throw new Error('Le notifiche non sono ancora configurate (manca la chiave pubblica).');
    if (await Notification.requestPermission() !== 'granted') throw new Error('Permesso negato: si riattiva da Impostazioni dell’iPhone → Notifiche → Casa Dolonne.');
    const reg = await navigator.serviceWorker.ready;
    const iscrizione = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: daB64url(chiave) });
    const j = iscrizione.toJSON();
    await backend.salvaIscrizione({ email: stato.utente?.email ?? '', endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
                                    dispositivo: /iPad/.test(navigator.userAgent) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : 'Browser' });
}

export async function disattivaNotifiche() {
    const reg = await navigator.serviceWorker.getRegistration();
    const iscrizione = await reg?.pushManager.getSubscription();
    if (!iscrizione) return;
    await backend.togliIscrizione(iscrizione.endpoint).catch(() => {});
    await iscrizione.unsubscribe();
}

/// Notifica di prova su questo dispositivo (passa dalla funzione Supabase, come quelle vere).
export const provaNotifica = () => backend.invoca('notifiche', { prova: true });
/// Dopo una segnalazione di guasto: controllo subito, senza aspettare il giro dei 15 minuti.
export const controllaSubito = () => backend.invoca('notifiche', {}).catch(() => {});

/// Crea una coppia di chiavi VAPID nel browser: la pubblica si salva nelle impostazioni condivise,
/// la privata si mostra una volta sola per copiarla nei Secrets della funzione (non viene salvata da nessuna parte).
export async function generaChiavi() {
    const coppia = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pubblica = b64url(await crypto.subtle.exportKey('raw', coppia.publicKey));
    const privata = (await crypto.subtle.exportKey('jwk', coppia.privateKey)).d;
    const segreto = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const riga = db.impostazioni.find(r => r.chiave === 'vapid_pubblica');
    await salva('impostazioni', { ...(riga ?? {}), chiave: 'vapid_pubblica', valore: { chiave: pubblica } });
    return { pubblica, privata, segreto };
}
