// Mini grafici nelle capsule della home (silo, sole, esterno) e "La settimana a Dolonne". Sola lettura.
// Restano capsule come le altre: il grafico prende il posto dell'icona tonda, per non occupare più spazio.
import { reactive } from 'vue';
import { db } from '../store.js';
import * as f from '../format.js';
import { storicoCaldaia } from '../backend.js';
import { prodottiOperazione, coloreImpianto, riepilogoSettimana } from '../logic.js';
import { statoCaldaia, pelletNelSilo, SILO_KG } from './caldaia.js';
import { scortaProdotto } from './manutenzione.js';

const GIORNO = 86400000;
const isoLocale = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const gradi = v => v == null || !isFinite(v) ? '–' : `${v < 0 ? '−' : ''}${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }).format(Math.abs(v))}°`;

// ---------------------------------------------------------------------
// La settimana a Dolonne: il lunedì scheda compatta in cima; chiusa (o dal martedì) diventa una capsula.
// ---------------------------------------------------------------------
const CHIAVE_SETTIMANA = 'casaDolonne.settimanaChiusa';
const settimana = reactive({ chiusa: localStorage.getItem(CHIAVE_SETTIMANA), aperta: false });
const chiaveSettimana = r => isoLocale(r.da);
const settimanaEspansa = r => settimana.aperta || (new Date().getDay() === 1 && settimana.chiusa !== chiaveSettimana(r));
const n0 = v => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(v);

export const SettimanaCasa = {
    emits: ['apri'],
    template: `
      <section v-if="espansa" class="scheda-settimana">
        <div class="settimana-testa">
          <b>La settimana a Dolonne</b><small>{{ periodo }}</small>
          <button type="button" class="settimana-chiudi" aria-label="Rimpicciolisci" @click="chiudi"><Icona nome="chiudi" :dimensione="13"/></button>
        </div>
        <div class="settimana-valori">
          <span v-if="r.pellet != null"><b>{{ n0(r.pellet) }} kg</b> pellet</span>
          <span v-if="r.sole != null"><b>{{ n0(r.sole) }} kWh</b> sole</span>
          <span><b>{{ r.spese ? f.euro(r.spese) : '0 €' }}</b> spese</span>
          <span :title="r.elencoFatte.join(', ')"><b>{{ r.fatte }}</b> {{ r.fatte === 1 ? 'fatta' : 'fatte' }}</span>
          <button v-if="r.daFare" type="button" @click="$emit('apri', [{ scorri: 'in-programma' }])"><b>{{ r.daFare }}</b> in programma ›</button>
        </div>
      </section>`,
    computed: {
        r() { return riepilogoSettimana(); },
        espansa() { return settimanaEspansa(this.r); },
        periodo() {
            const fine = new Date(this.r.a); fine.setDate(fine.getDate() - 1);
            const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
            return `${fmt.format(this.r.da)} – ${fmt.format(fine)}`;
        }
    },
    methods: {
        n0,
        chiudi() {
            settimana.aperta = false; settimana.chiusa = chiaveSettimana(this.r);
            localStorage.setItem(CHIAVE_SETTIMANA, settimana.chiusa);
        }
    },
    setup() { return { f }; }
};

