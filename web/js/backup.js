// Backup di tutti i dati: un file ZIP con
//   dati.json        → tutte le tabelle, per riaprire il backup nell'app (Impostazioni o schermata di accesso)
//   tabelle/*.csv    → un foglio per tabella, da aprire con Numbers o Excel anche senza l'app
//   file/…           → PDF, foto e allegati caricati, con lo stesso percorso che hanno nell'app
//   LEGGIMI.txt      → cosa c'è e come si usa
import { backend, TABELLE, TABELLE_STORICO, usaBackup } from './backend.js';
import { db, stato, salva, caricaTutto } from './store.js';
import { creaZip, leggiZip } from './zip.js';

const VERSIONE = 1;
/// Dopo quanti giorni senza backup compare il promemoria.
export const GIORNI_PROMEMORIA = 30;

/// Ultimo backup salvato (data e autore), condiviso con la famiglia nella tabella "impostazioni".
export function ultimoBackup() {
    const v = db.impostazioni.find(r => r.chiave === 'backup')?.valore;
    return v?.data ? { data: new Date(v.data), autore: v.autore ?? '' } : null;
}

/// Segna che il backup è stato salvato (solo chi può modificare: le impostazioni sono degli editor).
export async function segnaBackup() {
    const riga = db.impostazioni.find(r => r.chiave === 'backup');
    await salva('impostazioni', { ...(riga ? { id: riga.id } : {}), chiave: 'backup',
        valore: { data: new Date().toISOString(), autore: stato.membro?.nome || stato.utente?.email || '' } });
}

