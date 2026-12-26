// Componenti dell'interfaccia in stile iOS (liste raggruppate, pannelli, campi, grafici).
import { computed, ref, reactive, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { svg, COLORE_SEZIONE, ICONE_SIMBOLI } from './icone.js';
import { leggiNumero, numeroCampo, dataBreve } from './format.js';
import { indietro, nav, pila, diviso } from './nav.js';
import { puoModificare, elimina, urlFile } from './store.js';
import { aggiornamento, aggiornaTutto } from './aggiorna.js';

export const Icona = {
    props: { nome: String, dimensione: { type: Number, default: 22 } },
    template: `<span class="icona" v-html="html"></span>`,
    computed: { html() { return svg(this.nome, this.dimensione); } }
};

export const IconaQuadrata = {
    components: { Icona },
    props: { nome: String, colore: String, dimensione: { type: Number, default: 30 } },
    template: `<span class="icona-quadrata" :style="stile"><Icona :nome="nome" :dimensione="Math.round(dimensione * 0.6)"/></span>`,
    computed: {
        stile() {
            const colore = this.colore ?? COLORE_SEZIONE[this.nome] ?? 'var(--accento)';
            return { width: `${this.dimensione}px`, height: `${this.dimensione}px`, background: colore,
                     borderRadius: `${this.dimensione * 0.24}px` };
        }
    }
};

/// Pagina con barra di navigazione (titolo grande nelle pagine principali, piccolo nei dettagli).
/// Tasto Aggiorna: letture nuove da tutti gli impianti e nuova versione dell'app. Mentre lavora l'icona gira.
export const TastoAggiorna = {
    components: { Icona },
    template: `<button type="button" :class="{ 'aggiorna-in-corso': a.inCorso }" :disabled="a.inCorso" @click="aggiornaTutto"
                       aria-label="Aggiorna le letture" title="Aggiorna le letture"><Icona nome="aggiorna" :dimensione="19"/></button>`,
    setup() { return { a: aggiornamento, aggiornaTutto }; }
};

export const Pagina = {
    components: { Icona, TastoAggiorna },
    // titoloSottile: il titolo è già grande nella pagina e compare nella barra solo scorrendo (come nelle app Apple).
    // grande: titolo grande in cima al contenuto, che scorrendo lascia il posto al titolo piccolo nella barra.
    // aggiorna: tasto Aggiorna nella barra (pagine con letture degli impianti): rilegge tutto, vedi aggiorna.js.
    props: { titolo: String, grande: Boolean, conIndietro: { type: Boolean, default: true }, titoloSottile: Boolean, sottotitolo: String, aggiorna: Boolean },
    template: `
      <div class="pagina">
        <header class="barra" :class="{ grande, scorsa }">
          <div class="barra-riga">
            <button v-if="mostraIndietro" class="pulsante-barra indietro" @click="vaiIndietro" aria-label="Indietro">
              <Icona nome="indietro"/>
            </button>
            <div class="barra-titolo" :class="{ nascosto: (titoloSottile || grande) && !scorsa }">{{ titolo }}</div>
            <div class="barra-azioni">
              <TastoAggiorna v-if="aggiorna" class="pulsante-barra"/>
              <slot name="azioni"/>
            </div>
          </div>
        </header>
        <main class="contenuto" @scroll.passive="e => scorsa = e.target.scrollTop > (grande ? 30 : 56)">
          <div v-if="grande" class="testa-grande">
            <h1 class="titolo-grande">{{ titolo }}</h1>
            <p v-if="sottotitolo" class="sottotitolo-grande">{{ sottotitolo }}</p>
          </div>
          <slot/>
        </main>
      </div>`,
    data() { return { scorsa: false }; },
    computed: {
        // Su iPad la prima pagina di dettaglio è quella scelta nell'elenco a sinistra: niente "Indietro".
        mostraIndietro() { return this.conIndietro && !this.grande && (!diviso() || pila().length > 1); }
    },
    methods: { vaiIndietro() { indietro(); } }
};

/// Riga in fondo agli elenchi lunghi: di norma si vede solo la voce più recente (v-model:aperto).
export const RigaEspandi = {
    props: { totale: Number, aperto: Boolean, mostrati: { type: Number, default: 1 } },
    emits: ['update:aperto'],
    template: `
      <Riga v-if="totale > mostrati" azione :icona="aperto ? 'frecciaSu' : 'frecciaGiu'"
            :titolo="aperto ? (mostrati > 1 ? 'Mostra solo i più recenti' : 'Mostra solo il più recente') : 'Mostra tutti (' + totale + ')'" @click="$emit('update:aperto', !aperto)"/>`
};

/// Griglia di simboli tra cui scegliere, tutti nel colore dell'impianto (v-model = nome del simbolo).
export const SceltaIcona = {
    props: { modelValue: String, colore: String, predefinita: String },
    emits: ['update:modelValue'],
    template: `
      <div class="scelta-icona">
        <button v-for="i in simboli" :key="i" type="button" :class="{ scelta: i === attuale }" :aria-label="i"
                @click="$emit('update:modelValue', i)">
          <IconaQuadrata :nome="i" :colore="colore" :dimensione="38"/>
        </button>
      </div>`,
    computed: {
        attuale() { return this.modelValue || this.predefinita; },
        simboli() { return ICONE_SIMBOLI.includes(this.predefinita) || !this.predefinita ? ICONE_SIMBOLI : [this.predefinita, ...ICONE_SIMBOLI]; }
    }
};

export const Gruppo = {
    // Le note spiegano come modificare: si vedono solo a chi può modificare, salvo "nota-sempre" (es. legenda di un grafico).
    props: { titolo: String, nota: String, notaSempre: Boolean },
    template: `
      <section class="gruppo">
        <h2 v-if="titolo || $slots.intestazione" class="gruppo-titolo"><slot name="intestazione">{{ titolo }}</slot></h2>
        <div class="gruppo-celle"><slot/></div>
        <p v-if="(nota || $slots.nota) && (notaSempre || puoModificare())" class="gruppo-nota"><slot name="nota">{{ nota }}</slot></p>
      </section>`,
    methods: { puoModificare }
};

/// Riga di una lista. Con @click diventa toccabile (con freccia se `freccia`).
export const Riga = {
    components: { Icona, IconaQuadrata },
    props: {
        titolo: [String, Number], sottotitolo: String, valore: [String, Number],
        icona: String, colore: String, quadrata: Boolean, freccia: Boolean,
        selezionata: Boolean, distruttiva: Boolean, azione: Boolean, disabilitata: Boolean
    },
    // Il gestore @click passato dal genitore arriva direttamente sul pulsante (attributo ereditato).
    template: `
      <component :is="toccabile ? 'button' : 'div'" class="riga" :type="toccabile ? 'button' : null"
                 :class="{ toccabile, selezionata, distruttiva, azione }" :disabled="disabilitata">
        <span v-if="icona" class="riga-icona">
          <IconaQuadrata v-if="quadrata" :nome="icona" :colore="colore"/>
          <Icona v-else :nome="icona" :style="colore ? { color: colore } : null"/>
        </span>
        <span class="riga-testi">
          <span class="riga-titolo"><slot name="titolo">{{ titolo }}</slot></span>
          <span v-if="sottotitolo || $slots.sottotitolo" class="riga-sottotitolo"><slot name="sottotitolo">{{ sottotitolo }}</slot></span>
          <slot/>
        </span>
        <span v-if="valore !== undefined && valore !== null && valore !== ''" class="riga-valore">{{ valore }}</span>
        <slot name="fine"/>
        <span v-if="freccia" class="riga-freccia"><Icona nome="avanti" :dimensione="16"/></span>
      </component>`,
    computed: { toccabile() { return !!this.$attrs.onClick; } },
    inheritAttrs: true
};

/// v-conta: quando il numero scritto nell'elemento cambia, scorre dal vecchio al nuovo valore (come in Borsa e Salute).
/// Uso: <b v-conta="testo">{{ testo }}</b>. Funziona su testi come "6.996 kWh", "0,27 €/kWh", "1.884,05 €".
const NUMERO_IT = /-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:,\d+)?/;
const leggiIt = t => Number(t.replace(/\./g, '').replace(',', '.'));
function testoDi(el) { return [...el.childNodes].find(n => n.nodeType === 3 && n.nodeValue.trim()) ?? null; }
function animaNumero(nodo, vecchio, nuovo) {
    const a = vecchio.match(NUMERO_IT), b = nuovo.match(NUMERO_IT);
    cancelAnimationFrame(nodo._conta ?? 0);
    if (!a || !b || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const da = leggiIt(a[0]), a1 = leggiIt(b[0]);
    if (!isFinite(da) || !isFinite(a1) || da === a1) return;
    const decimali = (b[0].split(',')[1] ?? '').length;
    const formato = new Intl.NumberFormat('it-IT', { minimumFractionDigits: decimali, maximumFractionDigits: decimali, useGrouping: 'always' });
    const prima = nuovo.slice(0, b.index), dopo = nuovo.slice(b.index + b[0].length);
    const t0 = performance.now(), durata = 450;
    const passo = t => {
        const k = Math.min(1, (t - t0) / durata), e = 1 - (1 - k) ** 3;
        nodo.nodeValue = k < 1 ? prima + formato.format(da + (a1 - da) * e) + dopo : nuovo;
        if (k < 1) nodo._conta = requestAnimationFrame(passo);
    };
    nodo._conta = requestAnimationFrame(passo);
}
export const vConta = {
    // Il valore della direttiva è lo stesso testo mostrato: così si sa sempre da dove a dove scorrere,
    // anche se l'elemento si aggiorna mentre l'animazione è in corso. null = nessuna animazione.
    updated(el, { value, oldValue }) {
        const nodo = testoDi(el);
        if (!nodo) return;
        if (value == null || oldValue == null) { cancelAnimationFrame(nodo._conta ?? 0); return; }
        if (value !== oldValue) animaNumero(nodo, String(oldValue), String(value));
    }
};

// ---------------------------------------------------------------------
// Visore degli allegati (PDF e foto) dentro l'app
// ---------------------------------------------------------------------
// Nell'app installata sulla schermata Home, aprire un file nella stessa finestra la "blocca" (non c'è il tasto
// per tornare indietro). Qui il file si vede sopra l'app, con Chiudi; "Apri" lo apre in Safari per stampare o condividere.
export const visore = reactive({ url: '', nome: '', tipo: '', caricamento: false, errore: '' });

/// Apre un allegato salvato (percorso nello spazio file) o un indirizzo web.
export async function apriAllegato(percorso, nome = '') {
    Object.assign(visore, { url: '', nome: nome || percorso.split('/').pop(), tipo: '', caricamento: true, errore: '' });
    try {
        const url = /^https?:\/\//i.test(percorso) ? percorso : await urlFile(percorso);
        // Il tipo si capisce dal file salvato (il nome mostrato può mancare o essere generico).
        const nomeFile = (/\.\w{3,4}(\?|$)/.test(percorso.split('?')[0]) ? percorso.split('?')[0] : nome || percorso).toLowerCase();
        visore.tipo = /\.(jpe?g|png|gif|heic|webp)(\?|$)/.test(nomeFile) ? 'immagine' : /\.pdf(\?|$)/.test(nomeFile) ? 'pdf' : 'altro';
        visore.url = url;
    } catch (e) {
        visore.errore = 'Non riesco ad aprire il file: ' + (e?.message ?? e);
    } finally { visore.caricamento = false; }
}

// PDF disegnato pagina per pagina con PDF.js (Safari dentro un riquadro mostra solo la prima pagina, rimpicciolita).
// Le pagine si disegnano quando si avvicinano allo schermo e si liberano quando si allontanano, per non esaurire
// la memoria dell'iPad con i manuali lunghi. Zoom con due dita o con − e +.
let pdfjs = null;
export async function caricaPdfjs() {
    if (!pdfjs) {
        pdfjs = await import(new URL('../vendor/pdfjs-pdf.min.mjs', import.meta.url).href);
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs-pdf.worker.min.mjs', import.meta.url).href;
    }
    return pdfjs;
}
const ZOOM_MIN = 1, ZOOM_MAX = 4;

export const PaginePdf = {
    props: { url: String },
    template: `
      <div class="pdf" ref="scorri" @scroll.passive="scorrendo"
           @gesturestart.prevent="inizioPinza" @gesturechange.prevent="pinza" @gestureend.prevent="finePinza">
        <div v-if="errore" class="vuoto"><div class="vuoto-testo">{{ errore }}</div></div>
        <Segnaposto v-else-if="!pagine.length" :altezza="440"/>
        <div class="pdf-pagine" ref="pagine" :style="{ width: zoom * 100 + '%' }">
          <div v-for="(p, i) in pagine" :key="i" class="pdf-pagina" :data-indice="i" :style="{ aspectRatio: p.larghezza + ' / ' + p.altezza }">
            <canvas></canvas>
          </div>
        </div>
      </div>
      <div v-if="pagine.length" class="pdf-comandi">
        <button type="button" @click="cambiaZoom(zoom / 1.5)" :disabled="zoom <= ZOOM_MIN" aria-label="Rimpicciolisci">−</button>
        <span>{{ pagina }} di {{ pagine.length }}</span>
        <button type="button" @click="cambiaZoom(zoom * 1.5)" :disabled="zoom >= ZOOM_MAX" aria-label="Ingrandisci">+</button>
      </div>`,
    data() { return { pagine: [], pagina: 1, zoom: 1, errore: '', ZOOM_MIN, ZOOM_MAX }; },
    async mounted() {
        this.lavori = new Map();
        this.turni = {};
        this.visibili = new Set();
        try {
            const lib = await caricaPdfjs();
            if (this.chiuso) return;
            // Niente OffscreenCanvas: su Safari per iPad dà problemi di memoria con le scansioni.
            this.doc = await lib.getDocument({ url: this.url, isOffscreenCanvasSupported: false }).promise;
            const pagine = [];
            for (let n = 1; n <= this.doc.numPages; n++) {
                const v = (await this.doc.getPage(n)).getViewport({ scale: 1 });
                if (this.chiuso) return;
                pagine.push({ larghezza: v.width, altezza: v.height });
            }
            this.pagine = pagine;
            await nextTick();
            if (this.chiuso || !this.$refs.pagine) return;
            this.osservatore = new IntersectionObserver(voci => {
                for (const v of voci) {
                    const i = Number(v.target.dataset.indice);
                    if (v.isIntersecting) { this.visibili.add(i); this.disegna(i); }
                    else { this.visibili.delete(i); this.libera(i); }
                }
            }, { root: this.$refs.scorri, rootMargin: '100% 0px' });
            this.$refs.pagine.querySelectorAll('.pdf-pagina').forEach(el => this.osservatore.observe(el));
        } catch (e) {
            if (!this.chiuso) this.errore = 'Non riesco a mostrare il PDF: usa "Apri" in alto a destra.';
        }
    },
    unmounted() {
        // Chiuso anche a metà caricamento: i passaggi ancora in corso si fermano.
        this.chiuso = true;
        this.osservatore?.disconnect();
        this.lavori.forEach(l => l.cancel());
        this.$refs.pagine?.querySelectorAll('canvas').forEach(t => { t.width = 0; t.height = 0; });
        this.doc?.destroy();
    },
    methods: {
        tela(i) { return this.$refs.pagine?.querySelector('[data-indice="' + i + '"] canvas'); },
        /// Disegna una pagina. Se l'iPad non ha più memoria per le tele (getContext restituisce null)
        /// libera le pagine lontane e riprova a risoluzione più bassa.
        async disegna(i, riduzione = 1) {
            const tela = this.tela(i);
            if (!tela || !this.doc || this.chiuso || tela.dataset.zoom === String(this.zoom)) return;
            this.lavori.get(i)?.cancel();
            const turno = (this.turni[i] = (this.turni[i] ?? 0) + 1);
            try {
                const pagina = await this.doc.getPage(i + 1);
                if (this.chiuso || turno !== this.turni[i] || !tela.isConnected) return;
                const { larghezza, altezza } = this.pagine[i];
                // Nitida sullo schermo Retina, ma entro ~6 milioni di pixel per pagina (memoria delle tele su iPad).
                let scala = tela.parentElement.clientWidth * (window.devicePixelRatio || 1) / larghezza;
                scala = Math.min(scala, Math.sqrt(6e6 / (larghezza * altezza))) * riduzione;
                const viewport = pagina.getViewport({ scale: scala });
                tela.width = Math.floor(viewport.width); tela.height = Math.floor(viewport.height);
                const contesto = tela.getContext('2d');
                if (!contesto) throw new Error('memoria');
                const lavoro = pagina.render({ canvasContext: contesto, viewport });
                this.lavori.set(i, lavoro);
                await lavoro.promise;
                tela.dataset.zoom = String(this.zoom);
            } catch (e) {
                if (e?.name === 'RenderingCancelledException' || this.chiuso || turno !== this.turni[i]) return;
                if (riduzione > 0.3) {
                    this.$refs.pagine?.querySelectorAll('.pdf-pagina').forEach(el => {
                        const j = Number(el.dataset.indice);
                        if (!this.visibili.has(j)) this.libera(j);
                    });
                    tela.width = 0; tela.height = 0;
                    return this.disegna(i, riduzione / 2);
                }
            }
        },
        libera(i) {
            this.lavori.get(i)?.cancel();
            const tela = this.tela(i);
            if (tela) { tela.width = 0; tela.height = 0; delete tela.dataset.zoom; }
        },
        scorrendo() {
            if (!this.$refs.pagine) return;
            const s = this.$refs.scorri, centro = s.scrollTop + s.clientHeight / 2;
            const el = [...this.$refs.pagine.children].find(p => p.offsetTop + p.offsetHeight > centro);
            if (el) this.pagina = Number(el.dataset.indice) + 1;
        },
        /// Cambia lo zoom tenendo fermo il punto al centro dello schermo.
        async cambiaZoom(nuovo) {
            nuovo = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nuovo));
            const s = this.$refs.scorri;
            if (!s) return;
            const fx = (s.scrollLeft + s.clientWidth / 2) / s.scrollWidth, fy = (s.scrollTop + s.clientHeight / 2) / s.scrollHeight;
            this.zoom = nuovo;
            await nextTick();
            s.scrollLeft = fx * s.scrollWidth - s.clientWidth / 2;
            s.scrollTop = fy * s.scrollHeight - s.clientHeight / 2;
            clearTimeout(this.attesa);
            this.attesa = setTimeout(() => this.visibili.forEach(i => this.disegna(i)), 150);
        },
        // Pinza con due dita (eventi "gesture" di Safari): anteprima con transform, poi zoom vero alla fine.
        inizioPinza() { if (this.$refs.pagine) this.$refs.pagine.style.transformOrigin = 'center ' + (this.$refs.scorri.scrollTop + this.$refs.scorri.clientHeight / 2) + 'px'; },
        pinza(e) {
            if (!this.$refs.pagine) return;
            const scala = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom * e.scale)) / this.zoom;
            this.$refs.pagine.style.transform = 'scale(' + scala + ')';
        },
        finePinza(e) {
            if (!this.$refs.pagine) return;
            this.$refs.pagine.style.transform = '';
            this.cambiaZoom(this.zoom * e.scale);
        }
    }
};

