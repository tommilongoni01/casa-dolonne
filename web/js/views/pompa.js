// Pompa di calore (sola lettura), dentro la pagina Caldaia: sezione sempre aperta, con il riquadro in alto che ci porta.
// Dati dalla pagina PANORAMICA del pannello Weintek (Templari), letta dallo schermo senza cambiare pagina (aggiornamento 48):
//   pdc_stato.valori = ultima lettura (giri_comp, mandata, ritorno, esterna, kw_in = luce, kw_out = calore, …);
//   pdc_letture = storico. I kWh di ogni giorno sono STIMATI dalle letture: ogni lettura vale fino alla successiva (al massimo 30 min).
// Lo stato (in funzione / ferma) viene dai giri del compressore, non dal pannello della caldaia.
import { db } from '../store.js';
import { backend } from '../backend.js';
import * as f from '../format.js';
import { prezzoKwhAl, prezzoEffettivoKwh, PREZZO_KWH_PREDEFINITO } from '../logic.js';

const numero = (s, k) => { const v = Number(s?.valori?.[k]); return s?.valori?.[k] != null && isFinite(v) ? v : null; };

/// Ultima lettura della pompa di calore, oppure null se non ne è ancora arrivata nessuna.
export function datiPdc() {
    const s = db.pdc_stato?.[0];
    if (!s?.momento) return null;
    const v = k => numero(s, k), giri = v('giri_comp'), luce = v('kw_in');
    // Stato dai giri del compressore; se la lettura non li ha (es. cifre non ancora riconosciute dalla scheda ESP32),
    // dalla potenza elettrica: ferma assorbe circa 0,2 kW, con il compressore acceso molto di più.
    const inMoto = giri !== null ? giri > 0 : luce !== null && luce > 0.4;
    return { momento: s.momento, giri, inMoto, mandata: v('mandata'), ritorno: v('ritorno'), esterna: v('esterna'),
             potenza: v('kw_in'), calore: v('kw_out') };
}

/// Letture della pompa di calore degli ultimi "giorni" giorni (in ordine di tempo).
export async function letturePdc(giorni = 31) {
    try { return await backend.leggiDal('pdc_letture', 'momento', new Date(Date.now() - giorni * 86400000).toISOString()); }
    catch { return []; }
}

/// Ogni lettura vale fino alla successiva, ma al massimo 30 minuti (la scheda legge ogni 10): un buco nei dati
/// non diventa consumo inventato.
const VALIDITA_MS = 30 * 60000;

/// kWh di luce e di calore stimati giorno per giorno dalle letture (kW × ore), con il numero di letture usate.
export function stimaGiorni(letture, adesso = Date.now()) {
    const ordinate = [...(letture ?? [])].sort((a, b) => new Date(a.momento) - new Date(b.momento));
    const giorni = new Map();
    ordinate.forEach((l, i) => {
        const t = new Date(l.momento).getTime(), dopo = i + 1 < ordinate.length ? new Date(ordinate[i + 1].momento).getTime() : adesso;
        const ore = Math.max(0, Math.min(dopo - t, VALIDITA_MS)) / 3600000;
        const g = f.isoGiorno(new Date(t)), d = giorni.get(g) ?? { giorno: g, el: 0, th: 0, letture: 0 };
        d.el += (numero(l, 'kw_in') ?? 0) * ore;
        d.th += (numero(l, 'kw_out') ?? 0) * ore;
        d.letture += 1;
        giorni.set(g, d);
    });
    return [...giorni.values()].sort((a, b) => a.giorno.localeCompare(b.giorno));
}

/// Calore prodotto per kWh di luce negli ultimi 30 giorni, dalle stime (serve per i confronti di costo con il pellet).
/// null se la luce stimata è troppo poca per un valore affidabile.
export function resaMisurata(letture) {
    const giorni = stimaGiorni(letture), el = giorni.reduce((t, g) => t + g.el, 0), th = giorni.reduce((t, g) => t + g.th, 0);
    return el >= 5 ? th / el : null;
}

