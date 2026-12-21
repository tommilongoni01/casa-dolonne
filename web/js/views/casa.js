// Casa: home con tutti gli impianti (come l'app Casa di Apple) e pagina di ogni impianto
// con operazioni, documenti (contratti e guide in PDF) e contatti.
import { computed } from 'vue';
import { db, salva, elimina, puoModificare, urlFile } from '../store.js';
import { caricaPdfjs, apriAllegato } from '../components.js';
import { nav, pila, apri, apriDaElenco, stessaPagina, cambiaScheda } from '../nav.js';
import * as f from '../format.js';
import { COLORE_SEZIONE, ICONE_SEZIONE } from '../icone.js';
import {
    avvisi, prossime, operazioniDi, statoOperazione, TIPI_OPERAZIONE, sezioneDi, nomeContatto, sottotitoloContatto, iniziali, calendarioScadenze,
    iconaOperazione, coloreImpianto, vociCosto, anniCosti, totale, eGenerale, prodottiOperazione, analisiScorta, lettureDeposito, contrattoDiImpianto, contatoriDi, lettureContatore, prossimaLettura, bolletteAcqua, statoScadenza,
    bolletteOrdinate, nomeBimestre, TIPI_COSTO, GRUPPI_COSTO, gruppoCosto, confrontoCosti, previsioneAnno, andamentoContratti, extraOltreContratti, rinnoviInArrivo
} from '../logic.js';
import { riassuntoImpianto, riepilogoOperazione, traQuanto, TesseraImpianto } from './manutenzione.js';
import { ProduzioneFotovoltaico } from './fotovoltaico.js';
import { statoCaldaia, quandoLettura, pelletNelSilo } from './caldaia.js';
import { PanoramicaPiscina } from './piscina.js';
import { statoChiusura } from './chiusura.js';
import { nomeBreve as nomeBreveContatore } from './acqua.js';
import { statoLuci, testoLuci, GIALLO_LUCE } from './luci.js';
import { GuastiImpianto, GuastoFoglio } from './guasti.js';
import { ApparecchiImpianto } from './apparecchi.js';
import { datiPdc, datiSauna, ORE_AVVISO_SAUNA } from './pdc.js';
import { guidePerCategoria, categoriaGuida, nomeCategoriaGuida } from './manuale.js';
import { meteo, aggiornaMeteo, descriviTempo, giorniGelo, periodiGelo, gradiGelo, SOGLIA_GELO, controlliGelo, spunteGelo, segnaControllo, salvaControlliGelo } from '../meteo.js';

const ordinaTitoli = (a, b) => a.titolo.localeCompare(b.titolo, 'it', { numeric: true });
/// Capienza del silo del pellet (kg).
const SILO_KG = 3600;

// ---------------------------------------------------------------------
// Dashboard: stato, avvisi e calendario
// ---------------------------------------------------------------------
const GIORNO_MS = 86_400_000;
/// Iniziale maiuscola (i titoli scritti a mano possono iniziare in minuscolo).
const maiuscola = t => t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
const chiaveGiorno = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/// "Oggi", "Domani", "Ieri", "Lun 24 nov"
function nomeGiorno(d) {
    const oggi = f.giorno(new Date()), diff = Math.round((d - oggi) / GIORNO_MS);
    if (diff === 0) return 'Oggi';
    if (diff === 1) return 'Domani';
    if (diff === -1) return 'Ieri';
    const testo = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short',
        year: d.getFullYear() === oggi.getFullYear() ? undefined : 'numeric' }).format(d);
    return testo.charAt(0).toUpperCase() + testo.slice(1);
}