export const VisoreAllegato = {
    components: { Icona, PaginePdf },
    template: `
      <Teleport to="body">
        <div v-if="visore.url || visore.caricamento || visore.errore" class="visore" role="dialog" :aria-label="visore.nome">
          <header class="visore-barra">
            <button type="button" class="pulsante-testo forte" @click="chiudi">Chiudi</button>
            <span class="visore-titolo">{{ visore.nome }}</span>
            <a v-if="visore.url" class="pulsante-testo" :href="visore.url" target="_blank" rel="noopener">Apri</a>
            <span v-else></span>
          </header>
          <div class="visore-corpo">
            <Segnaposto v-if="visore.caricamento" :altezza="320"/>
            <div v-else-if="visore.errore" class="vuoto"><div class="vuoto-testo">{{ visore.errore }}</div></div>
            <img v-else-if="visore.tipo === 'immagine'" :src="visore.url" :alt="visore.nome">
            <PaginePdf v-else-if="visore.tipo === 'pdf'" :key="visore.url" :url="visore.url"/>
            <div v-else class="vuoto"><Icona nome="documento" :dimensione="44"/>
              <div class="vuoto-titolo">{{ visore.nome }}</div>
              <div class="vuoto-testo">Questo tipo di file si apre con "Apri" in alto a destra.</div></div>
          </div>
        </div>
      </Teleport>`,
    setup() { return { visore }; },
    mounted() { addEventListener('keydown', this.tasto); },
    unmounted() { removeEventListener('keydown', this.tasto); },
    methods: {
        chiudi() { Object.assign(visore, { url: '', nome: '', tipo: '', caricamento: false, errore: '' }); },
        tasto(e) { if (e.key === 'Escape' && (visore.url || visore.errore)) this.chiudi(); }
    }
};

