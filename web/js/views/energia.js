// Energia: luce, pellet e sole della casa in un'unica pagina (come la sezione Energia di Home Assistant):
// spesa mese per mese, quanto costa un kWh di calore (pellet o pompa di calore) e il consumo di pellet
// rapportato al freddo (gradi-giorno), così due inverni diversi si confrontano in modo onesto.
import { db } from '../store.js';
import * as f from '../format.js';
import { serieEnergia, sommaEnergia, analisiScorta, caloSilo, prezzoKwhAl, prezzoEffettivoKwh, PREZZO_KWH_PREDEFINITO } from '../logic.js';
import { temperatureMedie, gradiGiorno } from '../meteo.js';
import { resaMisurata, letturePdc } from './pompa.js';

/// Pellet: potere calorifico (kWh per kg) e rendimento della caldaia; pompa di calore: COP stagionale
/// tipico finché non arrivano i dati veri della macchina.
export const KWH_PER_KG_PELLET = 4.8, RENDIMENTO_CALDAIA = 0.9, COP_STIMATO = 3.5;
const COLORI = { luce: '#FFCC00', pellet: '#FF9500', sole: '#34C759', calore: '#FF3B30' };
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const chiave = (a, m) => `${a}-${String(m + 1).padStart(2, '0')}`;