const prezzoLuce = giorno => prezzoKwhAl(giorno) ?? prezzoEffettivoKwh(PREZZO_KWH_PREDEFINITO);
const kw = v => v === null || v === undefined ? '–' : f.numero(Math.round(v * 100) / 100) + ' kW';
const kwh = v => v === null || v === undefined ? '–' : f.numero(Math.round(v * 10) / 10) + ' kWh';

/// Schema come la pagina principale del pannello: la macchina manda acqua calda alla casa (mandata) e la riceve
/// indietro (ritorno). Il ventilatore gira quando il compressore è in moto.
export const SchemaPdc = {
    props: { d: Object },
    template: `
      <div class="pdc-schema" :class="{ 'in-moto': d?.inMoto }">
        <svg viewBox="0 0 340 168" role="img" :aria-label="'Mandata ' + breve(d?.mandata) + ', ritorno ' + breve(d?.ritorno) + ', esterno ' + breve(d?.esterna)">
          <!-- casa con il serpentino del riscaldamento a pavimento -->
          <path d="M18 72 L76 30 L134 72" class="pdc-tetto"/>
          <path d="M30 64 V150 H122 V64" class="pdc-muri"/>
          <path d="M50 88 H102 Q110 88 110 96 Q110 104 102 104 H58 Q50 104 50 112 Q50 120 58 120 H102 Q110 120 110 128 Q110 136 102 136 H50" class="pdc-serpentino"/>
          <!-- mandata: verso la casa -->
          <path d="M212 82 H150" class="pdc-tubo mandata"/>
          <path d="M158 74 L148 82 L158 90" class="pdc-tubo mandata"/>
          <text x="181" y="68" text-anchor="middle" class="pdc-gradi">{{ breve(d?.mandata) }}</text>
          <!-- ritorno: verso la macchina -->
          <path d="M140 126 H202" class="pdc-tubo ritorno"/>
          <path d="M194 118 L204 126 L194 134" class="pdc-tubo ritorno"/>
          <text x="171" y="152" text-anchor="middle" class="pdc-gradi piccolo">{{ breve(d?.ritorno) }}</text>
          <!-- esterno, sopra la macchina -->
          <text x="272" y="30" text-anchor="middle" class="pdc-gradi piccolo">esterno {{ breve(d?.esterna) }}</text>
          <!-- macchina -->
          <rect x="218" y="46" width="108" height="96" rx="18" class="pdc-macchina"/>
          <line x1="300" y1="52" x2="300" y2="136" class="pdc-pannello"/>
          <rect x="306" y="88" width="10" height="5" rx="2" class="pdc-led"/>
          <circle cx="259" cy="94" r="33" class="pdc-griglia"/>
          <g class="pdc-ventola">
            <path v-for="a in [0, 90, 180, 270]" :key="a" :transform="'rotate(' + a + ' 259 94)'"
                  d="M259 94 C258 80 264 68 276 66 C282 72 280 84 268 92 Z" class="pdc-pala"/>
            <circle cx="259" cy="94" r="5" class="pdc-mozzo"/>
          </g>
        </svg>
      </div>`,
    methods: { breve: v => v === null || v === undefined ? '–' : f.numero(Math.round(v * 10) / 10) + '°' }
};

