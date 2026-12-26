// Pagina Caldaia: valori letti dal pannello ETAtouch (solo lettura) da un dispositivo collegato alla rete dello chalet
// (vedi supabase/aggiornamento-32-caldaia.sql e raccoglitore/caldaia.py): stato, stanze per piano, consumo di pellet,
// silo, andamento e dettagli tecnici. Il registro dei carichi sta nell'operazione Pellet.
import { db, salva, puoModificare } from '../store.js';
import { apri } from '../nav.js';
import { DepositoPellet } from './operazione.js';
import { storicoCaldaia } from '../backend.js';
import * as f from '../format.js';
import { lettureDeposito, analisiScorta } from '../logic.js';
import { datiPdc, letturePdc, PdcDettaglio } from './pompa.js';

const maiuscola = t => t ? t.charAt(0).toUpperCase() + t.slice(1) : t;

const ARANCIONE = '#FF9500';
const PIANI = [['pt', 'Piano Terra'], ['p1', 'Piano Primo'], ['pi', 'Piano Interrato']];
/// Capienza del silo (kg), come nella home.
export const SILO_KG = 3600;

/// Stato dell'ultima lettura: { momento, valori, testi, unita, errori } oppure null se la caldaia non è mai stata letta.
export const statoCaldaia = () => (db.caldaia_stato?.[0]?.momento ? db.caldaia_stato[0] : null);

/// Pellet nel silo (kg): dalla caldaia (sempre aggiornato) se l'ultima lettura ha meno di 2 ore,
/// altrimenti dalle letture salvate del deposito (automatiche o a mano) e dai carichi successivi.
export function pelletNelSilo(prodotto) {
    const s = statoCaldaia(), v = Number(s?.valori?.deposito_scorta);
    const minimo = (Number(prodotto?.scorta_minima) || 0) * 100;
    const daCaldaia = !!s && s.valori?.deposito_scorta != null && isFinite(v) && Date.now() - new Date(s.momento) < 2 * 3600000;
    const kg = daCaldaia ? v : prodotto ? analisiScorta(prodotto).giacenza * 100 : null;
    return { kg, daCaldaia, sotto: minimo > 0 && kg !== null && kg <= minimo };
}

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

/// Soglia per piano (temperatura richiesta, °C): con la richiesta fino alla soglia la stanza è in antigelo (mantenimento
/// della casa), sopra la soglia è in uso; vale sia che stia scaldando sia che sia già a temperatura. Si salvano nelle impostazioni condivise ("soglie_stanze").
export const SOGLIA_PREDEFINITA = 16;
const rigaSoglie = () => db.impostazioni?.find(r => r.chiave === 'soglie_stanze') ?? null;
/// Piscina: soglia propria (chiave "piscina"), predefinita più alta perché l'acqua in uso si tiene più calda.
export const SOGLIA_PISCINA = 20;
export const sogliaPiano = piano => Number(rigaSoglie()?.valore?.[piano]) || (piano === 'piscina' ? SOGLIA_PISCINA : SOGLIA_PREDEFINITA);
/// Una stanza può avere una soglia sua (chiave "stanza_<k>", es. la cucina): altrimenti vale quella del suo piano.
export function sogliaStanza(k, piano = pianoStanza(k)) {
    const propria = rigaSoglie()?.valore?.['stanza_' + k];
    return propria != null && isFinite(Number(propria)) ? Number(propria) : sogliaPiano(piano);
}
/// soglie: { chiave: valore }; null toglie la chiave (la stanza torna alla soglia del piano).
export async function salvaSoglie(soglie) {
    const riga = rigaSoglie();
    const valore = { ...(riga?.valore ?? {}), ...soglie };
    for (const [k, v] of Object.entries(valore)) if (v === null) delete valore[k];
    await salva('impostazioni', { ...(riga ?? {}), id: riga?.id, chiave: 'soglie_stanze', valore });
}
/// Piano di una stanza ("pt", "p1", "pi") dal gruppo della sua temperatura nell'elenco dei valori.
const pianoStanza = k => (db.caldaia_variabili ?? []).find(v => v.chiave === 'stanza_' + k + '_temp')?.gruppo?.replace('stanze_', '') ?? null;
/// Stato di una stanza in una lettura, dalla temperatura richiesta: 'uso' (sopra la soglia), 'antigelo' (fino alla soglia).
/// "Off" sul pannello vuol dire solo che in quel momento non scalda (è a temperatura): lo stato non cambia.
/// scalda: se in quel momento sta riscaldando. Senza temperatura richiesta: in uso se scalda, altrimenti spenta.
export function statoStanza(testi, valori, k, piano = pianoStanza(k)) {
    const scalda = acceso(testi?.['stanza_' + k + '_stato']);
    const richiesta = Number(valori?.['stanza_' + k + '_richiesta']);
    const conRichiesta = valori?.['stanza_' + k + '_richiesta'] != null && isFinite(richiesta);
    const stato = conRichiesta ? (richiesta > sogliaStanza(k, piano) ? 'uso' : 'antigelo') : (scalda ? 'uso' : 'spenta');
    return { stato, scalda };
}
/// Stato della piscina con la stessa regola delle stanze. "Carica" = la caldaia la sta scaldando; "Caricato" = a temperatura.
export function statoPiscina(testi, valori) {
    const testo = String(testi?.piscina_stato ?? '').trim();
    const scalda = /^carica$|riscald/i.test(testo);
    const richiesta = Number(valori?.piscina_richiesta);
    const conRichiesta = valori?.piscina_richiesta != null && isFinite(richiesta);
    const stato = /^(off|aus|spent)/i.test(testo) ? 'spenta'
        : conRichiesta ? (richiesta > sogliaPiano('piscina') ? 'uso' : 'antigelo') : (scalda ? 'uso' : 'spenta');
    return { stato, scalda };
}
/// Tutta la casa in antigelo in una lettura del deposito (richieste: { stanza: °C, piscina: °C }): ogni richiesta
/// fino alla sua soglia. null se la lettura non ha le richieste (letture vecchie o a mano).
export function casaInAntigelo(richieste) {
    const voci = Object.entries(richieste ?? {}).filter(([, v]) => v !== null && isFinite(Number(v)));
    if (!voci.length) return null;
    return voci.every(([k, v]) => Number(v) <= (k === 'piscina' ? sogliaPiano('piscina') : sogliaStanza(k)));
}
/// Perché una lettura del deposito è (o non è) in antigelo: "tutta la casa in antigelo", "in uso: Sala 20°, Piscina 28°"
/// oppure "richieste non salvate" (letture prima dell'aggiornamento 38 o a mano).
export function motivoAntigelo(richieste) {
    const voci = Object.entries(richieste ?? {}).filter(([, v]) => v !== null && isFinite(Number(v)));
    if (!voci.length) return 'temperature richieste non salvate';
    const nome = k => k === 'piscina' ? 'Piscina' : (db.caldaia_variabili ?? []).find(v => v.chiave === 'stanza_' + k + '_temp')?.nome ?? k;
    const sopra = voci.filter(([k, v]) => Number(v) > (k === 'piscina' ? sogliaPiano('piscina') : sogliaStanza(k)));
    return sopra.length ? 'in uso: ' + sopra.map(([k, v]) => `${nome(k)} ${f.numero(Number(v))}°`).join(', ') : 'tutta la casa in antigelo';
}
const BLU_ANTIGELO = '#0A84FF';
const TESTO_STATO = { uso: 'In uso', antigelo: 'Antigelo', spenta: 'Spenta' };

