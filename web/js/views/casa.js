// Casa: home con tutti gli impianti (come l'app Casa di Apple) e pagina di ogni impianto
// con operazioni, documenti (contratti e guide in PDF) e contatti.
import { computed } from 'vue';
import { db, salva, elimina, caricaFile, puoModificare } from '../store.js';
import { nav, pila, apri, apriDaElenco, stessaPagina, cambiaScheda } from '../nav.js';
import * as f from '../format.js';
import { COLORE_SEZIONE, ICONE_SEZIONE } from '../icone.js';
import {
    avvisi, prossime, operazioniDi, statoOperazione, TIPI_OPERAZIONE, sezioneDi, nomeContatto, sottotitoloContatto, calendarioScadenze,
    iconaOperazione, coloreImpianto, vociCosto, anniCosti, totale, eGenerale, prodottiOperazione, analisiScorta, sottoScorta, pelletDallUltimoSvuotamento, lettureDeposito, carichiOrdinati, contrattoDiImpianto,
    TIPI_COSTO, GRUPPI_COSTO, gruppoCosto, confrontoCosti, previsioneAnno, andamentoContratti, extraOltreContratti, rinnoviInArrivo
} from '../logic.js';
import { riassuntoImpianto, riepilogoOperazione, TesseraImpianto, RigaAvviso } from './manutenzione.js';
import { ContattoFoglio } from './contatti.js';
import { ProduzioneFotovoltaico } from './fotovoltaico.js';
import { guidePerCategoria } from './manuale.js';
import { meteo, aggiornaMeteo, descriviTempo, giorniGelo, periodiGelo, gradiGelo, SOGLIA_GELO, controlliGelo, spunteGelo, segnaControllo, salvaControlliGelo } from '../meteo.js';

const ordinaTitoli = (a, b) => a.titolo.localeCompare(b.titolo, 'it', { numeric: true });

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

/// Pillole in cima alla home: i valori da tenere d'occhio (pellet, pellet bruciato, ossigeno), come i riepiloghi dell'app Casa.
/// Si colorano solo quando c'è qualcosa da fare.
const PilloleStato = {
    components: { MiniLinea },
    emits: ['apri'],
    template: `
      <div v-if="pillole.length" class="pillole-stato">
        <button v-for="p in pillole" :key="p.id" type="button" class="voce-stato" :class="p.stato" @click="$emit('apri', p.pagine)">
          <IconaQuadrata :nome="p.icona" :colore="p.colore" :dimensione="32"/>
          <span class="voce-stato-testi">
            <small>{{ p.nome }}</small>
            <b><span v-conta="p.valore">{{ p.valore }}</span> <i v-if="p.pallino" class="pallino" :class="p.pallino"></i></b>
            <small v-if="p.nota" class="voce-stato-nota">{{ p.nota }}</small>
            <span v-if="p.punti && p.punti.length > 1" class="voce-stato-andamento"><MiniLinea :punti="p.punti" :colore="p.colore"/></span>
          </span>
        </button>
      </div>`,
    computed: {
        pillole() {
            const elenco = [];
            const operazione = tipo => db.operazioni.find(o => o.tipo === tipo);
            const prodotto = (o, categoria) => o && prodottiOperazione(o).find(p => p.categoria === categoria);
            // Pellet nel deposito (kg), con il riempimento rispetto al silo pieno (3.600 kg).
            const op = operazione('pellet'), pel = prodotto(op, 'pellet');
            if (pel) {
                const kg = analisiScorta(pel).giacenza * 100;
                // Andamento: le ultime letture del deposito.
                const punti = lettureDeposito(pel).slice(0, 12).reverse().map(l => ({ x: new Date(l.momento), y: Number(l.kg) }));
                elenco.push({ id: 'pellet', nome: 'Pellet - Silos', icona: iconaOperazione(op), colore: coloreImpianto(op.sezione_id), valore: f.quantita(kg, 'kg'),
                    nota: `${Math.round(Math.max(0, Math.min(100, kg / 3600 * 100)))}% del silo`, punti,
                    stato: sottoScorta(pel) ? 'attenzione' : '', pagine: pagineOperazione(op) });
            }
            // Pellet bruciato dall'ultimo svuotamento della cenere (al posto del pH, che resta nella sua operazione).
            const oc = operazione('cenere'), br = pelletDallUltimoSvuotamento();
            if (oc && br) {
                const giorni = br.giorni === 1 ? '1 giorno' : `${br.giorni} giorni`;
                // Andamento: pellet bruciato dallo svuotamento a ogni lettura del deposito successiva (parte da 0).
                const pel2 = db.prodotti.find(p => p.categoria === 'pellet');
                const carichiFino = d => carichiOrdinati().filter(c => c.data > br.svuotamento.data && c.data <= d).reduce((t, c) => t + (Number(c.quantita) || 0) * 100, 0);
                const puntiBr = [{ x: new Date(br.svuotamento.data), y: 0 }, ...(pel2 ? lettureDeposito(pel2) : [])
                    .filter(l => l.momento.slice(0, 10) >= br.svuotamento.data).reverse()
                    .map(l => ({ x: new Date(l.momento), y: Math.max(0, Number(br.svuotamento.scorta_kg) + carichiFino(l.momento.slice(0, 10)) - Number(l.kg)) }))];
                elenco.push({ id: 'cenere', nome: 'Pellet - Combusto', icona: 'andamento', colore: coloreImpianto(oc.sezione_id), punti: puntiBr,
                    valore: br.kg !== null ? f.quantita(Math.round(br.kg), 'kg') : '–',
                    nota: br.kg !== null ? `in ${giorni}, da svuotamento cenere` : 'serve una lettura del deposito',
                    stato: '', pagine: pagineOperazione(oc) });
            }
            // Ossigeno attivo della piscina, confrontato con la scorta minima.
            const oo = operazione('ossigeno'), oss = prodotto(oo, 'ossigeno');
            if (oss) {
                const litri = analisiScorta(oss).giacenza, minimo = Number(oss.scorta_minima) || 0;
                const puntiOss = (analisiScorta(oss).andamento ?? []).slice(-12).map(a => ({ x: new Date(a.data), y: Number(a.valore) }));
                elenco.push({ id: 'ossigeno', nome: 'Ossigeno piscina', icona: iconaOperazione(oo), colore: coloreImpianto(oo.sezione_id), punti: puntiOss,
                    valore: f.quantita(litri, oss.unita || 'l'), nota: minimo ? `Scorta minima ${f.quantita(minimo, oss.unita || 'l')}` : '',
                    stato: minimo > 0 && litri <= minimo ? 'attenzione' : '', pagine: pagineOperazione(oo) });
            }
            return elenco;
        }
    }
};