/// Riga che si fa scorrere verso sinistra per mostrare "Modifica" ed "Elimina", come in Mail e Promemoria.
/// Elimina chiede conferma e cancella la voce (tabella + id); Modifica emette "modifica". Solo per chi può modificare.
export const RigaScorrevole = {
    props: { tabella: String, id: String, cosa: { type: String, default: 'la voce' }, modificabile: { type: Boolean, default: true } },
    emits: ['modifica'],
    template: `
      <div class="riga-scorrevole" :class="{ aperta: spostamento < 0 }">
        <div v-if="attiva" class="scorrevole-azioni" :style="{ width: larghezza + 'px' }">
          <button v-if="modificabile" type="button" class="scorrevole-modifica" @click="chiudi(); $emit('modifica')">Modifica</button>
          <button type="button" class="scorrevole-elimina" @click="cancella">Elimina</button>
        </div>
        <div class="scorrevole-contenuto" :class="{ trascina: trascinando }" :style="spostamento ? { transform: 'translateX(' + spostamento + 'px)' } : null"
             @pointerdown="inizia" @click.capture="clic"><slot/></div>
      </div>`,
    data() { return { spostamento: 0, trascinando: false, mosso: false }; },
    computed: {
        attiva() { return puoModificare(); },
        larghezza() { return this.modificabile ? 176 : 88; }
    },
    methods: {
        inizia(e) {
            if (!this.attiva || e.button > 0) return;
            const x0 = e.clientX, y0 = e.clientY, base = this.spostamento;
            let orizzontale = null;
            this.mosso = false;
            const muovi = ev => {
                const dx = ev.clientX - x0, dy = ev.clientY - y0;
                if (orizzontale === null && Math.hypot(dx, dy) > 8) orizzontale = Math.abs(dx) > Math.abs(dy);
                if (!orizzontale) return;
                this.mosso = true; this.trascinando = true;
                this.spostamento = Math.min(0, Math.max(-this.larghezza - 40, base + dx));
            };
            const fine = () => {
                removeEventListener('pointermove', muovi); removeEventListener('pointerup', fine); removeEventListener('pointercancel', fine);
                this.trascinando = false;
                if (orizzontale) this.spostamento = this.spostamento < -this.larghezza / 2 ? -this.larghezza : 0;
            };
            addEventListener('pointermove', muovi); addEventListener('pointerup', fine); addEventListener('pointercancel', fine);
        },
        /// Dopo uno scorrimento il tocco non apre la voce; con la riga aperta un tocco la richiude.
        clic(e) {
            if (this.mosso || this.spostamento < 0) { e.stopPropagation(); e.preventDefault(); if (!this.mosso) this.chiudi(); }
            this.mosso = false;
        },
        chiudi() { this.spostamento = 0; },
        async cancella() {
            this.chiudi();
            if (confirm(`Eliminare ${this.cosa}?`)) await elimina(this.tabella, this.id);
        }
    }
};

export const BadgeScadenza = {
    props: { data: [Date, String], stato: String },
    template: `<span class="badge" :class="stato">{{ testo }}</span>`,
    computed: { testo() { return dataBreve(this.data); } }
};

/// Schermata vuota: icona grande in un cerchio colorato, titolo, spiegazione e (per chi può modificare) il pulsante per cominciare.
/// compatto: dentro una pagina, al posto di un elenco ancora vuoto.
/// Segnaposto animato mentre i dati arrivano (come i riquadri grigi delle app Apple): un grafico o qualche riga.
export const Segnaposto = {
    props: { altezza: { type: Number, default: 0 }, righe: { type: Number, default: 0 } },
    template: `
      <div class="segnaposto" role="status" aria-label="Caricamento">
        <div v-if="altezza" class="segnaposto-blocco" :style="{ height: altezza + 'px' }"></div>
        <div v-for="i in righe" :key="i" class="segnaposto-riga"><i></i><span><b :style="{ width: (70 - i * 9) + '%' }"></b><b></b></span></div>
      </div>`
};

export const Vuoto = {
    components: { Icona },
    props: { icona: String, titolo: String, testo: String, azione: String, colore: String, compatto: Boolean },
    emits: ['azione'],
    template: `
      <div class="vuoto" :class="{ compatto }" :style="colore ? { '--colore-vuoto': colore } : null">
        <span class="vuoto-icona"><Icona :nome="icona || 'lista'" :dimensione="compatto ? 28 : 36"/></span>
        <div class="vuoto-titolo">{{ titolo }}</div>
        <div class="vuoto-testo" v-if="testo">{{ testo }}</div>
        <button v-if="azione && puoModificare()" type="button" class="vuoto-azione" @click="$emit('azione')">{{ azione }}</button>
        <slot/>
      </div>`,
    methods: { puoModificare }
};

