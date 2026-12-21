// Versione da server di web/js/store.js: gli stessi nomi, ma dati semplici caricati dalla funzione.
// "modo: server" esclude gli avvisi che servono solo nell'app (es. promemoria del backup).
export const db = {};
export const stato = { modo: 'server', membro: null };
export const puoModificare = () => false;
