// Funzione "notifiche": controlla gli avvisi della casa e manda le notifiche push agli iPhone iscritti.
// Ogni avviso arriva una volta sola (tabella notifiche_inviate). La chiama pg_cron ogni 15 minuti
// (con l'intestazione x-segreto) e l'app per la notifica di prova.
// Legge soltanto i dati già salvati: nessun comando agli impianti.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { db } from './store.js';
import { avvisi, kgSiloDallaCaldaia, copGiornalieri, caloCop, lettureDeposito, caloSilo } from './logic.js';

const TABELLE = [
    'membri', 'sezioni', 'contatti', 'documenti', 'contratti', 'prodotti', 'movimenti',
    'operazioni', 'tipologie', 'interventi', 'misure_ph', 'processi_acqua',
    'svuotamenti_cenere', 'letture_deposito', 'bollette', 'impostazioni', 'riscaldamento',
    'fotovoltaico_giorni', 'fotovoltaico_stato', 'fotovoltaico_mesi', 'caldaia_variabili', 'caldaia_stato', 'chiusura_voci', 'luci',
    'contatori', 'letture_contatori', 'bollette_acqua'
];
const LATITUDINE = 45.795, LONGITUDINE = 6.957, SOGLIA_GELO = 0;
const MAX_PER_GIRO = 4;   // oltre, un'unica notifica riassuntiva

const env = (k: string) => Deno.env.get(k) ?? '';
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
// Le chiavi si impostano al primo invio: se mancano o sono sbagliate la funzione risponde con un errore chiaro
// invece di non partire proprio (che dal telefono si vede solo come "Failed to send a request").
let chiaviPronte = false;
function preparaChiavi() {
    if (chiaviPronte) return;
    if (!env('VAPID_PUBBLICA') || !env('VAPID_PRIVATA')) throw new Error('Mancano i secrets VAPID_PUBBLICA e VAPID_PRIVATA della funzione.');
    webpush.setVapidDetails(env('SUPABASE_URL'), env('VAPID_PUBBLICA'), env('VAPID_PRIVATA'));
    chiaviPronte = true;
}

type Notifica = { chiave: string; titolo: string; corpo: string };

/// Chi chiama: pg_cron con il segreto, oppure un familiare con la sua sessione dell'app.
async function autorizzato(req: Request): Promise<{ ok: boolean; email?: string }> {
    if (env('NOTIFICHE_SEGRETO') && req.headers.get('x-segreto') === env('NOTIFICHE_SEGRETO')) return { ok: true };
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return { ok: false };
    const { data } = await admin.auth.getUser(token);
    const email = data.user?.email?.toLowerCase();
    if (!email) return { ok: false };
    const { data: m } = await admin.from('membri').select('email').ilike('email', email).maybeSingle();
    return { ok: !!m, email };
}

async function invia(destinatari: any[], n: { titolo: string; corpo: string }) {
    preparaChiavi();
    for (const s of destinatari) {
        try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                JSON.stringify({ titolo: n.titolo, corpo: n.corpo, url: './' }), { TTL: 6 * 3600 });
        } catch (e: any) {
            // Iscrizione scaduta o tolta dal dispositivo: si cancella.
            if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from('notifiche_iscrizioni').delete().eq('id', s.id);
            else console.warn('Invio non riuscito', e?.statusCode, e?.body);
        }
    }
}