/// Sezione della pompa di calore nella pagina Caldaia: stato, temperature (schema) ed energia.
export const PdcDettaglio = {
    components: { SchemaPdc },
    props: { quandoLettura: Function },
    template: `
      <div class="pdc-dettaglio">
        <div class="pdc-stato">
          <span class="pdc-pallino" :class="{ acceso: d?.inMoto }"></span>
          <div>
            <h3>{{ !d ? 'Nessuna lettura' : d.inMoto ? 'In funzione' : 'Ferma' }}<small v-if="d?.inMoto && d.giri !== null"> · {{ f.numero(Math.round(d.giri)) }} giri/s</small></h3>
            <p>{{ d ? 'Letta ' + quandoLettura(d.momento) + ' dal pannello della pompa di calore' : 'I dati arrivano dallo schermo del pannello della pompa di calore.' }}</p>
          </div>
        </div>

        <h4 class="pdc-titoletto">Temperature</h4>
        <SchemaPdc :d="d"/>

        <h4 class="pdc-titoletto">Energia</h4>
        <div class="pdc-adesso">
          <div><small><Icona nome="fulmine" :dimensione="13"/>Luce adesso</small><b>{{ kw(d?.potenza) }}</b></div>
          <div><small><Icona nome="fiamma" :dimensione="13"/>Calore adesso</small><b>{{ kw(d?.calore) }}</b></div>
        </div>
        <div v-if="giorni.length" class="pdc-giorni">
          <div v-for="g in recenti" :key="g.etichetta" class="pdc-giorno">
            <small>{{ g.etichetta }}</small>
            <b>{{ g.dato ? kwh(g.dato.el) : '–' }}</b>
            <span>{{ g.dato ? 'di luce · ' + kwh(g.dato.th) + ' di calore' : 'nessuna lettura' }}</span>
            <span v-if="g.dato" class="pdc-costo">{{ f.euro(g.dato.el * prezzoLuce(g.dato.giorno)) }}<em> · {{ g.dato.letture }} {{ g.dato.letture === 1 ? 'lettura' : 'letture' }}</em></span>
          </div>
          <div class="pdc-giorno">
            <small>Ultimi 30 giorni</small>
            <b>{{ kwh(mese.el) }}</b>
            <span>di luce · {{ kwh(mese.th) }} di calore</span>
            <span class="pdc-costo">{{ f.euro(mese.costo) }}</span>
          </div>
        </div>
        <Barre v-if="vociBarre.length > 1" :voci="vociBarre" colore="#FFCC00" :formato="v => f.numero(Math.round(v))" :altezza="110"/>
        <p class="pdc-nota">{{ giorni.length
            ? 'Stima dalle letture della PANORAMICA: la potenza letta vale fino alla lettura successiva (al massimo mezz\u2019ora). Con una lettura ogni 10 minuti anche i singoli giorni sono abbastanza affidabili. Costo con il prezzo della luce delle bollette; barre: luce degli ultimi 14 giorni.'
            : 'I kWh di luce e di calore di ogni giorno si stimano dalle letture della PANORAMICA, appena ce ne sono.' }}</p>
      </div>`,
    computed: {
        d() { return datiPdc(); },
        /// Nuova lettura arrivata: si ricaricano le stime.
        momento() { return this.d?.momento ?? null; },
        giorni() { return stimaGiorni(this.letture); },
        recenti() {
            const oggi = f.oggiISO(), ieri = f.isoGiorno(new Date(Date.now() - 86400000));
            return [{ etichetta: 'Oggi', dato: this.giorni.find(g => g.giorno === oggi) }, { etichetta: 'Ieri', dato: this.giorni.find(g => g.giorno === ieri) }];
        },
        mese() {
            const da = f.isoGiorno(new Date(Date.now() - 30 * 86400000)), ok = this.giorni.filter(g => g.giorno >= da);
            return { el: ok.reduce((t, g) => t + (g.el ?? 0), 0), th: ok.reduce((t, g) => t + (g.th ?? 0), 0),
                     costo: ok.reduce((t, g) => t + (g.el ?? 0) * prezzoLuce(g.giorno), 0) };
        },
        vociBarre() {
            const da = f.isoGiorno(new Date(Date.now() - 14 * 86400000));
            return this.giorni.filter(g => g.giorno >= da && g.el !== null)
                .map(g => ({ chiave: g.giorno, etichetta: String(Number(String(g.giorno).slice(8, 10))), valore: g.el }));
        },
    },
    data() { return { letture: [] }; },
    async mounted() { await this.carica(); },
    watch: { momento() { this.carica(); } },
    methods: { kw, kwh, prezzoLuce, async carica() { this.letture = await letturePdc(31); } },
    setup() { return { f }; }
};