/// Mini-andamento senza assi (come nei widget di Salute e Borsa). punti: [{ x: numero/Date, y }]
const MiniLinea = {
    props: { punti: Array, colore: String },
    template: `
      <svg class="mini-linea" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <path :d="area" :fill="colore" opacity=".14"/>
        <path :d="linea" fill="none" :stroke="colore" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
      </svg>`,
    computed: {
        coordinate() {
            const xs = this.punti.map(p => +p.x), ys = this.punti.map(p => p.y);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            return this.punti.map(p => [((+p.x - x0) / (x1 - x0 || 1)) * 100, 21 - ((p.y - y0) / (y1 - y0 || 1)) * 18]);
        },
        linea() { return this.coordinate.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '); },
        area() { const c = this.coordinate; return `${this.linea} L${c.at(-1)[0].toFixed(1)},24 L${c[0][0].toFixed(1)},24 Z`; }
    }
};

/// Capsule in cima alla home, come quelle dell'app Casa: pochi concetti chiave, un valore ciascuno.
/// Si colorano solo quando c'è qualcosa da fare; i dettagli stanno nelle pagine.
const PilloleStato = {
    emits: ['apri'],
    template: `
      <div v-if="pillole.length" class="capsule-stato">
        <button v-for="p in pillole" :key="p.id" type="button" class="capsula-stato" :class="p.stato" :style="{ '--c': p.colore }" @click="$emit('apri', p.pagine)">
          <span class="capsula-icona" :class="{ piena: p.piena }"><Icona :nome="p.icona" :dimensione="17"/></span>
          <span class="capsula-testi"><small>{{ p.nome }}</small><b v-conta="p.valore">{{ p.valore }}</b></span>
        </button>
      </div>`,
    computed: {
        pillole() {
            const elenco = [];
            const operazione = tipo => db.operazioni.find(o => o.tipo === tipo);
            const tutti = avvisi();
            // Prima le capsule che compaiono solo quando serve (spariscono da sole).
            // Qualcosa in corso (svuotamento o riempimento della piscina).
            const inCorso = tutti.filter(a => a.gravita === 'inCorso');
            if (inCorso.length) {
                elenco.push({ id: 'inCorso', nome: 'In corso', icona: inCorso[0].icona, colore: 'var(--blu)', piena: true,
                    valore: inCorso.length === 1 ? inCorso[0].titolo.replace(/ in corso$/, '') : `${inCorso.length} attività`,
                    stato: '', pagine: inCorso.length === 1 ? [inCorso[0].pagina] : [{ scorri: 'da-fare' }] });
            }
            // Scorte basse in magazzino (il pellet ha già la sua capsula).
            const scorte = tutti.filter(a => a.id.startsWith('scorta-') && !db.prodotti.some(p => a.id === 'scorta-' + p.id && p.categoria === 'pellet'));
            if (scorte.length) {
                elenco.push({ id: 'scorte', nome: 'Scorte basse', icona: 'scatola', colore: 'var(--arancione)', piena: true,
                    valore: scorte.length === 1 ? scorte[0].titolo.replace('Scorta bassa: ', '') : `${scorte.length} prodotti`, stato: 'attenzione',
                    pagine: scorte.length === 1 ? [scorte[0].pagina] : [{ scheda: 'magazzino' }] });
            }
            // Operazioni e contratti scaduti.
            const ritardi = tutti.filter(a => a.gravita === 'scaduto' && (a.id.startsWith('op-') || a.id.startsWith('contratto-')));
            if (ritardi.length) {
                elenco.push({ id: 'scadenze', nome: 'Scadenze', icona: 'calendario', colore: 'var(--rosso)', piena: true,
                    valore: ritardi.length === 1 ? '1 in ritardo' : `${ritardi.length} in ritardo`, stato: 'urgente',
                    pagine: ritardi.length === 1 ? [ritardi[0].pagina] : [{ scorri: 'da-fare' }] });
            }
            // Backup da fare (solo per chi può modificare, dopo 30 giorni).
            const backup = tutti.find(a => a.id === 'backup');
            if (backup) {
                const giorni = backup.dettaglio.match(/\d+/)?.[0];
                elenco.push({ id: 'backup', nome: 'Backup', icona: 'importa', colore: 'var(--arancione)', piena: true,
                    valore: giorni ? `${giorni} giorni fa` : 'Mai fatto', stato: 'attenzione', pagine: [backup.pagina] });
            }
            // Pellet nel deposito (kg): arancione sotto la scorta minima.
            const op = operazione('pellet'), pel = op && prodottiOperazione(op).find(p => p.categoria === 'pellet');
            if (pel) {
                const silo = pelletNelSilo(pel), sotto = silo.sotto;
                elenco.push({ id: 'pellet', nome: 'Pellet', icona: iconaOperazione(op), colore: sotto ? 'var(--arancione)' : coloreImpianto(op.sezione_id),
                    piena: true, valore: f.quantita(Math.round(silo.kg), 'kg'), stato: sotto ? 'attenzione' : '',
                    pagine: [{ nome: 'impianto', id: op.sezione_id }, { nome: 'caldaia', id: op.sezione_id }] });
            }
            // Luci esterne CAME: gialle se ce n'è almeno una accesa, arancioni se la lettura è ferma.
            const sl = statoLuci();
            if (sl.luci.length) {
                elenco.push({ id: 'luci', nome: 'Luci esterne', icona: 'lampadina', colore: sl.ferma ? 'var(--arancione)' : GIALLO_LUCE, piena: sl.accese.length > 0 || sl.ferma,
                    valore: sl.ferma ? 'Lettura ferma' : testoLuci(sl.accese.length), stato: sl.ferma ? 'attenzione' : '',
                    pagine: [...(giardino() ? [{ nome: 'impianto', id: giardino().id }] : []), { nome: 'luci' }] });
            }
            // Chiudi casa: a che punto è la lista prima di partire.
            const sc = statoChiusura();
            elenco.push({ id: 'chiusura', nome: sc.completa ? 'Casa chiusa' : 'Chiudi casa', icona: 'lucchetto',
                colore: sc.completa ? 'var(--verde)' : sc.fatte ? 'var(--arancione)' : 'var(--accento)', piena: true,
                valore: !sc.totale ? 'Prepara la lista' : sc.completa ? 'Tutto fatto' : sc.fatte ? `${sc.fatte} di ${sc.totale}` : `${sc.totale} da fare`,
                stato: '', pagine: [{ nome: 'chiusura' }] });
            return elenco;
        }
    }
};

/// Pagine da aprire per arrivare a un'operazione: impianto, poi operazione.
const pagineOperazione = o => [{ nome: 'impianto', id: o.sezione_id }, { nome: 'operazione', id: o.id }];

// ---------------------------------------------------------------------
// Meteo di Dolonne (come l'app Meteo): scheda in home e previsione dei 7 giorni con i controlli antigelo
// ---------------------------------------------------------------------
const nomeGiornoBreve = (iso, i) => i === 0 ? 'Oggi' : maiuscola(new Intl.DateTimeFormat('it-IT', { weekday: 'short' }).format(f.giorno(iso))).replace('.', '');
// Gradi interi come l'app Meteo; sotto zero resta il segno anche quando arrotonda a 0 ("−0°" = gelo leggero).
const gradi = v => `${v < 0 ? '−' : ''}${Math.round(Math.abs(v))}°`;

const SchedaMeteo = {
    emits: ['apri'],
    template: `
      <button v-if="meteo.dati" type="button" class="scheda-meteo" :class="'cielo-' + cielo" @click="$emit('apri')">
        <span class="meteo-testa">
          <span><small>Dolonne</small><b>{{ gradi(meteo.dati.ora.temperatura) }}</b></span>
          <span class="meteo-oggi"><Icona :nome="tempo.icona" :dimensione="26"/><small>{{ tempo.testo }}</small>
            <small>Max {{ gradi(oggi.max) }} · Min {{ gradi(oggi.min) }}</small></span>
        </span>
        <span class="meteo-giorni">
          <span v-for="(g, i) in meteo.dati.giorni.slice(0, 5)" :key="g.data" class="meteo-giorno" :class="{ gelo: g.min < SOGLIA_GELO }">
            <small>{{ nomeGiornoBreve(g.data, i) }}</small><Icona :nome="descriviTempo(g.codice).icona" :dimensione="20"/>
            <span>{{ gradi(g.max) }}</span><small>{{ gradi(g.min) }}</small>
          </span>
        </span>
      </button>`,
    computed: {
        meteo() { return meteo; },
        oggi() { return meteo.dati.giorni[0]; },
        tempo() { return descriviTempo(meteo.dati.ora.codice); },
        /// Colore del cielo della scheda: sereno, coperto, pioggia o neve.
        cielo() { const i = this.tempo.icona; return i === 'sole' || i === 'soleNuvola' ? 'sereno' : i === 'neve' ? 'neve' : i === 'pioggia' || i === 'temporale' ? 'pioggia' : 'coperto'; }
    },
    methods: { gradi, nomeGiornoBreve, descriviTempo },
    setup() { return { SOGLIA_GELO }; }
};

const MeteoFoglio = {
    emits: ['chiudi'],
    template: `
      <Foglio titolo="Meteo di Dolonne" solo-chiudi @annulla="$emit('chiudi')">
        <Gruppo v-if="gelo.length" titolo="Gelo previsto" :nota="'Minima sotto ' + SOGLIA_GELO + ' °C nei prossimi giorni: spunta i controlli quando li hai fatti.'" nota-sempre>
          <Riga v-for="v in controlli" :key="v" :icona="fatti.includes(v) ? 'spuntaCerchio' : 'cerchio'" :colore="fatti.includes(v) ? 'var(--verde)' : 'var(--secondario)'"
                :titolo="v" :class="{ 'controllo-fatto': fatti.includes(v) }" @click="puoModificare() && segna(v)"/>
        </Gruppo>
        <Gruppo titolo="Prossimi 7 giorni" nota="Previsioni Open-Meteo per Dolonne (1.210 m), aggiornate ogni ora." nota-sempre>
          <div v-for="(g, i) in meteo.dati?.giorni ?? []" :key="g.data" class="riga meteo-riga" :class="{ gelo: g.min < SOGLIA_GELO }">
            <span class="meteo-riga-giorno">{{ nomeGiornoBreve(g.data, i) }}</span>
            <Icona :nome="descriviTempo(g.codice).icona" :dimensione="22"/>
            <span class="meteo-riga-testo">{{ descriviTempo(g.codice).testo }}<small v-if="g.neve > 0"> · neve {{ f.numero(g.neve) }} cm</small><small v-else-if="g.pioggia > 0.4"> · {{ f.numero(g.pioggia) }} mm</small></span>
            <span class="meteo-riga-gradi"><small>{{ gradi(g.min) }}</small> {{ gradi(g.max) }}</span>
          </div>
        </Gruppo>
        <Gruppo v-if="puoModificare()" titolo="Controlli quando gela" nota="Un controllo per riga. Valgono per tutta la famiglia.">
          <CampoTesto :model-value="testoControlli" multilinea segnaposto="Verifica grondaie" @update:model-value="v => bozza = v"/>
          <Riga v-if="bozza !== null && bozza !== testoControlli" azione icona="spunta" titolo="Salva i controlli" @click="salvaControlli"/>
        </Gruppo>
      </Foglio>`,
    data() { return { bozza: null }; },
    computed: {
        meteo() { return meteo; },
        gelo() { return giorniGelo(); },
        inizioGelo() { return this.gelo[0]?.data; },
        controlli() { return controlliGelo(); },
        fatti() { return this.inizioGelo ? spunteGelo(this.inizioGelo) : []; },
        testoControlli() { return this.controlli.join('\n'); }
    },
    methods: {
        puoModificare, gradi, nomeGiornoBreve, descriviTempo,
        segna(v) { segnaControllo(this.inizioGelo, v, !this.fatti.includes(v)); },
        async salvaControlli() { await salvaControlliGelo(this.bozza.split('\n').map(x => x.trim()).filter(Boolean)); this.bozza = null; }
    },
    setup() { return { f, SOGLIA_GELO }; }
};

/// "oggi", "domani", "tra 3 giorni", "12 dic".
function quandoRelativo(d) {
    const giorni = Math.round((f.giorno(d) - f.giorno(new Date())) / GIORNO_MS);
    if (giorni === 0) return 'oggi';
    if (giorni === 1) return 'domani';
    if (giorni === -1) return 'ieri';
    if (giorni < 0) return `${-giorni} giorni fa`;
    if (giorni < 7) return `tra ${giorni} giorni`;
    // L'anno solo se non è quello in corso (es. "8 gen 2027").
    const altroAnno = f.giorno(d).getFullYear() !== new Date().getFullYear();
    return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', ...(altroAnno ? { year: 'numeric' } : {}) }).format(f.giorno(d)).replace(/ /g, '\u00a0');
}

/// Riga in stile Promemoria: barra nel colore dell'impianto, icona, titolo, impianto e tempo.
const RigaProgramma = {
    // avviso: riga di "Da fare" (sottotitolo con impianto e dettaglio, "da 3 giorni" per i ritardi).
    props: { voce: Object, avviso: Boolean },
    emits: ['apri'],
    template: `
      <button class="riga toccabile riga-programma" :style="{ '--colore-riga': colore }" @click="voce.pagina && $emit('apri', voce.pagina)">
        <IconaQuadrata :nome="voce.icona" :colore="colore" :dimensione="30"/>
        <span class="riga-testi">
          <span class="riga-titolo">{{ maiuscola(titolo) }}</span>
          <span class="riga-sottotitolo" :title="voce.dettaglio">{{ sottotitolo }}</span>
        </span>
        <span v-if="quando" class="programma-quando" :class="{ vicino }">{{ quando }}</span>
      </button>`,
    methods: { maiuscola },
    computed: {
        sezione() { return sezioneDi(this.voce.sezione_id); },
        colore() { return coloreImpianto(this.voce.sezione_id); },
        titolo() {
            const nome = this.sezione?.nome;
            return this.avviso && nome ? this.voce.titolo.replace(` · ${nome}`, '').replace(new RegExp(` ${nome}$`), '') : this.voce.titolo;
        },
        sottotitolo() {
            if (!this.avviso) return this.sezione?.nome || this.voce.dettaglio;
            return [this.sezione?.nome ?? this.voce.sistema, this.voce.dettaglio].filter(Boolean).join(' · ');
        },
        quando() {
            if (!this.voce.data) return '';
            // Mai fatto: la data "da ieri" serve solo a farlo comparire, non è un vero ritardo.
            if (this.voce.maiFatto) return 'da fare';
            const giorni = Math.round((f.giorno(this.voce.data) - f.giorno(new Date())) / GIORNO_MS);
            if (this.avviso && giorni < 0) return giorni === -1 ? 'da ieri' : `da ${-giorni} giorni`;
            return quandoRelativo(this.voce.data);
        },
        vicino() { return this.voce.data && (f.giorno(this.voce.data) - f.giorno(new Date())) / GIORNO_MS <= 7; }
    }
};

/// In programma: striscia della settimana (espandibile al mese) ed elenco delle prossime scadenze per periodo.
const InProgramma = {
    components: { RigaProgramma },
    props: { voci: Array },
    emits: ['apri'],
    template: `
      <section class="gruppo in-programma">
        <div class="calendario-testa">
          <h3 class="gruppo-titolo" style="margin:0">In programma</h3>
          <span class="calendario-frecce">
            <button v-if="!corrente" type="button" class="pulsante-testo" @click="vaiOggi">Oggi</button>
            <button type="button" class="pulsante-barra" @click="sposta(-1)" :aria-label="mese ? 'Mese precedente' : 'Settimana precedente'"><Icona nome="indietro" :dimensione="18"/></button>
            <button type="button" class="pulsante-barra" @click="sposta(1)" :aria-label="mese ? 'Mese successivo' : 'Settimana successiva'"><Icona nome="avanti" :dimensione="18"/></button>
          </span>
        </div>
        <div class="gruppo-celle calendario-corpo">
          <div class="calendario-intestazione">
            <span>{{ titoloPeriodo }}</span>
            <button type="button" class="pulsante-testo" @click="mese = !mese">{{ mese ? 'Settimana' : 'Mese' }}</button>
          </div>
          <Transition name="dissolvenza" mode="out-in">
          <div class="calendario-griglia" :key="chiavePeriodo">
            <span v-for="g in ['L', 'M', 'M', 'G', 'V', 'S', 'D']" class="calendario-settimana">{{ g }}</span>
            <button v-for="c in celle" :key="c.chiave" type="button" class="calendario-giorno"
                    :class="{ fuori: mese && !c.delMese, oggi: c.oggi, scelto: c.chiave === scelto }" @click="scegli(c)">
              <span class="calendario-numero">{{ c.data.getDate() }}</span>
              <span class="calendario-pallini"><i v-for="v in c.voci.slice(0, 3)" :key="v.id" :style="{ background: coloreImpianto(v.sezione_id) }"></i></span>
            </button>
          </div>
          </Transition>
        </div>
        <!-- Un solo elenco, dalla scadenza più vicina (il titolo compare solo per il giorno scelto nel calendario) -->
        <h4 v-if="scelto && gruppi.length" class="programma-periodo">{{ gruppi[0].nome }}</h4>
        <div v-if="gruppi.length" class="gruppo-celle programma-elenco">
          <RigaProgramma v-for="v in vociMostrate" :key="v.id" :voce="v" @apri="p => $emit('apri', p)"/>
        </div>
        <button v-if="!scelto && elencoCompleto.length > 6" type="button" class="pulsante-testo programma-altre" @click="tutteProgramma = !tutteProgramma">
          {{ tutteProgramma ? 'Mostra meno' : 'Mostra tutte (' + elencoCompleto.length + ')' }}</button>
        <div v-if="!gruppi.length" class="gruppo-celle" style="margin-top:12px">
          <Riga :titolo="scelto ? 'Niente in programma in questo giorno' : 'Nessuna scadenza in programma'" class="secondario"/>
        </div>
        <button v-if="scelto" type="button" class="pulsante-testo programma-tutto" @click="scelto = null">Mostra tutto</button>
      </section>`,
    data() { return { inizio: lunedi(new Date()), mese: false, scelto: null, tutteProgramma: false }; },
    computed: {
        futuri() { const oggi = f.giorno(new Date()); return this.voci.filter(v => v.data >= oggi); },
        perGiorno() { const m = {}; for (const v of this.voci) (m[chiaveGiorno(v.data)] ??= []).push(v); return m; },
        /// Primo giorno mostrato: lunedì della settimana, oppure primo del mese.
        riferimento() { return this.mese ? new Date(this.inizio.getFullYear(), this.inizio.getMonth(), 1) : this.inizio; },
        celle() {
            const oggi = chiaveGiorno(new Date());
            const primo = this.mese ? lunedi(this.riferimento) : this.riferimento;
            const quanti = this.mese ? 42 : 7;
            return Array.from({ length: quanti }, (_, i) => {
                const data = new Date(primo.getFullYear(), primo.getMonth(), primo.getDate() + i), chiave = chiaveGiorno(data);
                return { data, chiave, delMese: data.getMonth() === this.riferimento.getMonth(), oggi: chiave === oggi, voci: this.perGiorno[chiave] ?? [] };
            });
        },
        chiavePeriodo() { return (this.mese ? 'm' : 's') + chiaveGiorno(this.riferimento); },
        titoloPeriodo() {
            const fm = o => new Intl.DateTimeFormat('it-IT', o);
            if (this.mese) { const t = fm({ month: 'long', year: 'numeric' }).format(this.riferimento); return t.charAt(0).toUpperCase() + t.slice(1); }
            const fine = new Date(this.inizio.getFullYear(), this.inizio.getMonth(), this.inizio.getDate() + 6);
            return `${fm({ day: 'numeric', month: 'short' }).format(this.inizio)} – ${fm({ day: 'numeric', month: 'short', year: 'numeric' }).format(fine)}`;
        },
        corrente() {
            const oggi = new Date();
            return this.mese ? this.riferimento.getMonth() === oggi.getMonth() && this.riferimento.getFullYear() === oggi.getFullYear()
                : chiaveGiorno(this.inizio) === chiaveGiorno(lunedi(oggi));
        },
        elencoCompleto() { return this.gruppi.flatMap(g => g.voci); },
        /// Le prime sei scadenze (tutte con "Mostra tutte" o per il giorno scelto).
        vociMostrate() { return this.scelto || this.tutteProgramma ? this.elencoCompleto : this.elencoCompleto.slice(0, 6); },
        /// Elenco: il giorno scelto, oppure le prossime scadenze divise in questa settimana, questo mese e più avanti.
        gruppi() {
            if (this.scelto) {
                const voci = this.perGiorno[this.scelto] ?? [];
                return voci.length ? [{ nome: nomeGiorno(voci[0].data), voci }] : [];
            }
            const oggi = f.giorno(new Date()), fineSettimana = new Date(lunedi(oggi).getTime() + 7 * GIORNO_MS);
            const fineMese = new Date(oggi.getFullYear(), oggi.getMonth() + 1, 1);
            const gruppi = [
                { nome: 'Questa settimana', voci: this.futuri.filter(v => v.data < fineSettimana) },
                { nome: 'Questo mese', voci: this.futuri.filter(v => v.data >= fineSettimana && v.data < fineMese) },
                { nome: 'Più avanti', voci: this.futuri.filter(v => v.data >= fineMese && v.data >= fineSettimana).slice(0, 20) }
            ];
            return gruppi.filter(g => g.voci.length);
        }
    },
    methods: {
        coloreImpianto,
        sposta(d) {
            const r = this.riferimento;
            this.inizio = this.mese ? new Date(r.getFullYear(), r.getMonth() + d, 1) : new Date(r.getFullYear(), r.getMonth(), r.getDate() + 7 * d);
            if (!this.mese) this.inizio = lunedi(this.inizio);
        },
        vaiOggi() { this.inizio = lunedi(new Date()); this.scelto = null; },
        scegli(c) { this.scelto = this.scelto === c.chiave ? null : c.chiave; }
    }
};

/// Lunedì della settimana di una data.
function lunedi(d) { const g = new Date(d.getFullYear(), d.getMonth(), d.getDate()); g.setDate(g.getDate() - (g.getDay() + 6) % 7); return g; }

// ---------------------------------------------------------------------
// Costi della casa e degli impianti
// ---------------------------------------------------------------------
const SOGLIA_AUMENTO = 5; // % l'anno oltre la quale un contratto viene segnalato
const NOMI_MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];