// ---------------------------------------------------------------------
// Capsule con mini grafico: silo (anello), sole (barre dei 7 giorni), esterno (linea delle 24 ore), settimana rimpicciolita
// ---------------------------------------------------------------------
export const CapsuleGrafici = {
    emits: ['apri'],
    template: `
      <button v-if="silo" type="button" class="capsula-stato capsula-grafico" :class="{ attenzione: silo.sotto }" :style="{ '--c': silo.colore }" @click="$emit('apri', silo.pagine)">
        <svg viewBox="0 0 34 34" class="mini-anello" aria-hidden="true">
          <circle cx="17" cy="17" r="13.5" class="fondo"/>
          <circle cx="17" cy="17" r="13.5" class="pieno" :style="{ strokeDasharray: (silo.percento / 100 * 84.8) + ' 100' }"/>
        </svg>
        <span class="capsula-testi"><small>Silo · {{ Math.round(silo.percento) }}%</small><b v-conta="silo.testo">{{ silo.testo }}</b></span>
      </button>
      <button v-if="sole" type="button" class="capsula-stato capsula-grafico" style="--c: #FFB300" @click="$emit('apri', sole.pagine)">
        <span class="mini-barre" aria-hidden="true"><i v-for="g in sole.giorni" :key="g.giorno" :class="{ oggi: g.oggi }" :style="{ height: g.altezza + '%' }"></i></span>
        <span class="capsula-testi"><small>Sole · oggi {{ sole.oggi }}</small><b v-conta="sole.kw">{{ sole.kw }}</b></span>
      </button>
      <button v-if="esterno" type="button" class="capsula-stato capsula-grafico" style="--c: #0A84FF" @click="$emit('apri', esterno.pagine)">
        <svg v-if="linea" viewBox="0 0 34 34" class="mini-linea-capsula" aria-hidden="true"><path :d="linea" fill="none" stroke="var(--c)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span class="capsula-testi"><small>Esterno{{ esterno.minmax ? ' · ' + esterno.minmax : '' }}</small><b v-conta="esterno.ora">{{ esterno.ora }}</b></span>
      </button>
      <button v-if="!settimanaAperta" type="button" class="capsula-stato" style="--c: var(--accento)" @click="apriSettimana">
        <span class="capsula-icona"><Icona nome="calendario" :dimensione="17"/></span>
        <span class="capsula-testi"><small>Settimana scorsa</small><b>{{ testoSettimana }}</b></span>
      </button>`,
    data() { return { letture: [] }; },
    async mounted() {
        await this.carica();
        this.timer = setInterval(() => this.carica(), 10 * 60000);
    },
    unmounted() { clearInterval(this.timer); },
    computed: {
        silo() {
            const op = db.operazioni.find(o => o.tipo === 'pellet'), pel = op && prodottiOperazione(op).find(p => p.categoria === 'pellet');
            if (!pel) return null;
            const s = pelletNelSilo(pel);
            if (s.kg == null) return null;
            const scorta = scortaProdotto(pel);
            return {
                percento: Math.max(0, Math.min(100, s.kg / SILO_KG * 100)), testo: f.numero(Math.round(s.kg)) + ' kg', sotto: s.sotto || scorta.presto,
                colore: s.sotto || scorta.presto ? 'var(--arancione)' : coloreImpianto(op.sezione_id),
                pagine: [{ nome: 'impianto', id: op.sezione_id }, { nome: 'caldaia', id: op.sezione_id }]
            };
        },
        sole() {
            const st = db.fotovoltaico_stato?.[0], sezione = db.sezioni.find(s => s.icona === 'sole');
            if (!st || !sezione) return null;
            const oggiIso = isoLocale(new Date());
            const giorni = [...(db.fotovoltaico_giorni ?? [])].sort((a, b) => String(a.giorno).localeCompare(String(b.giorno)))
                .filter(g => String(g.giorno) !== oggiIso).slice(-6).map(g => ({ giorno: String(g.giorno), kwh: Number(g.kwh) || 0 }));
            giorni.push({ giorno: oggiIso, kwh: Number(st.oggi_kwh) || 0 });
            const max = Math.max(...giorni.map(g => g.kwh), 0.1);
            return {
                kw: f.numero(Math.round((Number(st.potenza_kw) || 0) * 10) / 10) + ' kW',
                oggi: f.numero(Math.round((Number(st.oggi_kwh) || 0) * 10) / 10) + ' kWh',
                giorni: giorni.map(g => ({ ...g, oggi: g.giorno === oggiIso, altezza: Math.max(8, g.kwh / max * 100) })),
                pagine: [{ nome: 'impianto', id: sezione.id }, { nome: 'produzione', id: sezione.id }]
            };
        },
        serie() { return this.letture.map(l => Number(l.valori?.esterna)).filter(v => isFinite(v)); },
        linea() {
            const v = this.serie;
            if (v.length < 2) return '';
            const y0 = Math.min(...v), y1 = Math.max(...v);
            return v.map((y, i) => `${i ? 'L' : 'M'}${(3 + i / (v.length - 1) * 28).toFixed(1)},${(26 - ((y - y0) / (y1 - y0 || 1)) * 18).toFixed(1)}`).join(' ');
        },
        esterno() {
            const s = statoCaldaia(), caldaia = db.sezioni.find(x => x.icona === 'fiamma');
            if (!s || s.valori?.esterna == null || !caldaia) return null;
            const t = this.serie;
            return {
                ora: gradi(Number(s.valori.esterna)),
                minmax: t.length > 1 ? `${gradi(Math.round(Math.min(...t)))} / ${gradi(Math.round(Math.max(...t)))}` : '',
                pagine: [{ nome: 'impianto', id: caldaia.id }, { nome: 'caldaia', id: caldaia.id }]
            };
        },
        riepilogo() { return riepilogoSettimana(); },
        settimanaAperta() { return settimanaEspansa(this.riepilogo); },
        testoSettimana() {
            const r = this.riepilogo;
            return r.pellet != null ? `${n0(r.pellet)} kg pellet` : r.sole != null ? `${n0(r.sole)} kWh sole` : `${r.fatte} ${r.fatte === 1 ? 'cosa fatta' : 'cose fatte'}`;
        }
    },
    methods: {
        apriSettimana() { settimana.aperta = true; },
        async carica() {
            if (!statoCaldaia()) return;
            try { this.letture = await storicoCaldaia(new Date(Date.now() - GIORNO).toISOString(), 60); } catch { /* senza linea */ }
        }
    }
};
