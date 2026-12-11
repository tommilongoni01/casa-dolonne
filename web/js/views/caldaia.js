// Caldaia ETA: valori letti dal pannello ETAtouch (solo lettura) da un dispositivo collegato alla rete dello chalet
// e salvati su Supabase (vedi supabase/aggiornamento-32-caldaia.sql e raccoglitore/caldaia.py).
import { db } from '../store.js';
import { backend } from '../backend.js';
import * as f from '../format.js';

const ARANCIONE = '#FF9500';

/// Stato dell'ultima lettura: { momento, valori, testi, unita, errori } oppure null se la caldaia non è mai stata letta.
export const statoCaldaia = () => (db.caldaia_stato?.[0]?.momento ? db.caldaia_stato[0] : null);

/// "adesso", "12 min fa", "3 ore fa", "ieri alle 18:20", "lun 8 dic alle 9:10"
export function quandoLettura(momento) {
    const t = new Date(momento), minuti = Math.round((Date.now() - t) / 60000);
    if (minuti < 2) return 'adesso';
    if (minuti < 60) return `${minuti} min fa`;
    if (minuti < 6 * 60) return `${Math.round(minuti / 60)} ${Math.round(minuti / 60) === 1 ? 'ora' : 'ore'} fa`;
    const oggi = f.isoGiorno(new Date()), giorno = f.isoGiorno(t);
    if (giorno === oggi) return `oggi alle ${f.ora(t)}`;
    if (giorno === f.isoGiorno(new Date(Date.now() - 86400000))) return `ieri alle ${f.ora(t)}`;
    return `${f.dataBreve(giorno)} alle ${f.ora(t)}`;
}

/// Valore pronto da mostrare: numero formattato con la sua unità, oppure il testo del pannello.
function mostra(s, chiave, decimali = 0) {
    const v = s?.valori?.[chiave];
    if (v === undefined || v === null) return s?.testi?.[chiave] ?? '–';
    const unita = s.unita?.[chiave] ?? '';
    if (unita === 's') return f.numero(Math.round(v / 3600)) + ' h';
    const n = new Intl.NumberFormat('it-IT', { minimumFractionDigits: decimali, maximumFractionDigits: decimali }).format(v);
    return unita ? `${n} ${unita}` : n;
}

/// Lo stato di un circuito o di una stanza è "acceso" quando il pannello dice On, ON o Riscaldare.
const acceso = testo => /^(on\b|riscald)/i.test(String(testo ?? '').trim());

/// Riquadro della caldaia nella dashboard dell'impianto: stato, temperature principali, ultima lettura.
export const RiquadroCaldaia = {
    template: `
      <button v-if="s" type="button" class="riquadro-principale riquadro-caldaia" :class="{ 'stato-allarme': errori.length }"
              :style="{ '--colore-riquadro': colore }" @click="$emit('apri')">
        <span class="rp-testa">
          <span class="rp-icona"><Icona nome="fiamma" :dimensione="16"/></span>
          <span class="rp-etichetta">Caldaia ETA</span>
          <span class="rp-quando">{{ quando }}</span>
          <Icona nome="avanti" :dimensione="16" class="rp-freccia"/>
        </span>
        <span class="rp-corpo">
          <span class="rp-valore rp-solo-testo"><b>{{ s.testi.caldaia_stato || '–' }}</b></span>
        </span>
        <span class="rp-dettagli">
          <span><small>Caldaia</small><b>{{ mostra(s, 'caldaia_temp') }}</b></span>
          <span><small>Puffer</small><b>{{ mostra(s, 'puffer_carica') }}</b></span>
          <span><small>Esterno</small><b>{{ mostra(s, 'esterna', 1) }}</b></span>
          <span v-if="errori.length"><small>Avvisi</small><b class="testo-rosso">{{ errori.length }}</b></span>
        </span>
      </button>`,
    emits: ['apri'],
    data() { return { colore: ARANCIONE, ora: Date.now() }; },
    computed: {
        s() { return statoCaldaia(); },
        errori() { return this.s?.errori ?? []; },
        quando() { this.ora; return 'letta ' + quandoLettura(this.s.momento); }
    },
    mounted() { this.timer = setInterval(() => { this.ora = Date.now(); }, 60000); },
    unmounted() { clearInterval(this.timer); },
    methods: { mostra }
};

/// Grafici degli ultimi giorni: una serie alla volta.
const SERIE = [
    { id: 'caldaia', nome: 'Caldaia', chiave: 'caldaia_temp', unita: '°C', colore: ARANCIONE },
    { id: 'puffer', nome: 'Puffer', chiave: 'puffer_1', unita: '°C', colore: '#FF3B30' },
    { id: 'esterno', nome: 'Esterno', chiave: 'esterna', unita: '°C', colore: '#0A84FF', decimali: 1 },
    { id: 'deposito', nome: 'Deposito', chiave: 'deposito_scorta', unita: 'kg', colore: '#A2845E' }
];
const PERIODI = [[1, '24 ore'], [7, '7 giorni'], [30, '30 giorni']];

