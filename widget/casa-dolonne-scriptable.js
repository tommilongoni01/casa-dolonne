// Casa Dolonne – widget per la schermata Home dell'iPhone (app gratuita Scriptable).
// Mostra pellet nel silo, sole, esterno e gli avvisi principali; toccandolo apre la web app.
// Sola lettura: chiede alla funzione Supabase "notifiche" un riepilogo (GET con il gettone personale).
// Installazione: Scriptable → + → incolla questo testo → nome "Casa Dolonne". Al primo avvio chiede
// l'indirizzo del progetto Supabase, il gettone (secret WIDGET_GETTONE della funzione) e l'indirizzo della web app;
// restano nel Portachiavi dell'iPhone. Poi: tieni premuto sulla Home → + → Scriptable → scegli lo script.

const CHIAVI = { progetto: 'casaDolonne.progetto', gettone: 'casaDolonne.gettone', app: 'casaDolonne.app' };

async function chiedi(chiave, titolo, esempio) {
    if (Keychain.contains(chiave)) return Keychain.get(chiave);
    const a = new Alert();
    a.title = titolo; a.addTextField(esempio); a.addAction('Salva'); a.addCancelAction('Annulla');
    if (await a.present() === -1) throw new Error('Configurazione annullata');
    const v = a.textFieldValue(0).trim();
    Keychain.set(chiave, v);
    return v;
}

const progetto = await chiedi(CHIAVI.progetto, 'Indirizzo Supabase', 'https://xxxx.supabase.co');
const gettone = await chiedi(CHIAVI.gettone, 'Gettone del widget', 'WIDGET_GETTONE');
const app = await chiedi(CHIAVI.app, 'Indirizzo della web app', 'https://…github.io/…/');

let d = null;
try {
    const r = new Request(progetto.replace(/\/$/, '') + '/functions/v1/notifiche');
    r.headers = { 'x-gettone': gettone };
    d = await r.loadJSON();
} catch (e) { d = null; }

const ARANCIO = new Color('#FF9500'), ROSSO = new Color('#FF3B30'), VERDE = new Color('#34C759'), GRIGIO = Color.dynamic(new Color('#6E6E73'), new Color('#AEAEB2'));
const w = new ListWidget();
w.backgroundColor = Color.dynamic(new Color('#FFFFFF'), new Color('#1C1C1E'));
w.url = app;
w.setPadding(14, 14, 12, 14);

const titolo = w.addText('Casa Dolonne');
titolo.font = Font.semiboldSystemFont(13); titolo.textColor = GRIGIO;
w.addSpacer(6);

if (!d || d.pellet_kg === undefined) {
    const t = w.addText('Dati non disponibili'); t.font = Font.mediumSystemFont(14);
} else {
    const riga = w.addStack(); riga.spacing = 14;
    const numero = (etichetta, valore, colore) => {
        const s = riga.addStack(); s.layoutVertically();
        const v = s.addText(valore); v.font = Font.boldRoundedSystemFont(20); v.textColor = colore;
        const e = s.addText(etichetta); e.font = Font.systemFont(11); e.textColor = GRIGIO;
    };
    const fmt = n => n === null || n === undefined ? '–' : Math.round(n).toLocaleString('it-IT');
    numero('kg pellet', fmt(d.pellet_kg), ARANCIO);
    numero('kW sole', d.sole_kw === null ? '–' : (Math.round(d.sole_kw * 10) / 10).toLocaleString('it-IT'), VERDE);
    if (config.widgetFamily !== 'small') numero('°C fuori', d.caldaia?.esterna === null || d.caldaia?.esterna === undefined ? '–' : (Math.round(d.caldaia.esterna * 10) / 10).toLocaleString('it-IT'), new Color('#0A84FF'));
    w.addSpacer(8);
    if (!d.avvisi.length) {
        const t = w.addText('✓ Tutto in regola'); t.font = Font.mediumSystemFont(13); t.textColor = VERDE;
    } else {
        for (const a of d.avvisi.slice(0, config.widgetFamily === 'small' ? 2 : 3)) {
            const t = w.addText('• ' + a.titolo); t.font = Font.mediumSystemFont(12); t.lineLimit = 1;
            t.textColor = a.urgente ? ROSSO : ARANCIO;
        }
    }
}
w.addSpacer();
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
if (config.runsInWidget) Script.setWidget(w); else await w.presentMedium();
Script.complete();