/// Grafici degli ultimi giorni: prima l'impianto, poi una sua serie alla volta. Le serie con "secondaria" hanno una seconda
/// linea tratteggiata (nomi: [linea piena, tratteggiata]). Caldaia: letture ETA; pompa di calore: letture della PANORAMICA.
/// asse: decimali delle etichette dell'asse; zero: l'asse parte da 0 (potenze).
const IMPIANTI_GRAFICO = [
    { id: 'caldaia', nome: 'Caldaia', serie: [
        { id: 'caldaia', nome: 'Caldaia', chiave: 'caldaia_temp', unita: '°C', colore: ARANCIONE },
        { id: 'puffer', nome: 'Puffer', chiave: 'puffer_1', unita: '°C', colore: '#FF3B30' },
        { id: 'acs', nome: 'Acqua', chiave: 'acs_sopra', unita: '°C', colore: '#FF2D55' },
        { id: 'esterno', nome: 'Esterno', chiave: 'esterna', unita: '°C', colore: '#0A84FF', decimali: 1 }
    ] },
    { id: 'pdc', nome: 'Pompa di calore', serie: [
        { id: 'temp', nome: 'Temperature', chiave: 'mandata', secondaria: 'ritorno', nomi: ['Mandata', 'Ritorno'], unita: '°C', colore: '#0A84FF', decimali: 1 },
        { id: 'kw', nome: 'Potenza', chiave: 'kw_out', secondaria: 'kw_in', nomi: ['Calore', 'Luce'], unita: 'kW', colore: '#FF3B30', decimali: 2, asse: 1, zero: true }
    ] }
];
/// Un valore di una serie: "21,5 °C" o "3,25 kW".
function valoreSerie(v, serie, decimali = serie.decimali ?? 0) {
    if (v === null || v === undefined || !isFinite(v)) return '–';
    return new Intl.NumberFormat('it-IT', { minimumFractionDigits: decimali, maximumFractionDigits: decimali }).format(v) + ' ' + serie.unita;
}
/// Periodi del grafico: giorni, nome e ogni quanti minuti si fa la media delle letture (una ogni 10 minuti).
const PERIODI = [{ giorni: 1, nome: '24 ore', minuti: 20 }, { giorni: 7, nome: '7 giorni', minuti: 120 }, { giorni: 30, nome: '30 giorni', minuti: 360 }];