export const EnergiaPagina = {
    props: { id: String },
    template: `
      <Pagina titolo="Energia" aggiorna>
        <div class="segmenti segmenti-anni">
          <button v-for="a in anni" :key="a" :class="{ attivo: a === anno }" @click="anno = a">{{ a }}</button>
        </div>

        <!-- Numeri dell'anno -->
        <div class="caldaia-widget">
          <div class="cw" :style="{ '--cw': COLORI.luce }">
            <small><Icona nome="fulmine" :dimensione="14"/>Luce</small>
            <b>{{ luce.kwh ? f.quantita(Math.round(luce.kwh), 'kWh') : '–' }}</b>
            <span>{{ luce.euro ? f.euro(luce.euro) : 'nessuna bolletta' }}</span>
          </div>
          <div class="cw" :style="{ '--cw': COLORI.pellet }">
            <small><Icona nome="fiamma" :dimensione="14"/>Pellet</small>
            <b>{{ kgPellet !== null ? f.quantita(Math.round(kgPellet), 'kg') : '–' }}</b>
            <span>{{ kgPellet !== null && euroKg ? '≈ ' + f.euro(kgPellet * euroKg) : 'dalle letture del silo' }}</span>
          </div>
          <div class="cw" :style="{ '--cw': COLORI.sole }">
            <small><Icona nome="sole" :dimensione="14"/>Sole</small>
            <b>{{ sole.produzione ? f.quantita(Math.round(sole.produzione), 'kWh') : '–' }}</b>
            <span>{{ sole.produzione ? Math.round(sole.autoconsumo / sole.produzione * 100) + '% usato in casa' : 'nessun dato' }}</span>
          </div>
          <div class="cw" :style="{ '--cw': COLORI.calore }">
            <small><Icona nome="termometro" :dimensione="14"/>Calore</small>
            <b>{{ kgPellet !== null ? f.quantita(Math.round(kgPellet * KWH_PER_KG_PELLET * RENDIMENTO_CALDAIA), 'kWh') : '–' }}</b>
            <span>dal pellet</span>
          </div>
        </div>

        <!-- Spesa mese per mese -->
        <h2 class="sezione-operazione">Spesa mese per mese</h2>
        <Gruppo nota="Luce dalle bollette; pellet dai kg usciti dal silo al costo medio d’acquisto." nota-sempre>
          <BarreImpilate :colonne="colonneSpesa" :formato="v => f.numero(Math.round(v))" :altezza="160"/>
        </Gruppo>

        <!-- Quanto costa il calore -->
        <h2 class="sezione-operazione">Quanto costa il calore</h2>
        <Gruppo :nota="notaCalore" nota-sempre>
          <Riga icona="fiamma" colore="var(--arancione)" titolo="Pellet" :sottotitolo="euroKg ? f.euro(euroKg * 100) + ' al quintale' : 'nessun acquisto'"
                :valore="calorePellet ? euroKwh(calorePellet) : '–'"/>
          <Riga icona="pdc" colore="var(--blu)" titolo="Pompa di calore" :sottotitolo="'COP ' + f.numero(Math.round(cop * 10) / 10) + (copVero ? ' dalle letture (30 giorni)' : ' tipico') + ' · luce ' + euroKwh(prezzoLuce)"
                :valore="euroKwh(prezzoLuce / cop)"/>
          <Riga icona="sole" colore="var(--verde)" titolo="Pompa di calore col sole" sottotitolo="quando i pannelli producono più di quanto usa la casa" valore="quasi gratis"/>
        </Gruppo>

        <!-- Pellet e freddo: gradi-giorno -->
        <h2 class="sezione-operazione">Pellet e freddo</h2>
        <Gruppo :nota="notaFreddo" nota-sempre>
          <template v-if="mesiFreddo.length">
            <div v-if="indice" class="valore-grande">
              <div class="etichetta">{{ indice.titolo }}</div>
              <div class="numero">{{ f.numero(Math.round(indice.attuale * 10) / 10) }} <small>kg per grado-giorno</small></div>
              <div class="secondario" :class="indice.classe">{{ indice.testo }}</div>
            </div>
            <Barre :voci="mesiFreddo" :colore="COLORI.pellet" :formato="v => f.numero(Math.round(v * 10) / 10)" :altezza="140"/>
          </template>
          <Segnaposto v-else-if="caricamento" :altezza="140"/>
          <Riga v-else titolo="Servono le letture del silo di almeno un mese" class="secondario"/>
        </Gruppo>
      </Pagina>`,
    data() { return { anno: new Date().getFullYear(), medie: {}, letturePdc: [], caricamento: true, COLORI, KWH_PER_KG_PELLET, RENDIMENTO_CALDAIA, COP_STIMATO, f }; },
    async mounted() {
        letturePdc(30).then(l => { this.letturePdc = l; });
        // Temperature dal 1° gennaio di due anni fa: bastano per i mesi mostrati.
        try { this.medie = await temperatureMedie(new Date(new Date().getFullYear() - 1, 0, 1)); }
        finally { this.caricamento = false; }
    },
    computed: {
        pellet() { return db.prodotti.find(p => p.categoria === 'pellet') ?? null; },
        anni() {
            const anni = new Set([new Date().getFullYear()]);
            for (const m of serieEnergia()) anni.add(m.data.getFullYear());
            for (const m of db.fotovoltaico_mesi ?? []) anni.add(Number(String(m.mese).slice(0, 4)));
            return [...anni].sort().slice(-4);
        },
        mesiAnno() {
            const oggi = new Date();
            return Array.from({ length: 12 }, (_, m) => m).filter(m => this.anno < oggi.getFullYear() || m <= oggi.getMonth());
        },
        luce() { return sommaEnergia(serieEnergia().filter(m => m.data.getFullYear() === this.anno)); },
        /// €/kg del pellet: costo medio degli acquisti (registrato al quintale).
        euroKg() { const c = this.pellet ? analisiScorta(this.pellet).costoMedio : null; return c ? c / 100 : null; },
        kgMese() {
            const r = {};
            for (const m of this.mesiAnno) {
                const da = new Date(this.anno, m, 1), a = new Date(this.anno, m + 1, 1);
                r[chiave(this.anno, m)] = caloSilo(this.pellet, da, a > new Date() ? null : a);
            }
            return r;
        },
        kgPellet() { const v = Object.values(this.kgMese).filter(x => x !== null); return v.length ? v.reduce((t, x) => t + x, 0) : null; },
        sole() {
            const mesi = (db.fotovoltaico_mesi ?? []).filter(m => String(m.mese).startsWith(String(this.anno)));
            const s = k => mesi.reduce((t, m) => t + (Number(m[k]) || 0), 0);
            return { produzione: s('produzione'), autoconsumo: s('autoconsumo') };
        },
        colonneSpesa() {
            const luce = Object.fromEntries(serieEnergia().map(m => [m.chiave, m.euro]));
            return this.mesiAnno.map(m => {
                const k = chiave(this.anno, m), kg = this.kgMese[k];
                return { chiave: k, etichetta: MESI[m], parti: [
                    { id: 'luce', nome: 'Luce', valore: luce[k] ?? 0, colore: COLORI.luce },
                    { id: 'pellet', nome: 'Pellet', valore: kg !== null && this.euroKg ? kg * this.euroKg : 0, colore: COLORI.pellet }
                ] };
            });
        },
        /// COP della pompa di calore: calore / luce degli ultimi 30 giorni stimati dalle letture del pannello, altrimenti il valore tipico.
        copVero() { return resaMisurata(this.letturePdc); },
        cop() { return this.copVero ?? COP_STIMATO; },
        /// €/kWh di calore dal pellet.
        calorePellet() { return this.euroKg ? this.euroKg / (KWH_PER_KG_PELLET * RENDIMENTO_CALDAIA) : null; },
        /// €/kWh della luce in più consumata (quota per consumi + accisa + IVA).
        prezzoLuce() { return prezzoKwhAl(f.oggiISO()) ?? prezzoEffettivoKwh(PREZZO_KWH_PREDEFINITO); },
        notaCalore() {
            const p = this.calorePellet, h = this.prezzoLuce / this.cop;
            const conti = `Pellet: ${f.numero(KWH_PER_KG_PELLET)} kWh per kg con rendimento ${Math.round(RENDIMENTO_CALDAIA * 100)}%. Pompa di calore: prezzo della luce diviso il COP (${this.copVero ? 'calore diviso luce degli ultimi 30 giorni, stimati dalle letture del pannello della macchina' : f.numero(COP_STIMATO) + ', valore tipico finché non arrivano i dati della macchina'}).`;
            if (!p) return conti;
            const piu = p < h ? 'il pellet' : 'la pompa di calore';
            return `Oggi conviene ${piu} (${Math.round(Math.abs(p - h) / Math.max(p, h) * 100)}% in meno). ` + conti;
        },
        /// Mesi con letture del silo e temperature: kg di pellet per grado-giorno.
        mesiFreddo() {
            const r = [];
            for (const m of this.mesiAnno) {
                const k = chiave(this.anno, m), kg = this.kgMese[k];
                let gg = 0, giorni = 0;
                for (const [d, t] of Object.entries(this.medie)) if (d.startsWith(k)) { gg += gradiGiorno(t); giorni++; }
                if (kg !== null && gg > 20 && giorni > 5) r.push({ chiave: k, etichetta: MESI[m], valore: kg / gg, kg, gg });
            }
            return r;
        },
        indice() {
            const v = this.mesiFreddo;
            if (!v.length) return null;
            const ultimo = v.at(-1);
            if (v.length < 2) return { titolo: MESI[Number(ultimo.chiave.slice(5)) - 1] + ' ' + this.anno, attuale: ultimo.valore, testo: 'Il confronto arriva dal secondo mese di letture.' };
            const media = v.slice(0, -1).reduce((t, x) => t + x.valore, 0) / (v.length - 1);
            const diff = (ultimo.valore - media) / media * 100;
            return {
                titolo: MESI[Number(ultimo.chiave.slice(5)) - 1] + ' ' + this.anno, attuale: ultimo.valore,
                testo: Math.abs(diff) < 5 ? 'In linea con gli altri mesi' : `${diff > 0 ? '▲' : '▼'} ${Math.abs(Math.round(diff))}% rispetto alla media degli altri mesi`,
                classe: diff > 5 ? 'peggio' : diff < -5 ? 'meglio' : ''
            };
        },
        notaFreddo() {
            return 'Kg di pellet usciti dal silo diviso i gradi-giorno del mese (quanto la temperatura media di Dolonne è rimasta sotto i 20 °C, giorno per giorno). '
                + 'Se il valore sale a parità di freddo, la casa sta consumando più del solito (stanze lasciate in uso, porte aperte, caldaia da pulire).';
        }
    },
    methods: {
        euroKwh(v) { return v === null || v === undefined ? '–' : f.numero(Math.round(v * 1000) / 1000) + ' €/kWh'; }
    }
};