export const CostiPagina = {
    props: { id: String },
    template: `
      <Pagina :titolo="sezione ? 'Costi · ' + sezione.nome : 'Costi della casa'">
        <div class="segmenti segmenti-anni">
          <button v-for="a in anni" :key="a" :class="{ attivo: a === anno }" @click="anno = a; scelto = null">{{ a }}</button>
        </div>

        <!-- Riepilogo: totale, confronto con l'anno prima, fissi / variabili / energia, previsione -->
        <div class="riepilogo-costi">
          <small>{{ sezione ? sezione.nome : 'Tutta la casa' }} · {{ anno }}</small>
          <b v-conta="f.euro(totale(voci))">{{ f.euro(totale(voci)) }}</b>
          <span v-if="confronto" class="riepilogo-confronto" :class="confronto.percento < -0.5 ? 'meglio' : confronto.percento > 0.5 ? 'peggio' : ''">{{ testoConfronto }}</span>
          <div class="riepilogo-gruppi">
            <div v-for="g in gruppi" :key="g.id" :style="{ '--c': g.colore }">
              <small><i></i>{{ g.nome }}</small>
              <strong>{{ f.euro(g.importo) }}</strong>
              <span>{{ g.percento }}% · {{ g.nota }}</span>
            </div>
          </div>
          <div v-if="previsione" class="riepilogo-previsione">Previsione a fine {{ anno }}: <strong>{{ f.euro(previsione.totale) }}</strong>
            <template v-if="previsione.resto >= 1">({{ f.euro(previsione.resto) }} ancora da spendere, in base agli anni scorsi)</template></div>
        </div>

        <!-- Energia: luce, pellet e sole insieme, con il costo del calore e i gradi-giorno -->
        <Gruppo v-if="!sezione">
          <Riga icona="fulmine" colore="#FFCC00" titolo="Energia" sottotitolo="Luce, pellet e sole · quanto costa il calore" freccia @click="apri({ nome: 'energia' })"/>
        </Gruppo>

        <!-- Negli anni: barre impilate per tipo di spesa -->
        <Gruppo v-if="colonne.length > 1" titolo="Negli anni" nota="Tocca un anno per vederne il dettaglio." nota-sempre>
          <BarreImpilate :colonne="colonne" :formato="v => f.numero(Math.round(v / 100) / 10) + 'k'" :scelta="anno" @scegli="a => { anno = a; scelto = null; }"/>
        </Gruppo>

        <!-- Dove vanno i soldi: impianti dal più costoso -->
        <Gruppo v-if="!sezione && perImpianto.length" titolo="Per impianto">
          <button v-for="g in perImpianto" :key="g.id" type="button" class="barra-impianto toccabile" @click="g.id !== 'nessuno' && apri({ nome: 'costi', id: g.id })">
            <IconaQuadrata :nome="g.icona" :colore="g.colore" :dimensione="28"/>
            <span class="riga-titolo">{{ g.nome }}</span>
            <span class="costi-impianto-barra"><i :style="{ width: g.percentoMax + '%', background: g.colore }"></i></span>
            <b>{{ f.euro(g.totale) }}<small>{{ g.percento }}%</small></b>
          </button>
        </Gruppo>

        <!-- Per ridurre i costi -->
        <h2 v-if="analisi" class="sezione-operazione">Per risparmiare</h2>
        <Gruppo v-if="rinnovi.length" titolo="Rinnovi nei prossimi 90 giorni" nota="Prima del rinnovo è il momento di chiedere altri preventivi o disdire." nota-sempre>
          <Riga v-for="r in rinnovi" :key="r.contratto.id" icona="calendario" colore="var(--arancione)" :titolo="r.contratto.titolo"
                :sottotitolo="f.data(r.data) + ' · ' + (r.contratto.rinnovo_automatico ? 'tacito rinnovo' : 'scadenza')" :valore="r.costo > 0 ? f.euro(r.costo) + '/anno' : ''" freccia
                @click="apri({ nome: 'contratto', id: r.contratto.id })"/>
        </Gruppo>
        <Gruppo v-if="contratti.length" titolo="Andamento dei contratti" :nota="'In arancione i contratti cresciuti più del ' + SOGLIA_AUMENTO + '% l’anno.'" nota-sempre>
          <Riga v-for="r in contratti" :key="r.contratto.id" icona="andamento" :colore="r.oltre ? 'var(--arancione)' : 'var(--secondario)'" :titolo="r.contratto.titolo"
                :sottotitolo="r.daAnno + ': ' + f.euro(r.primo) + ' → ' + r.aAnno + ': ' + f.euro(r.ultimo)" freccia @click="apri({ nome: 'contratto', id: r.contratto.id })">
            <template #fine><span class="riga-valore" :class="{ consiglio: r.oltre }">{{ segno(r.totale) }}<br><small class="secondario">{{ segno(r.annuo) }} l'anno</small></span></template>
          </Riga>
        </Gruppo>
        <Gruppo v-if="extra.length" :titolo="'Interventi extra oltre al contratto · ' + anno"
                nota="Interventi pagati a parte negli impianti che hanno già un contratto: se sono alti, conviene un contratto più completo." nota-sempre>
          <Riga v-for="r in extra" :key="r.sezione.id" :icona="r.sezione.icona" quadrata :colore="coloreImpianto(r.sezione.id)" :titolo="r.sezione.nome"
                :sottotitolo="'Contratto ' + f.euro(r.contratti) + ' + extra ' + f.euro(r.extra) + ' (' + r.numero + (r.numero === 1 ? ' intervento)' : ' interventi)')"
                :freccia="true" @click="apri({ nome: 'costi', id: r.sezione.id })">
            <template #fine><span class="riga-valore" :class="{ consiglio: r.percento >= 50 }">+{{ Math.round(r.percento) }}%</span></template>
          </Riga>
        </Gruppo>
        <Gruppo v-if="piuAlte.length > 1" :titolo="'Le spese più alte del ' + anno">
          <Riga v-for="v in piuAlte" :key="v.id" :icona="iconaTipo(v.tipo)" :colore="coloreTipo(v.tipo)" :titolo="v.titolo"
                :sottotitolo="[v.data ? f.dataBreve(v.data) : '', sezione ? '' : nomeImpianto(v.sezione_id)].filter(Boolean).join(' · ')"
                :valore="f.euro(v.importo)" :freccia="!!v.pagina" @click="v.pagina && apri(v.pagina)"/>
        </Gruppo>

        <!-- Tutte le spese, filtrabili per tipo e divise per mese -->
        <h2 class="sezione-operazione">Spese del {{ anno }}</h2>
        <div class="filtri-costi">
          <button :class="{ attivo: !filtro }" @click="filtro = null">Tutte</button>
          <button v-for="t in tipiPresenti" :key="t.id" :class="{ attivo: filtro === t.id }" @click="filtro = t.id">{{ t.nome }}</button>
        </div>
        <Gruppo>
          <Riga v-if="!vociFiltrate.length" titolo="Nessuna spesa registrata" class="secondario"/>
          <template v-for="m in perMese" :key="m.chiave">
            <div class="mese-costi"><span>{{ m.nome }}</span><span>{{ f.euro(m.totale) }}</span></div>
            <Riga v-for="v in m.voci" :key="v.id" :icona="iconaTipo(v.tipo)" :colore="coloreTipo(v.tipo)" :titolo="v.titolo"
                  :sottotitolo="[sezione ? '' : nomeImpianto(v.sezione_id), v.dettaglio].filter(Boolean).join(' · ')"
                  :valore="f.euro(v.importo)" :freccia="!!v.pagina" @click="v.pagina && apri(v.pagina)"/>
          </template>
        </Gruppo>
      </Pagina>`,
    data() { return { anno: new Date().getFullYear(), filtro: null, scelto: null, SOGLIA_AUMENTO }; },
    computed: {
        sezione() { return this.id ? sezioneDi(this.id) : null; },
        filtroImpianto() { const id = this.sezione?.id; return id ? v => v.sezione_id === id : () => true; },
        anni() { return anniCosti(); },
        voci() { return vociCosto(this.anno).filter(this.filtroImpianto); },
        confronto() { return confrontoCosti(this.anno, this.filtroImpianto); },
        testoConfronto() {
            const c = this.confronto, p = Math.round(c.percento);
            const verso = p === 0 ? 'Come' : `${p > 0 ? '▲ +' : '▼ −'}${Math.abs(p)}%`;
            return `${verso} rispetto ${c.inCorso ? 'allo stesso periodo del' : 'al'} ${this.anno - 1} (${f.euro(c.prima)})`;
        },
        gruppi() {
            const tot = totale(this.voci) || 1;
            return GRUPPI_COSTO.map(g => {
                const importo = totale(this.voci.filter(v => gruppoCosto(v) === g.id));
                return { ...g, importo, percento: Math.round(importo / tot * 100) };
            });
        },
        previsione() { return this.anno === new Date().getFullYear() ? previsioneAnno(this.filtroImpianto) : null; },
        colonne() {
            return [...this.anni].reverse().map(a => {
                const v = vociCosto(a).filter(this.filtroImpianto);
                return { chiave: a, etichetta: String(a), parti: TIPI_COSTO.map(t => ({ id: t.id, nome: t.nome, colore: t.colore, valore: totale(v.filter(x => x.tipo === t.id)) })) };
            });
        },
        perImpianto() {
            const gruppi = db.sezioni.slice().map(s => ({ id: s.id, nome: s.nome, icona: s.icona, colore: coloreImpianto(s.id), totale: totale(this.voci.filter(v => v.sezione_id === s.id)) }));
            gruppi.push({ id: 'nessuno', nome: 'Senza impianto', icona: 'lista', colore: '#8E8E93', totale: totale(this.voci.filter(v => !sezioneDi(v.sezione_id))) });
            const ordinati = gruppi.filter(g => g.totale > 0).sort((a, b) => b.totale - a.totale);
            const tot = totale(this.voci) || 1, max = ordinati[0]?.totale || 1;
            return ordinati.map(g => ({ ...g, percento: Math.round(g.totale / tot * 100), percentoMax: g.totale / max * 100 }));
        },
        rinnovi() { return rinnoviInArrivo(90, this.sezione?.id); },
        contratti() { return andamentoContratti(SOGLIA_AUMENTO, this.sezione?.id); },
        extra() { return extraOltreContratti(this.anno, this.sezione?.id); },
        /// Spese per l'elenco: un contratto diviso tra più impianti torna una voce sola (se si guarda tutta la casa).
        vociElenco() {
            if (this.sezione) return this.voci;
            const unite = new Map();
            for (const v of this.voci) {
                const k = v.origine ?? v.id, prima = unite.get(k);
                unite.set(k, prima ? { ...prima, importo: prima.importo + v.importo, sezione_id: null, dettaglio: v.dettaglio } : v);
            }
            return [...unite.values()];
        },
        piuAlte() { return this.vociElenco.slice().sort((a, b) => b.importo - a.importo).slice(0, 5); },
        analisi() { return this.rinnovi.length || this.contratti.length || this.extra.length || this.piuAlte.length > 1; },
        tipiPresenti() { return TIPI_COSTO.filter(t => this.voci.some(v => v.tipo === t.id)); },
        vociFiltrate() { return this.vociElenco.filter(v => !this.filtro || v.tipo === this.filtro); },
        perMese() {
            const mesi = {};
            for (const v of this.vociFiltrate) { const k = v.data ? v.data.slice(0, 7) : 'senza'; (mesi[k] ??= []).push(v); }
            return Object.keys(mesi).sort().reverse().map(k => ({
                chiave: k, nome: k === 'senza' ? 'Senza data' : NOMI_MESI[Number(k.slice(5, 7)) - 1], totale: totale(mesi[k]),
                voci: mesi[k].sort((a, b) => (b.data ?? '').localeCompare(a.data ?? ''))
            }));
        }
    },
    methods: {
        apri, totale, coloreImpianto, nomeImpianto: id => sezioneDi(id)?.nome ?? '',
        iconaTipo: t => TIPI_COSTO.find(x => x.id === t)?.icona ?? 'lista',
        coloreTipo: t => TIPI_COSTO.find(x => x.id === t)?.colore,
        segno: p => `${p >= 0 ? '+' : '−'}${f.numero(Math.abs(Math.round(p)))}%`
    },
    setup() { return { f }; }
};