/// Pagine da aprire per arrivare a un'operazione: impianto, poi operazione.
const pagineOperazione = o => [{ nome: 'impianto', id: o.sezione_id }, { nome: 'operazione', id: o.id }];

/// Avviso come scheda (in fila orizzontale su iPhone, in griglia su schermi larghi).
const SchedaAvviso = {
    props: { avviso: Object },
    emits: ['apri'],
    template: `
      <button class="scheda-avviso" :class="'gravita-' + avviso.gravita" @click="$emit('apri', avviso.pagina)">
        <span class="scheda-avviso-testa">
          <IconaQuadrata :nome="sezione?.icona ?? avviso.icona" :dimensione="28"/>
          <span class="scheda-avviso-sistema">{{ sezione?.nome ?? avviso.sistema ?? '' }}</span>
          <Cronometro v-if="avviso.gravita === 'inCorso'" :da="avviso.data" class="scheda-avviso-quando"/>
          <span v-else-if="avviso.data" class="scheda-avviso-quando">{{ quando }}</span>
        </span>
        <span class="scheda-avviso-titolo">{{ maiuscola(titolo) }}</span>
        <span class="scheda-avviso-dettaglio">{{ avviso.dettaglio }}</span>
      </button>`,
    methods: { maiuscola },
    computed: {
        sezione() { return sezioneDi(this.avviso.sezione_id); },
        /// Senza il nome dell'impianto, già scritto in alto nella scheda.
        titolo() {
            const nome = this.sezione?.nome;
            return nome ? this.avviso.titolo.replace(` · ${nome}`, '').replace(new RegExp(` ${nome}$`), '') : this.avviso.titolo;
        },
        quando() {
            const giorni = Math.round((f.giorno(this.avviso.data) - f.giorno(new Date())) / GIORNO_MS);
            if (giorni < 0) return giorni === -1 ? 'da ieri' : `da ${-giorni} giorni`;
            return giorni === 0 ? 'oggi' : giorni === 1 ? 'domani' : `tra ${giorni} giorni`;
        }
    }
};