/// Pannello modale con Annulla / Fine, come i fogli di iOS.
export const Foglio = {
    props: {
        titolo: String, conferma: { type: String, default: 'Fine' },
        confermaDisabilitata: Boolean, soloChiudi: Boolean, largo: Boolean
    },
    // "conferma" non è dichiarato in emits: così il gestore resta in $attrs e se ne può attendere la Promise.
    emits: ['annulla'],
    template: `
      <Teleport to="body">
        <!-- Si chiude toccando fuori solo se il tocco è iniziato fuori: selezionando il testo di un campo e
             rilasciando fuori dal foglio il browser genera un clic sullo sfondo, che chiudeva il foglio. -->
        <div ref="sfondo" class="foglio-sfondo" @pointerdown.self="premutoFuori = true" @click.self="premutoFuori && $emit('annulla'); premutoFuori = false">
          <div class="foglio" :class="{ largo, trascinato: spostamento > 0 }" role="dialog" :aria-label="titolo"
               :style="spostamento ? { transform: 'translateY(' + spostamento + 'px)' } : null">
            <!-- Barretta e intestazione si trascinano verso il basso per chiudere, come i fogli di iOS -->
            <div class="foglio-maniglia" @pointerdown="inizia" aria-hidden="true"><i></i></div>
            <header class="foglio-barra" @pointerdown="e => !e.target.closest('button') && inizia(e)">
              <button class="pulsante-testo" @click="$emit('annulla')">{{ soloChiudi ? 'Chiudi' : 'Annulla' }}</button>
              <div class="foglio-titolo">{{ titolo }}</div>
              <button v-if="!soloChiudi" class="pulsante-testo forte" :disabled="confermaDisabilitata || inCorso"
                      @click="confermaFoglio">{{ inCorso ? '…' : conferma }}</button>
              <span v-else class="pulsante-testo segnaposto"></span>
            </header>
            <div class="foglio-contenuto"><slot/></div>
          </div>
        </div>
      </Teleport>`,
    data() { return { inCorso: false, spostamento: 0, premutoFuori: false }; },
    methods: {
        inizia(e) {
            if (e.button > 0) return;
            const y0 = e.clientY, t0 = performance.now();
            const muovi = ev => { this.spostamento = Math.max(0, ev.clientY - y0); };
            const fine = ev => {
                removeEventListener('pointermove', muovi); removeEventListener('pointerup', fine); removeEventListener('pointercancel', fine);
                const dy = Math.max(0, ev.clientY - y0), velocita = dy / Math.max(1, performance.now() - t0);
                // Chiude se trascinato abbastanza in basso o con un gesto veloce.
                if (dy > 140 || (dy > 40 && velocita > 0.6)) this.$emit('annulla');
                else this.spostamento = 0;
            };
            addEventListener('pointermove', muovi); addEventListener('pointerup', fine); addEventListener('pointercancel', fine);
        },
        /// Esc chiude solo il foglio in primo piano.
        tasto(e) { if (e.key === 'Escape' && [...document.querySelectorAll('.foglio-sfondo')].at(-1) === this.$refs.sfondo) this.$emit('annulla'); },
        // Nome diverso dal prop "conferma" (testo del pulsante): con lo stesso nome Vue usa il prop e il clic non fa nulla.
        async confermaFoglio() {
            // Il genitore può restituire una Promise: il pulsante resta disattivato finché non finisce.
            this.inCorso = true;
            try { await this.$attrs.onConferma?.(); }
            catch (errore) { alert('Salvataggio non riuscito: ' + (errore?.message ?? errore)); }
            finally { this.inCorso = false; }
        }
    },
    inheritAttrs: false,
    mounted() { document.body.classList.add('con-foglio'); addEventListener('keydown', this.tasto); },
    unmounted() { removeEventListener('keydown', this.tasto); if (!document.querySelector('.foglio')) document.body.classList.remove('con-foglio'); }
};

// ---- Campi ----------------------------------------------------------------
export const CampoTesto = {
    props: { etichetta: String, modelValue: String, segnaposto: String, multilinea: Boolean, tipo: { type: String, default: 'text' } },
    emits: ['update:modelValue'],
    template: `
      <label class="campo" :class="{ multilinea }">
        <span v-if="etichetta" class="campo-etichetta">{{ etichetta }}</span>
        <textarea v-if="multilinea" :value="modelValue" :placeholder="segnaposto" rows="3"
                  @input="$emit('update:modelValue', $event.target.value)"></textarea>
        <input v-else :type="tipo" :value="modelValue" :placeholder="segnaposto ?? etichetta"
               @input="$emit('update:modelValue', $event.target.value)">
      </label>`
};

export const CampoNumero = {
    props: { etichetta: String, modelValue: Number, unita: String, segnaposto: String, negativi: Boolean },
    // 'fine': valore definitivo, quando si esce dal campo o si preme Invio.
    emits: ['update:modelValue', 'fine'],
    template: `
      <label class="campo">
        <span class="campo-etichetta">{{ etichetta }}</span>
        <input class="numero" :value="testo" :inputmode="negativi ? 'text' : 'decimal'" :placeholder="segnaposto ?? '–'"
               @input="aggiorna($event.target.value)" @change="$emit('fine', leggi(testo))" @keyup.enter="$event.target.blur()"
               @blur="testo = mostra(modelValue)">
        <span v-if="unita" class="campo-unita">{{ unita }}</span>
      </label>`,
    data() { return { testo: this.mostra(this.modelValue) }; },
    watch: { modelValue(v) { if (leggiNumero(this.testo) !== v) this.testo = this.mostra(v); } },
    methods: {
        aggiorna(testo) { this.testo = testo; this.$emit('update:modelValue', leggiNumero(testo)); },
        /// Gli importi in euro con i centesimi (186,40 e non 186,4); gli altri numeri come sono.
        mostra(v) {
            const t = numeroCampo(v);
            return this.unita === '€' && /,\d$/.test(t) ? t + '0' : t;
        },
        leggi: leggiNumero
    }
};

