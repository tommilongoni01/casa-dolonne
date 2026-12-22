// Casa Dolonne – widget per la schermata Home dell'iPhone (app gratuita Scriptable).
// Un solo script per tre dimensioni (si adatta da solo a quella scelta sulla Home):
//   • piccolo → Silo: anello di riempimento, kg, giorni di pellet stimati, andamento degli ultimi 7 giorni
//   • medio   → Casa adesso: silo con grafico a 7 giorni, pillole di esterno, sole e caldaia, l'avviso più importante
//   • grande  → Cruscotto: silo a 14 giorni con i carichi, sole degli ultimi 7 giorni, esterno nelle 24 ore, fino a 4 avvisi
// Toccandolo apre la web app. Sola lettura: chiede alla funzione Supabase "notifiche" un riepilogo (GET con il gettone).
// Installazione: Scriptable → + → incolla questo testo → nome "Casa Dolonne". Al primo avvio chiede l'indirizzo del
// progetto Supabase, il gettone (secret WIDGET_GETTONE della funzione) e l'indirizzo della web app; restano nel
// Portachiavi dell'iPhone. Poi: tieni premuto sulla Home → + → Scriptable → scegli lo script e la dimensione.
// Per vedere un'anteprima di una dimensione: avvia lo script dentro Scriptable e scegli quale.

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

// Dati: dalla funzione, con una copia locale per quando manca la rete (si mostra "dati delle hh:mm").
const fm = FileManager.local(), copia = fm.joinPath(fm.cacheDirectory(), 'casa-dolonne-widget.json');
let d = null, daCopia = false;
try {
    const r = new Request(progetto.replace(/\/$/, '') + '/functions/v1/notifiche');
    r.headers = { 'x-gettone': gettone };
    r.timeoutInterval = 20;
    d = await r.loadJSON();
    if (d && d.aggiornato) fm.writeString(copia, JSON.stringify(d)); else d = null;
} catch (e) { d = null; }
if (!d && fm.fileExists(copia)) { d = JSON.parse(fm.readString(copia)); daCopia = true; }

// ---------------------------------------------------------------------
// Stile: colori di sistema Apple, chiaro e scuro
// ---------------------------------------------------------------------
const C = {
    arancio: new Color('#FF9500'), rosso: new Color('#FF3B30'), verde: new Color('#34C759'), blu: new Color('#0A84FF'), giallo: new Color('#FFCC00'),
    testo: Color.dynamic(new Color('#000000'), new Color('#FFFFFF')),
    secondario: Color.dynamic(new Color('#6E6E73'), new Color('#98989F')),
    sfondo: Color.dynamic(new Color('#FFFFFF'), new Color('#1C1C1E')),
    pillola: Color.dynamic(new Color('#F2F2F7'), new Color('#2C2C2E'))
};
// I grafici sono immagini: non seguono il tema da soli, quindi si disegnano con il colore del tema attuale.
const scuro = Device.isUsingDarkAppearance();
const GRIGLIA = new Color(scuro ? '#FFFFFF' : '#000000', 0.08);

const famiglia = config.widgetFamily ?? (config.runsInWidget ? 'medium' : await scegliAnteprima());
async function scegliAnteprima() {
    const a = new Alert(); a.title = 'Anteprima';
    for (const x of ['Piccolo', 'Medio', 'Grande']) a.addAction(x);
    return ['small', 'medium', 'large'][Math.max(0, await a.presentSheet())];
}

const nf = (n, dec = 0) => n === null || n === undefined || !isFinite(n) ? '–'
    : new Intl.NumberFormat('it-IT', { maximumFractionDigits: dec, minimumFractionDigits: 0 }).format(n);
const gradi = n => n === null || n === undefined ? '–' : nf(Math.round(n)).replace('-', '−') + '°';
const ora = iso => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const giornoBreve = iso => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(new Date(iso));

// ---------------------------------------------------------------------
// Mini grafici (DrawContext)
// ---------------------------------------------------------------------
function contesto(w, h) {
    const c = new DrawContext();
    c.size = new Size(w, h); c.opaque = false; c.respectScreenScale = true;
    return c;
}

