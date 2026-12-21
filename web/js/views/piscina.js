// Panoramica della piscina nella pagina dell'impianto: valori principali e grafici (non un'operazione).
// Acqua e riscaldamento dal pannello della caldaia, pH dalle misure, ossigeno dalla scorta del magazzino.
import { db } from '../store.js';
import { backend } from '../backend.js';
import * as f from '../format.js';
import { operazioniDi, prodottiOperazione, analisiScorta, quantitaScorta } from '../logic.js';
import { statoCaldaia, quandoLettura, campiona } from './caldaia.js';

const AZZURRO = '#32ADE6';
const gradi = (v, d = 1) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: d }).format(v) + ' °C';

export const PanoramicaPiscina = {
    props: { sezione: Object },
    template: `
      <div class="caldaia-widget">
        <div class="cw" style="--cw: #32ADE6">
          <small><Icona nome="termometro" :dimensione="14"/>Acqua</small>
          <b>{{ acqua ? gradi(acqua.temp) : '–' }}</b>
          <span>{{ acqua ? (acqua.richiesta != null ? 'richiesti ' + gradi(acqua.richiesta, 0) : '') : 'dalla caldaia' }}</span>
        </div>
        <div class="cw" :style="{ '--cw': colorePh }">
          <small><Icona nome="provetta" :dimensione="14"/>pH</small>
          <b>{{ ph ? f.ph(ph.valore) : '–' }}</b>
          <span>{{ ph ? statoPh + ' · ' + quantoFa(ph.data) : 'nessuna misura' }}</span>
        </div>
        <div class="cw" :style="{ '--cw': ossigeno && ossigeno.basso ? 'var(--rosso)' : '#30B0C7' }">
          <small><Icona nome="bolle" :dimensione="14"/>Ossigeno</small>
          <b>{{ ossigeno ? ossigeno.testo : '–' }}</b>
          <span>{{ ossigeno ? (ossigeno.basso ? 'sotto la scorta minima' : 'in magazzino') : '' }}</span>
        </div>
        <div class="cw" style="--cw: #FF9500">
          <small><Icona nome="fiamma" :dimensione="14"/>Riscaldamento</small>
          <b class="cw-testo">{{ acqua && acqua.stato ? acqua.stato : '–' }}</b>
          <span>{{ acqua ? 'letto ' + quandoLettura(acqua.momento) : 'nessuna lettura' }}</span>
        </div>
      </div>

      <div class="titolo-sezione"><h2>Andamento</h2><span>ultimi 30 giorni</span></div>
      <div class="scheda-borsa">
        <div class="segmenti"><button v-for="x in serieDisponibili" :key="x.id" :class="{ attivo: serieScelta.id === x.id }" @click="serie = x.id">{{ x.nome }}</button></div>
        <div v-if="punti.length > 1" class="borsa-testa">
          <small>{{ testa.etichetta }}</small>
          <b>{{ testa.valore }}</b>
          <span v-if="testa.dettaglio" class="borsa-variazione">{{ testa.dettaglio }}</span>
        </div>
        <GraficoBorsa v-if="punti.length > 1" :punti="punti" :colore="serieScelta.colore" :zero="serieScelta.id === 'ossigeno'" tempo
                      :pausa="serieScelta.id === 'acqua' ? 18 * 3600000 : undefined"
                      :formato="serieScelta.asse" :unita="serieScelta.unita" :formato-x="f.giornoMese" :quante-x="4" @scorri="i => scelto = i"/>
        <Segnaposto v-else-if="caricamento" :altezza="160"/>
        <p v-else class="borsa-nota">Servono almeno due valori negli ultimi 30 giorni.</p>
        <p v-if="punti.length > 1 && serieScelta.id === 'acqua'" class="borsa-nota">Media ogni 6 ore. Tocca il grafico per leggere un momento.</p>
      </div>`,
    data() { return { serie: 'acqua', letture: [], caricamento: false, scelto: null }; },
    watch: { serie() { this.scelto = null; } },
    computed: {
        operazione() { return tipo => operazioniDi(this.sezione).find(o => o.tipo === tipo); },
        acqua() {
            const s = statoCaldaia();
            return s?.valori?.piscina_temp != null
                ? { temp: s.valori.piscina_temp, richiesta: s.valori.piscina_richiesta, stato: s.testi?.piscina_stato, momento: s.momento } : null;
        },
        misure() {
            return db.misure_ph.map(m => ({ data: m.data, valore: Number(m.dosimetro ?? m.scuba) }))
                .filter(m => isFinite(m.valore) && m.valore > 0).sort((a, b) => b.data.localeCompare(a.data));
        },
        ph() { return this.misure[0] ?? null; },
        /// Fascia ideale 7,0–7,4; accettabile 6,8–7,8.
        statoPh() { const v = this.ph.valore; return v >= 7 && v <= 7.4 ? 'ideale' : v >= 6.8 && v <= 7.8 ? 'da tenere d’occhio' : 'da correggere'; },
        colorePh() { if (!this.ph) return 'var(--secondario)'; const v = this.ph.valore; return v >= 7 && v <= 7.4 ? 'var(--verde)' : v >= 6.8 && v <= 7.8 ? 'var(--arancione)' : 'var(--rosso)'; },
        prodottoOssigeno() { const o = this.operazione('ossigeno'); return o ? prodottiOperazione(o).find(p => p.categoria === 'ossigeno') ?? null : null; },
        ossigeno() {
            const p = this.prodottoOssigeno;
            if (!p) return null;
            const giacenza = analisiScorta(p).giacenza;
            return { testo: quantitaScorta(p, giacenza), basso: Number(p.scorta_minima) > 0 && giacenza <= Number(p.scorta_minima) };
        },
        serieDisponibili() {
            return [
                { id: 'acqua', nome: 'Acqua', colore: AZZURRO, unita: '°C', asse: v => f.numero(Math.round(v)), formato: v => gradi(v) },
                { id: 'ph', nome: 'pH', colore: '#34C759', unita: 'pH', asse: v => f.ph(v), formato: v => f.ph(v) },
                this.prodottoOssigeno ? { id: 'ossigeno', nome: 'Ossigeno', colore: '#30B0C7', unita: this.prodottoOssigeno.unita || 'l',
                                          asse: v => f.numero(Math.round(v)), formato: v => f.numero(Math.round(v)) + ' ' + (this.prodottoOssigeno.unita || 'l') } : null
            ].filter(Boolean);
        },
        serieScelta() { return this.serieDisponibili.find(x => x.id === this.serie) ?? this.serieDisponibili[0]; },
        /// Sopra il grafico: l'ultimo valore (con minimo e massimo dei 30 giorni) o quello del punto toccato.
        testa() {
            const x = this.serieScelta, p = this.scelto !== null ? this.punti[this.scelto] : null;
            if (p) return { etichetta: f.dataBreve(f.isoGiorno(p.x)) + (x.id === 'acqua' ? ' · media di 6 ore' : ''), valore: x.formato(p.y), dettaglio: '' };
            const v = this.punti.map(q => q.y), ultimo = this.punti.at(-1);
            return { etichetta: 'Ultimo valore · ' + f.dataBreve(f.isoGiorno(ultimo.x)), valore: x.formato(ultimo.y),
                     dettaglio: `min ${x.formato(Math.min(...v))} · max ${x.formato(Math.max(...v))} in 30 giorni` };
        },
        punti() {
            const da = Date.now() - 30 * 86400000;
            if (this.serieScelta.id === 'acqua') return campiona(this.letture, 'piscina_temp', 360);
            if (this.serieScelta.id === 'ph') {
                return [...this.misure].reverse().filter(m => f.giorno(m.data) >= da).map(m => ({ x: f.giorno(m.data), y: m.valore }));
            }
            return (analisiScorta(this.prodottoOssigeno).andamento ?? []).filter(a => f.giorno(a.data) >= da).map(a => ({ x: f.giorno(a.data), y: Number(a.valore) }));
        }
    },
    async mounted() {
        if (!this.acqua) { if (this.misure.length) this.serie = 'ph'; return; }
        this.caricamento = true;
        try { this.letture = await backend.leggiDal('caldaia_letture', 'momento', new Date(Date.now() - 30 * 86400000).toISOString()); }
        catch { this.letture = []; }
        finally { this.caricamento = false; }
    },
    methods: {
        gradi, quandoLettura,
        quantoFa(data) { const g = f.giorniTrascorsi(data); return g <= 0 ? 'oggi' : g === 1 ? 'ieri' : `${g} giorni fa`; }
    },
    setup() { return { f }; }
};
