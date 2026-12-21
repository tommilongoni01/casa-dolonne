// Meteo di Dolonne (Courmayeur) da Open-Meteo: servizio gratuito, senza chiavi, che riceve solo le coordinate del paese.
// Le previsioni restano salvate sul dispositivo per un'ora (e si vedono anche senza rete).
import { reactive } from 'vue';
import { db, salva } from './store.js';

const LATITUDINE = 45.795, LONGITUDINE = 6.957;
const CHIAVE = 'meteoDolonne', DURATA = 60 * 60 * 1000;
/// Sotto questa minima (°C) scatta l'avviso gelo.
export const SOGLIA_GELO = 0;

export const meteo = reactive({ dati: null, errore: false });

/// Codici meteo WMO → descrizione e simbolo.
const CODICI = [
    [[0], 'Sereno', 'sole'], [[1], 'Poco nuvoloso', 'soleNuvola'], [[2], 'Parzialmente nuvoloso', 'soleNuvola'], [[3], 'Coperto', 'nuvola'],
    [[45, 48], 'Nebbia', 'nebbia'], [[51, 53, 55, 56, 57], 'Pioviggine', 'pioggia'], [[61, 63, 65, 66, 67, 80, 81, 82], 'Pioggia', 'pioggia'],
    [[71, 73, 75, 77, 85, 86], 'Neve', 'neve'], [[95, 96, 99], 'Temporale', 'temporale']
];
export function descriviTempo(codice) {
    const c = CODICI.find(([codici]) => codici.includes(codice));
    return c ? { testo: c[1], icona: c[2] } : { testo: '', icona: 'nuvola' };
}

function leggiCache() {
    try { return JSON.parse(localStorage.getItem(CHIAVE)); } catch { return null; }
}