/// Andamento ad area: linea morbida con riempimento sfumato e punto finale. segni: indici da evidenziare (es. carichi).
function grafoArea(valori, w, h, colore, { min = null, max = null, segni = [], riferimento = null } = {}) {
    const c = contesto(w, h);
    const v = valori.filter(x => x !== null && x !== undefined);
    if (v.length < 2) return c.getImage();
    const lo = min ?? Math.min(...v), hi = max ?? Math.max(...v), span = hi - lo || 1, pad = 4;
    const x = i => pad + i * (w - 2 * pad) / (valori.length - 1);
    const y = val => pad + (h - 2 * pad) * (1 - (val - lo) / span);
    if (riferimento !== null && riferimento > lo && riferimento < hi) {
        const r = new Path(); r.move(new Point(0, y(riferimento))); r.addLine(new Point(w, y(riferimento)));
        c.addPath(r); c.setStrokeColor(new Color(C.rosso.hex, 0.45)); c.setLineWidth(1); c.strokePath();
    }
    const punti = valori.map((val, i) => new Point(x(i), y(val)));
    const area = new Path();
    area.move(new Point(punti[0].x, h)); area.addLines(punti); area.addLine(new Point(punti.at(-1).x, h)); area.closeSubpath();
    c.addPath(area); c.setFillColor(new Color(colore.hex, 0.18)); c.fillPath();
    const linea = new Path(); linea.addLines(punti);
    c.addPath(linea); c.setStrokeColor(colore); c.setLineWidth(2.5); c.strokePath();
    for (const i of segni) {
        c.setFillColor(C.verde); c.fillEllipse(new Rect(punti[i].x - 3, punti[i].y - 3, 6, 6));
    }
    const ultimo = punti.at(-1);
    c.setFillColor(colore); c.fillEllipse(new Rect(ultimo.x - 4, ultimo.y - 4, 8, 8));
    return c.getImage();
}

/// Barre arrotondate (es. sole giorno per giorno): l'ultima piena, le altre più chiare.
function grafoBarre(valori, w, h, colore) {
    const c = contesto(w, h);
    const hi = Math.max(1, ...valori), n = valori.length, gap = 4, bw = (w - gap * (n - 1)) / n;
    valori.forEach((val, i) => {
        const bh = Math.max(3, (h - 2) * val / hi), p = new Path();
        p.addRoundedRect(new Rect(i * (bw + gap), h - bh, bw, bh), Math.min(4, bw / 2), Math.min(4, bw / 2));
        c.addPath(p); c.setFillColor(i === n - 1 ? colore : new Color(colore.hex, 0.4)); c.fillPath();
    });
    return c.getImage();
}

/// Anello di riempimento (silo) con la percentuale al centro.
function anello(percento, lato, colore) {
    const c = contesto(lato, lato), spessore = lato * 0.13, r = (lato - spessore) / 2, cx = lato / 2, cy = lato / 2;
    const arco = (da, a) => {
        const p = new Path(), passi = 60;
        for (let k = 0; k <= passi; k++) {
            const t = da + (a - da) * k / passi, pt = new Point(cx + r * Math.cos(t), cy + r * Math.sin(t));
            k === 0 ? p.move(pt) : p.addLine(pt);
        }
        return p;
    };
    c.setLineWidth(spessore);
    c.addPath(arco(0, Math.PI * 2)); c.setStrokeColor(new Color(colore.hex, 0.2)); c.strokePath();
    const fine = -Math.PI / 2 + Math.PI * 2 * Math.max(0.01, Math.min(1, (percento ?? 0) / 100));
    c.addPath(arco(-Math.PI / 2, fine)); c.setStrokeColor(colore); c.strokePath();
    // Estremità arrotondate.
    for (const t of [-Math.PI / 2, fine]) c.setFillColor(colore), c.fillEllipse(new Rect(cx + r * Math.cos(t) - spessore / 2, cy + r * Math.sin(t) - spessore / 2, spessore, spessore));
    c.setFont(Font.boldRoundedSystemFont(lato * 0.24)); c.setTextColor(new Color(scuro ? '#FFFFFF' : '#000000')); c.setTextAlignedCenter();
    c.drawTextInRect(nf(percento) + '%', new Rect(0, lato / 2 - lato * 0.16, lato, lato * 0.34));
    return c.getImage();
}