/// Data (e ora) scritte a mano, senza calendari: "GG/MM/AAAA" e "HH:MM".
/// Barre e due punti si aggiungono da soli (16112026 → 16/11/2026). Valore: "AAAA-MM-GG" oppure, con l'ora, un istante ISO.
export const CampoData = {
    props: { etichetta: String, modelValue: String, conOra: Boolean },
    emits: ['update:modelValue'],
    template: `
      <label class="campo">
        <span class="campo-etichetta">{{ etichetta }}</span>
        <span class="campo-data-ora">
          <input class="data" :class="{ errata: giornoErrato }" type="text" inputmode="numeric" placeholder="GG/MM/AAAA" maxlength="10"
                 :value="testoGiorno" @input="scriviGiorno($event)" @blur="esci" autocomplete="off">
          <input v-if="conOra" class="data ora" :class="{ errata: oraErrata }" type="text" inputmode="numeric" placeholder="HH:MM" maxlength="5"
                 :value="testoOra" @input="scriviOra($event)" @blur="esci" autocomplete="off">
          <button type="button" class="adesso" @click="adesso">{{ conOra ? 'Adesso' : 'Oggi' }}</button>
        </span>
      </label>`,
    data() { return { testoGiorno: '', testoOra: '' }; },
    created() { this.normalizza(); },
    watch: { modelValue() { if (!this.$el?.contains(document.activeElement)) this.normalizza(); } },
    computed: {
        giorno() { return leggiGiorno(this.testoGiorno); },
        orario() { return leggiOra(this.testoOra); },
        giornoErrato() { return this.testoGiorno.length > 0 && !this.giorno; },
        oraErrata() { return this.conOra && this.testoOra.length > 0 && !this.orario; }
    },
    methods: {
        /// Testi dei campi a partire dal valore salvato.
        normalizza() {
            const due = n => String(n).padStart(2, '0');
            if (!this.modelValue) { this.testoGiorno = ''; this.testoOra = ''; return; }
            if (!this.conOra) {
                const [a, m, g] = this.modelValue.slice(0, 10).split('-');
                this.testoGiorno = `${g}/${m}/${a}`;
                return;
            }
            const d = new Date(this.modelValue);
            this.testoGiorno = `${due(d.getDate())}/${due(d.getMonth() + 1)}/${d.getFullYear()}`;
            this.testoOra = `${due(d.getHours())}:${due(d.getMinutes())}`;
        },
        scriviGiorno(e) {
            const c = e.target.value.replace(/\D/g, '').slice(0, 8);
            this.testoGiorno = [c.slice(0, 2), c.slice(2, 4), c.slice(4)].filter(Boolean).join('/');
            e.target.value = this.testoGiorno;
            // Mentre si scrive si salva solo la data completa (GG/MM/AAAA): prima "15/03/20" valeva già come 2020.
            if (c.length === 8) this.emetti();
        },
        scriviOra(e) {
            const c = e.target.value.replace(/\D/g, '').slice(0, 4);
            this.testoOra = c.length > 2 ? `${c.slice(0, 2)}:${c.slice(2)}` : c;
            e.target.value = this.testoOra;
            this.emetti();
        },
        /// Uscendo dal campo: data valida (anche con l'anno a due cifre) → salvata; data incompleta o errata → torna quella salvata.
        esci() {
            if (this.giorno && (!this.conOra || this.orario)) this.emetti();
            // Dopo il salvataggio (o se la data non è valida) il campo mostra la data salvata, per intero.
            this.$nextTick(this.normalizza);
        },
        emetti() {
            const g = this.giorno;
            if (!g) return;
            if (!this.conOra) { const v = `${g.a}-${String(g.m).padStart(2, '0')}-${String(g.g).padStart(2, '0')}`; if (v !== this.modelValue) this.$emit('update:modelValue', v); return; }
            const o = this.orario;
            if (!o) return;
            const iso = new Date(g.a, g.m - 1, g.g, o.h, o.min).toISOString();
            if (iso !== this.modelValue) this.$emit('update:modelValue', iso);
        },
        adesso() {
            const ora = new Date();
            if (this.conOra) this.$emit('update:modelValue', new Date(ora.getFullYear(), ora.getMonth(), ora.getDate(), ora.getHours(), ora.getMinutes()).toISOString());
            else this.$emit('update:modelValue', `${ora.getFullYear()}-${String(ora.getMonth() + 1).padStart(2, '0')}-${String(ora.getDate()).padStart(2, '0')}`);
            this.$nextTick(this.normalizza);
        }
    }
};

/// "16/11/2026" (anche 16/11/26) → { g, m, a } se il giorno esiste, altrimenti null.
function leggiGiorno(testo) {
    const parti = testo.split('/');
    if (parti.length !== 3 || !parti[2]) return null;
    let [g, m, a] = parti.map(Number);
    if (parti[2].length === 2) a += 2000;
    else if (parti[2].length !== 4) return null;
    const d = new Date(a, m - 1, g);
    return d.getFullYear() === a && d.getMonth() === m - 1 && d.getDate() === g ? { g, m, a } : null;
}

/// "08:30" (anche "8:30") → { h, min } se valida, altrimenti null.
function leggiOra(testo) {
    const r = /^(\d{1,2}):(\d{2})$/.exec(testo);
    if (!r) return null;
    const h = Number(r[1]), min = Number(r[2]);
    return h < 24 && min < 60 ? { h, min } : null;
}

export const CampoScelta = {
    props: { etichetta: String, modelValue: [String, Number, null], opzioni: Array },
    emits: ['update:modelValue'],
    template: `
      <label class="campo">
        <span class="campo-etichetta">{{ etichetta }}</span>
        <select :value="modelValue ?? ''" @change="$emit('update:modelValue', $event.target.value || null)">
          <option v-for="o in opzioni" :key="o.valore ?? ''" :value="o.valore ?? ''">{{ o.nome }}</option>
        </select>
      </label>`
};

export const Interruttore = {
    props: { etichetta: String, modelValue: Boolean, disabilitato: Boolean },
    emits: ['update:modelValue'],
    template: `
      <label class="campo interruttore">
        <span class="campo-etichetta pieno">{{ etichetta }}</span>
        <input type="checkbox" role="switch" :checked="modelValue" :disabled="disabilitato"
               @change="$emit('update:modelValue', $event.target.checked)">
      </label>`
};

export const Passo = {
    props: { modelValue: Number, min: { type: Number, default: 0 }, max: { type: Number, default: 999 },
             passo: { type: Number, default: 1 }, disabilitato: Boolean },
    emits: ['update:modelValue'],
    template: `
      <div class="campo passo">
        <span class="campo-etichetta pieno"><slot/></span>
        <span class="passo-pulsanti">
          <button type="button" :disabled="disabilitato || modelValue <= min" @click="cambia(-passo)" aria-label="Diminuisci">−</button>
          <button type="button" :disabled="disabilitato || modelValue >= max" @click="cambia(passo)" aria-label="Aumenta">+</button>
        </span>
      </div>`,
    methods: { cambia(d) { this.$emit('update:modelValue', Math.min(this.max, Math.max(this.min, (this.modelValue || 0) + d))); } }
};

/// Pulsanti grandi affiancati (es. Acquisto / Riempimento / Rettifica).
export const Azioni = {
    components: { Icona },
    props: { voci: Array },
    emits: ['scegli'],
    template: `
      <div class="azioni">
        <button v-for="v in voci" :key="v.id" class="azione-grande" @click="$emit('scegli', v.id)">
          <Icona :nome="v.icona" :dimensione="24"/>
          <span>{{ v.nome }}</span>
        </button>
      </div>`
};

/// Cronometro che si aggiorna ogni secondo.
export const Cronometro = {
    props: { da: [String, Date] },
    template: `<span class="cronometro">{{ testo }}</span>`,
    setup(props) {
        const adesso = ref(Date.now());
        let timer;
        onMounted(() => { timer = setInterval(() => { adesso.value = Date.now(); }, 1000); });
        onUnmounted(() => clearInterval(timer));
        const testo = computed(() => {
            const s = Math.max(0, Math.floor((adesso.value - new Date(props.da)) / 1000));
            const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
            const due = n => String(n).padStart(2, '0');
            return `${h}:${due(m)}:${due(sec)}`;
        });
        return { testo };
    }
};

