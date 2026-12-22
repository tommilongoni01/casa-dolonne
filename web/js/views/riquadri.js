// Riquadri della home, come i widget di iPhone: lo stato della casa con mini grafici (silo, sole, esterno).
// Gli avvisi restano capsule che compaiono solo quando c'è qualcosa da fare. Sola lettura.
import { db } from '../store.js';
import * as f from '../format.js';
import { storicoCaldaia } from '../backend.js';
import { prodottiOperazione, lettureDeposito, coloreImpianto, riepilogoSettimana } from '../logic.js';
import { statoCaldaia, pelletNelSilo, SILO_KG } from './caldaia.js';
import { scortaProdotto } from './manutenzione.js';

const GIORNO = 86400000;
const isoLocale = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const gradi = v => v == null || !isFinite(v) ? '–' : `${v < 0 ? '−' : ''}${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }).format(Math.abs(v))}°`;

/// Linea con area sfumata (x = tempo in ms, y = valore), come nei widget.
export const LineaRiquadro = {
    props: { punti: Array, colore: String, altezza: { type: Number, default: 36 } },
    template: `
      <svg v-if="punti.length > 1" class="linea-riquadro" viewBox="0 0 100 40" preserveAspectRatio="none" :style="{ height: altezza + 'px' }" aria-hidden="true">
        <defs><linearGradient :id="id" x1="0" y1="0" x2="0" y2="1"><stop offset="0" :stop-color="colore" stop-opacity=".35"/><stop offset="1" :stop-color="colore" stop-opacity="0"/></linearGradient></defs>
        <path :d="area" :fill="'url(#' + id + ')'"/>
        <path :d="linea" fill="none" :stroke="colore" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
      </svg>`,
    data() { return { id: 'lr' + Math.random().toString(36).slice(2, 8) }; },
    computed: {
        coordinate() {
            const xs = this.punti.map(p => +p.x), ys = this.punti.map(p => p.y);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            return this.punti.map(p => [((+p.x - x0) / (x1 - x0 || 1)) * 100, 36 - ((p.y - y0) / (y1 - y0 || 1)) * 32]);
        },
        linea() { return this.coordinate.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '); },
        area() { const c = this.coordinate; return `${this.linea} L${c.at(-1)[0].toFixed(1)},40 L${c[0][0].toFixed(1)},40 Z`; }
    }
};

export const RiquadriCasa = {
    components: { LineaRiquadro },
    emits: ['apri'],
    template: `
      <div v-if="silo || sole || esterno" class="riquadri-casa" :class="'n' + numero">
        <!-- Silo: anello di riempimento, kg, quanto dura, andamento dei 14 giorni -->
        <button v-if="silo" type="button" class="riquadro" :class="{ attenzione: silo.sotto }" :style="{ '--c': silo.colore }" @click="$emit('apri', silo.pagine)">
          <span class="riquadro-testa"><Icona nome="fiamma" :dimensione="14"/>Silo</span>
          <span class="riquadro-silo">
            <svg viewBox="0 0 64 64" class="anello-silo" aria-hidden="true">
              <circle cx="32" cy="32" r="26" class="anello-fondo"/>
              <circle cx="32" cy="32" r="26" class="anello-pieno" :style="{ strokeDasharray: (silo.percento / 100 * 163.4) + ' 200' }"/>
              <text x="32" y="36.5" text-anchor="middle">{{ Math.round(silo.percento) }}%</text>
            </svg>
            <span class="riquadro-valori">
              <b v-conta="silo.testo">{{ silo.testo }}</b>
              <small :class="{ presto: silo.presto }">{{ silo.finisce || 'di ' + f.numero(capienza) + ' kg' }}</small>
            </span>
          </span>
          <LineaRiquadro :punti="silo.serie" :colore="silo.colore" :altezza="30"/>
        </button>

        <!-- Sole: potenza adesso, oggi, barre degli ultimi 7 giorni -->
        <button v-if="sole" type="button" class="riquadro" style="--c: #FFB300" @click="$emit('apri', sole.pagine)">
          <span class="riquadro-testa"><Icona nome="sole" :dimensione="14"/>Sole</span>
          <span class="riquadro-valori">
            <b v-conta="sole.kw">{{ sole.kw }}</b>
            <small>oggi {{ sole.oggi }}</small>
          </span>
          <span class="barre-riquadro" aria-hidden="true">
            <span v-for="g in sole.giorni" :key="g.giorno" :class="{ oggi: g.oggi }">
              <i :style="{ height: g.altezza + '%' }"></i><em>{{ g.lettera }}</em>
            </span>
          </span>
        </button>

        <!-- Esterno: temperatura del sensore della caldaia, min/max e linea delle 24 ore, media delle stanze -->
        <button v-if="esterno" type="button" class="riquadro riquadro-largo" style="--c: #0A84FF" @click="$emit('apri', esterno.pagine)">
          <span class="riquadro-testa"><Icona nome="termometro" :dimensione="14"/>Esterno</span>
          <span class="riquadro-riga">
            <span class="riquadro-valori">
              <b v-conta="esterno.ora">{{ esterno.ora }}</b>
              <small v-if="esterno.minmax">{{ esterno.minmax }}</small>
              <small v-if="esterno.stanze">Stanze {{ esterno.stanze }} di media</small>
            </span>
            <LineaRiquadro class="linea-esterno" :punti="serieEsterna" colore="#0A84FF" :altezza="54"/>
          </span>
        </button>
      </div>`,
    data() { return { letture: [], capienza: SILO_KG }; },
    async mounted() {
        await this.carica();
        this.timer = setInterval(() => this.carica(), 10 * 60000);
    },
    unmounted() { clearInterval(this.timer); },
    computed: {
        numero() { return [this.silo, this.sole, this.esterno].filter(Boolean).length; },
        silo() {
            const op = db.operazioni.find(o => o.tipo === 'pellet'), pel = op && prodottiOperazione(op).find(p => p.categoria === 'pellet');
            if (!pel) return null;
            const s = pelletNelSilo(pel);
            if (s.kg == null) return null;
            const scorta = scortaProdotto(pel), da = Date.now() - 14 * GIORNO;
            const serie = lettureDeposito(pel).filter(l => new Date(l.momento) >= da).map(l => ({ x: new Date(l.momento).getTime(), y: Number(l.kg) })).reverse();
            if (serie.length) serie.push({ x: Date.now(), y: s.kg });
            return {
                percento: Math.max(0, Math.min(100, s.kg / SILO_KG * 100)), testo: f.numero(Math.round(s.kg)) + ' kg', sotto: s.sotto,
                finisce: scorta.finisce, presto: scorta.presto, serie,
                colore: s.sotto ? 'var(--arancione)' : coloreImpianto(op.sezione_id),
                pagine: [{ nome: 'impianto', id: op.sezione_id }, { nome: 'caldaia', id: op.sezione_id }]
            };
        },
        sole() {
            const st = db.fotovoltaico_stato?.[0], sezione = db.sezioni.find(s => s.icona === 'sole');
            if (!st || !sezione) return null;
            const oggiIso = isoLocale(new Date());
            const giorni = [...(db.fotovoltaico_giorni ?? [])].sort((a, b) => String(a.giorno).localeCompare(String(b.giorno))).slice(-7)
                .map(g => ({ giorno: String(g.giorno), kwh: String(g.giorno) === oggiIso ? Math.max(Number(g.kwh) || 0, Number(st.oggi_kwh) || 0) : Number(g.kwh) || 0 }));
            if (!giorni.some(g => g.giorno === oggiIso)) { giorni.push({ giorno: oggiIso, kwh: Number(st.oggi_kwh) || 0 }); giorni.splice(0, giorni.length - 7); }
            const max = Math.max(...giorni.map(g => g.kwh), 0.1);
            const kwh = v => f.numero(Math.round(v * 10) / 10) + ' kWh';
            return {
                kw: f.numero(Math.round((Number(st.potenza_kw) || 0) * 10) / 10) + ' kW', oggi: kwh(Number(st.oggi_kwh) || 0),
                giorni: giorni.map(g => ({ ...g, oggi: g.giorno === oggiIso, altezza: Math.max(4, g.kwh / max * 100),
                                          lettera: 'DLMMGVS'[new Date(g.giorno + 'T12:00:00').getDay()] })),
                pagine: [{ nome: 'impianto', id: sezione.id }, { nome: 'produzione', id: sezione.id }]
            };
        },
        serieEsterna() {
            return this.letture.map(l => ({ x: new Date(l.momento).getTime(), y: Number(l.valori?.esterna) })).filter(p => isFinite(p.y));
        },
        esterno() {
            const s = statoCaldaia(), caldaia = db.sezioni.find(x => x.icona === 'fiamma');
            if (!s || s.valori?.esterna == null || !caldaia) return null;
            const t = this.serieEsterna.map(p => p.y);
            // Media delle stanze lette dal pannello (chiavi "stanza_<k>_temp").
            const stanze = Object.entries(s.valori ?? {}).filter(([k, v]) => /^stanza_.+_temp$/.test(k) && v != null && isFinite(v)).map(([, v]) => Number(v));
            return {
                ora: gradi(Number(s.valori.esterna)),
                minmax: t.length > 1 ? `min ${gradi(Math.round(Math.min(...t)))} · max ${gradi(Math.round(Math.max(...t)))}` : '',
                stanze: stanze.length ? gradi(Math.round(stanze.reduce((a, b) => a + b, 0) / stanze.length * 10) / 10) : '',
                pagine: [{ nome: 'impianto', id: caldaia.id }, { nome: 'caldaia', id: caldaia.id }]
            };
        }
    },
    methods: {
        async carica() {
            if (!statoCaldaia()) return;
            try { this.letture = await storicoCaldaia(new Date(Date.now() - GIORNO).toISOString(), 30); } catch { /* senza linea */ }
        }
    },
    setup() { return { f }; }
};

/// "La settimana a Dolonne": il lunedì e il martedì in cima alla home, il riepilogo della settimana appena finita.
/// Si chiude con ✕ (fino al lunedì dopo, su questo dispositivo). Arriva anche come notifica il lunedì mattina.
const CHIAVE_SETTIMANA = 'casaDolonne.settimanaChiusa';
export const SettimanaCasa = {
    emits: ['apri'],
    template: `
      <section v-if="visibile" class="scheda-settimana">
        <div class="settimana-testa">
          <span><b>La settimana a Dolonne</b><small>{{ periodo }}</small></span>
          <button type="button" class="settimana-chiudi" aria-label="Chiudi il riepilogo" @click="chiudi"><Icona nome="chiudi" :dimensione="14"/></button>
        </div>
        <div class="eroe-numeri settimana-numeri">
          <div v-if="r.pellet != null" class="eroe-numero"><b>{{ n(r.pellet) }} kg</b><small>Pellet bruciato</small></div>
          <div v-if="r.sole != null" class="eroe-numero"><b>{{ n(r.sole) }} kWh</b><small>Sole prodotto</small></div>
          <div class="eroe-numero"><b>{{ r.spese ? f.euro(r.spese) : '–' }}</b><small>Spese</small></div>
          <div class="eroe-numero" :title="r.elencoFatte.join(', ')"><b>{{ r.fatte }}</b><small>{{ r.fatte === 1 ? 'Cosa fatta' : 'Cose fatte' }}</small></div>
        </div>
        <button type="button" class="settimana-programma" @click="$emit('apri', [{ scorri: 'in-programma' }])">
          <Icona nome="calendario" :dimensione="15"/>{{ r.daFare ? (r.daFare === 1 ? '1 cosa in programma' : r.daFare + ' cose in programma') + ' questa settimana' : 'Niente in programma questa settimana' }}
          <Icona v-if="r.daFare" nome="avanti" :dimensione="14" class="secondario"/>
        </button>
      </section>`,
    data() { return { chiusa: localStorage.getItem(CHIAVE_SETTIMANA) }; },
    computed: {
        r() { return riepilogoSettimana(); },
        chiave() { return this.r.da.toISOString().slice(0, 10); },
        /// Lunedì e martedì, se non chiusa per questa settimana.
        visibile() { return [1, 2].includes(new Date().getDay()) && this.chiusa !== this.chiave; },
        periodo() {
            const fine = new Date(this.r.a); fine.setDate(fine.getDate() - 1);
            const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
            return `${fmt.format(this.r.da)} – ${fmt.format(fine)}`;
        }
    },
    methods: {
        n: v => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(v),
        chiudi() { localStorage.setItem(CHIAVE_SETTIMANA, this.chiave); this.chiusa = this.chiave; }
    },
    setup() { return { f }; }
};