// ---------------------------------------------------------------------
// Pezzi comuni
// ---------------------------------------------------------------------
function simbolo(pila, nome, colore, dim = 12) {
    const s = SFSymbol.named(nome); if (!s) return;
    s.applyFont(Font.semiboldSystemFont(dim));
    const i = pila.addImage(s.image); i.tintColor = colore; i.imageSize = new Size(dim + 2, dim + 2);
}
function testo(pila, t, font, colore = C.testo, righe = 1) {
    const x = pila.addText(String(t)); x.font = font; x.textColor = colore; x.lineLimit = righe; x.minimumScaleFactor = 0.7;
    return x;
}
function etichetta(pila, t, nome, colore) {
    const r = pila.addStack(); r.centerAlignContent(); r.spacing = 4;
    simbolo(r, nome, colore, 11);
    testo(r, t.toUpperCase(), Font.semiboldSystemFont(11), C.secondario);
    return r;
}
/// Arancione come in app; rosso quando il silo è in riserva.
const coloreSilo = s => s && s.riserva && s.kg !== null && s.kg !== undefined && s.kg <= s.riserva ? C.rosso : C.arancio;
const testoGiorni = s => s && s.giorni ? '≈ ' + nf(s.giorni) + (Math.round(s.giorni) === 1 ? ' giorno' : ' giorni') : 'consumo in calcolo';
const kgSerie = s => (s?.serie ?? []).map(p => p.kg);
const ultimi7 = s => { const da = Date.now() - 7 * 86400000; return (s?.serie ?? []).filter(p => new Date(p.t).getTime() >= da).map(p => p.kg); };

/// Testata: "Casa Dolonne" e a destra lo stato (n da fare / tutto ok / dati vecchi).
function testata(w) {
    const r = w.addStack(); r.centerAlignContent();
    simbolo(r, 'house.fill', C.arancio, 12); r.addSpacer(5);
    testo(r, 'Casa Dolonne', Font.semiboldSystemFont(13), C.testo);
    r.addSpacer();
    if (daCopia) { testo(r, 'dati delle ' + ora(d.aggiornato), Font.mediumSystemFont(11), C.secondario); return; }
    const n = d.da_fare ?? 0;
    if (n) { simbolo(r, 'circle.fill', C.rosso, 7); r.addSpacer(4); testo(r, n === 1 ? '1 da fare' : n + ' da fare', Font.semiboldSystemFont(12), C.rosso); }
    else if ((d.avvisi ?? []).length) testo(r, (d.avvisi.length === 1 ? '1 avviso' : d.avvisi.length + ' avvisi'), Font.semiboldSystemFont(12), C.arancio);
    else { simbolo(r, 'checkmark.circle.fill', C.verde, 11); r.addSpacer(3); testo(r, 'Tutto ok', Font.semiboldSystemFont(12), C.verde); }
}

/// Pillola: icona, valore e dettaglio su sfondo grigio chiaro arrotondato.
function pillola(pila, nome, colore, valore, dettaglio) {
    const p = pila.addStack(); p.backgroundColor = C.pillola; p.cornerRadius = 10; p.setPadding(6, 8, 6, 8); p.centerAlignContent();
    simbolo(p, nome, colore, 12); p.addSpacer(6);
    const t = p.addStack(); t.layoutVertically();
    testo(t, valore, Font.semiboldRoundedSystemFont(13));
    if (dettaglio) testo(t, dettaglio, Font.systemFont(10), C.secondario);
    p.addSpacer();
}

function rigaAvviso(w, a) {
    const r = w.addStack(); r.centerAlignContent(); r.spacing = 6;
    simbolo(r, a.urgente ? 'exclamationmark.circle.fill' : 'clock.fill', a.urgente ? C.rosso : C.arancio, 11);
    const t = r.addStack(); t.layoutVertically();
    testo(t, a.titolo.charAt(0).toUpperCase() + a.titolo.slice(1), Font.mediumSystemFont(12));
    return r;
}