/// Grafico in stile app Borsa: linea mese per mese con area sfumata, asse a destra, media tratteggiata
/// e lettura del valore scorrendo col dito (o col mouse). punti: [{ x: Date, y }] (y null = dato mancante).
export const GraficoBorsa = {
    props: { punti: Array, colore: { type: String, default: 'var(--accento)' }, formato: { type: Function, default: v => String(Math.round(v)) },
             altezza: { type: Number, default: 210 }, media: Number,
             zero: { type: Boolean, default: true },   // false: l'asse parte vicino al valore più basso (es. prezzo)
             unita: String,                            // unità dell'asse, scritta sopra i valori (es. kWh)
             formatoX: Function,                       // etichette dell'asse orizzontale (predefinito: "gen 26")
             quanteX: Number,                          // quante etichette sull'asse orizzontale (predefinito: 6, o 4 se stretto)
             tempo: Boolean,                           // asse orizzontale in proporzione al tempo (x: Date), non un punto ogni tanto spazio
             pausa: Number,                            // con tempo: oltre questi millisecondi senza dati la linea si interrompe
             secondaria: Array },                      // con tempo: seconda linea tratteggiata [{ x: Date, y }] (es. temperatura richiesta)
    emits: ['scorri'],
    template: `
      <div class="grafico-borsa">
        <svg :viewBox="'0 0 ' + L + ' ' + altezza" :style="{ height: altezza + 'px' }"
             @pointerdown="tocca" @pointermove="tocca" @pointerleave="lascia" @pointerup="e => e.pointerType !== 'mouse' && lascia()" @pointercancel="lascia">
          <defs>
            <linearGradient v-for="(c, n) in coloriUsati" :key="c" :id="idSfumatura + n" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" :stop-color="c" stop-opacity="0.32"/>
              <stop offset="100%" :stop-color="c" stop-opacity="0"/>
            </linearGradient>
          </defs>
          <g v-for="t in tacche" :key="t">
            <line :x1="0" :x2="larghezzaPiano" :y1="y(t)" :y2="y(t)" class="grafico-griglia"/>
            <text :x="L - 2" :y="y(t) + 4" text-anchor="end" class="grafico-etichetta">{{ formato(t) }}</text>
          </g>
          <text v-if="unita" :x="L - 2" :y="y(tacche.at(-1)) - 10" text-anchor="end" class="grafico-etichetta grafico-unita">{{ unita }}</text>
          <path v-for="(t, i) in trattiColorati" :key="'a' + i" :d="area(t.indici)" :fill="'url(#' + idSfumatura + coloriUsati.indexOf(t.colore) + ')'"/>
          <path v-for="(t, i) in trattiColorati" :key="'l' + i" :d="linea(t.indici)" :stroke="t.colore" class="grafico-borsa-linea"/>
          <path v-if="lineaSecondaria" :d="lineaSecondaria" class="grafico-borsa-secondaria"/>
          <line v-if="media != null && media > 0" :x1="0" :x2="larghezzaPiano" :y1="y(media)" :y2="y(media)" class="grafico-borsa-media"/>
          <text v-for="(e, i) in etichetteX" :key="'x' + i" :x="e.x" :y="altezza - 4" :text-anchor="e.ancora" class="grafico-etichetta">{{ e.testo }}</text>
          <g v-if="scelto !== null && punti[scelto]">
            <line :x1="x(scelto)" :x2="x(scelto)" :y1="6" :y2="altezza - 20" class="grafico-borsa-cursore"/>
            <circle v-if="punti[scelto].y !== null" :cx="x(scelto)" :cy="y(punti[scelto].y)" r="5" :fill="punti[scelto].c || colore" stroke="var(--cella)" stroke-width="2"/>
          </g>
        </svg>
      </div>`,
    data() { return { L: 600, scelto: null, idSfumatura: 'sf' + Math.random().toString(36).slice(2, 8) }; },
    mounted() {
        const misura = () => { const w = this.$el.clientWidth - 24; if (w > 100) this.L = Math.round(w); };
        misura();
        this.osservatore = new ResizeObserver(misura);
        this.osservatore.observe(this.$el);
    },
    unmounted() { this.osservatore?.disconnect(); },
    watch: { punti() { this.scelto = null; } },
    computed: {
        valori() {
            return [...this.punti, ...(this.tempo ? this.secondaria ?? [] : [])].map(p => p.y).filter(v => v !== null && v !== undefined);
        },
        /// Con tempo: inizio e fine dell'asse orizzontale (millisecondi).
        estremi() {
            const t = this.punti.map(p => +p.x);
            return t.length ? { da: Math.min(...t), a: Math.max(...t) } : { da: 0, a: 1 };
        },
        lineaSecondaria() {
            if (!this.tempo || !this.secondaria?.length) return '';
            const { da, a } = this.estremi;
            // Come la linea principale: oltre la pausa senza dati la linea riparte (M) invece di unire i punti lontani.
            let prima = null;
            return this.secondaria.filter(p => p.y !== null && p.y !== undefined && +p.x >= da && +p.x <= a)
                .map(p => {
                    const nuovo = prima === null || (this.pausa && +p.x - prima > this.pausa);
                    prima = +p.x;
                    return `${nuovo ? 'M' : 'L'}${this.xTempo(+p.x).toFixed(1)},${this.y(p.y).toFixed(1)}`;
                }).join(' ');
        },
        /// Larghezza del piano (a destra c'è l'asse dei valori).
        larghezzaPiano() { return this.L - 8 - Math.max(...this.tacche.map(t => this.formato(t).length)) * 6.4; },
        passo() {
            const valori = [...this.valori, ...(this.media ? [this.media] : [])];
            const max = Math.max(this.zero ? 1 : 0, ...valori), minimo = this.zero ? 0 : Math.min(...valori);
            const grezzo = Math.max((max - minimo) / 4, Math.abs(max) * 0.02, 1e-6), ordine = 10 ** Math.floor(Math.log10(grezzo));
            const passo = [1, 2, 2.5, 5, 10].map(m => m * ordine).find(v => v >= grezzo);
            // Sotto zero solo se ci sono valori negativi (es. temperatura esterna).
            const min = this.zero ? 0 : minimo < 0 ? Math.floor(minimo / passo) * passo : Math.max(0, Math.floor(minimo / passo) * passo - passo);
            return { passo, min, max: Math.ceil(max / passo) * passo + (this.zero ? 0 : passo) };
        },
        tacche() { const t = []; for (let v = this.passo.min; v <= this.passo.max + this.passo.passo / 2; v += this.passo.passo) t.push(Math.round(v * 1000) / 1000); return t; },
        /// Tratti continui di punti con dato (un mese mancante interrompe la linea).
        tratti() {
            const tratti = []; let corrente = [];
            this.punti.forEach((p, i) => {
                if (p.y === null || p.y === undefined) { if (corrente.length) tratti.push(corrente); corrente = []; return; }
                // Asse del tempo: un buco nei dati più lungo della pausa interrompe la linea.
                const prima = corrente.at(-1);
                if (this.tempo && this.pausa && prima !== undefined && p.x - this.punti[prima].x > this.pausa) { tratti.push(corrente); corrente = []; }
                corrente.push(i);
            });
            if (corrente.length) tratti.push(corrente);
            return tratti;
        },
        /// Ogni punto può avere un colore suo (p.c, es. blu quando la casa è in antigelo): la linea cambia colore
        /// da un punto all'altro; ogni pezzo riparte dal punto prima, così la linea resta continua.
        trattiColorati() {
            const pezzi = [];
            for (const tratto of this.tratti) {
                let corrente = null;
                for (const i of tratto) {
                    const c = this.punti[i].c || this.colore;
                    if (!corrente || corrente.colore !== c) {
                        const prima = corrente?.indici.at(-1);
                        corrente = { colore: c, indici: prima !== undefined ? [prima] : [] };
                        pezzi.push(corrente);
                    }
                    corrente.indici.push(i);
                }
            }
            return pezzi;
        },
        coloriUsati() { return [...new Set([this.colore, ...this.trattiColorati.map(t => t.colore)])]; },
        etichetteX() {
            const n = this.punti.length;
            if (!n) return [];
            const quante = Math.min(n, this.L > 520 ? (this.quanteX ?? 6) : 4);
            const f = new Intl.DateTimeFormat('it-IT', { month: 'short', year: '2-digit' });
            const indici = [...new Set(Array.from({ length: quante }, (_, k) => Math.round(k * (n - 1) / Math.max(1, quante - 1))))];
            const testo = this.formatoX ?? (d => f.format(d));
            if (this.tempo) {
                // Etichette a distanze di tempo uguali.
                const { da, a } = this.estremi;
                return Array.from({ length: quante }, (_, k) => {
                    const t = da + k * (a - da) / Math.max(1, quante - 1);
                    return { x: this.xTempo(t), testo: testo(new Date(t)), ancora: k === 0 ? 'start' : k === quante - 1 ? 'end' : 'middle' };
                });
            }
            return indici.map((i, k) => ({ x: this.x(i), testo: testo(this.punti[i].x), ancora: k === 0 ? 'start' : k === indici.length - 1 ? 'end' : 'middle' }));
        }
    },
    methods: {
        x(i) {
            if (this.tempo) return this.xTempo(+this.punti[i].x);
            const n = this.punti.length; return n > 1 ? 4 + i / (n - 1) * (this.larghezzaPiano - 8) : this.larghezzaPiano / 2;
        },
        xTempo(t) { const { da, a } = this.estremi; return a > da ? 4 + (t - da) / (a - da) * (this.larghezzaPiano - 8) : this.larghezzaPiano / 2; },
        y(v) { const { min, max } = this.passo; return 24 + (1 - (v - min) / (max - min || 1)) * (this.altezza - 48); },
        linea(indici) { return indici.map((i, k) => `${k ? 'L' : 'M'}${this.x(i).toFixed(1)},${this.y(this.punti[i].y).toFixed(1)}`).join(' ') + (indici.length === 1 ? ' h1' : ''); },
        area(indici) {
            const base = this.y(this.passo.min).toFixed(1);
            return `${this.linea(indici)} L${this.x(indici.at(-1)).toFixed(1)},${base} L${this.x(indici[0]).toFixed(1)},${base} Z`;
        },
        tocca(e) {
            const r = e.currentTarget.getBoundingClientRect();
            const px = (e.clientX - r.left) / r.width * this.L, n = this.punti.length;
            if (!n) return;
            let i = Math.max(0, Math.min(n - 1, Math.round((px - 4) / Math.max(1, this.larghezzaPiano - 8) * (n - 1))));
            if (this.tempo) {
                // Il punto più vicino nel tempo al dito.
                const { da, a } = this.estremi, t = da + (px - 4) / Math.max(1, this.larghezzaPiano - 8) * (a - da);
                i = this.punti.reduce((m, p, k) => Math.abs(p.x - t) < Math.abs(this.punti[m].x - t) ? k : m, 0);
            }
            if (i !== this.scelto) { this.scelto = i; this.$emit('scorri', i); }
        },
        lascia() { if (this.scelto !== null) { this.scelto = null; this.$emit('scorri', null); } }
    }
};