// ---------------------------------------------------------------------
// Meteo di Dolonne (come l'app Meteo): scheda in home e previsione dei 7 giorni con i controlli antigelo
// ---------------------------------------------------------------------
const nomeGiornoBreve = (iso, i) => i === 0 ? 'Oggi' : maiuscola(new Intl.DateTimeFormat('it-IT', { weekday: 'short' }).format(f.giorno(iso))).replace('.', '');
const gradi = v => v < 0 && v > -1 ? `−${Math.abs(v).toFixed(1).replace('.', ',')}°` : `${v < 0 ? '−' : ''}${Math.abs(Math.round(v))}°`;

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
    return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(d);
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
const NOMI_VOCE = Object.fromEntries(TIPI_COSTO.map(t => [t.id, t.nome]));
const SOGLIA_AUMENTO = 5; // % l'anno oltre la quale un contratto viene segnalato
const NOMI_MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];

export const CostiPagina = {
    components: { RigaAvviso },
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
            ({{ f.euro(previsione.resto) }} ancora da spendere, in base agli anni scorsi)</div>
        </div>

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
    components: { RigaAvviso, TesseraImpianto, PilloleStato, SchedaAvviso, InProgramma, SchedaMeteo, MeteoFoglio, RigaProgramma },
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
        apriPagine(pagine) { if (!pagine?.[0]) return; apriDaElenco(pagine[0]); for (const p of pagine.slice(1)) apri(p); },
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
/// Ultima scheda scelta per ogni impianto (resta finché l'app è aperta).
const schedaScelta = {};

export const ImpiantoPagina = {
    components: { RigaAvviso, ContattoFoglio, ProduzioneFotovoltaico },
    props: { id: String },
    template: `
      <Pagina v-if="sezione" :titolo="sezione.nome" titolo-sottile>
        <template #azioni>
          <button class="pulsante-barra" @click="apri({ nome: 'codiciQR', id: sezione.id })" aria-label="Codice QR"><Icona nome="qr" :dimensione="20"/></button>
        </template>

        <!-- Intestazione: icona, stato e dati principali -->
        <div class="testata-impianto" :class="'stato-' + r.stato">
          <IconaQuadrata :nome="sezione.icona" :dimensione="56"/>
          <div class="testata-testi">
            <h2>{{ sezione.nome }}</h2>
            <span class="ti-stato"><i></i>{{ r.etichetta }}</span>
          </div>
        </div>
        <div v-if="r.dati.length || r.prossima" class="dati-impianto">
          <span v-for="d in r.dati" :key="d" class="pillola">{{ d }}</span>
          <span v-if="r.prossima" class="pillola"><Icona nome="calendario" :dimensione="14"/>{{ r.prossima }}</span>
        </div>

        <Gruppo v-if="elencoAvvisi.length" titolo="Avvisi">
          <RigaAvviso v-for="a in elencoAvvisi" :key="a.id" :avviso="a" @apri="apri"/>
        </Gruppo>

        <div v-if="schede.length > 1" class="segmenti segmenti-impianto">
          <button v-for="s in schede" :key="s.id" :class="{ attivo: schedaAttiva === s.id }" @click="scegli(s.id)">
            {{ s.nome }}<span v-if="s.numero" class="segmento-numero">{{ s.numero }}</span>
          </button>
        </div>

        <!-- Fotovoltaico: produzione letta in automatico da FusionSolar -->
        <ProduzioneFotovoltaico v-if="schedaAttiva === 'produzione'"/>

        <!-- Operazioni -->
        <template v-if="schedaAttiva === 'operazioni'">
          <Gruppo>
            <Riga v-if="!operazioni.length" :titolo="generale ? 'Nessuna categoria' : 'Nessuna operazione per questo impianto'" class="secondario"/>
            <Riga v-for="o in operazioni" :key="o.id" :icona="iconaOperazione(o)" quadrata :colore="coloreOperazione(o)"
                  :titolo="o.titolo" :sottotitolo="riepilogoOperazione(o)" freccia @click="apri({ nome: 'operazione', id: o.id })"/>
            <Riga v-if="puoModificare()" azione icona="piuCerchio" :titolo="generale ? 'Nuova categoria' : 'Nuova operazione'" @click="nuova = { titolo: '', icona: '' }"/>
          </Gruppo>
          <Gruppo>
            <Riga icona="carrello" titolo="Costi dell'impianto" :valore="f.euro(costiImpianto)" freccia @click="apri({ nome: 'costi', id: sezione.id })"/>
          </Gruppo>
        </template>

        <!-- Documenti: contratti e guide (PDF) divise per categoria -->
        <template v-if="schedaAttiva === 'documenti'">
          <Gruppo v-if="contratti.length || puoModificare()" titolo="Contratti">
            <Riga v-if="!contratti.length" titolo="Nessun contratto" class="secondario"/>
            <RigaContratto v-for="c in contratti" :key="c.id" :contratto="c" @click="apri({ nome: 'contratto', id: c.id })"/>
            <Riga v-if="puoModificare()" azione icona="documento" titolo="Aggiungi contratto" @click="nuovoContratto = true"/>
          </Gruppo>
          <h2 class="sezione-operazione">Guide</h2>
          <Vuoto v-if="!categorieGuide.length" compatto icona="libro" :colore="coloreImpianto(id)" titolo="Nessuna guida"
                 testo="Carica i PDF dell'impianto (istruzioni, manutenzione, schede tecniche, schemi, certificazioni) e collegali alle operazioni."
                 azione="Aggiungi la prima guida" @azione="guidaFoglio = {}"/>
          <Gruppo v-for="c in categorieGuide" :key="c.id" :titolo="c.nome">
            <RigaDocumento v-for="d in c.guide" :key="d.id" :documento="d" @modifica="g => guidaFoglio = { guida: g }"/>
          </Gruppo>
          <Gruppo v-if="categorieGuide.length && puoModificare()">
            <Riga azione icona="piuCerchio" titolo="Aggiungi guida (PDF)" @click="guidaFoglio = {}"/>
          </Gruppo>
          <GuidaFoglio v-if="guidaFoglio" :sezione-id="id" :guida="guidaFoglio.guida" @chiudi="guidaFoglio = null"/>
        </template>

        <!-- Contatti dell'impianto -->
        <template v-if="schedaAttiva === 'contatti'">
          <Gruppo v-if="contatti.length || puoModificare()">
            <Riga v-if="!contatti.length" titolo="Nessun contatto" class="secondario"/>
            <Riga v-for="c in contatti" :key="c.id" icona="persona" :titolo="nomeContatto(c)" :sottotitolo="sottotitoloContatto(c)" freccia
                  @click="apri({ nome: 'contatto', id: c.id })">
              <template v-if="puoModificare()" #fine>
                <button type="button" class="scollega" @click.stop="scollega(c)" :aria-label="'Scollega ' + nomeContatto(c)">−</button>
              </template>
            </Riga>
            <CampoScelta v-if="puoModificare() && daCollegare.length" etichetta="Collega dalla rubrica" :model-value="null"
                         :opzioni="[{ valore: null, nome: 'Scegli' }, ...daCollegare]" @update:model-value="collega"/>
            <Riga v-if="puoModificare()" azione icona="piuCerchio" titolo="Nuovo contatto" @click="nuovoContatto = true"/>
          </Gruppo>
        </template>

        <Foglio v-if="nuova" :titolo="generale ? 'Nuova categoria' : 'Nuova operazione'" :conferma-disabilitata="!nuova.titolo.trim()"
                @annulla="nuova = null" @conferma="creaOperazione">
          <Gruppo :nota="notaNuova">
            <CampoTesto v-model="nuova.titolo" :segnaposto="generale ? 'Nome (es. Verniciature)' : 'Titolo (es. Controllo filtri)'"/>
          </Gruppo>
          <Gruppo titolo="Simbolo">
            <SceltaIcona v-model="nuova.icona" :colore="coloreImpianto(sezione.id)" :predefinita="generale ? 'pennello' : 'lista'"/>
          </Gruppo>
        </Foglio>
        <ContrattoFoglio v-if="nuovoContratto" :sezione-id="sezione.id" @chiudi="nuovoContratto = false"/>
        <ContattoFoglio v-if="nuovoContatto" :sezione-id="sezione.id" @chiudi="nuovoContatto = false"/>
      </Pagina>
      <PaginaMancante v-else/>`,
    data() { return { nuova: null, nuovoContratto: false, nuovoContatto: false, guidaFoglio: null, scheda: null }; },
    created() { this.scheda = schedaScelta[this.id] ?? (this.fotovoltaico ? 'produzione' : this.operazioni.length ? 'operazioni' : 'manuale'); },
    computed: {
        sezione() { return sezioneDi(this.id); },
        r() { return riassuntoImpianto(this.sezione); },
        generale() { return eGenerale(this.sezione); },
        notaNuova() {
            return this.generale
                ? "Una categoria di lavori (es. Verniciature): dentro registri ogni lavoro con descrizione, costo, chi l'ha eseguito, foto e fatture."
                : "Un'operazione con descrizione, prodotti, gestione scorte, avvisi e guide collegate.";
        },
        costiImpianto() { return totale(vociCosto(new Date().getFullYear()).filter(v => v.sezione_id === this.id)); },
        operazioni() { return this.sezione ? operazioniDi(this.sezione) : []; },
        elencoAvvisi() { return this.sezione ? avvisi({ sezione: this.sezione }) : []; },
        categorieGuide() { return guidePerCategoria(this.id); },
        numeroGuide() { return this.categorieGuide.reduce((n, c) => n + c.guide.length, 0); },
        contatti() { return db.contatti.filter(c => (c.sezioni ?? []).includes(this.id)).sort((a, b) => nomeContatto(a).localeCompare(nomeContatto(b))); },
        contratti() { return db.contratti.filter(c => contrattoDiImpianto(c, this.id)); },
        daCollegare() {
            return db.contatti.filter(c => !(c.sezioni ?? []).includes(this.id))
                .sort((a, b) => nomeContatto(a).localeCompare(nomeContatto(b)))
                .map(c => ({ valore: c.id, nome: [nomeContatto(c), c.azienda && nomeContatto(c) !== c.azienda ? c.azienda : ''].filter(Boolean).join(' · ') }));
        },
        /// Impianto fotovoltaico (simbolo del sole): ha la scheda Produzione.
        fotovoltaico() { return this.sezione?.icona === 'sole'; },
        schede() {
            const tutte = [
                ...(this.fotovoltaico ? [{ id: 'produzione', nome: 'Produzione', sempre: true }] : []),
                { id: 'operazioni', nome: this.generale ? 'Categorie' : 'Operazioni', numero: this.operazioni.length },
                { id: 'documenti', nome: 'Documenti', numero: this.contratti.length + this.numeroGuide },
                { id: 'contatti', nome: 'Contatti', numero: this.contatti.length }
            ];
            // Chi ha sola lettura non vede le schede vuote.
            return puoModificare() ? tutte : tutte.filter(s => s.sempre || s.numero > 0);
        },
        /// Scheda mostrata: quella scelta, se ancora disponibile, altrimenti la prima.
        schedaAttiva() { return this.schede.some(s => s.id === this.scheda) ? this.scheda : this.schede[0]?.id; }
    },
    methods: {
        apri, puoModificare, riepilogoOperazione, nomeContatto, sottotitoloContatto, iconaOperazione, coloreImpianto,
        scegli(id) { this.scheda = schedaScelta[this.id] = id; },
        async collega(id) {
            const c = db.contatti.find(c => c.id === id);
            if (c) await salva('contatti', { ...c, sezioni: [...(c.sezioni ?? []), this.id] });
        },
        async scollega(c) {
            if (!confirm(`Scollegare ${nomeContatto(c)} da ${this.sezione.nome}? Il contatto resta in rubrica.`)) return;
            await salva('contatti', { ...c, sezioni: (c.sezioni ?? []).filter(id => id !== this.id) });
        },
        tipo: o => TIPI_OPERAZIONE[o.tipo] ?? TIPI_OPERAZIONE.generica,
        coloreOperazione(o) {
            const s = statoOperazione(o);
            if (s === 'scaduta') return 'var(--rosso)';
            if (s === 'inScadenza') return 'var(--arancione)';
            if (o.tipo === 'cambioAcqua' && db.processi_acqua.some(p => !p.fine)) return 'var(--blu)';
            return COLORE_SEZIONE[this.sezione.icona] ?? 'var(--accento)';
        },
        async creaOperazione() {
            const ordine = Math.max(-1, ...this.operazioni.map(o => o.ordine)) + 1;
            const icona = this.nuova.icona && this.nuova.icona !== (this.generale ? 'pennello' : 'lista') ? this.nuova.icona : '';
            const o = await salva('operazioni', { sezione_id: this.id, titolo: this.nuova.titolo.trim(), tipo: this.generale ? 'lavori' : 'generica', ordine, passaggi: [], icona });
            this.nuova = null;
            apri({ nome: 'operazione', id: o.id });
        }
    },
    setup() { return { f }; }
};