// ---------------------------------------------------------------------
// Le tre dimensioni
// ---------------------------------------------------------------------
function piccolo(w) {
    const s = d.silo ?? { kg: d.pellet_kg, percento: d.pellet_kg ? d.pellet_kg / 36 : null };
    const testa = w.addStack(); testa.centerAlignContent();
    etichetta(testa, 'Silo', 'flame.fill', coloreSilo(s)); testa.addSpacer();
    if (d.da_fare) { simbolo(testa, 'circle.fill', C.rosso, 7); }
    w.addSpacer(6);
    const centro = w.addStack(); centro.centerAlignContent();
    const img = centro.addImage(anello(s.percento, 120, coloreSilo(s))); img.imageSize = new Size(58, 58);
    centro.addSpacer(10);
    const num = centro.addStack(); num.layoutVertically();
    testo(num, nf(s.kg), Font.boldRoundedSystemFont(22));
    testo(num, 'kg', Font.mediumSystemFont(11), C.secondario);
    w.addSpacer(6);
    const serie = ultimi7(s);
    if (serie.length > 1) { const g = w.addImage(grafoArea(serie, 300, 60, coloreSilo(s), { riferimento: s.riserva || null })); g.imageSize = new Size(140, 28); }
    w.addSpacer(4);
    testo(w, testoGiorni(s), Font.semiboldSystemFont(12), C.secondario);
}

function medio(w) {
    const s = d.silo ?? { kg: d.pellet_kg };
    testata(w);
    w.addSpacer(8);
    const corpo = w.addStack(); corpo.topAlignContent();
    // Sinistra: silo
    const sx = corpo.addStack(); sx.layoutVertically(); sx.size = new Size(150, 0);
    etichetta(sx, 'Silo', 'flame.fill', coloreSilo(s));
    const kg = sx.addStack(); kg.bottomAlignContent();
    testo(kg, nf(s.kg), Font.boldRoundedSystemFont(24)); kg.addSpacer(3);
    testo(kg, 'kg', Font.mediumSystemFont(12), C.secondario);
    const serie = ultimi7(s);
    if (serie.length > 1) { sx.addSpacer(2); const g = sx.addImage(grafoArea(serie, 300, 70, coloreSilo(s), { riferimento: s.riserva || null })); g.imageSize = new Size(140, 32); }
    sx.addSpacer(3);
    testo(sx, testoGiorni(s) + (s.percento !== null && s.percento !== undefined ? ' · ' + nf(s.percento) + '%' : ''), Font.mediumSystemFont(11), C.secondario);
    corpo.addSpacer(10);
    // Destra: pillole
    const dx = corpo.addStack(); dx.layoutVertically(); dx.spacing = 5;
    const e = d.esterna ?? { ora: d.caldaia?.esterna };
    pillola(dx, e.ora !== null && e.ora < 1 ? 'snowflake' : 'thermometer.medium', C.blu, gradi(e.ora) + ' fuori', e.min !== null && e.min !== undefined ? 'min ' + gradi(e.min) + ' · max ' + gradi(e.max) : '');
    const so = d.sole ?? { kw: d.sole_kw, oggi_kwh: d.sole_oggi_kwh };
    pillola(dx, so.kw ? 'sun.max.fill' : 'sun.max', so.kw ? C.giallo : C.secondario, nf(so.kw, 1) + ' kW', 'oggi ' + nf(so.oggi_kwh, 1) + ' kWh');
    pillola(dx, 'flame.fill', /riscald|accension/i.test(d.caldaia?.stato ?? '') ? C.arancio : C.secondario, d.caldaia?.stato || 'Caldaia', d.caldaia?.momento ? 'letta alle ' + ora(d.caldaia.momento) : '');
    w.addSpacer();
    const a = (d.avvisi ?? [])[0];
    if (a) rigaAvviso(w, a);
    else { const r = w.addStack(); r.centerAlignContent(); simbolo(r, 'checkmark.circle.fill', C.verde, 11); r.addSpacer(5); testo(r, 'Tutto in regola', Font.mediumSystemFont(12), C.verde); }
}