/// Gelo previsto nei prossimi 3 giorni (Open-Meteo, come la scheda Meteo dell'app).
async function gelo(): Promise<Notifica | null> {
    try {
        const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${LATITUDINE}&longitude=${LONGITUDINE}&daily=temperature_2m_min&timezone=Europe%2FRome&forecast_days=3&elevation=1210`);
        const j = await r.json();
        const i = j.daily.temperature_2m_min.findIndex((t: number) => t < SOGLIA_GELO);
        if (i < 0) return null;
        const giorno = j.daily.time[i], min = Math.min(...j.daily.temperature_2m_min.filter((t: number) => t !== null));
        const quando = new Date(giorno + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
        return { chiave: 'gelo-' + giorno, titolo: `Gelo previsto: ${String(Math.round(min * 10) / 10).replace('.', ',').replace('-', '−')} °C`,
                 corpo: `Da ${quando} · controlla l’antigelo della casa` };
    } catch { return null; }
}

/// COP della pompa di calore in calo ieri rispetto ai giorni prima (dallo storico delle letture).
async function copInCalo(): Promise<Notifica | null> {
    const da = new Date(Date.now() - 16 * 86400000).toISOString();
    const data = await tutte(() => admin.from('caldaia_letture').select('id, momento, valori').gte('momento', da).order('momento').order('id'));
    const c = caloCop(copGiornalieri(data));
    if (!c) return null;
    const n = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
    return { chiave: 'cop-calo-' + c.giorno, titolo: 'Pompa di calore: COP in calo',
             corpo: `Ieri ${n(c.cop)} contro una media di ${n(c.media)} (${Math.round(c.calo * 100)}% in meno)` };
}

// Supabase restituisce al massimo 1000 righe per richiesta: si legge a pagine, in un ordine stabile.
const PAGINA = 1000;
const CHIAVE_PRIMARIA: Record<string, string> = { membri: 'email', fotovoltaico_giorni: 'giorno', fotovoltaico_mesi: 'mese', caldaia_variabili: 'chiave', luci: 'act_id' };
async function tutte(costruisci: () => any): Promise<any[]> {
    const righe: any[] = [];
    for (let da = 0; ; da += PAGINA) {
        const { data, error } = await costruisci().range(da, da + PAGINA - 1);
        if (error) throw new Error(error.message);
        righe.push(...(data ?? []));
        if (!data || data.length < PAGINA) return righe;
    }
}

async function caricaTutto() {
    for (const t of TABELLE) db[t] = await tutte(() => admin.from(t).select('*').order(CHIAVE_PRIMARIA[t] ?? 'id'));
}

/// Riepilogo per il widget della schermata Home (app Scriptable): numeri principali, serie brevi per i mini grafici
/// (silo 14 giorni, sole 7 giorni, esterno 24 ore) e gli avvisi principali. Sola lettura.
const SILO_KG = 3600;
async function riepilogo() {
    await caricaTutto();
    const st = db.caldaia_stato[0], fv = db.fotovoltaico_stato[0];
    const num = (v: any) => v === null || v === undefined || !isFinite(Number(v)) ? null : Number(v);
    const ordine: Record<string, number> = { scaduto: 0, inCorso: 1, inScadenza: 2 };
    const lista = avvisi().filter((a: any) => a.gravita in ordine).sort((a: any, b: any) => ordine[a.gravita] - ordine[b.gravita]);

    // Silo: letture del deposito degli ultimi 14 giorni (una ogni 3 ore al massimo) e i carichi (risalite oltre 50 kg).
    const pellet = db.prodotti.find((p: any) => p.categoria === 'pellet');
    const da14 = Date.now() - 14 * 86400000;
    const letture = (pellet ? lettureDeposito(pellet) : []).slice().reverse()
        .filter((l: any) => new Date(l.momento).getTime() >= da14 && num(l.kg) !== null);
    const serie: { t: string; kg: number }[] = [];
    for (const l of letture) {
        const ultima = serie.at(-1);
        if (!ultima || new Date(l.momento).getTime() - new Date(ultima.t).getTime() >= 3 * 3600000 || Math.abs(Number(l.kg) - ultima.kg) > 50) serie.push({ t: l.momento, kg: Number(l.kg) });
    }
    const carichi = serie.filter((x, i) => i > 0 && x.kg - serie[i - 1].kg > 50).map(x => x.t);
    const kg = kgSiloDallaCaldaia() ?? num(st?.valori?.deposito_scorta) ?? serie.at(-1)?.kg ?? null;
    if (kg !== null && serie.length) serie.push({ t: st?.momento ?? new Date().toISOString(), kg });
    // Consumo medio degli ultimi 7 giorni (cali del silo, carichi esclusi) → giorni di pellet rimasti.
    const calo7 = pellet ? caloSilo(pellet, new Date(Date.now() - 7 * 86400000)) : null;
    const alGiorno = calo7 !== null && calo7 > 0 ? calo7 / 7 : null;

    // Esterno: ultime 24 ore dallo storico della caldaia.
    const ultime = await tutte(() => admin.from('caldaia_letture').select('id, momento, valori').gte('momento', new Date(Date.now() - 86400000).toISOString()).order('momento').order('id'));
    const esterne = (ultime ?? []).map((l: any) => ({ t: l.momento, v: num(l.valori?.esterna) })).filter(x => x.v !== null);
    const passo = Math.max(1, Math.floor(esterne.length / 48));
    const valoriEsterni = esterne.map(x => x.v as number);

    // Sole: ultimi 7 giorni.
    const giorniSole = [...db.fotovoltaico_giorni].sort((a: any, b: any) => String(a.giorno).localeCompare(String(b.giorno))).slice(-7)
        .map((g: any) => ({ giorno: g.giorno, kwh: num(g.kwh) ?? 0 }));

    return {
        aggiornato: new Date().toISOString(),
        caldaia: st ? { stato: st.testi?.caldaia_stato ?? '', momento: st.momento, esterna: num(st.valori?.esterna) } : null,
        // Campi della versione precedente del widget (restano per compatibilità).
        pellet_kg: kg, sole_kw: num(fv?.potenza_kw), sole_oggi_kwh: num(fv?.oggi_kwh),
        silo: { kg, capienza: SILO_KG, percento: kg !== null ? Math.max(0, Math.min(100, kg / SILO_KG * 100)) : null,
                al_giorno: alGiorno, giorni: kg !== null && alGiorno ? kg / alGiorno : null, serie, carichi,
                riserva: pellet ? (Number(pellet.scorta_minima) || 0) * 100 : 0 },
        esterna: { ora: num(st?.valori?.esterna) ?? valoriEsterni.at(-1) ?? null,
                   min: valoriEsterni.length ? Math.min(...valoriEsterni) : null, max: valoriEsterni.length ? Math.max(...valoriEsterni) : null,
                   serie: esterne.filter((_, i) => i % passo === 0).map(x => x.v) },
        sole: { kw: num(fv?.potenza_kw), oggi_kwh: num(fv?.oggi_kwh), giorni: giorniSole, settimana_kwh: giorniSole.reduce((t, g) => t + g.kwh, 0) },
        luci_accese: db.luci.filter((l: any) => l.acceso).length,
        da_fare: lista.filter((a: any) => a.gravita === 'scaduto').length,
        avvisi: lista.slice(0, 4).map((a: any) => ({ titolo: a.titolo, dettaglio: a.dettaglio ?? '', urgente: a.gravita === 'scaduto' }))
    };
}

// L'app chiama la funzione dal browser (GitHub Pages): servono le intestazioni CORS, compresa la risposta
// alla richiesta preliminare OPTIONS, altrimenti Safari blocca la chiamata ("Failed to send a request").
const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-segreto, x-gettone',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    const risposta = await gestisci(req).catch((e: any) => {
        console.error(e);
        return Response.json({ errore: String(e?.message ?? e) }, { status: 500 });
    });
    for (const [k, v] of Object.entries(CORS)) risposta.headers.set(k, v);
    return risposta;
});

async function gestisci(req: Request): Promise<Response> {
    // Widget: GET con il gettone personale (secret WIDGET_GETTONE), sola lettura.
    if (req.method === 'GET') {
        if (!env('WIDGET_GETTONE') || req.headers.get('x-gettone') !== env('WIDGET_GETTONE')) return new Response('Non autorizzato', { status: 401 });
        return Response.json(await riepilogo());
    }
    const chi = await autorizzato(req);
    if (!chi.ok) return new Response('Non autorizzato', { status: 401 });
    const corpo = await req.json().catch(() => ({}));
    const { data: iscritti } = await admin.from('notifiche_iscrizioni').select('*');

    // Prova: solo ai dispositivi di chi l'ha chiesta.
    if (corpo?.prova) {
        const miei = (iscritti ?? []).filter(s => s.email.toLowerCase() === chi.email);
        await invia(miei, { titolo: 'Notifiche attive', corpo: 'Da ora gli avvisi di Casa Dolonne arrivano anche qui.' });
        return Response.json({ inviate: miei.length });
    }

    // Stessi dati e stessa logica degli avvisi dell'app.
    await caricaTutto();
    const nomeSezione = (id: string) => db.sezioni.find((s: any) => s.id === id)?.nome ?? '';
    const attuali: Notifica[] = avvisi()
        .filter((a: any) => a.gravita === 'scaduto' || a.gravita === 'inScadenza')
        // Chiave stabile: l'id dell'avviso (per gli errori del pannello anche il messaggio, che cambia a parità di posizione).
        .map((a: any) => ({ chiave: /^caldaia-\d+$/.test(a.id) ? `${a.id}|${a.titolo}` : a.id, titolo: a.titolo,
                            corpo: [nomeSezione(a.sezione_id), a.dettaglio].filter(Boolean).join(' · ') }));
    const g = await gelo();
    if (g) attuali.push(g);
    const cop = await copInCalo();
    if (cop) attuali.push(cop);
    const { data: giaInviate } = await admin.from('notifiche_inviate').select('chiave, inviata');
    const inviate = new Set((giaInviate ?? []).map(r => r.chiave));
    const nuove = attuali.filter(n => !inviate.has(n.chiave));
    // Primo giro in assoluto: gli avvisi già aperti si segnano come noti senza notificarli (niente raffica iniziale).
    const primoGiro = !(giaInviate ?? []).length;
    if (nuove.length && iscritti?.length && !primoGiro) {
        const singole = nuove.slice(0, MAX_PER_GIRO);
        for (const n of singole) await invia(iscritti, n);
        if (nuove.length > MAX_PER_GIRO) await invia(iscritti, { titolo: `Altri ${nuove.length - MAX_PER_GIRO} avvisi`, corpo: nuove.slice(MAX_PER_GIRO).map(n => n.titolo).join(' · ') });
    }
    if (nuove.length) await admin.from('notifiche_inviate').upsert(nuove.map(n => ({ chiave: n.chiave, titolo: n.titolo, inviata: new Date().toISOString() })));
    // Avvisi spariti da più di 6 ore: si dimenticano, così se tornano arrivano di nuovo (le 6 ore evitano notifiche a raffica).
    const correnti = new Set(attuali.map(n => n.chiave));
    const vecchie = (giaInviate ?? []).filter(r => !correnti.has(r.chiave) && Date.now() - new Date(r.inviata).getTime() > 6 * 3600000).map(r => r.chiave);
    if (vecchie.length) await admin.from('notifiche_inviate').delete().in('chiave', vecchie);
    return Response.json({ avvisi: attuali.length, nuove: nuove.length, dispositivi: iscritti?.length ?? 0 });
}