/// Scarica le previsioni (al massimo una volta all'ora).
export async function aggiornaMeteo(forza = false) {
    const cache = leggiCache();
    if (cache) meteo.dati = cache;
    if (!forza && cache && Date.now() - cache.scaricato < DURATA) return;
    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${LATITUDINE}&longitude=${LONGITUDINE}`
            + '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum'
            + '&timezone=Europe%2FRome&forecast_days=7&elevation=1210';
        const r = await fetch(url);
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        const giorni = j.daily.time.map((data, i) => ({
            data, codice: j.daily.weather_code[i], max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i],
            pioggia: j.daily.precipitation_sum[i], neve: j.daily.snowfall_sum[i]
        }));
        meteo.dati = { scaricato: Date.now(), ora: { temperatura: j.current.temperature_2m, codice: j.current.weather_code }, giorni };
        meteo.errore = false;
        localStorage.setItem(CHIAVE, JSON.stringify(meteo.dati));
    } catch {
        meteo.errore = !meteo.dati;
    }
}

/// Giorni dei prossimi tre con la minima sotto la soglia di gelo.
export function giorniGelo(giorni = 3) {
    return (meteo.dati?.giorni ?? []).slice(0, giorni).filter(g => g.min < SOGLIA_GELO);
}

// ---------------------------------------------------------------------
// Controlli da fare quando gela (condivisi con la famiglia nella tabella "impostazioni")
// ---------------------------------------------------------------------
const CONTROLLI_PREDEFINITI = ['Verifica grondaie', 'Verifica pannelli solari'];
const rigaGelo = () => db.impostazioni?.find(r => r.chiave === 'gelo') ?? null;
export const controlliGelo = () => rigaGelo()?.valore?.voci ?? CONTROLLI_PREDEFINITI;
/// Controlli già fatti per l'ondata di gelo che comincia nel giorno indicato (AAAA-MM-GG).
export const spunteGelo = giorno => rigaGelo()?.valore?.spunte?.[giorno] ?? [];

async function salvaGelo(modifica) {
    const riga = rigaGelo(), valore = { voci: controlliGelo(), spunte: {}, ...(riga?.valore ?? {}) };
    await salva('impostazioni', { ...(riga ?? {}), id: riga?.id, chiave: 'gelo', valore: modifica(valore) });
}
export async function segnaControllo(giorno, voce, fatto) {
    await salvaGelo(v => {
        const attuali = new Set(v.spunte?.[giorno] ?? []);
        if (fatto) attuali.add(voce); else attuali.delete(voce);
        // Si tengono solo le spunte delle ultime ondate di gelo.
        const spunte = Object.fromEntries(Object.entries({ ...(v.spunte ?? {}), [giorno]: [...attuali] }).sort().slice(-10));
        return { ...v, spunte };
    });
}
export async function salvaControlliGelo(voci) { await salvaGelo(v => ({ ...v, voci })); }

/// Temperatura sotto zero scritta per bene: "−0,3 °C" invece di "0 °C" (che non sembrerebbe gelo).
export const gradiGelo = v => `${v < 0 ? '−' : ''}${Math.abs(v) < 1 ? Math.abs(v).toFixed(1).replace('.', ',') : Math.round(Math.abs(v))} °C`;

/// Periodi di gelo consecutivi nei prossimi giorni: [{ dal, al, min }].
export function periodiGelo(giorni = 7) {
    const periodi = [];
    (meteo.dati?.giorni ?? []).slice(0, giorni).forEach((g, i, tutti) => {
        if (g.min >= SOGLIA_GELO) return;
        const ultimo = periodi.at(-1);
        if (ultimo && tutti[i - 1]?.data === ultimo.al) { ultimo.al = g.data; ultimo.min = Math.min(ultimo.min, g.min); }
        else periodi.push({ dal: g.data, al: g.data, min: g.min });
    });
    return periodi;
}

// ---------------------------------------------------------------------
// Temperature medie giornaliere passate (per i gradi-giorno del riscaldamento)
// ---------------------------------------------------------------------
const CHIAVE_MEDIE = 'meteoDolonne.medie';
/// Gradi-giorno: per ogni giorno quanto la media esterna resta sotto i 20 °C (come la norma italiana).
export const BASE_GRADI_GIORNO = 20;
export const gradiGiorno = media => Math.max(0, BASE_GRADI_GIORNO - media);

/// Temperature medie di Dolonne dal giorno "da" a ieri ({ 'AAAA-MM-GG': °C }), dall'archivio di Open-Meteo
/// (gli ultimi giorni dalle previsioni con past_days). Restano in memoria sul dispositivo: si scaricano solo i giorni mancanti.
export async function temperatureMedie(da) {
    let medie = {};
    try { medie = JSON.parse(localStorage.getItem(CHIAVE_MEDIE)) ?? {}; } catch { medie = {}; }
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const ieri = new Date(); ieri.setDate(ieri.getDate() - 1);
    const inizio = new Date(da);
    const mancanti = [];
    for (let d = new Date(inizio); d <= ieri; d.setDate(d.getDate() + 1)) if (medie[iso(d)] === undefined) mancanti.push(iso(d));
    if (!mancanti.length) return medie;
    const metti = j => (j?.daily?.time ?? []).forEach((t, i) => { const v = j.daily.temperature_2m_mean[i]; if (v !== null && t <= iso(ieri)) medie[t] = v; });
    const base = `latitude=${LATITUDINE}&longitude=${LONGITUDINE}&daily=temperature_2m_mean&timezone=Europe%2FRome&elevation=1210`;
    try {
        // Archivio (arriva fino a circa 5 giorni fa) per i giorni più vecchi…
        const limiteArchivio = new Date(); limiteArchivio.setDate(limiteArchivio.getDate() - 6);
        if (mancanti[0] <= iso(limiteArchivio)) {
            const r = await fetch(`https://archive-api.open-meteo.com/v1/archive?${base}&start_date=${mancanti[0]}&end_date=${iso(limiteArchivio)}`);
            if (r.ok) metti(await r.json());
        }
        // …e gli ultimi giorni dalle previsioni (past_days).
        const r2 = await fetch(`https://api.open-meteo.com/v1/forecast?${base}&past_days=14&forecast_days=1`);
        if (r2.ok) metti(await r2.json());
        localStorage.setItem(CHIAVE_MEDIE, JSON.stringify(medie));
    } catch { /* senza rete si usano i giorni già in memoria */ }
    return medie;
}