function grande(w) {
    const s = d.silo ?? { kg: d.pellet_kg, serie: [] };
    testata(w);
    w.addSpacer(10);
    // Silo a 14 giorni, con i carichi segnati in verde.
    const t = w.addStack(); t.bottomAlignContent();
    etichetta(t, 'Silo · 14 giorni', 'flame.fill', coloreSilo(s)); t.addSpacer();
    testo(t, nf(s.kg) + ' kg', Font.boldRoundedSystemFont(17)); t.addSpacer(6);
    testo(t, testoGiorni(s), Font.mediumSystemFont(11), C.secondario);
    w.addSpacer(4);
    const serie = kgSerie(s);
    if (serie.length > 1) {
        const segni = (s.carichi ?? []).map(c => s.serie.findIndex(p => p.t === c)).filter(i => i >= 0);
        const g = w.addImage(grafoArea(serie, 640, 140, coloreSilo(s), { min: 0, max: Math.max(s.capienza ?? 3600, ...serie), segni, riferimento: s.riserva || null }));
        g.imageSize = new Size(320, 70);
        if ((s.carichi ?? []).length) { w.addSpacer(2); testo(w, 'Ultimo carico ' + giornoBreve(s.carichi.at(-1)) + (s.al_giorno ? ' · ' + nf(s.al_giorno) + ' kg al giorno' : ''), Font.systemFont(10), C.secondario); }
        else if (s.al_giorno) { w.addSpacer(2); testo(w, nf(s.al_giorno) + ' kg al giorno negli ultimi 7 giorni', Font.systemFont(10), C.secondario); }
    } else testo(w, 'Andamento in arrivo con le prossime letture', Font.systemFont(11), C.secondario);
    w.addSpacer(10);
    // Sole e esterno affiancati.
    const due = w.addStack(); due.spacing = 10;
    const so = due.addStack(); so.layoutVertically(); so.backgroundColor = C.pillola; so.cornerRadius = 12; so.setPadding(8, 10, 8, 10); so.size = new Size(155, 0);
    etichetta(so, 'Sole · 7 giorni', 'sun.max.fill', C.giallo);
    const sole = d.sole ?? {};
    testo(so, nf(sole.settimana_kwh) + ' kWh', Font.boldRoundedSystemFont(15));
    if ((sole.giorni ?? []).length) { so.addSpacer(3); const g = so.addImage(grafoBarre(sole.giorni.map(x => x.kwh), 270, 60, C.verde)); g.imageSize = new Size(135, 30); }
    so.addSpacer(2); testo(so, 'adesso ' + nf(sole.kw, 1) + ' kW', Font.systemFont(10), C.secondario);
    const es = due.addStack(); es.layoutVertically(); es.backgroundColor = C.pillola; es.cornerRadius = 12; es.setPadding(8, 10, 8, 10); es.size = new Size(155, 0);
    const e = d.esterna ?? {};
    etichetta(es, 'Esterno · 24 ore', 'thermometer.medium', C.blu);
    testo(es, gradi(e.ora), Font.boldRoundedSystemFont(15));
    if ((e.serie ?? []).length > 1) { es.addSpacer(3); const g = es.addImage(grafoArea(e.serie, 270, 60, C.blu, { riferimento: 0 })); g.imageSize = new Size(135, 30); }
    es.addSpacer(2); testo(es, e.min !== null && e.min !== undefined ? 'min ' + gradi(e.min) + ' · max ' + gradi(e.max) : '', Font.systemFont(10), C.secondario);
    w.addSpacer(10);
    // Avvisi.
    const lista = d.avvisi ?? [];
    if (!lista.length) { const r = w.addStack(); r.centerAlignContent(); simbolo(r, 'checkmark.circle.fill', C.verde, 12); r.addSpacer(5); testo(r, 'Tutto in regola', Font.mediumSystemFont(13), C.verde); }
    else { const box = w.addStack(); box.layoutVertically(); box.spacing = 5; for (const a of lista.slice(0, 4)) rigaAvviso(box, a); }
}

// ---------------------------------------------------------------------
const w = new ListWidget();
w.backgroundColor = C.sfondo;
w.url = app;
w.setPadding(14, 14, 14, 14);
if (!d) {
    nessunDato(w);
} else if (famiglia === 'small') piccolo(w);
else if (famiglia === 'large') grande(w);
else medio(w);
w.addSpacer();
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

function nessunDato(w) {
    const r = w.addStack(); simbolo(r, 'house.fill', C.arancio, 12); r.addSpacer(5); testo(r, 'Casa Dolonne', Font.semiboldSystemFont(13));
    w.addSpacer(8);
    testo(w, 'Dati non disponibili', Font.mediumSystemFont(14), C.secondario);
    testo(w, 'Controlla la connessione o il gettone del widget.', Font.systemFont(11), C.secondario, 2);
}

if (config.runsInWidget) Script.setWidget(w);
else if (famiglia === 'small') await w.presentSmall();
else if (famiglia === 'large') await w.presentLarge();
else await w.presentMedium();
Script.complete();
