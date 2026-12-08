// Produzione del fotovoltaico letta in automatico da FusionSolar (link Kiosk, sola lettura): ogni 15 minuti
// Supabase salva potenza, resa e curva della giornata (vedi supabase/aggiornamento-24-fotovoltaico.sql).
import { db } from '../store.js';
import * as f from '../format.js';
import { serieEnergia, sommaEnergia } from '../logic.js';

const VERDE = '#34C759';
const COLORI_ANNI = ['#34C759', '#0A84FF', '#FF9500', '#AF52DE'];

const kwh = v => v >= 1000 ? f.numero(Math.round(v / 10) / 100) + ' MWh' : f.numero(Math.round(v * 10) / 10) + ' kWh';
const kw = v => f.numero(Math.round(v * 100) / 100) + ' kW';
const oraDi = i => String(Math.floor(i / 12)).padStart(2, '0') + ':' + String(i % 12 * 5).padStart(2, '0');
const isoGiorno = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const ProduzioneFotovoltaico = {
    template: `
      <div class="fotovoltaico">
        <Vuoto v-if="!stato || !stato.aggiornato" icona="sole" :colore="VERDE" titolo="Collegamento con FusionSolar non attivo"
               :testo="stato?.errore || 'Quando il collegamento è attivo, qui compaiono potenza, produzione e grafici aggiornati ogni 15 minuti.'"/>
        <template v-else>
          <Gruppo v-if="avvisi.length">
            <Riga v-for="a in avvisi" :key="a" icona="avviso" colore="var(--arancione)" :titolo="a"/>
          </Gruppo>

          <!-- Adesso -->
          <div class="fv-adesso">
            <div class="fv-potenza">
              <small>Potenza adesso</small>
              <b v-conta="kw(stato.potenza_kw)">{{ kw(stato.potenza_kw) }}</b>
              <span>Aggiornato {{ quando }}</span>
            </div>
            <span class="fv-sole" :class="{ attivo: Number(stato.potenza_kw) > 0.05 }"><Icona nome="sole" :dimensione="30"/></span>
          </div>
          <div class="numeri-chiave fv-numeri">
            <div v-for="n in numeri" :key="n.nome"><small>{{ n.nome }}</small><b v-conta="n.valore">{{ n.valore }}</b><span v-if="n.dettaglio">{{ n.dettaglio }}</span></div>
          </div>

          <!-- Giornata, in stile Borsa -->
          <h2 class="sezione-operazione">Giornata</h2>
          <div class="scheda-borsa">
            <div class="fv-giorno">
              <button type="button" class="pulsante-barra" :disabled="indiceGiorno >= giorni.length - 1" @click="indiceGiorno++" aria-label="Giorno precedente"><Icona nome="indietro" :dimensione="18"/></button>
              <span>{{ nomeGiorno }}</span>
              <button type="button" class="pulsante-barra" :disabled="indiceGiorno <= 0" @click="indiceGiorno--" aria-label="Giorno seguente"><Icona nome="avanti" :dimensione="18"/></button>
            </div>
            <div class="borsa-testa">
              <small>{{ testa.etichetta }}</small>
              <b>{{ testa.valore }}</b>
              <span v-if="testa.dettaglio" class="borsa-variazione">{{ testa.dettaglio }}</span>
            </div>
            <GraficoBorsa v-if="punti.length" :punti="punti" :colore="VERDE" :formato="v => f.numero(v)" unita="kW" :quante-x="5" :formato-x="d => oraDi(Math.round((d - inizioGiorno) / 300000))"
                          @scorri="i => scorso = i"/>
            <p v-else class="borsa-nota">Nessuna curva salvata per questo giorno.</p>
          </div>

          <!-- Ultimi 30 giorni -->
          <h2 class="sezione-operazione">Ultimi 30 giorni</h2>
          <Gruppo :nota="notaStorico" nota-sempre>
            <Barre :voci="ultimi30" :colore="VERDE" :formato="v => f.numero(Math.round(v * 10) / 10)"/>
          </Gruppo>

          <!-- Mese per mese, un colore per anno -->
          <template v-if="serieAnni.length">
            <h2 class="sezione-operazione">Mese per mese</h2>
            <Gruppo nota="Produzione di ogni mese negli anni: tocca un mese per leggere i valori." nota-sempre>
              <BarreAnni :serie="serieAnni" :formato="v => kwh(v)"/>
            </Gruppo>
          </template>
        </template>
      </div>`,
    data() { return { VERDE, indiceGiorno: 0, scorso: null }; },
    computed: {
        stato() { return db.fotovoltaico_stato?.[0] ?? null; },
        /// Giorni salvati, dal più recente.
        giorni() { return [...(db.fotovoltaico_giorni ?? [])].sort((a, b) => String(b.giorno).localeCompare(String(a.giorno))); },
        giorno() { return this.giorni[this.indiceGiorno] ?? null; },
        inizioGiorno() { return new Date(this.giorno?.giorno + 'T00:00:00'); },
        quando() {
            const t = new Date(this.stato.aggiornato), oggi = isoGiorno(new Date()) === isoGiorno(t);
            return (oggi ? 'alle ' : f.data(isoGiorno(t)) + ' alle ') + f.ora(t);
        },
        /// Prezzo medio dell'energia negli ultimi 12 mesi di bollette (€/kWh), per stimare il valore della produzione.
        prezzo() { return sommaEnergia(serieEnergia().slice(-12)).prezzo; },
        numeri() {
            const s = this.stato, valore = v => this.prezzo && v ? ' · ≈ ' + f.euro(v * this.prezzo) : '';
            return [
                { nome: 'Oggi', valore: kwh(Number(s.oggi_kwh) || 0), dettaglio: valore(Number(s.oggi_kwh)).slice(3) },
                { nome: 'Questo mese', valore: kwh(Number(s.mese_kwh) || 0), dettaglio: valore(Number(s.mese_kwh)).slice(3) },
                { nome: "Quest'anno", valore: kwh(Number(s.anno_kwh) || 0), dettaglio: valore(Number(s.anno_kwh)).slice(3) },
                { nome: "Dall'installazione", valore: kwh(Number(s.totale_kwh) || 0), dettaglio: valore(Number(s.totale_kwh)).slice(3) }
            ];
        },
        avvisi() {
            const elenco = [];
            if (this.stato.errore) elenco.push(this.stato.errore);
            const ore = (Date.now() - new Date(this.stato.aggiornato)) / 3600000;
            if (ore > 2) elenco.push(`Nessun dato nuovo da ${ore > 48 ? Math.round(ore / 24) + ' giorni' : Math.round(ore) + ' ore'}`);
            if (this.stato.scadenza_kiosk) {
                const giorni = Math.round((new Date(this.stato.scadenza_kiosk) - Date.now()) / 86400000);
                if (giorni <= 30) elenco.push(giorni < 0 ? 'Il link Kiosk di FusionSolar è scaduto: va rinnovato' : `Il link Kiosk di FusionSolar scade tra ${giorni} giorni: va rinnovato`);
            }
            return elenco;
        },
        nomeGiorno() {
            if (!this.giorno) return '';
            const oggi = isoGiorno(new Date()), ieri = isoGiorno(new Date(Date.now() - 86400000));
            return this.giorno.giorno === oggi ? 'Oggi' : this.giorno.giorno === ieri ? 'Ieri' : f.data(this.giorno.giorno);
        },
        /// Curva del giorno scelto: un punto ogni 5 minuti (null = nessun dato, es. ore future).
        punti() {
            const curva = this.giorno?.curva ?? [];
            const base = new Date(this.giorno?.giorno + 'T00:00:00');
            // Un punto in più a mezzanotte (24:00), così l'asse ha le ore tonde 00 · 06 · 12 · 18 · 24.
            const punti = curva.map((v, i) => ({ x: new Date(base.getTime() + i * 300000), y: v === null || v === undefined ? null : Number(v) }));
            if (punti.length) punti.push({ x: new Date(base.getTime() + curva.length * 300000), y: null });
            return punti;
        },
        testa() {
            if (this.scorso !== null && this.punti[this.scorso]) {
                const p = this.punti[this.scorso];
                return { etichetta: oraDi(this.scorso), valore: p.y === null ? '–' : kw(p.y) };
            }
            const valori = this.punti.filter(p => p.y !== null);
            const picco = valori.reduce((m, p) => (p.y > (m?.y ?? -1) ? p : m), null);
            return {
                etichetta: 'Prodotti ' + (this.nomeGiorno === 'Oggi' || this.nomeGiorno === 'Ieri' ? this.nomeGiorno.toLowerCase() : 'il ' + this.nomeGiorno),
                valore: kwh(Number(this.giorno?.kwh) || 0),
                dettaglio: picco && picco.y > 0 ? `Picco ${kw(picco.y)} alle ${oraDi(this.punti.indexOf(picco))}` : ''
            };
        },
        ultimi30() {
            const perGiorno = Object.fromEntries(this.giorni.map(g => [g.giorno, Number(g.kwh) || 0]));
            return Array.from({ length: 30 }, (_, k) => {
                const d = new Date(); d.setDate(d.getDate() - 29 + k);
                const chiave = isoGiorno(d);
                const segnato = k % 5 === 4;
                // Valore scritto sopra le barre solo ogni 5 giorni (altrimenti i numeri si sovrappongono).
                return { chiave, etichetta: segnato ? String(d.getDate()) : '', valore: perGiorno[chiave] ?? null, testo: segnato ? undefined : '' };
            });
        },
        notaStorico() {
            const primo = this.giorni.at(-1)?.giorno;
            return primo ? `kWh prodotti ogni giorno. I dati si raccolgono da quando è attivo il collegamento (${f.data(primo)}).` : '';
        },
        /// Somma dei giorni salvati, mese per mese, un anno per serie (gli ultimi 4).
        serieAnni() {
            const anni = {};
            for (const g of this.giorni) {
                const [a, m] = String(g.giorno).split('-').map(Number);
                (anni[a] ??= Array(12).fill(null))[m - 1] = (anni[a][m - 1] ?? 0) + (Number(g.kwh) || 0);
            }
            return Object.keys(anni).sort().slice(-4).map((a, i) => ({ anno: a, colore: COLORI_ANNI[i], valori: anni[a] }));
        }
    },
    watch: { indiceGiorno() { this.scorso = null; } },
    methods: { kw, kwh, oraDi },
    setup() { return { f }; }
};