/// Medie a intervalli regolari: linee pulite e leggere anche su 30 giorni.
/// Ogni punto sta a metà del suo intervallo; gli intervalli senza letture mancano (e la linea si interrompe).
export function campiona(letture, chiave, minuti) {
    const passo = minuti * 60000, gruppi = new Map();
    for (const l of letture) {
        const grezzo = l.valori?.[chiave], v = Number(grezzo);
        if (grezzo === undefined || grezzo === null || !isFinite(v)) continue;
        const b = Math.floor(new Date(l.momento).getTime() / passo), g = gruppi.get(b) ?? { somma: 0, n: 0 };
        g.somma += v; g.n++; gruppi.set(b, g);
    }
    return [...gruppi].sort((a, b) => a[0] - b[0]).map(([b, g]) => ({ x: new Date((b + 0.5) * passo), y: g.somma / g.n }));
}
const gradi = (v, d = 1) => v === null || v === undefined || !isFinite(v) ? '–'
    : new Intl.NumberFormat('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v) + ' °C';
/// "oggi 14:20", "ieri 9:00", "12 dic 18:00"
function quandoPunto(d) {
    const g = f.isoGiorno(d), oggi = f.isoGiorno(new Date()), ieri = f.isoGiorno(new Date(Date.now() - 86400000));
    return `${g === oggi ? 'oggi' : g === ieri ? 'ieri' : f.dataBreve(g)} ${f.ora(d)}`;
}

/// Consumo di pellet giorno per giorno dal contatore "consumo totale" della caldaia: ogni aumento del contatore
/// va al giorno della lettura; tra due letture lontane più di 6 ore (nessuno allo chalet) il consumo non si attribuisce.
function consumoGiornaliero(letture) {
    const giorni = new Map();
    let prima = null;
    for (const l of letture) {
        const c = Number(l.valori?.consumo_totale);
        if (!isFinite(c) || !c) continue;
        if (prima && new Date(l.momento) - new Date(prima.momento) < 6 * 3600000) {
            const g = f.isoGiorno(new Date(l.momento));
            giorni.set(g, (giorni.get(g) ?? 0) + Math.max(0, c - prima.c));
        }
        prima = { momento: l.momento, c };
    }
    return giorni;
}

/// Ore di riscaldamento di ogni stanza (e della piscina) giorno per giorno, divise tra in uso e antigelo, dalle letture della caldaia
/// (una ogni 20 minuti nello storico diradato): ogni lettura conta fino a quella dopo, al massimo 30 minuti (se mancano letture non si inventa).
/// Restituisce Map(giorno → { chiave stanza: { uso, antigelo } }).
function oreStanze(letture, stanze) {
    const giorni = new Map();
    for (let i = 0; i < letture.length; i++) {
        const l = letture[i], dopo = letture[i + 1];
        const ms = Math.min(dopo ? new Date(dopo.momento) - new Date(l.momento) : 10 * 60000, 30 * 60000);
        if (ms <= 0) continue;
        const g = f.isoGiorno(new Date(l.momento)), ore = giorni.get(g) ?? {};
        for (const st of stanze) {
            let stato;
            const x = st.k === 'piscina' ? statoPiscina(l.testi, l.valori) : statoStanza(l.testi, l.valori, st.k, st.piano);
            stato = x.scalda ? x.stato : 'spenta';
            // Contano solo le ore in cui scalda: è lì che si consuma pellet.
            if (stato === 'spenta') continue;
            const o = ore[st.k] ??= { uso: 0, antigelo: 0 };
            o[stato] += ms / 3600000;
        }
        giorni.set(g, ore);
    }
    return giorni;
}

/// Consumo di pellet degli ultimi giorni con sotto, allineata alle barre, una griglia delle stanze:
/// una riga per stanza, più arancione quante più ore ha scaldato quel giorno (come l'attività in Salute).
/// giorni: [{ chiave, etichetta, nome, kg, ore: { stanza: ore } | null, mano: { stanza: 'on' | 'off' } | null }]
const ConsumoStanze = {
    props: { giorni: Array, stanze: Array, media: Number, caricamento: Boolean },
    template: `
      <div class="consumo-stanze">
        <div class="borsa-testa">
          <small>{{ scelto ? scelto.nome : 'Media al giorno · ultimi ' + giorni.length + ' giorni' }}</small>
          <b>{{ scelto ? (scelto.kg !== null ? f.numero(scelto.kg) + ' kg' : '– kg') : (media ? f.numero(media) + ' kg' : '–') }}</b>
          <span class="borsa-variazione">{{ scelto ? testoStanzeAccese(scelto) : 'Tocca un giorno per vedere le stanze in uso e in antigelo' }}</span>
        </div>
        <Segnaposto v-if="!conDati && caricamento" :altezza="120"/>
        <p v-else-if="!conDati" class="borsa-nota">Le barre si riempiono man mano che arrivano le letture della caldaia.</p>
        <div v-else class="consumo-griglia" :style="{ '--n': giorni.length }">
          <span></span>
          <button v-for="g in giorni" :key="g.chiave" type="button" class="consumo-colonna" :class="{ scelta: sceltaChiave === g.chiave, attenuata: sceltaChiave && sceltaChiave !== g.chiave }"
                  @click="scegli(g)" :aria-label="g.nome">
            <i :style="{ height: g.kg ? 'max(3px, ' + g.kg / massimo * 100 + '%)' : '0' }"></i>
          </button>
          <span></span>
          <small v-for="g in giorni" :key="'e' + g.chiave" class="consumo-giorno" :class="{ scelta: sceltaChiave === g.chiave }">{{ g.etichetta }}</small>
          <template v-for="st in stanze" :key="st.k">
            <span class="consumo-nome" :class="{ spenta: !usata(st) }">{{ st.nome }}</span>
            <button v-for="g in giorni" :key="st.k + g.chiave" type="button" class="consumo-cella" :class="classeCella(g, st)"
                    :style="stileCella(g, st)" :title="st.nome + ' · ' + g.nome" @click="scegli(g)"></button>
          </template>
        </div>
        <div v-if="conDati" class="consumo-legenda">
          <span><i class="consumo-cella" style="--p: 85%"></i>scalda in uso</span>
          <span><i class="consumo-cella antigelo" style="--p: 85%"></i>scalda in antigelo</span>
          <span class="secondario">più intenso = più ore</span>
          <span class="consumo-legenda-mano"><i class="consumo-cella mano"></i>a mano</span>
        </div>
        <div v-if="scelto && dettaglio.length" class="consumo-dettaglio">
          <span v-for="d in dettaglio" :key="d.k" :class="d.tipo"><b>{{ d.nome }}</b>{{ d.testo }}</span>
        </div>
        <p class="borsa-nota">Consumo calcolato dal contatore della caldaia; le ore delle stanze dalle letture del pannello (o segnate a mano nelle letture del deposito). Sono una prima indicazione, non una misura per stanza.</p>
      </div>`,
    data() { return { sceltaChiave: null }; },
    computed: {
        /// Il giorno toccato (si conserva la chiave: gli oggetti dei giorni si ricreano a ogni nuova lettura).
        scelto() { return this.giorni.find(g => g.chiave === this.sceltaChiave) ?? null; },
        massimo() { return Math.max(1, ...this.giorni.map(g => g.kg || 0)); },
        conDati() { return this.giorni.some(g => g.kg || g.ore || g.mano); },
        dettaglio() {
            const g = this.scelto;
            if (!g) return [];
            return this.stanze.map(st => {
                const o = g.ore?.[st.k], uso = o?.uso ?? 0, anti = o?.antigelo ?? 0;
                if (uso >= 0.1 || anti >= 0.1) {
                    const parti = [uso >= 0.1 ? this.durata(uso) + ' in uso' : '', anti >= 0.1 ? this.durata(anti) + ' antigelo' : ''].filter(Boolean);
                    return { k: st.k, nome: st.nome, testo: parti.join(' · '), ore: uso * 100 + anti, tipo: uso >= anti ? 'uso' : 'antigelo' };
                }
                if (!g.ore && g.mano?.[st.k] === 'on') return { k: st.k, nome: st.nome, testo: 'accesa (a mano)', ore: 0, tipo: 'uso' };
                return null;
            }).filter(Boolean).sort((a, b) => b.ore - a.ore);
        }
    },
    methods: {
        scegli(g) { this.sceltaChiave = this.sceltaChiave === g.chiave ? null : g.chiave; },
        usata(st) { return this.giorni.some(g => (g.ore?.[st.k]?.uso ?? 0) + (g.ore?.[st.k]?.antigelo ?? 0) >= 0.1 || g.mano?.[st.k] === 'on'); },
        durata(ore) { return ore < 1 ? Math.round(ore * 60) + ' min' : f.numero(Math.round(ore * 10) / 10) + ' h'; },
        classeCella(g, st) {
            const scelta = this.sceltaChiave === g.chiave;
            if (g.ore) { const o = g.ore[st.k]; return { scelta, antigelo: !!o && o.antigelo > o.uso }; }
            if (g.mano) return { mano: g.mano[st.k] === 'on', scelta };
            return { vuota: true, scelta };
        },
        /// Intensità: le ore del colore che prevale (in uso o antigelo); 15 ore o più = colore pieno.
        stileCella(g, st) {
            if (!g.ore) return {};
            const o = g.ore[st.k], ore = o ? Math.max(o.uso, o.antigelo) : 0;
            return { '--p': Math.min(100, Math.round(ore / 15 * 100)) + '%' };
        },
        testoStanzeAccese(g) {
            const n = this.dettaglio.length;
            if (!g.ore && !g.mano) return 'nessuna lettura delle stanze';
            if (g.kg === null && g.mano) return (n === 1 ? '1 stanza segnata' : n + ' stanze segnate') + ' a mano · consumo non letto';
            const uso = this.stanze.filter(st => (g.ore?.[st.k]?.uso ?? 0) >= 0.1).length;
            const anti = this.stanze.filter(st => (g.ore?.[st.k]?.antigelo ?? 0) >= 0.1).length;
            if (!uso && !anti) return 'nessuna stanza accesa';
            return [uso ? (uso === 1 ? '1 stanza in uso' : uso + ' stanze in uso') : '', anti ? anti + ' in antigelo' : ''].filter(Boolean).join(' · ');
        }
    },
    setup() { return { f }; }
};

/// Nome del valore della caldaia per una stanza ("stanza_sala_temp") o per l'acqua della piscina ("piscina_temp").
const chiaveStanza = (k, cosa) => k === 'piscina' ? 'piscina_' + cosa : 'stanza_' + k + '_' + cosa;

/// Intestazione delle pagine con dati in tempo reale (caldaia, pompa di calore, sauna): lo stesso modello per tutte.
/// Icona nel colore dell'impianto (accesa o spenta), "Adesso", lo stato e quando è arrivata l'ultima lettura.
export const TestaStato = {
    props: { icona: String, colore: { type: String, default: '#FF9500' }, acceso: Boolean, stato: String, momento: String, vuoto: String, titolo: String },
    template: `
      <div class="caldaia-testa" :style="{ '--colore-testa': colore }">
        <span class="caldaia-fiamma" :class="{ accesa: acceso }"><Icona :nome="icona" :dimensione="30"/></span>
        <div v-if="momento">
          <small class="caldaia-etichetta">Adesso</small>
          <h2>{{ stato || '–' }}</h2>
          <p>Ultima lettura {{ quandoLettura(momento) }}<template v-if="vecchia"> · i valori potrebbero non essere aggiornati</template></p>
          <slot/>
        </div>
        <div v-else>
          <h2>{{ titolo }}</h2>
          <p>{{ vuoto }}</p>
        </div>
      </div>`,
    computed: { vecchia() { return !!this.momento && Date.now() - new Date(this.momento) > 30 * 60000; } },
    methods: { quandoLettura: m => quandoLettura(m) }
};

export const CaldaiaPagina = {
    components: { DepositoPellet, ConsumoStanze, TestaStato, PdcDettaglio },
    props: { id: String },
    template: `
      <Pagina titolo="Caldaia" aggiorna>
        <!-- Stato del pannello -->
        <TestaStato icona="fiamma" :acceso="accesa" :stato="s?.testi.caldaia_stato" :momento="s?.momento" titolo="Caldaia"
                    vuoto="Nessuna lettura dal pannello: arrivano quando un dispositivo con il raccoglitore è sul Wi-Fi dello chalet."/>

        <div v-if="s && s.errori.length" class="banner-avvisi">
          <div v-for="(e, i) in s.errori" :key="i" class="banner-avviso" :class="e.priorita === 'Errore' ? 'gravita-scaduto' : 'gravita-inScadenza'">
            <span class="banner-icona"><Icona nome="avviso" :dimensione="18"/></span>
            <span class="banner-testi"><b>{{ e.messaggio }}</b><small class="a-capo">{{ e.blocco }} · dal {{ dataErrore(e.quando) }}</small><small class="a-capo">{{ e.testo }}</small></span>
          </div>
        </div>

        <!-- Quattro riquadri, come i widget di Salute: Silo e Pompa di calore portano alla loro sezione -->
        <div v-if="s" class="caldaia-widget">
          <button type="button" class="cw toccabile" style="--cw: #A2845E" @click="vaiA('silo')">
            <small><Icona nome="sacco" :dimensione="14"/>Silo<Icona nome="avanti" :dimensione="12" class="cw-freccia"/></small>
            <b>{{ s.valori.deposito_scorta != null ? f.numero(Math.round(s.valori.deposito_scorta)) + ' kg' : '–' }}</b>
            <i class="cw-barra"><i :style="{ width: silo + '%' }"></i></i>
          </button>
          <button type="button" class="cw toccabile" style="--cw: #0A84FF" @click="vaiA('pdc')">
            <small><Icona nome="pdc" :dimensione="14"/>Pompa di calore<Icona nome="avanti" :dimensione="12" class="cw-freccia"/></small>
            <b class="cw-testo">{{ !pdc ? 'Nessun dato' : pdc.inMoto ? 'In funzione' : 'Ferma' }}</b>
            <span v-if="pdc">{{ pdc.inMoto && pdc.potenza != null ? f.numero(Math.round(pdc.potenza * 10) / 10) + ' kW di luce' : 'mandata ' + gradi(pdc.mandata, 0) }}</span>
          </button>
          <div class="cw" style="--cw: #FF3B30">
            <small><Icona nome="termometro" :dimensione="14"/>Puffer</small>
            <b>{{ mostra(s, 'puffer_carica') }}</b>
            <span>in alto {{ mostra(s, 'puffer_1') }}</span>
          </div>
          <div class="cw" style="--cw: #FF9500">
            <small><Icona nome="goccia" :dimensione="14"/>Acqua calda</small>
            <b>{{ mostra(s, 'acs_sopra') }}</b>
            <span>sotto {{ mostra(s, 'acs_sotto') }}</span>
          </div>
        </div>

        <!-- Stanze per piano: temperatura, richiesta e se stanno riscaldando (dal pannello) -->
        <template v-if="s && piani.length">
          <div class="titolo-sezione titolo-stanze"><h2>Stanze</h2>
            <button type="button" class="pulsante-soglie" @click="apriSoglie">Setpoint antigelo<span class="pulsante-soglie-icona"><Icona nome="ingranaggio" :dimensione="15"/></span></button>
          </div>
          <template v-for="p in piani" :key="p.id">
            <h3 class="caldaia-piano">{{ p.nome }}</h3>
            <div class="griglia-stanze">
              <button v-for="st in p.stanze" :key="st.k" type="button" class="stanza-eta" :class="'stato-' + st.stato" @click="stanzaScelta = st">
                <small>{{ st.nome }}</small>
                <b>{{ mostra(s, 'stanza_' + st.k + '_temp', 1) }}</b>
                <span>{{ testoStanza(st) }}</span><span class="stanza-richiesta">richiesti {{ mostra(s, 'stanza_' + st.k + '_richiesta', 0) }}</span>
              </button>
            </div>
          </template>
          <template v-if="s.valori.piscina_temp !== undefined">
            <h3 class="caldaia-piano">Piscina</h3>
            <div class="griglia-stanze">
              <!-- Come le stanze: toccandola si apre lo storico della temperatura dell'acqua -->
              <button type="button" class="stanza-eta" :class="'stato-' + piscina.stato" @click="stanzaScelta = { k: 'piscina', nome: 'Acqua piscina' }">
                <small>Acqua</small>
                <b>{{ mostra(s, 'piscina_temp', 1) }}</b>
                <span>{{ testoStanza(piscina) }}</span><span class="stanza-richiesta">richiesti {{ mostra(s, 'piscina_richiesta', 0) }}</span>
              </button>
            </div>
          </template>
        </template>

        <!-- Silo: scorta, azioni, grafici (scorta e consumo con le stanze accese) e letture -->
        <template v-if="pellet">
          <div ref="silo" class="titolo-sezione silo-titolo"><h2>Silo</h2></div>
          <DepositoPellet :prodotto="pellet" :kg="pelletNelSilo(pellet).kg ?? undefined" :colore-lettura="l => casaInAntigelo(l.richieste) ? BLU_ANTIGELO : null" :motivo-lettura="l => motivoAntigelo(l.richieste)">
            <template v-if="s" #consumo>
              <ConsumoStanze :giorni="giorniConsumo" :stanze="stanzeConsumo" :media="mediaConsumo" :caricamento="caricamento"/>
            </template>
          </DepositoPellet>
        </template>

        <!-- Pompa di calore (sempre aperta, come il Silo): stato dai giri del compressore, temperature ed energia -->
        <template v-if="s || pdc">
          <div ref="pdc" class="titolo-sezione silo-titolo"><h2>Pompa di calore</h2></div>
          <PdcDettaglio :quando-lettura="quandoLettura"/>
        </template>

        <template v-if="s">
          <!-- Dettagli tecnici: chiusi di default -->
          <button type="button" class="caldaia-dettagli-apri" @click="dettagli = !dettagli">
            <span>Dettagli tecnici</span><Icona :nome="dettagli ? 'frecciaSu' : 'frecciaGiu'" :dimensione="16"/>
          </button>
          <template v-if="dettagli">
          <h3 class="caldaia-piano">Andamento</h3>
          <div class="scheda-borsa">
            <!-- Prima l'impianto, poi la sua serie -->
            <div class="segmenti"><button v-for="x in IMPIANTI_GRAFICO" :key="x.id" :class="{ attivo: impiantoGrafico === x.id }" @click="impiantoGrafico = x.id">{{ x.nome }}</button></div>
            <div class="segmenti segmenti-intervallo segmenti-serie"><button v-for="x in serieImpianto" :key="x.id" :class="{ attivo: serieScelta.id === x.id }" @click="scegliSerie(x.id)">{{ x.nome }}</button></div>
            <div class="borsa-testa">
              <small>{{ testa.etichetta }}</small>
              <b>{{ testa.valore }}</b>
              <span v-if="testa.dettaglio" class="borsa-variazione">{{ testa.dettaglio }}</span>
            </div>
            <GraficoBorsa v-if="punti.length > 1" :punti="punti" :secondaria="puntiSecondari" :colore="serieScelta.colore" :zero="!!serieScelta.zero" tempo :pausa="minutiPunti * 180000"
                          :formato="v => f.numero(Math.round(v * 10 ** (serieScelta.asse ?? 0)) / 10 ** (serieScelta.asse ?? 0))" :unita="serieScelta.unita" :formato-x="etichettaX" :quante-x="4" @scorri="i => scelto = i"/>
            <Segnaposto v-else-if="caricamento" :altezza="160"/>
            <p v-else class="borsa-nota">Servono almeno due letture in questo periodo.</p>
            <div v-if="serieScelta.secondaria && punti.length > 1" class="borsa-legenda">
              <span><i :style="{ borderColor: serieScelta.colore }"></i>{{ serieScelta.nomi[0] }}</span><span><i class="tratteggiata"></i>{{ serieScelta.nomi[1] }}</span>
            </div>
            <div class="segmenti segmenti-intervallo"><button v-for="p in PERIODI" :key="p.giorni" :class="{ attivo: giorni === p.giorni }" @click="giorni = p.giorni">{{ p.nome }}</button></div>
            <p class="borsa-nota">{{ notaMedia }}; la linea si interrompe quando non arrivano letture. Tocca il grafico per leggere un momento.</p>
          </div>

            <h3 class="caldaia-piano">Caldaia</h3>
            <div class="numeri-chiave compatti">
              <div v-for="n in numeriCaldaia" :key="n.nome"><small>{{ n.nome }}</small><b>{{ n.valore }}</b></div>
            </div>
            <h3 class="caldaia-piano">Puffer · {{ mostra(s, 'puffer_potenza', 1) }} richiesti</h3>
            <div class="caldaia-puffer">
              <div class="puffer-serbatoio">
                <span v-for="k in ['puffer_1', 'puffer_2', 'puffer_3', 'puffer_4']" :key="k" :style="{ background: coloreTemp(s.valori[k]) }">{{ mostra(s, k) }}</span>
              </div>
              <div class="puffer-dati">
                <div><small>Carica</small><b>{{ mostra(s, 'puffer_carica') }}</b></div>
                <div><small>Solare</small><b>{{ mostra(s, 'solare_collettore') }}</b><span>pompa {{ mostra(s, 'solare_pompa') }}</span></div>
              </div>
            </div>
            <h3 class="caldaia-piano">Circuiti</h3>
            <Gruppo class="gruppo-sezione">
              <Riga v-for="c in circuiti" :key="c.k" :titolo="c.nome" :sottotitolo="s.testi['circuito_' + c.k + '_stato']"
                    :valore="mostra(s, 'circuito_' + c.k + '_mandata') + ' · ' + kw(s.valori['circuito_' + c.k + '_carico'])">
                <template #fine><i class="pallino" :class="acceso(s.testi['circuito_' + c.k + '_stato']) ? 'verde' : ''"></i></template>
              </Riga>
            </Gruppo>
            <h3 class="caldaia-piano">Funzionamento</h3>
            <Gruppo class="gruppo-sezione">
              <Riga titolo="Ore a carico nominale" :valore="mostra(s, 'ore_carico')"/>
              <Riga titolo="Ore dalla pulizia" :valore="mostra(s, 'ore_pulizia')"/>
              <Riga titolo="Ore dalla manutenzione" :valore="mostra(s, 'ore_manutenzione')"/>
              <Riga titolo="Accensioni" :valore="mostra(s, 'accensioni')"/>
            </Gruppo>
            <!-- Altri impianti collegati al pannello: acceso o spento (UTA, VMC, acqua calda…) -->
            <template v-if="impianti.length">
              <h3 class="caldaia-piano">Impianti · {{ testoImpiantiAccesi }}</h3>
              <div class="griglia-impianti-eta">
                <div v-for="i in impianti" :key="i.k" class="impianto-eta" :class="{ acceso: i.acceso }">
                  <span class="impianto-eta-icona"><Icona :nome="i.icona" :dimensione="18"/></span>
                  <span class="impianto-eta-testi"><b>{{ i.nome }}</b><small>{{ i.acceso ? 'Acceso' : 'Spento' }}</small></span>
                </div>
              </div>
            </template>
          </template>
          <p class="nota-caldaia">Valori letti dal pannello della caldaia in sola lettura{{ s.fonte ? ' (da ' + s.fonte + ')' : '' }}.</p>
        </template>

        <!-- Soglie per piano -->
        <Foglio v-if="soglie" titolo="Setpoint antigelo" :solo-chiudi="!puoModificare()" @annulla="soglie = null" @conferma="confermaSoglie">
          <p class="nota-foglio">Temperatura richiesta fino a cui stanze e piscina sono in antigelo (mantenimento della casa); sopra sono in uso. Conta solo la richiesta, che stiano scaldando o siano già a temperatura. Valgono anche per lo storico e per il consumo per stanze.</p>
          <Gruppo v-for="(p, n) in piani" :key="p.id" :titolo="p.nome" :nota="n === piani.length - 1 ? 'Le stanze in grigio seguono il piano; cambiandone una ha una soglia sua (riportala al valore del piano per tornare a seguirlo).' : ''">
            <Riga titolo="Tutto il piano">
              <template #fine>
                <span class="passo-soglia">
                  <button v-if="puoModificare()" type="button" :disabled="soglie.piani[p.id] <= 5" @click="passoPiano(p, -1)" :aria-label="'Abbassa la soglia di ' + p.nome">−</button>
                  <b>{{ soglie.piani[p.id] }} °C</b>
                  <button v-if="puoModificare()" type="button" :disabled="soglie.piani[p.id] >= 35" @click="passoPiano(p, 1)" :aria-label="'Alza la soglia di ' + p.nome">+</button>
                </span>
              </template>
            </Riga>
            <Riga v-for="st in p.stanze" :key="st.k" :titolo="st.nome" class="riga-soglia-stanza" :class="{ eredita: soglie.stanze[st.k] === soglie.piani[p.id] }">
              <template #fine>
                <span class="passo-soglia">
                  <button v-if="puoModificare()" type="button" :disabled="soglie.stanze[st.k] <= 5" @click="soglie.stanze[st.k]--" :aria-label="'Abbassa la soglia di ' + st.nome">−</button>
                  <b>{{ soglie.stanze[st.k] }} °C</b>
                  <button v-if="puoModificare()" type="button" :disabled="soglie.stanze[st.k] >= 35" @click="soglie.stanze[st.k]++" :aria-label="'Alza la soglia di ' + st.nome">+</button>
                </span>
              </template>
            </Riga>
          </Gruppo>
          <Gruppo v-if="conPiscina" titolo="Piscina">
            <Riga titolo="Acqua">
              <template #fine>
                <span class="passo-soglia">
                  <button v-if="puoModificare()" type="button" :disabled="soglie.piscina <= 5" @click="soglie.piscina--" aria-label="Abbassa la soglia della piscina">−</button>
                  <b>{{ soglie.piscina }} °C</b>
                  <button v-if="puoModificare()" type="button" :disabled="soglie.piscina >= 35" @click="soglie.piscina++" aria-label="Alza la soglia della piscina">+</button>
                </span>
              </template>
            </Riga>
          </Gruppo>
        </Foglio>

        <!-- Grafico di una stanza -->
        <Foglio v-if="stanzaScelta" :titolo="stanzaScelta.nome" solo-chiudi @annulla="stanzaScelta = null">
          <div class="scheda-borsa">
            <div class="borsa-testa">
              <small>{{ testaStanza.etichetta }}</small>
              <b>{{ testaStanza.valore }}</b>
              <span class="borsa-variazione">{{ testaStanza.dettaglio }}</span>
            </div>
            <GraficoBorsa v-if="puntiStanza.length > 1" :punti="puntiStanza" :secondaria="richiestaStanza" colore="#FF9500" :zero="false" tempo :pausa="3 * 3600000"
                          :formato="v => f.numero(Math.round(v))" unita="°C" :formato-x="f.giornoMese" :quante-x="4" @scorri="i => sceltoStanza = i"/>
            <p v-else class="borsa-nota">Il grafico si riempie con le prossime letture.</p>
            <div v-if="puntiStanza.length > 1" class="borsa-legenda"><span><i style="border-color: #FF9500"></i>Temperatura</span><span><i class="tratteggiata"></i>Richiesta</span></div>
            <p class="borsa-nota">Ultimi 7 giorni, media di ogni ora.</p>
            <!-- Da quale sonda del pannello ETA arriva il valore (nome e indirizzo nell'elenco dei valori letti) -->
            <p v-if="sondaStanza" class="borsa-nota">Sonda: {{ sondaStanza.nome || sondaStanza.chiave }}<template v-if="sondaStanza.uri"> · ETA {{ sondaStanza.uri }}</template></p>
          </div>
        </Foglio>
      </Pagina>`,
    data() {
        return { colore: ARANCIONE, BLU_ANTIGELO, IMPIANTI_GRAFICO, PERIODI, impiantoGrafico: 'caldaia', serie: { caldaia: 'caldaia', pdc: 'temp' },
                 giorni: 7, letture: [], letturePdc: [], caricamento: false, dettagli: false,
                 stanzaScelta: null, scelto: null, sceltoStanza: null, soglie: null };
    },
    computed: {
        s() { return statoCaldaia(); },
        accesa() { return /riscald|accension/i.test(this.s?.testi?.caldaia_stato ?? ''); },
        silo() { return Math.max(0, Math.min(100, (Number(this.s?.valori?.deposito_scorta) || 0) / SILO_KG * 100)); },
        pellet() { return db.prodotti.find(p => p.categoria === 'pellet') ?? null; },
        /// Stanze del pannello divise per piano (gruppo "stanze_pt", "stanze_p1", "stanze_pi" nell'elenco dei valori).
        piani() {
            if (!this.s) return [];
            const variabili = db.caldaia_variabili ?? [];
            return PIANI.map(([id, nome]) => ({
                id, nome,
                stanze: variabili.filter(v => v.gruppo === 'stanze_' + id && v.chiave.endsWith('_temp')).sort((a, b) => a.ordine - b.ordine)
                    .map(v => { const k = v.chiave.slice('stanza_'.length, -'_temp'.length); return { k, nome: v.nome, ...statoStanza(this.s.testi, this.s.valori, k, id) }; })
            })).filter(p => p.stanze.length);
        },
        pdc() { return datiPdc(); },
        /// Impianti del gruppo "impianti" nell'elenco dei valori, con il loro simbolo. La pompa di calore ha la sua sezione
        /// (lo stato del pannello ETA per lei non è affidabile: conta se il compressore gira).
        impianti() {
            if (!this.s) return [];
            const ICONE = { uta_stato: 'ventola', vmc_stato: 'vento', acs_circolazione: 'ciclo', acs_carico: 'goccia', caldaia_pompa: 'fiamma' };
            return (db.caldaia_variabili ?? []).filter(v => v.gruppo === 'impianti' && v.chiave !== 'pdc_abilitata' && this.s.testi[v.chiave] !== undefined)
                .sort((a, b) => a.ordine - b.ordine)
                .map(v => ({ k: v.chiave, nome: v.nome, icona: ICONE[v.chiave] ?? 'accensione', acceso: acceso(this.s.testi[v.chiave]) }));
        },
        testoImpiantiAccesi() {
            const n = this.impianti.filter(i => i.acceso).length;
            return n === 0 ? 'tutti spenti' : n === 1 ? '1 acceso' : `${n} accesi`;
        },
        numeriCaldaia() {
            const s = this.s;
            return [
                { nome: 'Temperatura', valore: mostra(s, 'caldaia_temp') }, { nome: 'Ritorno', valore: mostra(s, 'caldaia_ritorno') },
                { nome: 'Gas di scarico', valore: mostra(s, 'caldaia_fumi') }, { nome: 'Ossigeno residuo', valore: mostra(s, 'caldaia_ossigeno', 1) },
                { nome: 'Pressione', valore: mostra(s, 'caldaia_pressione', 2) }, { nome: 'Recipiente pellet', valore: s.testi.caldaia_recipiente || '–' }
            ];
        },
        /// "Carica" = la caldaia sta scaldando la piscina; "Caricato" = temperatura raggiunta.
        piscina() { return statoPiscina(this.s?.testi, this.s?.valori); },
        /// La piscina compare (pagina e soglie) solo se la caldaia la legge.
        conPiscina() { return this.s?.valori?.piscina_temp !== undefined; },
        circuiti() { return [{ k: 'pt', nome: 'Piano Terra' }, { k: 'p1', nome: 'Piano Primo' }, { k: 'pi', nome: 'Piano Interrato' }]; },
        /// Ultimi 14 giorni di consumo (barre); i giorni senza letture restano vuoti.
        barreConsumo() {
            const giorni = consumoGiornaliero(this.letture), voci = [];
            for (let i = 13; i >= 0; i--) {
                const d = new Date(Date.now() - i * 86400000), g = f.isoGiorno(d);
                voci.push({ chiave: g, etichetta: i === 0 ? 'oggi' : String(d.getDate()), valore: giorni.has(g) ? Math.round(giorni.get(g)) : null });
            }
            return voci;
        },
        /// Righe della griglia: le stanze per piano e la piscina (se la caldaia la legge).
        stanzeConsumo() {
            const st = this.piani.flatMap(p => p.stanze.map(x => ({ k: x.k, nome: x.nome, piano: p.id })));
            return this.s?.valori?.piscina_temp !== undefined ? [...st, { k: 'piscina', nome: 'Piscina' }] : st;
        },
        /// Colonne del grafico: kg consumati e ore delle stanze; nei giorni senza letture della caldaia
        /// le stanze segnate nelle letture a mano del deposito (l'ultima di quel giorno).
        giorniConsumo() {
            const ore = oreStanze(this.letture, this.stanzeConsumo);
            const mano = new Map();
            for (const l of [...(this.pellet ? lettureDeposito(this.pellet) : [])].reverse()) {
                if (Object.keys(l.stanze ?? {}).length) mano.set(f.isoGiorno(new Date(l.momento)), l.stanze);
            }
            return this.barreConsumo.map(b => {
                const d = f.giorno(b.chiave);
                const nome = maiuscola(new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(d));
                return { chiave: b.chiave, etichetta: b.etichetta, nome, kg: b.valore, ore: ore.get(b.chiave) ?? null, mano: ore.has(b.chiave) ? null : mano.get(b.chiave) ?? null };
            });
        },
        /// Media dei giorni completi (oggi escluso) con un consumo misurato.
        mediaConsumo() {
            const valori = this.barreConsumo.slice(0, -1).map(b => b.valore).filter(v => v !== null);
            return valori.length ? Math.round(valori.reduce((t, v) => t + v, 0) / valori.length) : null;
        },
        serieImpianto() { return IMPIANTI_GRAFICO.find(x => x.id === this.impiantoGrafico).serie; },
        serieScelta() { return this.serieImpianto.find(x => x.id === this.serie[this.impiantoGrafico]) ?? this.serieImpianto[0]; },
        periodo() { return PERIODI.find(p => p.giorni === this.giorni); },
        lettureDi() { return giorni => { const da = Date.now() - giorni * 86400000; return this.letture.filter(l => new Date(l.momento) >= da); }; },
        /// Pompa di calore: una lettura ogni 10 minuti, quindi medie di almeno 10 minuti.
        minutiPunti() { return this.impiantoGrafico === 'pdc' ? Math.max(10, this.periodo.minuti) : this.periodo.minuti; },
        lettureGrafico() {
            if (this.impiantoGrafico !== 'pdc') return this.lettureDi(this.giorni);
            const da = Date.now() - this.giorni * 86400000;
            return this.letturePdc.filter(l => new Date(l.momento) >= da);
        },
        punti() { return campiona(this.lettureGrafico, this.serieScelta.chiave, this.minutiPunti); },
        puntiSecondari() { return this.serieScelta.secondaria ? campiona(this.lettureGrafico, this.serieScelta.secondaria, this.minutiPunti) : null; },
        notaMedia() {
            const m = this.minutiPunti;
            return 'Media ogni ' + (m < 60 ? m + ' minuti' : m === 60 ? 'ora' : m / 60 + ' ore');
        },
        /// Sopra il grafico: il valore di adesso (con minima e massima del periodo) o quello del punto toccato.
        testa() {
            const x = this.serieScelta, v = n => valoreSerie(n, x), p = this.scelto !== null ? this.punti[this.scelto] : null;
            const m = this.minutiPunti, durata = m < 60 ? m + ' minuti' : m === 60 ? 'un\u2019ora' : m / 60 + ' ore';
            if (p) {
                const q = this.puntiSecondari?.find(y => +y.x === +p.x);
                return { etichetta: quandoPunto(p.x), valore: v(p.y),
                         dettaglio: (q ? x.nomi[1].toLowerCase() + ' ' + v(q.y) + ' · ' : '') + 'media di ' + durata };
            }
            const valori = this.punti.map(y => y.y), r = y => valoreSerie(y, x, 0);
            const minmax = valori.length > 1 ? `min ${r(Math.min(...valori))} · max ${r(Math.max(...valori))} in ${this.periodo.nome}` : '';
            if (this.impiantoGrafico === 'pdc') {
                const d = this.pdc, k = { mandata: 'mandata', kw_out: 'calore', kw_in: 'potenza', ritorno: 'ritorno' };
                if (!d) return { etichetta: 'Nessuna lettura', valore: '–', dettaglio: '' };
                return { etichetta: 'Ultima lettura · ' + quandoLettura(d.momento), valore: v(d[k[x.chiave]]),
                         dettaglio: [x.nomi[1].toLowerCase() + ' ' + v(d[k[x.secondaria]]), minmax].filter(Boolean).join(' · ') };
            }
            return { etichetta: 'Adesso', valore: mostra(this.s, x.chiave, x.decimali ?? 0), dettaglio: minmax };
        },
        puntiStanza() { return campiona(this.lettureDi(7), chiaveStanza(this.stanzaScelta.k, 'temp'), 60); },
        richiestaStanza() { return campiona(this.lettureDi(7), chiaveStanza(this.stanzaScelta.k, 'richiesta'), 60); },
        /// La variabile del pannello letta per la stanza (o per l'acqua della piscina).
        sondaStanza() { const k = chiaveStanza(this.stanzaScelta.k, 'temp'); return (db.caldaia_variabili ?? []).find(v => v.chiave === k) ?? null; },
        testaStanza() {
            const k = this.stanzaScelta.k, p = this.sceltoStanza !== null ? this.puntiStanza[this.sceltoStanza] : null;
            if (p) {
                const r = this.richiestaStanza.find(x => +x.x === +p.x);
                return { etichetta: quandoPunto(p.x), valore: gradi(p.y), dettaglio: r ? 'richiesti ' + gradi(r.y, 0) : '' };
            }
            const stato = k === 'piscina' ? this.piscina : this.stanzaScelta;
            return { etichetta: 'Adesso · ' + this.testoStanza(stato), valore: mostra(this.s, chiaveStanza(k, 'temp'), 1),
                     dettaglio: 'richiesti ' + mostra(this.s, chiaveStanza(k, 'richiesta'), 0) };
        }
    },
    // Si caricano una volta gli ultimi 30 giorni: bastano per grafici, stanze e consumo.
    watch: {
        's.momento': { immediate: true, handler(v) { if (v) this.carica(); } },
        serie: { deep: true, handler() { this.scelto = null; } }, impiantoGrafico() { this.scelto = null; }, giorni() { this.scelto = null; },
        // Nuova lettura della pompa di calore: si ricaricano le sue letture per il grafico.
        'pdc.momento': { immediate: true, handler() { this.caricaPdc(); } }, stanzaScelta() { this.sceltoStanza = null; }
    },
    methods: {
        mostra, acceso, quandoLettura, apri, gradi, pelletNelSilo, puoModificare, sogliaPiano, casaInAntigelo, motivoAntigelo,
        /// "In uso · scalda", "Antigelo · a temperatura", "Spenta"
        testoStanza(st) { return st.stato === 'spenta' ? TESTO_STATO.spenta : TESTO_STATO[st.stato] + ' · ' + (st.scalda ? 'scalda' : 'a temperatura'); },
        apriSoglie() {
            this.soglie = {
                piani: Object.fromEntries(this.piani.map(p => [p.id, sogliaPiano(p.id)])),
                stanze: Object.fromEntries(this.piani.flatMap(p => p.stanze.map(st => [st.k, sogliaStanza(st.k, p.id)]))),
                piscina: sogliaPiano('piscina')
            };
        },
        /// Il piano si sposta e con lui le stanze che lo seguono (quelle con lo stesso valore).
        passoPiano(p, d) {
            const prima = this.soglie.piani[p.id];
            this.soglie.piani[p.id] = prima + d;
            for (const st of p.stanze) if (this.soglie.stanze[st.k] === prima) this.soglie.stanze[st.k] = prima + d;
        },
        async confermaSoglie() {
            const { piani, stanze, piscina } = this.soglie, valori = { piscina };
            for (const p of this.piani) {
                valori[p.id] = piani[p.id];
                // Solo le stanze diverse dal piano hanno una soglia propria; le altre la tolgono.
                for (const st of p.stanze) valori['stanza_' + st.k] = stanze[st.k] !== piani[p.id] ? stanze[st.k] : null;
            }
            await salvaSoglie(valori);
            this.soglie = null;
        },
        /// Scorciatoie dei riquadri: Silo e Pompa di calore.
        vaiA(ref) { this.$refs[ref]?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
        scegliSerie(id) { this.serie[this.impiantoGrafico] = id; },
        async caricaPdc() { this.letturePdc = await letturePdc(30); },
        kw: w => w === undefined || w === null ? '–' : f.numero(Math.round(w / 100) / 10) + ' kW',
        /// Colore di una sonda del puffer: dal blu (freddo) al rosso (caldo).
        coloreTemp(t) {
            const p = Math.max(0, Math.min(1, ((Number(t) || 0) - 25) / 50));
            return `hsl(${Math.round(220 - p * 220)} 75% 52%)`;
        },
        /// Data di un errore del pannello ("2026-10-24 05:21:52"); se il formato è diverso si mostra com'è, senza bloccare la pagina.
        dataErrore: t => !t ? '–' : /^\d{4}-\d{2}-\d{2}/.test(t) ? f.dataBreve(t.slice(0, 10)) : t,
        etichettaX(d) { return this.giorni === 1 ? f.ora(d) : f.giornoMese(d); },
        async carica() {
            this.caricamento = true;
            try { this.letture = await storicoCaldaia(new Date(Date.now() - 30 * 86400000).toISOString()); }
            catch { this.letture = []; }
            finally { this.caricamento = false; }
        }
    },
    setup() { return { f }; }
};
