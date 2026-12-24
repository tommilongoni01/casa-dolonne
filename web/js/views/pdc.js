// Pompa di calore e sauna (sola lettura).
// Pompa di calore: i valori della pagina PANORAMICA del pannello Weintek (Templari), letti dallo schermo e inviati
// a Supabase (pdc_stato = ultima lettura, pdc_letture = storico; aggiornamento 48). Chiavi in pdc_stato.valori:
//   mandata, ritorno, impianto, acs, b10, testa_comp, esterna, scarico, bassa_press, alta_press, evaporazione,
//   condensazione, subcooling, delta_avvio, ventola_w, portata, eev, sh, inj, tj, kw_in, kw_out, cop, percentuale, giri_comp
// Sauna: valori nell'ultima lettura della caldaia (caldaia_stato.valori / testi):
//   sauna_stato (testo: Accesa / Spenta), sauna_temp, sauna_obiettivo, sauna_accesa_dal (ISO), sauna_kw
import { db } from '../store.js';
import { apri } from '../nav.js';
import * as f from '../format.js';
import { statoCaldaia, quandoLettura, TestaStato } from './caldaia.js';
import { prezzoKwhAl, prezzoEffettivoKwh, PREZZO_KWH_PREDEFINITO, sessioniSauna } from '../logic.js';
import { backend, storicoCaldaia } from '../backend.js';

export const ORE_AVVISO_SAUNA = 3;

const numero = (s, k) => { const v = Number(s?.valori?.[k]); return s?.valori?.[k] != null && isFinite(v) ? v : null; };
const testo = (s, k) => s?.testi?.[k] ?? null;

const statoPdc = () => (db.pdc_stato?.[0]?.momento ? db.pdc_stato[0] : null);

/// Dati della pompa di calore dall'ultima lettura, oppure null se non ancora collegata.
export function datiPdc() {
    const s = statoPdc();
    if (!s) return null;
    const v = k => numero(s, k);
    // Le sonde non collegate (impianto B2, acqua calda) sul pannello segnano 0,0: meglio "–".
    const sonda = k => (v(k) === 0 ? null : v(k));
    const giri = v('giri_comp'), avvio = v('delta_avvio'), inMoto = giri > 0;
    const kwIn = v('kw_in'), kwOut = v('kw_out');
    // COP solo col compressore in moto: quello del pannello, altrimenti calore / luce.
    const cop = !inMoto ? null : v('cop') ?? (kwIn > 0.05 && kwOut > 0 ? kwOut / kwIn : null);
    return {
        momento: s.momento, inMoto, giri, percentuale: v('percentuale'), avvio,
        stato: inMoto ? 'In funzione' : avvio > 0 ? 'In partenza' : 'Ferma',
        mandata: v('mandata'), ritorno: v('ritorno'), impianto: sonda('impianto'), acs: sonda('acs'), esterna: v('esterna'),
        potenza: kwIn, calore: kwOut, cop, valore: v
    };
}

/// Dati della sauna dall'ultima lettura, oppure null se non ancora collegata.
export function datiSauna() {
    const s = statoCaldaia();
    if (!s || (numero(s, 'sauna_temp') === null && !testo(s, 'sauna_stato'))) return null;
    const accesa = /^(on|accesa|riscald)/i.test(testo(s, 'sauna_stato') ?? '');
    const dal = testo(s, 'sauna_accesa_dal');
    return { momento: s.momento, accesa, temp: numero(s, 'sauna_temp'), obiettivo: numero(s, 'sauna_obiettivo'), kw: numero(s, 'sauna_kw'),
             dal, ore: accesa && dal ? (Date.now() - new Date(dal)) / 3600000 : null };
}

const gradi = v => v === null ? '–' : f.numero(Math.round(v * 10) / 10) + ' °C';
const kwh = v => v === null ? '–' : f.numero(Math.round(v * 10) / 10) + ' kWh';
const kw = v => v === null ? '–' : f.numero(Math.round(v * 100) / 100) + ' kW';
const prezzoLuce = () => prezzoKwhAl(f.oggiISO()) ?? prezzoEffettivoKwh(PREZZO_KWH_PREDEFINITO);
/// Storico delle ultime 30 giorni (caldaia_letture): lo usa la sauna.
const lettureRecenti = async () => { try { return await storicoCaldaia(new Date(Date.now() - 30 * 86400000).toISOString()); } catch { return []; } };