export const CaldaiaPagina = {
    template: `
      <Pagina titolo="Caldaia ETA">
        <Vuoto v-if="!s" icona="fiamma" :colore="colore" titolo="Nessuna lettura della caldaia"
               testo="I valori arrivano quando un dispositivo con il raccoglitore (il Mac o l'iPhone con Comandi Rapidi) è collegato al Wi-Fi dello chalet."/>
        <template v-else>
          <div class="caldaia-testa">
            <span class="caldaia-fiamma" :class="{ accesa: accesa }"><Icona nome="fiamma" :dimensione="30"/></span>
            <div>
              <h2>{{ s.testi.caldaia_stato || '–' }}</h2>
              <p>Ultima lettura {{ quandoLettura(s.momento) }}<template v-if="vecchia"> · i valori possono essere cambiati</template></p>
            </div>
          </div>

          <div v-if="s.errori.length" class="banner-avvisi">
            <div v-for="(e, i) in s.errori" :key="i" class="banner-avviso" :class="e.priorita === 'Errore' ? 'gravita-scaduto' : 'gravita-inScadenza'">
              <span class="banner-icona"><Icona nome="avviso" :dimensione="18"/></span>
              <span class="banner-testi"><b>{{ e.messaggio }}</b><small class="a-capo">{{ e.blocco }} · dal {{ dataErrore(e.quando) }}</small><small class="a-capo">{{ e.testo }}</small></span>
            </div>
          </div>

          <div class="titolo-sezione"><h2>Caldaia</h2></div>
          <div class="numeri-chiave">
            <div v-for="n in numeriCaldaia" :key="n.nome"><small>{{ n.nome }}</small><b>{{ n.valore }}</b></div>
          </div>

          <div class="titolo-sezione"><h2>Puffer e acqua calda</h2><span>{{ mostra(s, 'puffer_potenza', 1) }} richiesti</span></div>
          <div class="caldaia-puffer">
            <div class="puffer-serbatoio" :style="{ '--carica': (s.valori.puffer_carica ?? 0) + '%' }">
              <span v-for="k in ['puffer_1', 'puffer_2', 'puffer_3', 'puffer_4']" :key="k" :style="{ background: coloreTemp(s.valori[k]) }">{{ mostra(s, k) }}</span>
            </div>
            <div class="puffer-dati">
              <div><small>Carica</small><b>{{ mostra(s, 'puffer_carica') }}</b><i class="puffer-barra"><i :style="{ width: (s.valori.puffer_carica ?? 0) + '%' }"></i></i></div>
              <div><small>Acqua calda (bollitore)</small><b>{{ mostra(s, 'acs_sopra') }}</b><span>sotto {{ mostra(s, 'acs_sotto') }}</span></div>
              <div><small>Solare</small><b>{{ mostra(s, 'solare_collettore') }}</b><span>pompa {{ mostra(s, 'solare_pompa') }}</span></div>
              <div><small>Esterno</small><b>{{ mostra(s, 'esterna', 1) }}</b></div>
            </div>
          </div>

          <div class="titolo-sezione"><h2>Andamento</h2></div>
          <div class="scheda-borsa">
            <div class="segmenti"><button v-for="x in SERIE" :key="x.id" :class="{ attivo: serie === x.id }" @click="serie = x.id">{{ x.nome }}</button></div>
            <div class="segmenti"><button v-for="[g, nome] in PERIODI" :key="g" :class="{ attivo: giorni === g }" @click="giorni = g">{{ nome }}</button></div>
            <GraficoBorsa v-if="punti.length > 1" :punti="punti" :colore="serieScelta.colore" :zero="serieScelta.id === 'deposito'"
                          :formato="v => f.numero(Math.round(v))" :unita="serieScelta.unita" :formato-x="etichettaX" :quante-x="4"/>
            <p v-else class="borsa-nota">{{ caricamento ? 'Caricamento…' : 'Servono almeno due letture in questo periodo.' }}</p>
          </div>

          <div class="titolo-sezione"><h2>Circuiti</h2></div>
          <Gruppo class="gruppo-sezione">
            <Riga v-for="c in circuiti" :key="c.k" :titolo="c.nome" :sottotitolo="s.testi['circuito_' + c.k + '_stato']"
                  :valore="mostra(s, 'circuito_' + c.k + '_mandata') + ' · ' + kw(s.valori['circuito_' + c.k + '_carico'])">
              <template #fine><i class="pallino" :class="acceso(s.testi['circuito_' + c.k + '_stato']) ? 'verde' : ''"></i></template>
            </Riga>
          </Gruppo>

          <div class="titolo-sezione"><h2>Stanze</h2><span>{{ stanzeAccese }} in riscaldamento</span></div>
          <div class="griglia-stanze">
            <div v-for="st in stanze" :key="st.k" class="stanza-eta" :class="{ accesa: st.accesa }">
              <small>{{ st.nome }}</small><b>{{ mostra(s, 'stanza_' + st.k + '_temp', 1) }}</b>
              <span>{{ st.accesa ? 'In riscaldamento' : 'Spenta' }}</span>
            </div>
          </div>

          <div class="titolo-sezione"><h2>Piscina</h2></div>
          <div class="numeri-chiave">
            <div><small>Acqua</small><b>{{ mostra(s, 'piscina_temp', 1) }}</b><span>richiesta {{ mostra(s, 'piscina_richiesta', 1) }}</span></div>
            <div><small>Stato</small><b>{{ s.testi.piscina_stato || '–' }}</b></div>
          </div>

          <div class="titolo-sezione"><h2>Contatori</h2></div>
          <div class="numeri-chiave">
            <div v-for="n in contatori" :key="n.nome"><small>{{ n.nome }}</small><b>{{ n.valore }}</b></div>
          </div>
          <p class="nota-caldaia">Valori letti dal pannello della caldaia in sola lettura{{ s.fonte ? ' (da ' + s.fonte + ')' : '' }}. Il consumo di pellet è calcolato dalla caldaia, non pesato.</p>
        </template>
      </Pagina>`,
    data() { return { colore: ARANCIONE, SERIE, PERIODI, serie: 'caldaia', giorni: 7, letture: [], caricamento: false }; },
    computed: {
        s() { return statoCaldaia(); },
        accesa() { return /riscald|accension/i.test(this.s?.testi?.caldaia_stato ?? ''); },
        vecchia() { return Date.now() - new Date(this.s.momento) > 30 * 60000; },
        numeriCaldaia() {
            const s = this.s;
            return [
                { nome: 'Temperatura', valore: mostra(s, 'caldaia_temp') }, { nome: 'Ritorno', valore: mostra(s, 'caldaia_ritorno') },
                { nome: 'Gas di scarico', valore: mostra(s, 'caldaia_fumi') }, { nome: 'Ossigeno residuo', valore: mostra(s, 'caldaia_ossigeno', 1) },
                { nome: 'Pressione', valore: mostra(s, 'caldaia_pressione', 2) }, { nome: 'Recipiente pellet', valore: s.testi.caldaia_recipiente || '–' }
            ];
        },
        contatori() {
            const s = this.s;
            return [
                { nome: 'Pellet nel deposito', valore: mostra(s, 'deposito_scorta') }, { nome: 'Consumo totale', valore: mostra(s, 'consumo_totale') },
                { nome: 'Dallo svuotamento box cenere', valore: mostra(s, 'consumo_box_cenere') }, { nome: "Dall'ultimo asporto cenere", valore: mostra(s, 'consumo_asporto_cenere') },
                { nome: 'Ore a carico nominale', valore: mostra(s, 'ore_carico') }, { nome: 'Ore dalla pulizia', valore: mostra(s, 'ore_pulizia') },
                { nome: 'Ore dalla manutenzione', valore: mostra(s, 'ore_manutenzione') }, { nome: 'Accensioni', valore: mostra(s, 'accensioni') }
            ];
        },
        circuiti() { return [{ k: 'pt', nome: 'Piano Terra' }, { k: 'p1', nome: 'Piano Primo' }, { k: 'pi', nome: 'Piano Interrato' }]; },
        /// Stanze del pannello, con il nome dall'elenco dei valori (es. "Camera Mat P1").
        stanze() {
            return (db.caldaia_variabili ?? []).filter(v => v.gruppo === 'stanze' && v.chiave.endsWith('_temp'))
                .sort((a, b) => a.ordine - b.ordine)
                .map(v => { const k = v.chiave.slice('stanza_'.length, -'_temp'.length); return { k, nome: v.nome, accesa: acceso(this.s.testi['stanza_' + k + '_stato']) }; });
        },
        stanzeAccese() { const n = this.stanze.filter(x => x.accesa).length; return n === 1 ? '1 stanza' : `${n} stanze`; },
        serieScelta() { return SERIE.find(x => x.id === this.serie); },
        punti() {
            const k = this.serieScelta.chiave;
            return this.letture.filter(l => l.valori?.[k] !== undefined).map(l => ({ x: new Date(l.momento), y: Number(l.valori[k]) }));
        }
    },
    watch: { giorni: { immediate: true, handler() { this.carica(); } }, 's.momento'() { this.carica(); } },
    methods: {
        mostra, acceso, quandoLettura,
        kw: w => w === undefined || w === null ? '–' : f.numero(Math.round(w / 100) / 10) + ' kW',
        /// Colore di una sonda del puffer: dal blu (freddo) al rosso (caldo).
        coloreTemp(t) {
            const p = Math.max(0, Math.min(1, ((Number(t) || 0) - 25) / 50));
            return `hsl(${Math.round(220 - p * 220)} 75% 52%)`;
        },
        dataErrore: t => t ? f.dataBreve(t.slice(0, 10)) : '–',
        etichettaX(d) { return this.giorni === 1 ? f.ora(d) : f.dataBreve(f.isoGiorno(d)); },
        async carica() {
            this.caricamento = true;
            try { this.letture = await backend.leggiDal('caldaia_letture', 'momento', new Date(Date.now() - this.giorni * 86400000).toISOString()); }
            catch { this.letture = []; }
            finally { this.caricamento = false; }
        }
    },
    setup() { return { f }; }
};