// ---------------------------------------------------------------------
// Fogli CSV: separatore ";" e numeri con la virgola, come li aspettano Numbers ed Excel in italiano.
// ---------------------------------------------------------------------
function cella(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v).replace('.', ',');
    if (typeof v === 'boolean') return v ? 'sì' : 'no';
    const testo = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[";\n\r]/.test(testo) ? `"${testo.replace(/"/g, '""')}"` : testo;
}

function csv(righe) {
    const colonne = [...new Set(righe.flatMap(r => Object.keys(r)))];
    // "﻿" all'inizio: Excel riconosce le lettere accentate (UTF-8).
    return '﻿' + [colonne.join(';'), ...righe.map(r => colonne.map(c => cella(r[c])).join(';'))].join('\r\n');
}

const dueCifre = n => String(n).padStart(2, '0');
const giornoFile = d => `${d.getFullYear()}-${dueCifre(d.getMonth() + 1)}-${dueCifre(d.getDate())}`;

function leggimi(creato, autore, tabelle, file, mancanti) {
    const quando = creato.toLocaleString('it-IT', { dateStyle: 'long', timeStyle: 'short' });
    return [
        'CASA DOLONNE – BACKUP DEI DATI',
        `Creato il ${quando}${autore ? ' da ' + autore : ''}.`,
        '',
        'COSA CONTIENE',
        '- dati.json: tutte le informazioni dell\'app (impianti, operazioni, letture, bollette, contratti, contatti, guide…).',
        '- tabelle/: un foglio CSV per ogni tabella. Si apre con Numbers o Excel anche senza l\'app.',
        '- file/: i PDF delle guide, le foto, le fatture e gli allegati, con lo stesso percorso che hanno nell\'app.',
        '',
        'COME RIAPRIRLO NELL\'APP',
        'Apri Casa Dolonne e scegli "Apri un backup" (in Impostazioni → Backup, oppure nella schermata di accesso',
        'se non riesci a entrare). L\'app mostra tutto in sola lettura, senza bisogno di internet né di Supabase.',
        '',
        'NUMERI',
        `${Object.entries(tabelle).map(([t, r]) => `${t}: ${r.length}`).join(' · ')}`,
        `File: ${file}${mancanti.length ? ` (non scaricati: ${mancanti.join(', ')})` : ''}`,
        ''
    ].join('\r\n');
}

/// Percorsi dei file caricati citati nelle tabelle ("cartella/uuid-nome", come li crea caricaFile).
function fileCitati(tabelle) {
    const trovati = new Set();
    const cerca = v => {
        if (typeof v === 'string') { if (/^[\w-]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i.test(v)) trovati.add(v); }
        else if (v && typeof v === 'object') Object.values(v).forEach(cerca);
    };
    cerca(tabelle);
    return trovati;
}

/// Crea il backup completo. avanzamento(testo) racconta a che punto è.
/// Restituisce { blob, nome, file, mancanti }.
export async function creaBackup(avanzamento = () => {}) {
    const creato = new Date(), autore = stato.membro?.nome || stato.utente?.email || '';
    avanzamento('Lettura dei dati…');
    // Si rileggono le tabelle dal server: il backup contiene i dati aggiornati, non quelli in memoria.
    const tabelle = {};
    for (const t of [...TABELLE, ...TABELLE_STORICO]) tabelle[t] = await backend.leggi(t).catch(() => db[t] ?? []);

    avanzamento('Elenco dei file…');
    // I file dello spazio condiviso, più quelli citati nei dati (se per qualche motivo mancassero dall'elenco).
    const percorsi = [...new Set([...await backend.elencaFile(), ...fileCitati(tabelle)])];
    const voci = [], mancanti = [];
    for (const [i, percorso] of percorsi.entries()) {
        avanzamento(`Scaricamento file ${i + 1} di ${percorsi.length}…`);
        try { voci.push({ nome: `file/${percorso}`, dati: await backend.scaricaFile(percorso) }); }
        catch { mancanti.push(percorso); }
    }

    const dati = { app: 'Casa Dolonne', versione: VERSIONE, creato: creato.toISOString(), autore, tabelle, file: percorsi.filter(p => !mancanti.includes(p)) };
    const zip = [
        { nome: 'LEGGIMI.txt', dati: leggimi(creato, autore, tabelle, voci.length, mancanti) },
        { nome: 'dati.json', dati: JSON.stringify(dati) },
        ...Object.keys(tabelle).filter(t => tabelle[t].length).map(t => ({ nome: `tabelle/${t}.csv`, dati: csv(tabelle[t]) })),
        ...voci
    ];
    const blob = await creaZip(zip, (n, totale) => avanzamento(`Creazione dell'archivio ${Math.round(n / totale * 100)}%…`));
    return { blob, nome: `Casa Dolonne backup ${giornoFile(creato)}.zip`, file: voci.length, mancanti };
}

/// Tabelle riempite in automatico (fotovoltaico, caldaia): non sono nei backup automatici perché nessuno le modifica
/// dall'app; nello ZIP di un backup automatico si aggiungono quelle di adesso, così l'app riaperta è completa.
const TABELLE_AUTOMATICHE = ['fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato'];

/// ZIP di un backup automatico del server (stesso formato del backup completo, senza i file allegati).
export async function scaricaBackupAutomatico(id) {
    const { momento, dati: salvati } = await backend.backupAutomatico(id);
    const creato = new Date(momento), autore = 'Backup automatico';
    const tabelle = { ...salvati };
    for (const t of TABELLE_AUTOMATICHE) if (!tabelle[t]) tabelle[t] = await backend.leggi(t).catch(() => []);
    const dati = { app: 'Casa Dolonne', versione: VERSIONE, creato: creato.toISOString(), autore, tabelle, file: [] };
    const zip = [
        { nome: 'LEGGIMI.txt', dati: leggimi(creato, autore, tabelle, 0, []) + '\r\nBACKUP AUTOMATICO: contiene i dati di quel momento, ma non i PDF, le foto e gli allegati\r\n'
            + '(per quelli serve il backup completo). Fotovoltaico e caldaia sono quelli del giorno in cui è stato scaricato.\r\n' },
        { nome: 'dati.json', dati: JSON.stringify(dati) },
        ...Object.keys(tabelle).filter(t => tabelle[t].length).map(t => ({ nome: `tabelle/${t}.csv`, dati: csv(tabelle[t]) }))
    ];
    const ora = `${dueCifre(creato.getHours())}.${dueCifre(creato.getMinutes())}`;
    return { blob: await creaZip(zip), nome: `Casa Dolonne backup automatico ${giornoFile(creato)} ${ora}.zip` };
}

/// Apre un backup (file ZIP scelto dall'utente) e mostra i suoi dati in sola lettura.
export async function apriBackup(file) {
    const voci = await leggiZip(file);
    const json = voci.get('dati.json');
    if (!json) throw new Error('Questo archivio non è un backup di Casa Dolonne (manca dati.json).');
    const dati = JSON.parse(await json.testo());
    if (dati.app !== 'Casa Dolonne' || !dati.tabelle) throw new Error('Questo archivio non è un backup di Casa Dolonne.');
    const file_ = new Map([...voci].filter(([nome]) => nome.startsWith('file/')).map(([nome, voce]) => [nome.slice('file/'.length), voce]));
    usaBackup(dati.tabelle, file_);
    stato.modo = 'backup';
    stato.backup = { creato: new Date(dati.creato), autore: dati.autore ?? '' };
    stato.errore = '';
    stato.utente = await backend.sessione();
    await caricaTutto();
}

/// Salva il file: su iPhone e iPad con il foglio di condivisione ("Salva su File"), altrove come download.
/// Va chiamata subito dopo un tocco (Safari permette la condivisione solo in risposta a un gesto).
export async function salvaFile(blob, nome) {
    const file = new File([blob], nome, { type: 'application/zip' });
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (ios && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: nome }); return true; }
        catch (e) { if (e.name === 'AbortError') return false; }
    }
    const url = URL.createObjectURL(file);
    const a = Object.assign(document.createElement('a'), { href: url, download: nome });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
}