/// Avviso finché i dati non arrivano: la pagina mostra comunque come sarà.
const InAttesa = {
    props: { cosa: String },
    template: `
      <div class="in-attesa">
        <Icona nome="link" :dimensione="18"/>
        <span><b>Dati non ancora collegati</b><small>Qui compariranno i valori {{ cosa }} appena il collegamento in sola lettura sarà pronto. Intanto puoi usare operazioni e guide.</small></span>
      </div>`
};

/// Schema come la pagina principale del pannello: la macchina manda acqua calda alla casa (mandata) e la riceve
/// indietro (ritorno). Il ventilatore gira quando il compressore è in moto.
const SchemaPdc = {
    props: { d: Object },
    template: `
      <div class="pdc-schema" :class="{ 'in-moto': d?.inMoto }">
        <svg viewBox="0 0 340 168" role="img" :aria-label="'Mandata ' + gradi(d?.mandata ?? null) + ', ritorno ' + gradi(d?.ritorno ?? null)">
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
    methods: { gradi, breve: v => v === null || v === undefined ? '–' : f.numero(Math.round(v * 10) / 10) + '°' }
};

/// Valori tecnici della PANORAMICA, raggruppati come sul pannello.
const TECNICI = [
    { titolo: 'Acqua', voci: [['impianto', 'Impianto (B2)', '°C'], ['acs', 'Acqua calda (ACS)', '°C'], ['b10', 'Sonda B10', '°C'], ['portata', 'Portata', 'l/min']] },
    { titolo: 'Compressore', voci: [['percentuale', 'Percentuale macchina', '%'], ['testa_comp', 'Testa compressore', '°C'], ['scarico', 'Scarico', '°C'],
                                     ['tj', 'TJ', '°C'], ['inj', 'Iniezione', '%'], ['delta_avvio', 'Alla partenza', 's']] },
    { titolo: 'Circuito frigorifero', voci: [['bassa_press', 'Bassa pressione', 'bar'], ['alta_press', 'Alta pressione', 'bar'], ['evaporazione', 'Evaporazione', '°C'],
                                              ['condensazione', 'Condensazione', '°C'], ['subcooling', 'Sottoraffreddamento', '°C'], ['sh', 'Surriscaldamento (SH)', '°C'],
                                              ['eev', 'Valvola di espansione (EEV)', '%']] },
    { titolo: 'Ventilatore', voci: [['ventola_w', 'Potenza ventilatore', 'W']] }
];

const ROSSO = '#FF3B30', BLU = '#0A84FF', ARANCIONE = '#FF9500', GIALLO = '#FFCC00', VERDE = '#34C759';

export const PdcPagina = {
    components: { InAttesa, SchemaPdc },
    props: { id: String },
    template: `
      <Pagina titolo="Pompa di calore">
        <InAttesa v-if="!d" cosa="della pompa di calore"/>
        <div class="pdc-testa">
          <SchemaPdc :d="d"/>
          <div class="pdc-stato">
            <span class="pdc-pallino" :class="{ acceso: d?.inMoto }"></span>
            <div>
              <h2>{{ d ? d.stato : 'Pompa di calore' }}<small v-if="d?.inMoto && d.percentuale !== null"> · {{ f.numero(Math.round(d.percentuale)) }}%</small></h2>
              <p v-if="d">Ultima lettura {{ quandoLettura(d.momento) }}<template v-if="d.avvio > 0 && !d.inMoto"> · parte tra {{ d.avvio }} s</template></p>
              <p v-else>Mandata, ritorno, potenza e COP appena arrivano i dati.</p>
            </div>
          </div>
        </div>

        <div class="caldaia-widget">
          <div class="cw" :style="{ '--cw': BLU }"><small><Icona nome="termometro" :dimensione="14"/>Esterno</small><b>{{ gradi(d?.esterna ?? null) }}</b><span>sonda della macchina</span></div>
          <div class="cw" :style="{ '--cw': VERDE }"><small><Icona nome="pdc" :dimensione="14"/>Compressore</small>
            <b>{{ d?.giri != null ? f.numero(Math.round(d.giri * 10) / 10) + ' giri/s' : '–' }}</b><span>{{ d?.inMoto ? 'in moto' : d ? 'fermo' : '' }}</span></div>
          <div class="cw" :style="{ '--cw': GIALLO }"><small><Icona nome="fulmine" :dimensione="14"/>Luce</small><b>{{ kw(d?.potenza ?? null) }}</b><span>calore {{ kw(d?.calore ?? null) }}</span></div>
          <div class="cw" :style="{ '--cw': ARANCIONE }"><small><Icona nome="andamento" :dimensione="14"/>COP</small>
            <b>{{ d?.cop != null ? f.numero(Math.round(d.cop * 10) / 10) : '–' }}</b>
            <span>{{ d?.cop ? 'calore a ' + euroKwh(prezzoLuce() / d.cop) : 'solo col compressore in moto' }}</span></div>
        </div>

        <div class="titolo-sezione"><h2>Andamento</h2><span>{{ periodo === 1 ? 'ultime 24 ore' : 'ultimi 7 giorni' }}</span></div>
        <div class="scheda-borsa">
          <div class="segmenti"><button v-for="x in SERIE" :key="x.id" :class="{ attivo: serie === x.id }" @click="serie = x.id">{{ x.nome }}</button></div>
          <div v-if="punti.length > 1" class="borsa-testa">
            <small>{{ testa.etichetta }}</small>
            <b>{{ testa.valore }}</b>
            <span v-if="testa.dettaglio" class="borsa-variazione">{{ testa.dettaglio }}</span>
          </div>
          <GraficoBorsa v-if="punti.length > 1" :punti="punti" :secondaria="secondaria" :colore="serieScelta.colore" :zero="serieScelta.zero" tempo
                        :pausa="3 * 3600000" :formato="serieScelta.asse" :unita="serieScelta.unita"
                        :formato-x="periodo === 1 ? f.ora : f.giornoMese" :quante-x="4" @scorri="i => scelto = i"/>
          <Segnaposto v-else-if="caricamento" :altezza="160"/>
          <p v-else class="borsa-nota">Servono almeno due letture {{ periodo === 1 ? 'nelle ultime 24 ore' : 'negli ultimi 7 giorni' }}.</p>
          <p class="borsa-nota">{{ serieScelta.nota }}</p>
          <div class="segmenti segmenti-periodo"><button :class="{ attivo: periodo === 1 }" @click="periodo = 1">24 ore</button><button :class="{ attivo: periodo === 7 }" @click="periodo = 7">7 giorni</button></div>
        </div>

        <h2 class="sezione-operazione">Dettagli tecnici</h2>
        <Gruppo nota="Tutti i valori della pagina PANORAMICA del pannello, utili al tecnico. Per ora si aggiornano quando lanci pdc-schermo.command dal Mac." nota-sempre>
          <Riga :titolo="tecnici ? 'Nascondi i dettagli' : 'Mostra i dettagli'" icona="ingranaggio" colore="#8E8E93" quadrata @click="tecnici = !tecnici">
            <template #fine><span class="freccia-espandi" :class="{ aperta: tecnici }">›</span></template>
          </Riga>
        </Gruppo>
        <template v-if="tecnici">
          <Gruppo v-for="g in TECNICI" :key="g.titolo" :titolo="g.titolo">
            <Riga v-for="[k, nome, unita] in g.voci" :key="k" :titolo="nome" :valore="valoreTecnico(k, unita)"/>
          </Gruppo>
        </template>

        <Gruppo><Riga icona="andamento" colore="#FFCC00" titolo="Energia della casa" sottotitolo="Confronto pellet e pompa di calore" freccia @click="apri({ nome: 'energia' })"/></Gruppo>
      </Pagina>`,
    data() {
        return {
            letture: [], caricamento: true, serie: 'mandata', periodo: 1, scelto: null, tecnici: false, TECNICI, BLU, VERDE, GIALLO, ARANCIONE,
            SERIE: [
                { id: 'mandata', nome: 'Mandata', chiave: 'mandata', seconda: 'ritorno', colore: ROSSO, unita: '°C', zero: false,
                  asse: v => f.numero(Math.round(v)), formato: v => gradi(v), nota: 'Linea piena: mandata verso la casa. Tratteggiata: ritorno.' },
                { id: 'esterna', nome: 'Esterno', chiave: 'esterna', colore: BLU, unita: '°C', zero: false,
                  asse: v => f.numero(Math.round(v)), formato: v => gradi(v), nota: 'Temperatura esterna letta dalla sonda della pompa di calore.' },
                { id: 'potenza', nome: 'Potenza', chiave: 'kw_out', seconda: 'kw_in', colore: ARANCIONE, unita: 'kW', zero: true,
                  asse: v => f.numero(Math.round(v * 10) / 10), formato: v => kw(v), nota: 'Linea piena: calore prodotto. Tratteggiata: luce consumata.' },
                { id: 'cop', nome: 'COP', chiave: 'cop', colore: VERDE, unita: 'COP', zero: true,
                  asse: v => f.numero(Math.round(v * 10) / 10), formato: v => f.numero(Math.round(v * 10) / 10),
                  nota: 'kW di calore per ogni kW di luce, solo quando il compressore gira. Sopra 3 conviene sul pellet.' }
            ]
        };
    },
    async mounted() { await this.carica(); },
    watch: { periodo() { this.scelto = null; this.carica(); }, serie() { this.scelto = null; }, momento() { this.carica(); } },
    computed: {
        d() { return datiPdc(); },
        /// Nuova lettura arrivata (anche da un altro dispositivo): si ricarica lo storico.
        momento() { return this.d?.momento ?? null; },
        serieScelta() { return this.SERIE.find(x => x.id === this.serie); },
        punti() {
            const x = this.serieScelta;
            return this.letture.map(l => {
                const v = numero(l, x.chiave), moto = numero(l, 'giri_comp') > 0;
                // COP: solo i momenti col compressore in moto (gli altri restano buchi nella linea).
                return { x: new Date(l.momento), y: x.id === 'cop' && !moto ? null : v };
            });
        },
        secondaria() {
            const k = this.serieScelta.seconda;
            return k ? this.letture.map(l => ({ x: new Date(l.momento), y: numero(l, k) })) : undefined;
        },
        /// Sopra il grafico: l'ultimo valore (con minimo e massimo del periodo) o quello del punto toccato.
        testa() {
            const x = this.serieScelta, p = this.scelto !== null ? this.punti[this.scelto] : null;
            const quando = d => (f.giorniTrascorsi(f.isoGiorno(d)) <= 0 ? '' : f.dataBreve(f.isoGiorno(d)) + ', ') + f.ora(d);
            if (p) return { etichetta: quando(p.x), valore: p.y === null ? '–' : x.formato(p.y), dettaglio: '' };
            const validi = this.punti.filter(q => q.y !== null), ultimo = validi.at(-1);
            if (!ultimo) return { etichetta: 'Nessun valore', valore: '–', dettaglio: '' };
            const v = validi.map(q => q.y);
            return { etichetta: 'Ultimo valore · ' + quando(ultimo.x), valore: x.formato(ultimo.y),
                     dettaglio: `min ${x.formato(Math.min(...v))} · max ${x.formato(Math.max(...v))}` };
        }
    },
    methods: {
        apri, gradi, kw, prezzoLuce, quandoLettura, euroKwh: v => f.numero(Math.round(v * 1000) / 1000) + ' €/kWh',
        async carica() {
            this.caricamento = true;
            try { this.letture = await backend.leggiDal('pdc_letture', 'momento', new Date(Date.now() - this.periodo * 86400000).toISOString()); }
            catch { this.letture = []; }
            finally { this.caricamento = false; }
        },
        valoreTecnico(k, unita) {
            const v = this.d?.valore(k) ?? null;
            if (v === null) return '–';
            if ((k === 'impianto' || k === 'acs') && v === 0) return 'non collegata';
            return f.numero(Math.round(v * 10) / 10) + ' ' + unita;
        }
    },
    setup() { return { f }; }
};

export const SaunaPagina = {
    components: { InAttesa, TestaStato },
    props: { id: String },
    template: `
      <Pagina titolo="Sauna">
        <InAttesa v-if="!d" cosa="della sauna"/>
        <TestaStato icona="fiamma" colore="#FF9500" :acceso="!!d?.accesa" :stato="d ? (d.accesa ? 'Accesa' : 'Spenta') : ''" :momento="d?.momento"
                    titolo="Sauna" vuoto="Stato e temperatura appena arrivano i dati.">
          <p v-if="d?.accesa && d.ore !== null" :class="{ 'eroe-errore': d.ore >= ORE_AVVISO_SAUNA }">Accesa da {{ durata(d.ore) }}</p>
        </TestaStato>
        <div class="caldaia-widget">
          <div class="cw" style="--cw: #FF9500"><small><Icona nome="termometro" :dimensione="14"/>Temperatura</small><b>{{ d?.temp != null ? f.numero(Math.round(d.temp)) + ' °C' : '–' }}</b><span>{{ d?.obiettivo != null ? 'obiettivo ' + f.numero(d.obiettivo) + ' °C' : 'cabina' }}</span></div>
          <div class="cw" style="--cw: #FFCC00"><small><Icona nome="fulmine" :dimensione="14"/>Potenza</small><b>{{ d?.kw != null ? f.numero(d.kw) + ' kW' : '–' }}</b><span>{{ d?.kw && d?.ore ? '≈ ' + f.euro(d.kw * d.ore * prezzoLuce()) + ' finora' : 'stufa' }}</span></div>
        </div>
        <Gruppo :nota="'Se resta accesa più di ' + ORE_AVVISO_SAUNA + ' ore arriva un avviso (anche come notifica). L’app non la accende né la spegne.'" nota-sempre>
          <Riga titolo="Costo di un’ora" :valore="d?.kw ? f.euro(d.kw * prezzoLuce()) : '–'"/>
        </Gruppo>

        <h2 class="sezione-operazione">Sessioni</h2>
        <Gruppo :nota="sessioni.length ? 'Ultimi 30 giorni: ' + sessioni.length + (sessioni.length === 1 ? ' sessione' : ' sessioni') + (totaleKwh ? ', ' + kwh(totaleKwh) + ' ≈ ' + f.euro(totaleKwh * prezzoLuce()) : '') + '. kWh stimati dalla potenza letta.' : ''" nota-sempre>
          <Segnaposto v-if="caricamento" :righe="3"/>
          <template v-else>
              <Riga v-for="s in tutte ? sessioni : sessioni.slice(0, 5)" :key="s.inizio" icona="fiamma" :colore="s.fine ? 'var(--arancione)' : 'var(--rosso)'"
                    :titolo="f.dataBreve(s.inizio)"
                    :sottotitolo="[f.ora(s.inizio) + (s.fine ? '–' + f.ora(s.fine) : ''), durataBreve(s.ore), s.temp !== null ? 'fino a ' + Math.round(s.temp) + ' °C' : '', s.fine ? '' : 'ancora accesa'].filter(Boolean).join(' · ')"
                    :valore="s.kwh !== null ? kwh(s.kwh) + ' · ' + f.euro(s.kwh * prezzoLuce()) : '–'"/>
            <RigaEspandi :totale="sessioni.length" :mostrati="5" v-model:aperto="tutte"/>
            <Riga v-if="!sessioni.length" titolo="Nessuna sessione negli ultimi 30 giorni" class="secondario"/>
          </template>
        </Gruppo>
      </Pagina>`,
    data() { return { ORE_AVVISO_SAUNA, letture: [], caricamento: true, tutte: false }; },
    async mounted() { this.letture = await lettureRecenti(); this.caricamento = false; },
    computed: {
        d() { return datiSauna(); },
        sessioni() { return sessioniSauna(this.letture); },
        totaleKwh() { return this.sessioni.reduce((t, s) => t + (s.kwh ?? 0), 0); }
    },
    methods: {
        prezzoLuce, quandoLettura, kwh,
        /// "2 h 30 min" senza a capo all'interno (per le righe delle sessioni).
        durataBreve: ore => f.durata(ore * 3600000).replace(/ /g, '\u00a0'),
        durata(ore) { return ore < 1 ? Math.round(ore * 60) + ' min' : f.numero(Math.floor(ore)) + ' h ' + Math.round((ore % 1) * 60) + ' min'; }
    },
    setup() { return { f }; }
};