// ---------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------
export const CasaHome = {
    components: { TesseraImpianto, PilloleStato, InProgramma, SchedaMeteo, MeteoFoglio, RigaProgramma },
    template: `
      <Pagina titolo="Casa Dolonne" grande :sottotitolo="sottotitolo" :con-indietro="false">
        <template #azioni>
          <!-- Pulsanti raggruppati in una capsula, come nelle barre degli strumenti di iOS; "Riordina" sta nel menu … -->
          <button v-if="modificaImpianti" class="pulsante-barra pulsante-fine" @click="modificaImpianti = false">Fine</button>
          <span v-else class="capsula-strumenti">
            <button v-if="sezioni.length" @click="apriRicerca" aria-label="Cerca" title="Cerca"><Icona nome="ricerca" :dimensione="19"/></button>
            <button @click="cambiaScheda('impostazioni')" aria-label="Impostazioni" title="Impostazioni"><Icona nome="ingranaggio" :dimensione="19"/></button>
            <button v-if="puoModificare()" @click="nuova = { nome: '', icona: 'chiave' }" aria-label="Nuovo impianto" title="Nuovo impianto"><Icona nome="piu" :dimensione="19"/></button>
            <span v-if="puoModificare() && sezioni.length" class="menu-contenitore">
              <button @click="menu = !menu" aria-label="Altro" title="Altro"><Icona nome="altro" :dimensione="19"/></button>
              <template v-if="menu">
                <div class="menu-sfondo" @click="menu = false"></div>
                <div class="menu-tendina" role="menu">
                  <button role="menuitem" @click="menu = false; modificaImpianti = true"><Icona nome="lista" :dimensione="18"/>Riordina e modifica impianti</button>
                  <button role="menuitem" @click="menu = false; nuova = { nome: '', icona: 'chiave' }"><Icona nome="piu" :dimensione="18"/>Nuovo impianto</button>
                  <button role="menuitem" @click="menu = false; apriDaElenco({ nome: 'costi' })"><Icona nome="carrello" :dimensione="18"/>Costi della casa</button>
                </div>
              </template>
            </span>
          </span>
        </template>
        <Vuoto v-if="!sezioni.length" icona="casa" titolo="Ancora nessun impianto"
               testo="Chi può modificare apre Impostazioni → Carica contenuti iniziali: verranno creati impianti, operazioni, guide in PDF e carichi pellet."/>

        <template v-if="sezioni.length">
          <!-- Ricerca: si apre dalla lente in alto -->
          <label v-if="cercando" class="campo-ricerca"><Icona nome="ricerca" :dimensione="18"/>
            <input ref="ricerca" v-model="ricerca" placeholder="Cerca in Casa Dolonne" type="search"
                   @keyup.esc="chiudiRicerca" @keyup.enter="ricorda" @blur="!ricerca.trim() && chiudiRicerca()">
            <button type="button" class="pulsante-testo" style="padding:0 2px" @mousedown.prevent @click="chiudiRicerca">Annulla</button>
          </label>

          <!-- Ricerca in stile Spotlight: ricerche recenti, risultato migliore, risultati per tipo con le parti trovate in grassetto -->
          <template v-if="cercando && !ricerca.trim() && recenti.length">
            <Gruppo>
              <template #intestazione>
                <span class="ricerca-intestazione">Ricerche recenti
                  <button type="button" class="pulsante-testo" @mousedown.prevent @click="cancellaRecenti">Cancella</button></span>
              </template>
              <Riga v-for="r in recenti" :key="r" icona="orologio" colore="var(--secondario)" :titolo="r" @mousedown.prevent @click="ricerca = r"/>
            </Gruppo>
          </template>
          <template v-if="ricerca.trim()">
            <Vuoto v-if="!risultati.totale" icona="ricerca" :titolo="'Nessun risultato per “' + ricerca.trim() + '”'"
                   testo="Prova con un'altra parola: si cercano impianti, operazioni, guide e prodotti."/>
            <Gruppo v-if="migliore" titolo="Risultato migliore">
              <button type="button" class="ricerca-migliore toccabile" @click="apriRisultato(migliore)">
                <IconaQuadrata :nome="migliore.icona" :colore="migliore.colore" :dimensione="52"/>
                <span class="riga-testi"><span class="ricerca-migliore-titolo" v-html="evidenzia(migliore.titolo)"></span>
                  <span class="riga-sottotitolo">{{ migliore.dettaglio }}</span></span>
                <Icona nome="avanti" :dimensione="16" class="secondario"/>
              </button>
            </Gruppo>
            <Gruppo v-if="altriImpianti.length" titolo="Impianti">
              <Riga v-for="s in altriImpianti" :key="s.id" :icona="s.icona" quadrata freccia @click="apriRisultato({ tipo: 'impianto', voce: s })">
                <template #titolo><span v-html="evidenzia(s.nome)"></span></template>
              </Riga>
            </Gruppo>
            <Gruppo v-if="altreOperazioni.length" titolo="Operazioni">
              <Riga v-for="o in altreOperazioni" :key="o.id" :icona="iconaOperazione(o)" quadrata :colore="coloreImpianto(o.sezione_id)"
                    :sottotitolo="nomeImpianto(o.sezione_id)" freccia @click="apriRisultato({ tipo: 'operazione', voce: o })">
                <template #titolo><span v-html="evidenzia(o.titolo)"></span></template>
              </Riga>
            </Gruppo>
            <Gruppo v-if="risultati.documenti.length" titolo="Guide">
              <RigaDocumento v-for="d in risultati.documenti" :key="d.id" :documento="d" con-impianto @click.capture="ricorda"
                             @modifica="g => guidaRicerca = g"/>
            </Gruppo>
            <Gruppo v-if="risultati.prodotti.length" titolo="Prodotti">
              <RigaProdotto v-for="p in risultati.prodotti" :key="p.id" :prodotto="p" con-operazione
                            @click="apriRisultato({ tipo: 'prodotto', voce: p })"/>
            </Gruppo>
            <GuidaFoglio v-if="guidaRicerca" :guida="guidaRicerca" @chiudi="guidaRicerca = null"/>
          </template>

          <template v-else>
            <div class="cruscotto">
              <div class="cruscotto-stato">
                <PilloleStato @apri="apriPagine"/>
              </div>

              <!-- Impianti -->
              <div class="cruscotto-impianti">
                <h3 v-if="!modificaImpianti" class="gruppo-titolo intestazione-cruscotto">Impianti</h3>
                <div v-if="!modificaImpianti" class="griglia-impianti">
                  <TesseraImpianto v-for="(s, i) in sezioni" :key="s.id" :sezione="s" :style="{ '--i': i }"
                                   :selezionata="selezionata({ nome: 'impianto', id: s.id })" @click="apriDaElenco({ nome: 'impianto', id: s.id })"/>
                </div>
                <Gruppo v-else titolo="Impianti" nota="Tocca un impianto per rinominarlo, cambiarne l'icona o eliminarlo; con le frecce cambi l'ordine.">
                  <Riga v-for="(s, i) in sezioni" :key="s.id" :icona="s.icona" quadrata :titolo="s.nome" @click="modifica = { ...s }">
                    <template #fine>
                      <span class="strumenti" style="margin:0">
                        <button type="button" :disabled="i === 0" @click.stop="sposta(i, -1)" aria-label="Sposta su">↑</button>
                        <button type="button" :disabled="i === sezioni.length - 1" @click.stop="sposta(i, 1)" aria-label="Sposta giù">↓</button>
                      </span>
                    </template>
                  </Riga>
                </Gruppo>
                <!-- Su schermo largo la scheda si allunga fino in fondo alla colonna del calendario -->
                <h3 class="gruppo-titolo intestazione-cruscotto intestazione-costi">Costi</h3>
                <button class="scheda-costi" @click="apriDaElenco({ nome: 'costi' })">
                  <span class="scheda-costi-testa">
                    <IconaQuadrata nome="carrello" colore="var(--accento)" :dimensione="34"/>
                    <span class="scheda-costi-testi">
                      <span class="secondario">Costi {{ annoCorrente }}</span><b v-conta="f.euro(costiAnno)">{{ f.euro(costiAnno) }}</b>
                      <span v-if="costiAnnoPrima" class="secondario costi-confronto" :class="testoConfrontoCosti.verso" :title="f.euro(costiAnnoPrima) + ' nello stesso periodo del ' + (annoCorrente - 1)">{{ testoConfrontoCosti.testo }}</span>
                      <span v-if="previsioneCosti" class="secondario">Previsione a fine anno {{ f.euro(previsioneCosti.totale) }}</span>
                    </span>
                    <Icona nome="avanti" :dimensione="16" class="secondario"/>
                  </span>
                  <!-- Dove vanno i soldi: per tipo di spesa e per impianto -->
                  <span v-if="costiAnno" class="costi-tipi">
                    <span class="costi-barra"><i v-for="t in costiPerTipo" :key="t.tipo" :style="{ width: t.percento + '%', background: t.colore }"></i></span>
                    <span class="costi-legenda">
                      <span v-for="t in costiPerTipo" :key="t.tipo"><i :style="{ background: t.colore }"></i>{{ t.nome }} <b>{{ f.euro(t.importo) }}</b></span>
                    </span>
                  </span>
                  <!-- I primi tre impianti per spesa e, se c'è, un consiglio per risparmiare -->
                  <span v-if="costiImpianti.length" class="costi-impianti">
                    <span v-for="c in costiImpianti.slice(0, 3)" :key="c.id" class="costi-impianto">
                      <IconaQuadrata :nome="c.icona" :colore="c.colore" :dimensione="24"/>
                      <span class="costi-impianto-nome">{{ c.nome }}</span>
                      <span class="costi-impianto-barra"><i :style="{ width: c.percento + '%', background: c.colore }"></i></span>
                      <b>{{ f.euro(c.importo) }}</b>
                    </span>
                  </span>
                  <span v-for="c in consigliCosti" :key="c.id" class="consiglio-costi"><Icona :nome="c.icona" :dimensione="16"/>{{ c.testo }}</span>
                </button>
              </div>

              <!-- Calendario degli interventi -->
              <div class="cruscotto-calendario">
                <SchedaMeteo @apri="meteoAperto = true"/>
                <!-- Da fare: solo ciò che è urgente (ritardi, operazioni in corso, scorte basse, gelo). Le scadenze future sono in "In programma". -->
                <section v-if="urgenti.length" class="gruppo da-fare">
                  <div class="calendario-testa"><h3 class="gruppo-titolo" style="margin:0">Da fare</h3></div>
                  <TransitionGroup tag="div" name="dissolvenza" class="gruppo-celle">
                    <RigaProgramma v-for="a in urgenti" :key="a.id" :voce="a" avviso :class="'gravita-' + a.gravita"
                                   @apri="p => p?.nome === 'meteo' ? (meteoAperto = true) : apriDaElenco(p)"/>
                  </TransitionGroup>
                </section>
                <InProgramma :voci="scadenze" @apri="apriPagina"/>
              </div>
              <MeteoFoglio v-if="meteoAperto" @chiudi="meteoAperto = false"/>
            </div>
          </template>
        </template>

        <Foglio v-if="nuova || modifica" :titolo="nuova ? 'Nuovo impianto' : 'Modifica impianto'"
                :conferma-disabilitata="!(nuova || modifica).nome.trim()" @annulla="nuova = modifica = null" @conferma="salvaImpianto">
          <Gruppo><CampoTesto v-model="(nuova || modifica).nome" segnaposto="Nome impianto (es. Irrigazione)"/></Gruppo>
          <Gruppo titolo="Icona">
            <div class="riga" style="flex-wrap:wrap;gap:10px">
              <button v-for="i in icone" :key="i" type="button" @click="(nuova || modifica).icona = i"
                      :style="{ outline: (nuova || modifica).icona === i ? '3px solid var(--accento)' : 'none', borderRadius: '9px', outlineOffset: '2px' }">
                <IconaQuadrata :nome="i" :dimensione="40"/>
              </button>
            </div>
          </Gruppo>
          <Gruppo v-if="modifica"><Riga distruttiva titolo="Elimina impianto" @click="eliminaImpianto"/></Gruppo>
        </Foglio>
      </Pagina>`,
    // Previsioni all'apertura e poi ogni ora (finché la home resta aperta).
    mounted() { aggiornaMeteo(); this.timerMeteo = setInterval(aggiornaMeteo, 60 * 60 * 1000); },
    unmounted() { clearInterval(this.timerMeteo); },
    data() { return { meteoAperto: false, guidaRicerca: null, menu: false, ricerca: '', cercando: false, recenti: JSON.parse(localStorage.getItem('ricercheRecenti') || '[]'), nuova: null, modifica: null, modificaImpianti: false, icone: ICONE_SEZIONE }; },
    setup() {
        const elencoAvvisi = computed(() => avvisi());
        /// Gelo previsto nei prossimi tre giorni: avviso con i controlli ancora da fare.
        const avvisoGelo = computed(() => {
            const gelo = giorniGelo();
            if (!gelo.length) return null;
            const piuFreddo = gelo.reduce((a, g) => (g.min < a.min ? g : a));
            const mancano = controlliGelo().filter(v => !spunteGelo(gelo[0].data).includes(v));
            return { id: 'gelo', sistema: 'Meteo di Dolonne', gravita: mancano.length ? 'inScadenza' : 'info', icona: 'termometro', data: f.giorno(gelo[0].data),
                     titolo: `Gelo previsto: ${gradiGelo(piuFreddo.min)}`, pagina: { nome: 'meteo' },
                     dettaglio: mancano.length ? mancano.join(' · ') : 'Controlli fatti' };
        });
        const urgenti = computed(() => [
            ...(avvisoGelo.value?.gravita === 'inScadenza' ? [avvisoGelo.value] : []),
            ...elencoAvvisi.value.filter(a => a.gravita === 'scaduto' || a.gravita === 'inCorso' || !a.data)
        ]);
        const elencoProssime = computed(() => prossime());
        const conteggi = computed(() => ({
            scaduti: elencoAvvisi.value.filter(a => a.gravita === 'scaduto').length,
            inScadenza: elencoAvvisi.value.filter(a => a.gravita === 'inScadenza' || a.gravita === 'inCorso').length
        }));
        const sezioni = computed(() => db.sezioni.slice().sort((a, b) => a.ordine - b.ordine));
        // Nel calendario anche i giorni di gelo previsti.
        // Il gelo dei prossimi giorni è già in "Da fare": nel calendario restano gli altri periodi.
        const scadenze = computed(() => [...calendarioScadenze(), ...periodiGelo(7).filter(p => !(avvisoGelo.value?.gravita === 'inScadenza' && p.dal === giorniGelo()[0]?.data)).map(p => ({
            id: 'gelo-' + p.dal, gravita: 'info', icona: 'termometro', titolo: `Gelo: minima ${gradiGelo(p.min)}`,
            dettaglio: p.al === p.dal ? 'Meteo di Dolonne' : `Fino a ${new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric' }).format(f.giorno(p.al))}`,
            data: f.giorno(p.dal), sezione_id: null, pagina: null
        }))].sort((a, b) => a.data - b.data));
        // Prossima scadenza futura non ancora in allarme (per il riquadro dello stato).
        const oggi = f.giorno(new Date()), fra30 = f.aggiungiGiorni(oggi, 30);
        const annoCorrente = new Date().getFullYear();
        const costiAnno = computed(() => totale(vociCosto(annoCorrente)));
        // Confronto sullo stesso periodo dell'anno prima (dal 1° gennaio allo stesso giorno), non sull'anno intero.
        // Confronto con lo stesso periodo dell'anno prima (come nella pagina Costi).
        const confrontoAnno = computed(() => confrontoCosti(annoCorrente));
        const costiAnnoPrima = computed(() => confrontoAnno.value?.prima ?? 0);
        const testoConfrontoCosti = computed(() => {
            const c = confrontoAnno.value;
            if (!c) return { testo: '', verso: '' };
            const p = Math.round(c.percento);
            return { testo: `${p === 0 ? 'Come' : `${p > 0 ? '▲ +' : '▼ −'}${Math.abs(p)}%`} rispetto allo stesso periodo del ${annoCorrente - 1}`, verso: p > 0 ? 'peggio' : p < 0 ? 'meglio' : '' };
        });
        const vociAnno = computed(() => vociCosto(annoCorrente));
        /// Spesa dell'anno divisa in fissi, variabili ed energia, in percentuale del totale.
        const costiPerTipo = computed(() => {
            const tot = totale(vociAnno.value) || 1;
            return GRUPPI_COSTO.map(g => {
                const importo = totale(vociAnno.value.filter(v => gruppoCosto(v) === g.id));
                return { tipo: g.id, nome: g.nome, colore: g.colore, importo, percento: importo / tot * 100 };
            }).filter(t => t.importo > 0);
        });
        const previsioneCosti = computed(() => previsioneAnno());
        /// Consigli per risparmiare (al massimo due): rinnovi vicini e contratti che crescono troppo.
        const consigliCosti = computed(() => {
            const elenco = [];
            const r = rinnoviInArrivo(60)[0];
            if (r) elenco.push({ id: 'r', icona: 'calendario', testo: `${r.contratto.titolo}: ${r.contratto.rinnovo_automatico ? 'si rinnova' : 'scade'} ${quandoRelativo(r.data)} — chiedi altri preventivi` });
            const c = andamentoContratti(5).find(x => x.oltre);
            if (c) elenco.push({ id: 'c', icona: 'andamento', testo: `${c.contratto.titolo}: +${Math.round(c.annuo)}% l'anno dal ${c.daAnno}` });
            return elenco.slice(0, 2);
        });
        /// I quattro impianti che sono costati di più quest'anno.
        const costiImpianti = computed(() => {
            const perImpianto = {};
            for (const v of vociAnno.value) perImpianto[v.sezione_id ?? ''] = (perImpianto[v.sezione_id ?? ''] ?? 0) + v.importo;
            const righe = Object.entries(perImpianto).map(([id, importo]) => {
                const sez = sezioneDi(id);
                return { id: id || 'nessuno', nome: sez?.nome ?? 'Senza impianto', icona: sez?.icona ?? 'lista', colore: sez ? coloreImpianto(id) : '#8E8E93', importo };
            }).sort((a, b) => b.importo - a.importo).slice(0, 4);
            const massimo = righe[0]?.importo || 1;
            return righe.map(r => ({ ...r, percento: r.importo / massimo * 100 }));
        });
        /// Sotto il titolo: la data di oggi e lo stato della casa in una frase, come nell'app Casa.
        const sottotitolo = computed(() => {
            const data = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
            const { scaduti, inScadenza } = conteggi.value;
            const parti = [];
            if (scaduti) parti.push(scaduti === 1 ? '1 cosa da fare' : `${scaduti} cose da fare`);
            if (inScadenza) parti.push(`${inScadenza} in scadenza`);
            if (!parti.length) {
                parti.push('Tutto in regola');
                const prossima = scadenze.value.find(v => v.data >= f.giorno(new Date()));
                if (prossima) parti.push(`prossima scadenza ${quandoRelativo(prossima.data)}`);
            }
            return [data.charAt(0).toUpperCase() + data.slice(1), ...parti].join(' · ');
        });
        return { elencoAvvisi, elencoProssime, conteggi, sezioni, scadenze, annoCorrente, costiAnno, costiAnnoPrima, testoConfrontoCosti, previsioneCosti, consigliCosti, costiPerTipo, costiImpianti, sottotitolo, f, oggi, fra30, urgenti };
    },
    computed: {
        risultati() {
            const q = this.ricerca.trim().toLowerCase();
            const trova = (...testi) => testi.some(t => (t ?? '').toLowerCase().includes(q));
            const r = {
                impianti: this.sezioni.filter(s => trova(s.nome)),
                operazioni: db.operazioni.filter(o => trova(o.titolo, o.descrizione, ...(o.passaggi ?? []))).sort(ordinaTitoli),
                documenti: db.documenti.filter(d => trova(d.titolo, d.nome_file, d.note, d.versione)).sort(ordinaTitoli),
                prodotti: db.prodotti.filter(p => trova(p.nome, p.codice, p.fornitore)).sort((a, b) => a.nome.localeCompare(b.nome))
            };
            r.totale = Object.values(r).reduce((n, v) => n + v.length, 0);
            return r;
        },
        /// Elenchi senza il risultato migliore (già mostrato in grande sopra).
        altriImpianti() { return this.risultati.impianti.filter(x => x !== this.migliore?.voce); },
        altreOperazioni() { return this.risultati.operazioni.filter(x => x !== this.migliore?.voce); },
        /// Risultato migliore: un impianto o un'operazione il cui nome comincia con la parola cercata.
        migliore() {
            const q = this.ricerca.trim().toLowerCase(), inizia = t => (t ?? '').toLowerCase().startsWith(q);
            const s = this.risultati.impianti.find(x => inizia(x.nome));
            if (s) return { tipo: 'impianto', voce: s, titolo: s.nome, icona: s.icona, colore: coloreImpianto(s.id), dettaglio: 'Impianto' };
            const o = this.risultati.operazioni.find(x => inizia(x.titolo));
            if (o) return { tipo: 'operazione', voce: o, titolo: o.titolo, icona: iconaOperazione(o), colore: coloreImpianto(o.sezione_id), dettaglio: `Operazione · ${this.nomeImpianto(o.sezione_id)}` };
            return null;
        }
    },
    methods: {
        puoModificare, apriDaElenco, iconaOperazione, coloreImpianto, cambiaScheda,
        tipo: o => TIPI_OPERAZIONE[o.tipo] ?? TIPI_OPERAZIONE.generica,
        nomeImpianto: id => sezioneDi(id)?.nome ?? '',
        selezionata(p) { return nav.largo && stessaPagina(pila()[0], p); },
        async apriRicerca() {
            this.cercando = true;
            await this.$nextTick();
            this.$refs.ricerca?.focus();
        },
        chiudiRicerca() { this.ricerca = ''; this.cercando = false; },
        /// Parte trovata in grassetto (il testo viene prima reso sicuro per l'HTML).
        evidenzia(testo) {
            const sicuro = String(testo ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
            const q = this.ricerca.trim();
            if (!q) return sicuro;
            const i = sicuro.toLowerCase().indexOf(q.toLowerCase().replace(/[&<>"]/g, ''));
            return i < 0 ? sicuro : `${sicuro.slice(0, i)}<b>${sicuro.slice(i, i + q.length)}</b>${sicuro.slice(i + q.length)}`;
        },
        /// Ricorda la ricerca tra le recenti (al massimo sei, la più nuova in cima).
        ricorda() {
            const q = this.ricerca.trim();
            if (!q) return;
            this.recenti = [q, ...this.recenti.filter(r => r.toLowerCase() !== q.toLowerCase())].slice(0, 6);
            localStorage.setItem('ricercheRecenti', JSON.stringify(this.recenti));
        },
        cancellaRecenti() { this.recenti = []; localStorage.removeItem('ricercheRecenti'); },
        apriRisultato({ tipo, voce }) {
            this.ricorda();
            if (tipo === 'impianto') apriDaElenco({ nome: 'impianto', id: voce.id });
            else if (tipo === 'operazione') this.apriOperazione(voce);
            else apriDaElenco({ nome: tipo, id: voce.id });
        },
        /// Apre una sequenza di pagine (es. impianto → operazione) dalla scheda di stato.
        /// Pagina di un'operazione aperta dentro il suo impianto (così "indietro" porta all'impianto).
        apriPagina(p) {
            const o = p.nome === 'operazione' ? db.operazioni.find(o => o.id === p.id) : null;
            if (o) { apriDaElenco({ nome: 'impianto', id: o.sezione_id }); apri(p); } else apriDaElenco(p);
        },
        apriPagine(pagine) {
            const primo = pagine?.[0];
            if (!primo) return;
            // Capsule speciali: previsioni del meteo, una scheda in basso, oppure la lista "Da fare" della home.
            if (primo.nome === 'meteo') { this.meteoAperto = true; return; }
            if (primo.scheda) { cambiaScheda(primo.scheda); return; }
            if (primo.scorri) { (this.$el?.querySelector?.('.' + primo.scorri) ?? document.querySelector('.' + primo.scorri))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
            apriDaElenco(primo); for (const p of pagine.slice(1)) apri(p);
        },
        apriOperazione(o) { apriDaElenco({ nome: 'impianto', id: o.sezione_id }); apri({ nome: 'operazione', id: o.id }); },
        async sposta(i, d) {
            const elenco = [...this.sezioni];
            const [s] = elenco.splice(i, 1);
            elenco.splice(i + d, 0, s);
            await Promise.all(elenco.map((voce, ordine) => voce.ordine !== ordine ? salva('sezioni', { ...voce, ordine }) : null));
        },
        async salvaImpianto() {
            if (this.nuova) {
                // Ogni impianto nasce con l'operazione standard "Manutenzioni" (registro interventi e contratti).
                const s = await salva('sezioni', { ...this.nuova, nome: this.nuova.nome.trim(), ordine: this.sezioni.length });
                const o = await salva('operazioni', { sezione_id: s.id, titolo: 'Manutenzioni', tipo: 'storico', ordine: 0, passaggi: [], descrizione: '' });
            }
            else await salva('sezioni', { ...this.modifica, nome: this.modifica.nome.trim() });
            this.nuova = this.modifica = null;
        },
        async eliminaImpianto() {
            if (!confirm(`Eliminare "${this.modifica.nome}" con tutte le sue operazioni, guide e contratti?`)) return;
            await elimina('sezioni', this.modifica.id);
            this.modifica = null;
        }
    }
};

// ---------------------------------------------------------------------
// Pagina di un impianto
// ---------------------------------------------------------------------
const limita = v => Math.max(0, Math.min(100, v));
/// Lettura automatica più vecchia di tanti minuti (dispositivo allo chalet fermo o senza rete).
const vecchio = (momento, minuti) => !momento || Date.now() - new Date(momento) > minuti * 60000;
/// Fotovoltaico fermo: di giorno (7–20) dopo 30 minuti senza letture, di notte solo dopo 12 ore.
const fvFermo = st => { const h = new Date().getHours(); return vecchio(st.aggiornato, h >= 7 && h < 20 ? 30 : 720); };

/// L'impianto Giardino, che contiene le luci esterne.
const eGiardino = s => s.icona === 'germoglio' || /giardino/i.test(s.nome ?? '');
const giardino = () => db.sezioni.find(eGiardino) ?? null;

/// "oggi", "ieri", "5 giorni fa"
function quantoFa(data) {
    const giorni = f.giorniTrascorsi(data);
    return giorni <= 0 ? 'oggi' : giorni === 1 ? 'ieri' : `${giorni} giorni fa`;
}

/// Riquadro principale dell'impianto: il dato più importante in grande, come i widget di Salute.
/// Fotovoltaico: produzione; Caldaia: pellet nel silo e stato del pannello; Impianto elettrico: ultima bolletta.
/// La Piscina ha una panoramica a parte (PanoramicaPiscina).
/// Gli altri impianti non lo hanno (la prossima scadenza è nel riepilogo più in basso).
export function datoPrincipale(sezione) {
    const operazioni = operazioniDi(sezione), op = tipo => operazioni.find(o => o.tipo === tipo);
    const colore = COLORE_SEZIONE[sezione.icona] ?? 'var(--accento)';

    // Pompa di calore: stato e COP (dati da collegare: finché mancano il riquadro lo dice e apre la pagina pronta).
    if (sezione.icona === 'pdc') {
        const d = datiPdc();
        return {
            etichetta: 'Pompa di calore', icona: 'pdc', colore, copre: [], soloTesto: !d || d.cop === null,
            valore: d ? (d.cop !== null ? f.numero(Math.round(d.cop * 10) / 10) : d.stato) : 'Non collegata', unita: d?.cop != null ? 'COP oggi' : '',
            quando: d ? quandoLettura(d.momento) : '', stato: d && vecchio(d.momento, 120) ? 'vecchio' : '',
            dettagli: d ? [{ etichetta: 'Stato', valore: d.stato }, d.mandata !== null ? { etichetta: 'Mandata', valore: f.numero(Math.round(d.mandata)) + ' °C' } : null,
                           d.acs !== null ? { etichetta: 'Acqua calda', valore: f.numero(Math.round(d.acs)) + ' °C' } : null].filter(Boolean) : [],
            pagina: { nome: 'pdc', id: sezione.id }
        };
    }
    // Sauna (impianto con "sauna" nel nome): accesa o spenta, temperatura e da quanto.
    if (/sauna/i.test(sezione.nome)) {
        const d = datiSauna();
        return {
            etichetta: 'Sauna', icona: 'termometro', colore, copre: [], soloTesto: !d || d.temp === null,
            valore: d ? (d.temp !== null ? f.numero(Math.round(d.temp)) : d.accesa ? 'Accesa' : 'Spenta') : 'Non collegata', unita: d?.temp != null ? '°C' : '',
            quando: d ? (d.accesa ? 'accesa · ' : 'spenta · ') + quandoLettura(d.momento) : '',
            stato: d?.ore >= ORE_AVVISO_SAUNA ? 'attenzione' : d && vecchio(d.momento, 120) ? 'vecchio' : '',
            dettagli: [], pagina: { nome: 'sauna', id: sezione.id }
        };
    }

    // Giardino: luci esterne CAME lette dalla ESP32 (quante accese, quali e da quanto).
    if (eGiardino(sezione) && db.luci?.length) {
        const sl = statoLuci();
        const da = l => f.durata(Date.now() - new Date(l.dal));
        return {
            etichetta: 'Luci esterne', icona: 'lampadina', colore: sl.accese.length ? GIALLO_LUCE : colore, copre: [],
            valore: sl.accese.length ? String(sl.accese.length) : 'Tutte spente', soloTesto: !sl.accese.length,
            unita: sl.accese.length ? (sl.accese.length === 1 ? 'accesa' : 'accese') + ' su ' + sl.luci.length : '',
            quando: sl.ferma ? 'lettura ferma' : sl.letto ? 'letta alle ' + f.ora(sl.letto) : '', stato: sl.ferma ? 'attenzione' : '',
            dettagli: sl.accese.length ? sl.accese.slice(0, 3).map(l => ({ etichetta: l.nome, valore: l.dal ? 'da ' + da(l) : 'accesa' }))
                : [{ etichetta: 'Luci', valore: String(sl.luci.length) }],
            pagina: { nome: 'luci', id: sezione.id }
        };
    }

    // Impianto idraulico: acqua dai contatori (consumo dell'ultimo periodo, prossima lettura, ultima bolletta).
    const opAcqua = op('acqua');
    if (opAcqua) {
        const cont = contatoriDi(opAcqua).map(c => ({ c, l: lettureContatore(c)[0] ?? null }));
        const conConsumo = cont.filter(x => x.l?.consumo != null);
        const totale = conConsumo.reduce((t, x) => t + Math.max(0, x.l.consumo), 0);
        const prossima = cont.map(x => prossimaLettura(x.c)).filter(Boolean).sort((a, b) => a - b)[0] ?? null;
        const bolletta = bolletteAcqua().find(b => b.operazione_id === opAcqua.id);
        const statoProssima = prossima ? statoScadenza(prossima, 14) : 'ok';
        return {
            etichetta: 'Acqua', icona: 'goccia', colore, copre: [], soloTesto: !conConsumo.length,
            valore: conConsumo.length ? f.numero(Math.round(totale * 10) / 10) : cont.some(x => x.l) ? 'Prima lettura fatta' : 'Nessuna lettura',
            unita: conConsumo.length ? "m³ dall'ultima lettura" : '',
            quando: prossima ? (statoProssima === 'scaduta' ? 'lettura da fare' : 'prossima lettura ' + f.dataBreve(f.isoGiorno(prossima))) : '',
            stato: statoProssima !== 'ok' ? 'attenzione' : '',
            dettagli: [
                ...cont.filter(x => x.l).map(x => ({ etichetta: nomeBreveContatore(x.c), valore: x.l.consumo != null ? '+' + f.numero(Math.round(x.l.consumo * 10) / 10) + ' m³' : f.numero(x.l.valore) + ' m³' })),
                bolletta?.importo != null ? { etichetta: 'Ultima bolletta', valore: f.euro(bolletta.importo) } : null
            ].filter(Boolean),
            pagina: { nome: 'operazione', id: opAcqua.id }
        };
    }

    if (sezione.icona === 'sole') {
        const stato = db.fotovoltaico_stato?.[0]?.aggiornato ? db.fotovoltaico_stato[0] : null;
        const kwh = v => f.numero(Math.round((Number(v) || 0) * 10) / 10) + ' kWh';
        // Curva di oggi (un valore ogni 5 minuti), fino all'ultima lettura.
        const oggi = (db.fotovoltaico_giorni ?? []).find(g => String(g.giorno) === f.oggiISO());
        const curva = (oggi?.curva ?? []).map((v, i) => ({ x: i, y: v === null || v === undefined ? null : Number(v) }));
        const fine = curva.findLastIndex(p => p.y !== null);
        return {
            etichetta: 'Produzione', icona: 'sole', colore, copre: [], soloTesto: !stato,
            valore: stato ? f.numero(Math.round((Number(stato.potenza_kw) || 0) * 100) / 100) : 'Non collegato', unita: stato ? 'kW' : '',
            // Dato vecchio (Kiosk fermo da più di 30 minuti di giorno): si vede subito, in grigio, come "Nessuna risposta" in Casa.
            quando: stato ? (fvFermo(stato) ? 'fermo · ' : '') + quandoLettura(stato.aggiornato) : '',
            stato: stato && fvFermo(stato) ? 'vecchio' : '',
            dettagli: stato ? [{ etichetta: 'Oggi', valore: kwh(stato.oggi_kwh) }, { etichetta: "Quest'anno", valore: f.numero(Math.round(Number(stato.anno_kwh) || 0)) + ' kWh' }] : [],
            punti: curva.slice(0, fine + 1).map(p => ({ ...p, y: p.y ?? 0 })),
            pagina: { nome: 'produzione', id: sezione.id }
        };
    }

    const opPellet = op('pellet'), pellet = opPellet && prodottiOperazione(opPellet).find(p => p.categoria === 'pellet');
    if (pellet) {
        const a = analisiScorta(pellet), silo = pelletNelSilo(pellet), kg = silo.kg, pieno = limita(kg / SILO_KG * 100);
        const letture = lettureDeposito(pellet);
        // Pannello della caldaia (se un dispositivo allo chalet l'ha letto): stato, puffer ed esterno.
        const eta = sezione.icona === 'fiamma' ? statoCaldaia() : null;
        const gradi = (k, d = 0) => eta?.valori?.[k] != null ? new Intl.NumberFormat('it-IT', { maximumFractionDigits: d }).format(eta.valori[k]) + (eta.unita?.[k] === '%' ? '%' : ' °C') : null;
        return {
            etichetta: 'Caldaia', icona: 'fiamma', colore, copre: ['pellet'],
            valore: f.numero(Math.round(kg)), unita: 'kg di pellet', stato: silo.sotto ? 'attenzione' : eta && vecchio(eta.momento, 120) ? 'vecchio' : '',
            quando: eta ? `${eta.testi?.caldaia_stato ?? ''} · ${quandoLettura(eta.momento)}` : (letture[0] ? 'silo letto ' + quantoFa(letture[0].momento) : ''),
            barra: { tipo: 'riempimento', valore: pieno },
            dettagli: [
                { etichetta: 'Silo', valore: `${Math.round(pieno)}%` },
                gradi('caldaia_temp') ? { etichetta: 'Caldaia', valore: gradi('caldaia_temp') } : null,
                gradi('puffer_carica') ? { etichetta: 'Puffer', valore: gradi('puffer_carica') } : null,
                gradi('esterna', 1) ? { etichetta: 'Esterno', valore: gradi('esterna', 1) } : null,
                !eta && a.autonomia !== null && a.autonomia < 365 ? { etichetta: 'Autonomia', valore: `circa ${a.autonomia} giorni` } : null
            ].filter(Boolean),
            pagina: { nome: 'caldaia', id: sezione.id }
        };
    }

    const opBollette = op('bollette');
    const bollette = opBollette ? bolletteOrdinate().filter(b => b.tipo !== 'altro' && Number(b.importo) > 0) : [];
    if (bollette.length) {
        const u = bollette[0], kwh = Number(u.kwh) || 0;
        return {
            etichetta: 'Ultima bolletta', icona: iconaOperazione(opBollette), colore, copre: [],
            valore: f.euro(u.importo), unita: '', quando: nomeBimestre(u.anno, u.bimestre),
            dettagli: [
                kwh ? { etichetta: 'Consumo', valore: f.quantita(kwh, 'kWh') } : null,
                kwh ? { etichetta: 'Costo medio', valore: f.numero(Math.round(Number(u.importo) / kwh * 1000) / 1000) + ' €/kWh' } : null
            ].filter(Boolean),
            punti: bollette.slice(0, 12).reverse().map((b, i) => ({ x: i, y: Number(b.importo) })),
            pagina: { nome: 'operazione', id: opBollette.id }
        };
    }
    return null;
}

const RiquadroPrincipale = {
    components: { MiniLinea },
    props: { dato: Object },
    template: `
      <button type="button" class="riquadro-principale" :class="dato.stato ? 'stato-' + dato.stato : ''" :style="{ '--colore-riquadro': dato.colore }"
              @click="apri(dato.pagina)">
        <span class="rp-testa">
          <span class="rp-icona"><Icona :nome="dato.icona" :dimensione="16"/></span>
          <span class="rp-etichetta">{{ dato.etichetta }}</span>
          <span v-if="dato.quando" class="rp-quando">{{ dato.quando }}</span>
          <Icona nome="avanti" :dimensione="16" class="rp-freccia"/>
        </span>
        <span class="rp-corpo">
          <span class="rp-valore" :class="{ 'rp-solo-testo': dato.soloTesto }"><b v-conta="dato.valore">{{ dato.valore }}</b><small v-if="dato.unita">{{ dato.unita }}</small></span>
          <span v-if="dato.punti && dato.punti.length > 1" class="rp-andamento"><MiniLinea :punti="dato.punti" :colore="dato.colore"/></span>
        </span>
        <span v-if="dato.barra" class="rp-barra" :class="'rp-' + dato.barra.tipo">
          <i v-if="dato.barra.fascia" class="rp-fascia" :style="{ left: dato.barra.fascia[0] + '%', width: (dato.barra.fascia[1] - dato.barra.fascia[0]) + '%' }"></i>
          <i v-if="dato.barra.tipo === 'riempimento'" class="rp-pieno" :style="{ width: dato.barra.valore + '%' }"></i>
          <i v-else class="rp-segno" :style="{ left: dato.barra.valore + '%' }"></i>
        </span>
        <span v-if="dato.dettagli.length" class="rp-dettagli">
          <span v-for="x in dato.dettagli" :key="x.etichetta"><small>{{ x.etichetta }}</small><b>{{ x.valore }}</b></span>
        </span>
      </button>`,
    methods: { apri }
};

/// Copertine delle guide: prima pagina del PDF, disegnata una volta e conservata nel browser.
/// Si disegnano una alla volta (i manuali possono essere grandi) e solo quando la copertina entra nello schermo.
const copertine = new Map();
let codaCopertine = Promise.resolve();
const eImmagine = nome => /\.(jpe?g|png|gif|webp|heic)$/i.test(nome || '');

function copertinaDi(documento) {
    const chiave = 'copertina:' + documento.percorso;
    if (copertine.has(chiave)) return copertine.get(chiave);
    let lavoro;
    if (eImmagine(documento.nome_file) || eImmagine(documento.percorso)) lavoro = urlFile(documento.percorso);
    else {
        const salvata = localStorage.getItem(chiave);
        lavoro = salvata ? Promise.resolve(salvata) : (codaCopertine = codaCopertine.then(() => disegnaCopertina(documento.percorso, chiave)).catch(() => ''));
    }
    copertine.set(chiave, lavoro);
    return lavoro;
}

async function disegnaCopertina(percorso, chiave) {
    const [lib, url] = await Promise.all([caricaPdfjs(), urlFile(percorso)]);
    // Senza scaricare tutto il file: basta la prima pagina (se il server lo permette).
    const doc = await lib.getDocument({ url, isOffscreenCanvasSupported: false, disableAutoFetch: true, disableStream: true }).promise;
    try {
        const pagina = await doc.getPage(1);
        const viewport = pagina.getViewport({ scale: 1 });
        const v = pagina.getViewport({ scale: 300 / viewport.width });
        const tela = document.createElement('canvas');
        tela.width = Math.round(v.width); tela.height = Math.round(v.height);
        const ctx = tela.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, tela.width, tela.height);
        await pagina.render({ canvasContext: ctx, viewport: v }).promise;
        const immagine = tela.toDataURL('image/jpeg', 0.72);
        tela.width = 0; tela.height = 0;
        try { localStorage.setItem(chiave, immagine); } catch { /* spazio pieno: resta solo in memoria */ }
        return immagine;
    } finally { doc.destroy(); }
}

const CopertinaGuida = {
    props: { documento: Object },
    emits: ['modifica'],
    template: `
      <div class="copertina-guida" ref="radice">
        <button type="button" class="copertina-apri" @click="apri">
          <span class="copertina-immagine" :class="{ pronta: !!immagine }">
            <img v-if="immagine" :src="immagine" alt="" @error="immagine = ''">
            <Icona v-else nome="documento" :dimensione="30"/>
            <span class="copertina-categoria">{{ categoria }}</span>
          </span>
          <span class="copertina-titolo">{{ documento.titolo }}</span>
          <span v-if="dettaglio" class="copertina-dettaglio">{{ dettaglio }}</span>
        </button>
        <button v-if="puoModificare()" type="button" class="copertina-modifica" aria-label="Modifica la guida" @click="$emit('modifica', documento)">
          <Icona nome="matita" :dimensione="15"/>
        </button>
      </div>`,
    data() { return { immagine: '' }; },
    computed: {
        categoria() { return nomeCategoriaGuida(categoriaGuida(this.documento)); },
        dettaglio() { return this.documento.versione || ''; }
    },
    mounted() {
        this.osservatore = new IntersectionObserver(voci => {
            if (!voci.some(v => v.isIntersecting)) return;
            this.osservatore.disconnect();
            copertinaDi(this.documento).then(img => { if (!this.chiuso) this.immagine = img || ''; });
        }, { rootMargin: '200px' });
        this.osservatore.observe(this.$refs.radice);
    },
    unmounted() { this.chiuso = true; this.osservatore?.disconnect(); },
    methods: { puoModificare, apri() { apriAllegato(this.documento.percorso, this.documento.nome_file || this.documento.titolo); } }
};

/// Ordine dei riquadri delle operazioni: prima quelle scadute, poi quelle in scadenza, poi le altre.

export const ImpiantoPagina = {
    components: { RiquadroPrincipale, CopertinaGuida, PanoramicaPiscina, GuastiImpianto, GuastoFoglio, ApparecchiImpianto },
    props: { id: String },
    template: `
      <Pagina v-if="sezione" :titolo="sezione.nome" titolo-sottile>
        <template #azioni>
          <button class="pulsante-barra" @click="apri({ nome: 'codiciQR', id: sezione.id })" aria-label="Codice QR"><Icona nome="qr" :dimensione="20"/></button>
          <!-- Creare operazioni o categorie serve di rado: sta nel menu … -->
          <span v-if="puoModificare()" class="menu-contenitore">
            <button class="pulsante-barra" @click="menu = !menu" aria-label="Altro"><Icona nome="altro" :dimensione="20"/></button>
            <template v-if="menu">
              <div class="menu-sfondo" @click="menu = false"></div>
              <div class="menu-tendina" role="menu">
                <button role="menuitem" @click="menu = false; nuova = { titolo: '', icona: '' }"><Icona nome="piu" :dimensione="18"/>{{ generale ? 'Nuova categoria' : 'Nuova operazione' }}</button>
              </div>
            </template>
          </span>
        </template>

        <!-- Intestazione nel colore dell'impianto: icona, nome, stato e numeri chiave -->
        <div class="eroe-impianto" :class="'stato-' + r.stato" :style="{ '--colore-impianto': colore }">
          <IconaQuadrata :nome="sezione.icona" :dimensione="60"/>
          <h2>{{ sezione.nome }}</h2>
          <span class="ti-stato"><i></i>{{ r.etichetta }}</span>
          <div v-if="numeri.length" class="eroe-numeri">
            <div v-for="n in numeri" :key="n.tipo + n.etichetta" class="eroe-numero">
              <b v-conta="n.valore">{{ n.valore }}</b>
              <small>{{ n.etichetta }}</small>
            </div>
          </div>
        </div>

        <!-- Avvisi come banner colorati -->
        <div v-if="elencoAvvisi.length" class="banner-avvisi">
          <button v-for="a in avvisiVisibili" :key="a.id" type="button" class="banner-avviso" :class="'gravita-' + a.gravita" @click="toccaAvviso(a)">
            <span class="banner-icona"><Icona :nome="a.icona" :dimensione="18"/></span>
            <span class="banner-testi">
              <b>{{ maiuscola(a.titolo) }}</b>
              <small v-if="a.dettaglio">{{ a.dettaglio }}</small>
            </span>
            <Cronometro v-if="a.gravita === 'inCorso'" :da="a.data" class="banner-quando"/>
            <span v-else-if="a.data" class="banner-quando">{{ quandoAvviso(a) }}</span>
            <Icona nome="avanti" :dimensione="16" class="banner-freccia"/>
          </button>
          <button v-if="elencoAvvisi.length > 2" type="button" class="banner-altri" @click="tuttiAvvisi = !tuttiAvvisi">
            {{ tuttiAvvisi ? 'Mostra meno' : (elencoAvvisi.length === 3 ? 'Mostra un altro avviso' : 'Mostra altri ' + (elencoAvvisi.length - 2) + ' avvisi') }}
          </button>
        </div>

        <!-- Il dato più importante dell'impianto -->
        <RiquadroPrincipale v-if="principale" :dato="principale"/>
        <!-- Piscina: valori principali e grafici -->
        <PanoramicaPiscina v-if="sezione.icona === 'piscina'" :sezione="sezione"/>

        <!-- Operazioni come riquadri, stile app Casa, nell'ordine scelto -->
        <template v-if="operazioni.length">
          <div class="titolo-sezione"><h2>{{ generale ? 'Categorie' : 'Operazioni' }}</h2></div>
          <div class="griglia-operazioni">
            <button v-for="o in operazioni" :key="o.id" type="button" class="tessera-operazione" :class="'stato-' + statoOperazione(o)"
                    @click="apri({ nome: 'operazione', id: o.id })">
              <span class="tessera-operazione-icona" :style="{ background: coloreOperazione(o) }"><Icona :nome="iconaOperazione(o)" :dimensione="20"/></span>
              <i v-if="statoOperazione(o) === 'scaduta' || statoOperazione(o) === 'inScadenza'" class="tessera-pallino" aria-hidden="true"></i>
              <span class="tessera-operazione-titolo">{{ o.titolo }}</span>
              <span class="tessera-operazione-stato">{{ riepilogoOperazione(o) || '—' }}</span>
            </button>
          </div>
        </template>

        <!-- Riepilogo: costi dell'anno e prossima scadenza -->
        <div class="titolo-sezione"><h2>Riepilogo</h2></div>
        <div class="widget-impianto">
          <button type="button" class="widget" @click="apri({ nome: 'costi', id: sezione.id })">
            <span class="widget-testa"><Icona nome="carrello" :dimensione="15"/>Costi {{ anno }}<Icona nome="avanti" :dimensione="14" class="widget-freccia"/></span>
            <b v-conta="f.euro(costiImpianto)">{{ f.euro(costiImpianto) }}</b>
            <small v-if="confronto" :class="confronto.percento > 0.5 ? 'su' : confronto.percento < -0.5 ? 'giu' : ''">{{ testoConfronto }}</small>
            <small v-else>Niente da confrontare</small>
            <span v-if="anniBarre.some(a => a.totale > 0)" class="widget-barre" aria-hidden="true">
              <span v-for="a in anniBarre" :key="a.anno" class="widget-barra" :class="{ attuale: a.anno === anno }">
                <i :style="{ height: a.altezza + '%' }"></i><em>{{ String(a.anno).slice(2) }}</em>
              </span>
            </span>
          </button>
          <button v-if="r.prossima" type="button" class="widget" @click="apri(r.prossima.pagina)">
            <span class="widget-testa"><Icona nome="calendario" :dimensione="15"/>Prossima<Icona nome="avanti" :dimensione="14" class="widget-freccia"/></span>
            <b>{{ maiuscola(r.prossima.quando) }}</b>
            <small>{{ r.prossima.titolo }}</small>
            <small class="widget-data">{{ f.data(r.prossima.data) }}</small>
          </button>
          <div v-else class="widget widget-vuoto">
            <span class="widget-testa"><Icona nome="calendario" :dimensione="15"/>Prossima</span>
            <b>Nessuna</b>
            <small>Niente in programma</small>
          </div>
        </div>

        <!-- Guasti segnalati dalla famiglia (aperti in evidenza) -->
        <GuastiImpianto v-if="!generale" :sezione="sezione"/>

        <Gruppo v-if="['fulmine', 'sole', 'fiamma', 'pdc'].includes(sezione.icona)" class="gruppo-sezione">
          <Riga icona="andamento" colore="#FFCC00" titolo="Energia della casa" sottotitolo="Luce, pellet e sole insieme" freccia @click="apri({ nome: 'energia' })"/>
        </Gruppo>

        <!-- Contratti -->
        <template v-if="contratti.length">
          <div class="titolo-sezione"><h2>Contratti</h2><span v-if="contratti.length > 1">{{ contratti.length }}</span></div>
          <Gruppo class="gruppo-sezione">
            <RigaContratto v-for="c in contratti" :key="c.id" :contratto="c" @click="apri({ nome: 'contratto', id: c.id })"/>
          </Gruppo>
        </template>

        <!-- Carta d'identità: apparecchi con marca, modello, matricola, targhetta e garanzia -->
        <ApparecchiImpianto v-if="!generale" :sezione="sezione"/>

        <!-- Guide: scaffale con le copertine, come Libri e File -->
        <template v-if="guide.length">
          <div class="titolo-sezione"><h2>Guide</h2><span>{{ contoGuide }}</span></div>
          <div class="scaffale scaffale-guide">
            <CopertinaGuida v-for="d in guide" :key="d.id" :documento="d" @modifica="d => guidaInModifica = d"/>
          </div>
        </template>

        <!-- Contatti: biglietti in fila con chiamata, WhatsApp ed email -->
        <template v-if="contatti.length">
          <div class="titolo-sezione"><h2>Contatti</h2><span v-if="contatti.length > 1">{{ contatti.length }}</span></div>
          <div class="scaffale scaffale-contatti" :style="{ '--colore-impianto': colore }">
            <div v-for="c in contatti" :key="c.id" class="biglietto-contatto">
              <button type="button" class="biglietto-testa" @click="apri({ nome: 'contatto', id: c.id })">
                <span class="avatar">{{ iniziali(c) }}</span>
                <span class="biglietto-testi">
                  <b>{{ nomeContatto(c) }}</b>
                  <small>{{ sottotitoloContatto(c) || ' ' }}</small>
                </span>
              </button>
              <div class="biglietto-azioni">
                <a v-if="telefono(c)" :href="'tel:' + telefono(c)" aria-label="Chiama"><Icona nome="telefono" :dimensione="17"/></a>
                <a v-if="c.cellulare" :href="'https://wa.me/' + whatsapp(c)" target="_blank" rel="noopener" aria-label="WhatsApp"><Icona nome="whatsapp" :dimensione="17"/></a>
                <a v-if="c.email" :href="'mailto:' + c.email" aria-label="Email"><Icona nome="posta" :dimensione="17"/></a>
              </div>
            </div>
          </div>
        </template>

        <GuastoFoglio v-if="guastoAperto" :guasto="guastoAperto" :sezione-id="sezione.id" @chiudi="guastoAperto = null"/>
        <GuidaFoglio v-if="guidaInModifica" :guida="guidaInModifica" @chiudi="guidaInModifica = null"/>
        <!-- Avvisi della caldaia (pannello, letture ferme, pellet): si leggono qui per intero, senza cambiare pagina -->
        <Foglio v-if="avvisoAperto" titolo="Avviso" solo-chiudi @annulla="avvisoAperto = null">
          <div class="avviso-grande" :class="'gravita-' + avvisoAperto.gravita">
            <span class="banner-icona"><Icona :nome="avvisoAperto.icona" :dimensione="28"/></span>
            <h2>{{ maiuscola(avvisoAperto.titolo) }}</h2>
            <p v-if="avvisoAperto.descrizione">{{ avvisoAperto.descrizione }}</p>
            <small v-if="avvisoAperto.dettaglio">{{ avvisoAperto.dettaglio }}</small>
            <small v-if="avvisoAperto.quando">Dal pannello: {{ /^\d{4}-\d{2}-\d{2}/.test(avvisoAperto.quando) ? f.dataOra(avvisoAperto.quando.replace(' ', 'T')) : avvisoAperto.quando }}</small>
          </div>
        </Foglio>
        <Foglio v-if="nuova" :titolo="generale ? 'Nuova categoria' : 'Nuova operazione'" :conferma-disabilitata="!nuova.titolo.trim()"
                @annulla="nuova = null" @conferma="creaOperazione">
          <Gruppo :nota="notaNuova">
            <CampoTesto v-model="nuova.titolo" :segnaposto="generale ? 'Nome (es. Verniciature)' : 'Titolo (es. Controllo filtri)'"/>
          </Gruppo>
          <Gruppo titolo="Simbolo">
            <SceltaIcona v-model="nuova.icona" :colore="coloreImpianto(sezione.id)" :predefinita="generale ? 'pennello' : 'lista'"/>
          </Gruppo>
        </Foglio>
      </Pagina>
      <PaginaMancante v-else/>`,
    data() { return { nuova: null, menu: false, tuttiAvvisi: false, guidaInModifica: null, anno: new Date().getFullYear(), avvisoAperto: null, guastoAperto: null }; },
    computed: {
        sezione() { return sezioneDi(this.id); },
        r() { return riassuntoImpianto(this.sezione); },
        generale() { return eGenerale(this.sezione); },
        colore() { return COLORE_SEZIONE[this.sezione.icona] ?? 'var(--accento)'; },
        principale() { return datoPrincipale(this.sezione); },
        /// Numeri chiave in alto, senza quelli già nel riquadro principale.
        numeri() {
            if (this.sezione.icona === 'piscina') return [];   // i valori sono nella panoramica
            return this.r.dati.filter(d => !(this.principale?.copre ?? []).includes(d.tipo)).slice(0, 3);
        },
        notaNuova() {
            return this.generale
                ? "Una categoria di lavori (es. Verniciature): dentro registri ogni lavoro con descrizione, costo, chi l'ha eseguito, foto e fatture."
                : "Un'operazione con descrizione, prodotti, gestione scorte e avvisi.";
        },
        filtroCosti() { return v => v.sezione_id === this.id; },
        costiImpianto() { return totale(vociCosto(this.anno).filter(this.filtroCosti)); },
        confronto() { return confrontoCosti(this.anno, this.filtroCosti); },
        testoConfronto() {
            const p = Math.round(this.confronto.percento);
            return p === 0 ? `Come nel ${this.anno - 1}` : `${p > 0 ? '+' : '−'}${Math.abs(p)}% sul ${this.anno - 1}`;
        },
        /// Spesa degli ultimi quattro anni, per le barre del riquadro dei costi.
        anniBarre() {
            const tutti = [3, 2, 1, 0].map(n => this.anno - n).map(anno => ({ anno, totale: totale(vociCosto(anno).filter(this.filtroCosti)) }));
            // Senza gli anni iniziali vuoti (prima che ci fossero dati): niente colonne vuote nel riquadro.
            const primo = tutti.findIndex(a => a.totale > 0);
            const anni = primo < 0 ? tutti : tutti.slice(Math.min(primo, tutti.length - 2));
            const massimo = Math.max(...anni.map(a => a.totale), 1);
            return anni.map(a => ({ ...a, altezza: a.totale > 0 ? Math.max(6, a.totale / massimo * 100) : 0 }));
        },
        operazioni() {
            if (!this.sezione) return [];
            // Nell'ordine scelto (le cose da fare si vedono dal pallino e dal colore).
            return operazioniDi(this.sezione);
        },
        elencoAvvisi() { return this.sezione ? avvisi({ sezione: this.sezione }) : []; },
        avvisiVisibili() { return this.tuttiAvvisi || this.elencoAvvisi.length <= 3 ? this.elencoAvvisi : this.elencoAvvisi.slice(0, 2); },
        /// Guide dell'impianto (le generali stanno solo nel menu Guide): prima i manuali, poi le schede tecniche.
        guide() { return guidePerCategoria(this.id).flatMap(c => c.guide); },
        contoGuide() {
            const conta = id => guidePerCategoria(this.id).find(c => c.id === id)?.guide.length ?? 0;
            const m = conta('manuale'), s = conta('scheda');
            return [m ? m + (m === 1 ? ' manuale' : ' manuali') : '', s ? s + (s === 1 ? ' scheda tecnica' : ' schede tecniche') : ''].filter(Boolean).join(' · ');
        },
        contatti() { return db.contatti.filter(c => (c.sezioni ?? []).includes(this.id)).sort((a, b) => nomeContatto(a).localeCompare(nomeContatto(b))); },
        contratti() { return db.contratti.filter(c => contrattoDiImpianto(c, this.id)); }
    },
    methods: {
        apri, puoModificare, riepilogoOperazione, nomeContatto, sottotitoloContatto, iconaOperazione, coloreImpianto, statoOperazione, iniziali, maiuscola,
        /// Gli avvisi che rimandano alla pagina Caldaia (pannello ETA, letture ferme, pellet) si aprono qui in grande;
        /// gli altri aprono la loro pagina.
        toccaAvviso(a) {
            if (a.guasto) this.guastoAperto = db.guasti.find(g => g.id === a.guasto) ?? null;
            else if (a.pagina?.nome === 'caldaia') this.avvisoAperto = a; else apri(a.pagina);
        },
        telefono: c => (c.cellulare || c.telefono || '').replace(/[^\d+]/g, ''),
        whatsapp: c => { const n = (c.cellulare || '').replace(/\D/g, ''); return n.length === 10 ? '39' + n : n; },
        /// "da 3 giorni" per gli avvisi scaduti, "tra 5 giorni" per quelli in arrivo.
        quandoAvviso(a) {
            if (a.maiFatto) return 'da fare';
            const giorni = Math.round((f.giorno(a.data) - f.giorno(new Date())) / GIORNO_MS);
            if (giorni < 0) return giorni === -1 ? 'da ieri' : `da ${-giorni} giorni`;
            return giorni === 0 ? 'oggi' : traQuanto(a.data);
        },
        coloreOperazione(o) {
            const s = statoOperazione(o);
            if (s === 'scaduta') return 'var(--rosso)';
            if (s === 'inScadenza') return 'var(--arancione)';
            if (o.tipo === 'cambioAcqua' && db.processi_acqua.some(p => !p.fine)) return 'var(--blu)';
            return COLORE_SEZIONE[this.sezione.icona] ?? 'var(--accento)';
        },
        async creaOperazione() {
            const ordine = Math.max(-1, ...operazioniDi(this.sezione).map(o => o.ordine)) + 1;
            const icona = this.nuova.icona && this.nuova.icona !== (this.generale ? 'pennello' : 'lista') ? this.nuova.icona : '';
            const o = await salva('operazioni', { sezione_id: this.id, titolo: this.nuova.titolo.trim(), tipo: this.generale ? 'lavori' : 'generica', ordine, passaggi: [], icona });
            this.nuova = null;
            apri({ nome: 'operazione', id: o.id });
        }
    },
    setup() { return { f }; }
};

/// Pagina completa della produzione del fotovoltaico (si apre dal riquadro nella dashboard dell'impianto).
export const ProduzionePagina = {
    components: { ProduzioneFotovoltaico },
    template: `<Pagina titolo="Produzione"><ProduzioneFotovoltaico/></Pagina>`
};