/// Barre raggruppate per mese, una per anno (gen 24 · gen 25 · gen 26…). Tocca un mese per leggere i valori.
/// serie: [{ anno, colore, valori: [12 numeri o null] }]
export const BarreAnni = {
    props: { serie: Array, formato: { type: Function, default: v => String(Math.round(v)) }, altezza: { type: Number, default: 170 } },
    template: `
      <div class="barre">
        <div class="barre-area" :style="{ height: altezza + 'px' }">
          <button v-for="(m, i) in mesi" :key="i" type="button" class="barre-colonna" :class="{ scelta: scelto === i }" @click="scelto = scelto === i ? null : i">
            <span class="barre-coppia barre-gruppo">
              <i v-for="s in serie" :key="s.anno" class="barre-barra" :style="stile(s, i)"></i>
            </span>
            <small class="barre-etichetta">{{ m }}</small>
          </button>
        </div>
        <div v-if="scelto !== null" class="barre-dettaglio">
          <b>{{ nomiMesi[scelto] }}</b>
          <span v-for="s in serie" :key="s.anno"><i :style="{ background: s.colore }"></i>{{ s.anno }} {{ s.valori[scelto] !== null ? formato(s.valori[scelto]) : '–' }}</span>
        </div>
        <div v-else class="grafico-legenda"><span v-for="s in serie" :key="s.anno"><i :style="{ background: s.colore }"></i>{{ s.anno }}</span></div>
      </div>`,
    data() {
        return { scelto: null, mesi: 'GFMAMGLASOND'.split(''),
                 nomiMesi: ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'] };
    },
    computed: { massimo() { return Math.max(1, ...this.serie.flatMap(s => s.valori.map(v => Number(v) || 0))); } },
    methods: {
        stile(s, i) {
            const v = s.valori[i];
            return { height: v === null || v === undefined ? '0' : `max(3px, ${Number(v) / this.massimo * 100}%)`, background: s.colore };
        }
    }
};

/// Barre impilate (una per anno, divisa per tipo di spesa). Tocca una colonna per leggerne il dettaglio.
/// colonne: [{ chiave, etichetta, parti: [{ id, nome, colore, valore }] }]
export const BarreImpilate = {
    props: { colonne: Array, formato: { type: Function, default: v => String(Math.round(v)) }, altezza: { type: Number, default: 180 }, scelta: [String, Number] },
    emits: ['scegli'],
    template: `
      <div class="barre">
        <div class="barre-area" :style="{ height: altezza + 'px' }">
          <button v-for="c in colonne" :key="c.chiave" type="button" class="barre-colonna" :class="{ scelta: c.chiave === scelta }" @click="$emit('scegli', c.chiave)">
            <span class="barre-valore">{{ totaleDi(c) ? formato(totaleDi(c)) : '' }}</span>
            <span class="barre-coppia"><span class="barre-pila" :style="{ height: totaleDi(c) / massimo * 100 + '%' }">
              <i v-for="p in c.parti.filter(p => p.valore > 0)" :key="p.id" :style="{ flex: p.valore, background: p.colore }"></i>
            </span></span>
            <small class="barre-etichetta">{{ c.etichetta }}</small>
          </button>
        </div>
        <div class="grafico-legenda"><span v-for="p in legenda" :key="p.id"><i :style="{ background: p.colore }"></i>{{ p.nome }}</span></div>
      </div>`,
    computed: {
        massimo() { return Math.max(1, ...this.colonne.map(this.totaleDi)); },
        legenda() { return this.colonne[0]?.parti ?? []; }
    },
    methods: { totaleDi: c => c.parti.reduce((t, p) => t + (p.valore || 0), 0) }
};

/// Grafico a barre: una barra per voce, con accanto (più chiara) quella dello stesso periodo dell'anno prima.
/// voci: [{ chiave, etichetta, valore, confronto }] (null = dato mancante)
export const Barre = {
    props: {
        voci: Array, colore: { type: String, default: 'var(--accento)' },
        formato: { type: Function, default: v => String(Math.round(v)) },
        nome: String, nomeConfronto: String, altezza: { type: Number, default: 170 },
        coloreConfronto: String    // colore pieno per la seconda serie (altrimenti lo stesso colore, più chiaro)
    },
    template: `
      <div class="barre">
        <div class="barre-area" :style="{ height: altezza + 'px' }">
          <div v-for="(v, i) in voci" :key="v.chiave" class="barre-colonna">
            <span class="barre-valore">{{ mostraValore(v, i) ? (v.testo ?? (v.valore !== null && v.valore !== undefined ? formato(v.valore) : '')) : '' }}</span>
            <span class="barre-coppia">
              <i v-if="conConfronto" class="barre-barra confronto" :style="stile(v.confronto, true)"></i>
              <i class="barre-barra" :style="stile(v.valore)"></i>
            </span>
            <small class="barre-etichetta">{{ v.etichetta }}</small>
          </div>
        </div>
        <div v-if="conConfronto" class="grafico-legenda">
          <span><i :style="{ background: colore }"></i>{{ nome }}</span>
          <span><i :style="{ background: coloreConfronto ?? colore, opacity: coloreConfronto ? 1 : .3 }"></i>{{ nomeConfronto }}</span>
        </div>
      </div>`,
    computed: {
        massimo() { return Math.max(1, ...this.voci.flatMap(v => [Number(v.valore) || 0, Number(v.confronto) || 0])); },
        conConfronto() { return this.voci.some(v => v.confronto !== null && v.confronto !== undefined); }
    },
    methods: {
        /// Con tante colonne strette (es. 30 giorni) i numeri si accavallano: si scrivono solo il massimo e l'ultimo.
        mostraValore(v, i) {
            if (this.voci.length <= 14) return true;
            const massimo = Math.max(...this.voci.map(x => Number(x.valore) || 0));
            return i === this.voci.length - 1 || (Number(v.valore) === massimo && this.voci.findIndex(x => Number(x.valore) === massimo) === i);
        },
        stile(valore, confronto) {
            const vuoto = valore === null || valore === undefined;
            return { height: vuoto ? '0' : `max(3px, ${Number(valore) / this.massimo * 100}%)`,
                     background: confronto && this.coloreConfronto ? this.coloreConfronto : this.colore,
                     opacity: confronto && !this.coloreConfronto ? 0.3 : 1 };
        }
    }
};

/// Grafico a linee in SVG. serie: [{ nome, colore, punti: [{ x: Date, y }] }]
export const Grafico = {
    props: {
        serie: Array, altezza: { type: Number, default: 200 },
        fascia: Object,            // { min, max } evidenziata in verde
        riferimento: Number,       // linea tratteggiata (es. livello obiettivo)
        formatoY: { type: Function, default: v => String(Math.round(v * 10) / 10).replace('.', ',') },
        gradini: Boolean,
        valori: Boolean,           // scrive il valore misurato accanto a ogni punto
        perAnno: Boolean,          // asse orizzontale con un'etichetta per anno (un punto per anno)
        minY: Number, maxY: Number, // estremi fissi dell'asse verticale (es. deposito pellet 0 – 3.600 kg)
        // Legenda scelta da chi usa il grafico: [{ nome, colore }] (es. i colori dei tratti del deposito pellet).
        legenda: Array
    },
    template: `
      <div class="grafico">
        <svg :viewBox="'0 0 ' + L + ' ' + altezza" :style="{ height: altezza + 'px' }">
          <rect v-if="fascia" :x="sx" :width="L - sx - dx" :y="y(fascia.max)" :height="Math.max(0, y(fascia.min) - y(fascia.max))" class="grafico-fascia"/>
          <g v-for="t in tacche" :key="t">
            <line :x1="sx" :x2="L - dx" :y1="y(t)" :y2="y(t)" class="grafico-griglia"/>
            <text :x="sx - 6" :y="y(t) + 4" text-anchor="end" class="grafico-etichetta">{{ formatoY(t) }}</text>
          </g>
          <line v-if="riferimento !== undefined && riferimento !== null" :x1="sx" :x2="L - dx" :y1="y(riferimento)" :y2="y(riferimento)" class="grafico-riferimento"/>
          <g v-for="(s, si) in serie" :key="s.nome">
            <!-- s.segmenti: un colore per ogni tratto tra due punti (in ordine di data); altrimenti una linea sola -->
            <template v-if="s.segmenti">
              <path v-for="(t, i) in tratti(s)" :key="'t' + i" :d="t.d" :stroke="t.colore" class="grafico-linea"/>
              <circle v-for="(p, i) in ordinati(s.punti)" :key="i" :cx="x(p.x)" :cy="y(p.y)" r="3.5" :fill="s.segmenti[Math.min(i, s.segmenti.length - 1)] ?? s.colore"/>
            </template>
            <template v-else>
              <path :d="percorso(s.punti)" :stroke="s.colore" class="grafico-linea"/>
              <circle v-for="(p, i) in s.punti" :key="i" :cx="x(p.x)" :cy="y(p.y)" r="3.5" :fill="s.colore"/>
            </template>
            <template v-if="valori">
              <text v-for="e in etichettePunti(s.punti, si)" :key="e.chiave" :x="e.x" :y="e.y" :text-anchor="e.ancora"
                    class="grafico-valore" :fill="s.colore">{{ formatoY(e.valore) }}</text>
            </template>
          </g>
          <text v-for="(e, i) in etichetteX" :key="i" :x="e.x" :y="altezza - 6" :text-anchor="e.ancora" class="grafico-etichetta">{{ e.testo }}</text>
        </svg>
        <div v-if="legenda?.length || serie.length > 1" class="grafico-legenda">
          <span v-for="s in (legenda?.length ? legenda : serie)" :key="s.nome"><i :style="{ background: s.colore }"></i>{{ s.nome }}</span>
        </div>
      </div>`,
    // L = larghezza reale del grafico in pixel: così testi e punti non vengono deformati.
    data() { return { L: 600, dx: 14, sopra: 22, sotto: 26 }; },
    mounted() {
        const misura = () => { const w = this.$el.clientWidth - 16; if (w > 100) this.L = Math.round(w); };
        misura();
        this.osservatore = new ResizeObserver(misura);
        this.osservatore.observe(this.$el);
    },
    unmounted() { this.osservatore?.disconnect(); },
    computed: {
        tutti() { return this.serie.flatMap(s => s.punti); },
        minX() { return Math.min(...this.tutti.map(p => +p.x)); },
        maxX() { return Math.max(...this.tutti.map(p => +p.x)); },
        /// Margine sinistro adatto all'etichetta più lunga dell'asse Y.
        sx() { return 14 + Math.max(...this.tacche.map(t => this.formatoY(t).length)) * 6.6; },
        /// Valori "tondi" per l'asse Y (es. -10, -5, 0 oppure 6,8 · 7 · 7,2…).
        passo() {
            // Estremi fissi: 6 tacche uguali (0 – 3.600 → ogni 600).
            if (this.minY != null && this.maxY != null) return { passo: (this.maxY - this.minY) / 6, min: this.minY, max: this.maxY };
            const valori = this.tutti.map(p => p.y);
            if (this.fascia) valori.push(this.fascia.min, this.fascia.max);
            if (this.riferimento !== undefined && this.riferimento !== null) valori.push(this.riferimento);
            let min = Math.min(...valori), max = Math.max(...valori);
            if (min === max) { min -= 1; max += 1; }
            const grezzo = (max - min) / 4, ordine = 10 ** Math.floor(Math.log10(grezzo));
            const passo = [1, 2, 2.5, 5, 10].map(m => m * ordine).find(v => v >= grezzo);
            return { passo, min: Math.floor(min / passo) * passo, max: Math.ceil(max / passo) * passo };
        },
        estremiY() { return [this.passo.min, this.passo.max]; },
        tacche() {
            const { passo, min, max } = this.passo, elenco = [];
            for (let v = min; v <= max + passo / 2; v += passo) elenco.push(Math.round(v * 1000) / 1000);
            return elenco;
        },
        etichetteX() {
            if (!this.tutti.length) return [];
            if (this.perAnno) {
                const n = this.serie[0]?.punti.length ?? 0;
                return [...this.serie[0].punti].sort((a, b) => a.x - b.x).map((p, i) => ({
                    x: this.x(p.x), testo: String(new Date(p.x).getFullYear()), ancora: i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
                }));
            }
            const span = this.maxX - this.minX;
            const f = new Intl.DateTimeFormat('it-IT', span < 2 * 86_400_000 ? { hour: '2-digit', minute: '2-digit' }
                : span < 120 * 86_400_000 ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' });
            const passi = this.L > 520 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];
            return passi.map(t => {
                const valore = this.minX + span * t;
                return { x: this.x(valore), testo: f.format(new Date(valore)), ancora: t === 0 ? 'start' : t === 1 ? 'end' : 'middle' };
            });
        }
    },
    methods: {
        x(v) {
            const span = this.maxX - this.minX || 1;
            return this.sx + ((+v - this.minX) / span) * (this.L - this.sx - this.dx);
        },
        y(v) {
            const [min, max] = this.estremiY;
            return this.sopra + (1 - (v - min) / (max - min)) * (this.altezza - this.sopra - this.sotto);
        },
        /// Etichette dei valori: sopra il punto (sotto se il valore scende); con tanti punti solo primo, ultimo, minimo e massimo.
        etichettePunti(punti, indiceSerie = 0) {
            const ordinati = [...punti].sort((a, b) => a.x - b.x);
            let scelti = ordinati.map((p, i) => i);
            if (ordinati.length > 14) {
                const ys = ordinati.map(p => p.y);
                scelti = [...new Set([0, ordinati.length - 1, ys.indexOf(Math.min(...ys)), ys.indexOf(Math.max(...ys))])];
            }
            // Etichette che non si sovrappongono: si tiene sempre l'ultima, poi a ritroso
            // solo quelle che hanno spazio orizzontale (≈ 6,5 px per carattere) rispetto alla precedente tenuta.
            const larghezza = i => String(this.formatoY(ordinati[i].y)).length * 6.5 + 8;
            const liberi = [];
            for (const i of [...scelti].sort((a, b) => b - a)) {
                const u = liberi[liberi.length - 1];
                if (u === undefined || this.x(ordinati[u].x) - this.x(ordinati[i].x) >= (larghezza(u) + larghezza(i)) / 2) liberi.push(i);
            }
            scelti = liberi.reverse();
            return scelti.map(i => {
                // Con due serie (es. Dosimetro e Scuba): nello stesso giorno il valore più alto sopra, il più basso sotto.
                const p = ordinati[i], prima = ordinati[i - 1];
                const altro = this.serie.length > 1 ? this.serie[1 - indiceSerie]?.punti.find(q => +q.x === +p.x) : null;
                const scende = altro ? (p.y < altro.y || (p.y === altro.y && indiceSerie === 1)) : prima && p.y < prima.y;
                const x = this.x(p.x), y = this.y(p.y);
                return {
                    // Sotto il punto se il livello scende, ma senza finire sull'asse dei tempi (né fuori in alto).
                    chiave: i, valore: p.y, x,
                    y: (scende && y + 16 < this.altezza - this.sotto) || y - 8 < 12 ? y + 16 : y - 8,
                    ancora: x < this.sx + 20 ? 'start' : x > this.L - this.dx - 20 ? 'end' : 'middle'
                };
            });
        },
        ordinati: punti => [...punti].sort((a, b) => a.x - b.x),
        tratti(s) {
            const p = this.ordinati(s.punti);
            return p.slice(1).map((b, i) => {
                const a = p[i];
                const d = `M${this.x(a.x)},${this.y(a.y)}` + (this.gradini ? `H${this.x(b.x)}V${this.y(b.y)}` : `L${this.x(b.x)},${this.y(b.y)}`);
                return { d, colore: s.segmenti[i] ?? s.colore };
            });
        },
        percorso(punti) {
            const ordinati = [...punti].sort((a, b) => a.x - b.x);
            return ordinati.map((p, i) => {
                if (i === 0) return `M${this.x(p.x)},${this.y(p.y)}`;
                return this.gradini
                    ? `H${this.x(p.x)}V${this.y(p.y)}`
                    : `L${this.x(p.x)},${this.y(p.y)}`;
            }).join('');
        }
    }
};

/// Immagine caricata da Supabase Storage (URL firmato) o dalla cartella seed.
export const componenti = {
    Icona, IconaQuadrata, Pagina, TastoAggiorna, Gruppo, Riga, BadgeScadenza, Vuoto, Foglio, CampoTesto, CampoNumero,
    CampoData, CampoScelta, Interruttore, Passo, Azioni, Cronometro, RigaScorrevole, Grafico, GraficoBorsa, Barre, BarreAnni, BarreImpilate, RigaEspandi, SceltaIcona
};
