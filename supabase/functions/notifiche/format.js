// Formati in italiano, con il punto delle migliaia sempre presente (1.430,00 €).
const formatoEuro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const formatoNumero = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2, useGrouping: 'always' });
const formatoUnDecimale = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 2 });

export const euro = v => formatoEuro.format(Number(v) || 0);
export const numero = v => formatoNumero.format(Number(v) || 0);
export const quantita = (v, unita) => `${numero(v)}\u00a0${unita}`;   // spazio unificatore: numero e unità restano sulla stessa riga
export const ph = v => (v === null || v === undefined || v === '') ? '–' : formatoUnDecimale.format(Number(v));

/// Legge un numero scritto con la virgola o con il punto. Restituisce null se vuoto.
export function leggiNumero(testo) {
    if (testo === null || testo === undefined) return null;
    const pulito = String(testo).trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    if (pulito === '' || pulito === '-') return null;
    const valore = Number(pulito);
    return Number.isFinite(valore) ? valore : null;
}

/// Numero da mostrare in un campo di testo modificabile.
export const numeroCampo = v => (v === null || v === undefined || v === '') ? '' : String(v).replace('.', ',');

// ---- Date ------------------------------------------------------------
// Le date senza ora sono stringhe "AAAA-MM-GG": le trattiamo come giorni locali.
export function giorno(valore) {
    if (!valore) return null;
    if (valore instanceof Date) return new Date(valore.getFullYear(), valore.getMonth(), valore.getDate());
    if (/^\d{4}-\d{2}-\d{2}$/.test(valore)) {
        const [a, m, g] = valore.split('-').map(Number);
        return new Date(a, m - 1, g);
    }
    const d = new Date(valore);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function oggiISO() { return isoGiorno(new Date()); }

export function isoGiorno(data) {
    const d = giorno(data);
    const due = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}`;
}

export function aggiungiGiorni(data, n) {
    const d = giorno(data); d.setDate(d.getDate() + n); return d;
}

export function aggiungiMesi(data, n) {
    const d = giorno(data); const g = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(g, ultimo));
    return d;
}

export function giorniTra(da, a) {
    return Math.round((giorno(a) - giorno(da)) / 86_400_000);
}

export const giorniTrascorsi = data => giorniTra(data, new Date());

const fData = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const fDataBreve = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
const fDataTabella = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: '2-digit', year: '2-digit' });
const fOra = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const fDataOra = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Spazi unificatori nelle date: "10 gen 2027" non si spezza a fine riga.
const unisci = t => t.replace(/ /g, '\u00a0');
export const data = v => v ? unisci(fData.format(giorno(v))) : '–';
const fDataBreveAnno = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
/// Date, tre forme (come nelle app Apple): dataBreve nelle liste ("9 dic", con l'anno solo se non è quest'anno),
/// data nei dettagli ("9 dicembre 2026"), dataTabella solo nelle tabelle ("9/12/26").
export const dataBreve = v => {
    if (!v) return '–';
    const d = giorno(v);
    return unisci((d.getFullYear() === new Date().getFullYear() ? fDataBreveAnno : fDataBreve).format(d));
};
export const dataTabella = v => v ? fDataTabella.format(giorno(v)) : '–';
export const ora = v => v ? fOra.format(new Date(v)) : '–';
export const dataOra = v => v ? fDataOra.format(new Date(v)) : '–';

/// Preposizione articolata davanti a una data: "il 20 dic" ma "l’8 dic", "dall’11 gen", "dell’1 mar".
export function art(prep, testo) {
    if (!/^(1|8|11)(\D|$)/.test(String(testo))) return `${prep} ${testo}`;
    const elisa = { il: 'l’', Il: 'L’', dal: 'dall’', Dal: 'Dall’', del: 'dell’', al: 'all’', nel: 'nell’' }[prep];
    return elisa ? elisa + testo : `${prep} ${testo}`;
}

/// "1 h 20 min" a partire da millisecondi.
export function durata(ms) {
    const minuti = Math.max(0, Math.round(ms / 60000));
    const giorni = Math.floor(minuti / 1440), h = Math.floor((minuti % 1440) / 60), m = minuti % 60;
    // Oltre un giorno: "2 g 3 h" (i minuti non servono più).
    if (giorni > 0) return h ? `${giorni} g ${h} h` : `${giorni} g`;
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/// Cronometro "1:02:03".
export function cronometro(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const due = n => String(n).padStart(2, '0');
    return `${h}:${due(m)}:${due(sec)}`;
}

export function dimensioneFile(byte) {
    if (!byte) return '';
    if (byte < 1024 * 1024) return `${numero(byte / 1024)} KB`;
    return `${numero(byte / 1024 / 1024)} MB`;
}

/// Etichette brevi per gli assi dei grafici: "12 dic" oppure, per periodi lunghi, "dic 26".
const fGiornoMese = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fMeseAnno = new Intl.DateTimeFormat('it-IT', { month: 'short', year: '2-digit' });
export const giornoMese = d => fGiornoMese.format(new Date(d));
export const meseAnno = d => fMeseAnno.format(new Date(d));
