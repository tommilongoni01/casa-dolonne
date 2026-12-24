// Guide degli impianti: file PDF (manuali e schede tecniche), ognuna legata a un impianto (tabella "documenti").
// Si gestiscono dal menu Guide e compaiono anche nella scheda Documenti dell'impianto.
import { db, salva, elimina, caricaFile, puoModificare, urlFile } from '../store.js';
import * as f from '../format.js';
import { apriAllegato, caricaPdfjs } from '../components.js';
import { COLORE_SEZIONE } from '../icone.js';

/// Categorie delle guide: [id, nome al plurale, nome al singolare].
export const CATEGORIE_GUIDE = [['manuale', 'Manuali', 'Manuale'], ['scheda', 'Schede tecniche', 'Scheda tecnica']];
export const categoriaGuida = d => d.categoria === 'scheda' ? 'scheda' : 'manuale';
export const nomeCategoriaGuida = c => (CATEGORIE_GUIDE.find(([id]) => id === c) ?? CATEGORIE_GUIDE[0])[2];

const ordinaTitoli = (a, b) => a.titolo.localeCompare(b.titolo, 'it', { numeric: true });

/// Impianti di una guida (le guide "generali" stanno solo nel menu Guide).
export const impiantiGuida = d => d.sezioni ?? [];
/// Le guide generali per ora compaiono solo nel menu Guide, non nelle pagine degli impianti.
export const guidaDiImpianto = (d, sezioneId) => !d.prodotto_id && !d.generale && impiantiGuida(d).includes(sezioneId);
/// "Generale" oppure i nomi degli impianti della guida.
export const nomiImpiantiGuida = d => d.generale ? 'Generale'
    : impiantiGuida(d).map(id => db.sezioni.find(s => s.id === id)?.nome).filter(Boolean).join(', ');

/// Guide di un impianto (senza quelle generali), divise per categoria (solo le categorie con almeno una guida).
export function guidePerCategoria(sezioneId) {
    const guide = db.documenti.filter(d => guidaDiImpianto(d, sezioneId)).sort(ordinaTitoli);
    return CATEGORIE_GUIDE
        .map(([id, nome]) => ({ id, nome, guide: guide.filter(g => categoriaGuida(g) === id) }))
        .filter(c => c.guide.length);
}

/// Apre il file nel visore dentro l'app (con Chiudi), così l'app installata non resta bloccata sul PDF.
function apriFile(percorso, nome) { apriAllegato(percorso, nome); }

// ---------------------------------------------------------------------
// Riga di una guida: tocco = apre il PDF; scorrendo, Modifica ed Elimina.
// ---------------------------------------------------------------------
export const RigaDocumento = {
    // conImpianto: mostra anche l'impianto (es. nei risultati della ricerca); conCategoria: anche la categoria.
    // altriImpianti: id dell'impianto del gruppo in cui compare; se la guida vale anche per altri, li elenca.
    // solaLettura: niente Modifica/Elimina scorrendo. conModifica: matita e "Modifica" (menu Guide, che apre il modulo).
    props: { documento: Object, conImpianto: Boolean, conCategoria: Boolean, altriImpianti: String, solaLettura: Boolean, conModifica: Boolean },
    emits: ['modifica'],
    template: `
      <Riga v-if="solaLettura" :icona="icona" :titolo="documento.titolo" :sottotitolo="dettaglio" freccia @click="apriFile(documento.percorso, documento.nome_file || documento.titolo)"/>
      <RigaScorrevole v-else tabella="documenti" :id="documento.id" cosa="la guida" :modificabile="conModifica" @modifica="$emit('modifica', documento)">
        <Riga :icona="icona" :titolo="documento.titolo" :sottotitolo="dettaglio" :freccia="!(conModifica && puoModificare())" @click="apriFile(documento.percorso, documento.nome_file || documento.titolo)">
          <!-- Modifica a portata di tocco (oltre che scorrendo la riga) -->
          <template v-if="conModifica && puoModificare()" #fine>
            <span role="button" tabindex="0" class="pulsante-modifica-riga" aria-label="Modifica la guida"
                  @click.stop="$emit('modifica', documento)" @keydown.enter.stop="$emit('modifica', documento)"><Icona nome="matita" :dimensione="17"/></span>
          </template>
        </Riga>
      </RigaScorrevole>`,
    computed: {
        icona() { return /\.(jpe?g|png|heic|gif)$/i.test(this.documento.nome_file) ? 'foto' : 'documento'; },
        dettaglio() {
            const d = this.documento;
            const impianto = this.conImpianto ? nomiImpiantiGuida(d) : '';
            const categoria = this.conImpianto || this.conCategoria ? nomeCategoriaGuida(categoriaGuida(d)) : '';
            const altri = this.altriImpianti && !d.generale && impiantiGuida(d).length > 1
                ? 'anche ' + impiantiGuida(d).filter(id => id !== this.altriImpianti).map(id => db.sezioni.find(s => s.id === id)?.nome).filter(Boolean).join(', ') : '';
            return [impianto, categoria, altri, d.versione, d.note, f.dimensioneFile(d.dimensione)].filter(Boolean).join(' · ');
        }
    },
    methods: { apriFile, puoModificare }
};

// ---------------------------------------------------------------------
// Nuova guida / modifica: titolo, categoria, data o versione, PDF, impianto, nota.
// ---------------------------------------------------------------------
export const GuidaFoglio = {
    props: { sezioneId: String, guida: Object },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="guida ? 'Modifica guida' : 'Nuova guida'" :conferma-disabilitata="!b.titolo.trim() || (!b.generale && !b.sezioni.length) || (!guida && !file) || caricamento"
              @annulla="$emit('chiudi')" @conferma="salvaGuida">
        <Gruppo>
          <CampoTesto v-model="b.titolo" etichetta="Titolo" segnaposto="Es. Manuale d'uso caldaia"/>
          <CampoScelta v-model="b.categoria" etichetta="Categoria" :opzioni="categorie"/>
          <CampoTesto v-model="b.versione" etichetta="Data o versione" segnaposto="Es. 2026 o rev. 3"/>
        </Gruppo>
        <Gruppo :nota="guida ? 'Caricando un nuovo PDF sostituisci il vecchio.' : ''">
          <label class="riga toccabile azione"><span class="riga-icona"><Icona nome="importa"/></span>
            <span class="riga-testi">
              <span class="riga-titolo">{{ file ? file.name : (guida ? 'Sostituisci il PDF' : 'Scegli il PDF') }}</span>
              <span v-if="!file && guida" class="riga-sottotitolo">{{ guida.nome_file }}</span>
            </span>
            <input type="file" accept="application/pdf,image/*" hidden @change="e => scegliFile(e.target.files[0])">
          </label>
        </Gruppo>
        <Gruppo titolo="Impianti" :nota="b.generale ? 'La guida compare solo nel menu Guide, nel gruppo Generale.' : 'Scegli uno o più impianti.'" nota-sempre>
          <Interruttore v-model="b.generale" etichetta="Generale"/>
          <template v-if="!b.generale">
            <Interruttore v-for="sz in impianti" :key="sz.id" :etichetta="sz.nome" :model-value="b.sezioni.includes(sz.id)"
                          @update:model-value="v => cambiaImpianto(sz.id, v)"/>
          </template>
        </Gruppo>
        <Gruppo titolo="Nota"><CampoTesto v-model="b.note" multilinea segnaposto="Facoltativa: a cosa serve, quando usarla…"/></Gruppo>
        <Gruppo v-if="guida"><Riga distruttiva titolo="Elimina guida" @click="eliminaGuida"/></Gruppo>
      </Foglio>`,
    data() {
        const g = this.guida ?? {};
        return {
            file: null, caricamento: false,
            categorie: CATEGORIE_GUIDE.map(([valore, , nome]) => ({ valore, nome })),
            b: { titolo: g.titolo ?? '', categoria: this.guida ? categoriaGuida(g) : 'manuale',
                 versione: g.versione ?? '', note: g.note ?? '', generale: !!g.generale,
                 sezioni: this.guida ? [...impiantiGuida(g)] : (this.sezioneId ? [this.sezioneId] : []) }
        };
    },
    computed: {
        impianti() { return db.sezioni.slice().sort((a, b) => a.ordine - b.ordine); }
    },
    methods: {
        cambiaImpianto(id, attivo) { this.b.sezioni = attivo ? [...this.b.sezioni, id] : this.b.sezioni.filter(x => x !== id); },
        scegliFile(file) {
            if (!file) return;
            this.file = file;
            if (!this.b.titolo.trim()) this.b.titolo = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        },
        async salvaGuida() {
            this.caricamento = true;
            try {
                // Gli impianti della guida stanno solo in "sezioni" (la vecchia colonna sezione_id non esiste più).
                const sezioni = this.b.generale ? [] : this.impianti.map(s => s.id).filter(id => this.b.sezioni.includes(id));
                const { sezione_id, ...guida } = this.guida ?? {};
                const dati = { ...guida, generale: this.b.generale, sezioni,
                               titolo: this.b.titolo.trim(), categoria: this.b.categoria,
                               versione: this.b.versione.trim(), note: this.b.note.trim() };
                if (this.file) Object.assign(dati, { percorso: await caricaFile(this.file, 'documenti'), nome_file: this.file.name, dimensione: this.file.size, aggiunto: new Date().toISOString() });
                await salva('documenti', dati);
                this.$emit('chiudi');
            } finally { this.caricamento = false; }
        },
        async eliminaGuida() {
            if (!confirm('Eliminare questa guida?')) return;
            await elimina('documenti', this.guida.id);
            this.$emit('chiudi');
        }
    }
};

// ---------------------------------------------------------------------
// Menu Guide: copertine come in Libri e File, filtro per tipo e per impianto, ricerca, aperte di recente.
// ---------------------------------------------------------------------
const CHIAVE_RECENTI = 'casaDolonne.guideRecenti';
const leggiRecenti = () => { try { return JSON.parse(localStorage.getItem(CHIAVE_RECENTI) ?? '[]'); } catch { return []; } };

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

/// Copertina di una guida (pagina Guide e scaffale dell'impianto): prima pagina vera del PDF, tipo nel colore dell'impianto.
/// conImpianto: sotto il titolo anche l'impianto. modifica: oscilla e il tocco apre il modulo (pagina Guide);
/// senza "modifica" chi può modificare ha la matita sulla copertina (scaffale dell'impianto).
export const CopertinaGuida = {
    props: { documento: Object, conImpianto: Boolean, modifica: Boolean, matita: { type: Boolean, default: true } },
    emits: ['modifica', 'apri'],
    template: `
      <div class="copertina-guida" :class="{ oscilla: modifica }" ref="radice" :style="{ '--c': colore }">
        <button type="button" class="copertina-apri" @click="tocca">
          <span class="copertina-immagine" :class="{ pronta: !!immagine }">
            <img v-if="immagine" :src="immagine" alt="" @error="immagine = ''">
            <Icona v-else :nome="iconaVuota" :dimensione="30"/>
            <span class="copertina-categoria">{{ categoria }}</span>
          </span>
          <span class="copertina-titolo">{{ documento.titolo }}</span>
          <span v-if="dettaglio" class="copertina-dettaglio">{{ dettaglio }}</span>
        </button>
        <button v-if="modifica || (matita && puoModificare())" type="button" class="copertina-modifica" aria-label="Modifica la guida" @click="$emit('modifica', documento)">
          <Icona nome="matita" :dimensione="15"/>
        </button>
      </div>`,
    data() { return { immagine: '' }; },
    computed: {
        sezione() { return this.documento.generale ? null : db.sezioni.find(s => impiantiGuida(this.documento).includes(s.id)) ?? null; },
        colore() { return this.sezione ? (COLORE_SEZIONE[this.sezione.icona] ?? 'var(--accento)') : '#8E8E93'; },
        iconaVuota() { return this.sezione?.icona || 'documento'; },
        categoria() { return nomeCategoriaGuida(categoriaGuida(this.documento)); },
        dettaglio() {
            const d = this.documento;
            return (this.conImpianto ? [d.generale ? 'Generale' : nomiImpiantiGuida(d), f.dimensioneFile(d.dimensione)] : [d.versione])
                .filter(Boolean).join(' · ');
        }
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
    methods: {
        puoModificare,
        tocca() {
            if (this.modifica) { this.$emit('modifica', this.documento); return; }
            this.$emit('apri', this.documento);
            apriAllegato(this.documento.percorso, this.documento.nome_file || this.documento.titolo);
        }
    }
};

export const GuideElenco = {
    components: { CopertinaGuida },
    template: `
      <Pagina titolo="Guide" grande :con-indietro="false">
        <template #azioni>
          <button v-if="puoModificare() && tutte.length" class="pulsante-barra" :style="{ fontWeight: modifica ? 600 : null }" @click="modifica = !modifica">{{ modifica ? 'Fine' : 'Modifica' }}</button>
          <button v-if="puoModificare()" class="pulsante-barra" @click="foglio = {}" aria-label="Nuova guida"><Icona nome="piu"/></button>
        </template>
        <Vuoto v-if="!tutte.length" icona="libro" colore="var(--blu)" titolo="Nessuna guida"
               testo="Carica manuali e schede tecniche in PDF: li ritrovi qui e nella pagina di ogni impianto."
               :azione="puoModificare() ? 'Nuova guida' : ''" @azione="foglio = {}"/>
        <template v-else>
          <label class="campo-ricerca"><Icona nome="ricerca" :dimensione="18"/><input v-model="cerca" type="search" placeholder="Cerca una guida"></label>
          <div class="segmenti">
            <button v-for="[id, nome] in filtri" :key="id" :class="{ attivo: filtro === id }" @click="filtro = id">{{ nome }}</button>
          </div>
          <!-- Pillole degli impianti, come i filtri di Libri -->
          <div class="pillole-filtro">
            <button v-for="p in pillole" :key="p.id" type="button" :class="{ attiva: impianto === p.id }" :style="{ '--c': p.colore }" @click="impianto = p.id">
              <i v-if="p.id !== 'tutti'"></i>{{ p.nome }}
            </button>
          </div>
          <p v-if="modifica" class="gruppo-nota nota-modifica">Tocca una guida per modificarla o eliminarla.</p>

          <section v-if="recenti.length" class="sezione-guide">
            <h2 class="gruppo-titolo">Aperte di recente</h2>
            <div class="griglia-guide">
              <CopertinaGuida v-for="d in recenti" :key="'r' + d.id" :documento="d" con-impianto :matita="false" :modifica="modifica" @apri="ricorda" @modifica="d => foglio = { guida: d }"/>
            </div>
          </section>
          <section v-for="g in gruppi" :key="g.id" class="sezione-guide">
            <h2 v-if="gruppi.length > 1 || recenti.length" class="gruppo-titolo"><span class="titolo-impianto"><i :style="{ background: g.colore }"></i>{{ g.nome }}</span></h2>
            <div class="griglia-guide">
              <CopertinaGuida v-for="d in g.guide" :key="d.id" :documento="d" con-impianto :matita="false" :modifica="modifica" @apri="ricorda" @modifica="d => foglio = { guida: d }"/>
            </div>
          </section>
          <Vuoto v-if="!gruppi.length" compatto icona="ricerca" titolo="Nessuna guida trovata"/>
        </template>
        <GuidaFoglio v-if="foglio" :guida="foglio.guida" @chiudi="foglio = null"/>
      </Pagina>`,
    data() {
        return { foglio: null, filtro: 'tutte', impianto: 'tutti', cerca: '', modifica: false, idRecenti: leggiRecenti(),
                 filtri: [['tutte', 'Tutte'], ...CATEGORIE_GUIDE.map(([id, nome]) => [id, nome])] };
    },
    computed: {
        /// Le guide degli impianti (le schede tecniche dei prodotti restano nel Magazzino).
        tutte() { return db.documenti.filter(d => !d.prodotto_id); },
        orfana() { return d => !d.generale && !impiantiGuida(d).some(id => db.sezioni.some(s => s.id === id)); },
        /// Solo gli impianti che hanno almeno una guida.
        pillole() {
            const p = [{ id: 'tutti', nome: 'Tutti' }];
            if (this.tutte.some(d => d.generale)) p.push({ id: 'generale', nome: 'Generale', colore: '#8E8E93' });
            for (const s of db.sezioni.slice().sort((a, b) => a.ordine - b.ordine))
                if (this.tutte.some(d => !d.generale && impiantiGuida(d).includes(s.id))) p.push({ id: s.id, nome: s.nome, colore: COLORE_SEZIONE[s.icona] ?? 'var(--accento)' });
            if (this.tutte.some(this.orfana)) p.push({ id: 'nessuno', nome: 'Senza impianto', colore: 'var(--terziario)' });
            return p;
        },
        scelte() {
            const testo = this.cerca.trim().toLowerCase();
            return this.tutte
                .filter(d => this.filtro === 'tutte' || categoriaGuida(d) === this.filtro)
                .filter(d => !testo || [d.titolo, d.versione, d.note, d.nome_file].some(t => (t ?? '').toLowerCase().includes(testo)))
                .sort(ordinaTitoli);
        },
        /// Le ultime 4 aperte su questo dispositivo, solo nella vista completa.
        recenti() {
            if (this.cerca.trim() || this.impianto !== 'tutti' || this.filtro !== 'tutte') return [];
            return this.idRecenti.map(id => this.tutte.find(d => d.id === id)).filter(Boolean).slice(0, 4);
        },
        gruppi() {
            const scelte = this.scelte;
            // Prima le guide generali, poi un gruppo per impianto (una guida di più impianti compare in ognuno).
            const gruppi = [{ id: 'generale', nome: 'Generale', colore: '#8E8E93', guide: scelte.filter(d => d.generale) },
                ...db.sezioni.slice().sort((a, b) => a.ordine - b.ordine)
                    .map(s => ({ id: s.id, nome: s.nome, colore: COLORE_SEZIONE[s.icona] ?? 'var(--accento)', guide: scelte.filter(d => !d.generale && impiantiGuida(d).includes(s.id)) }))];
            gruppi.push({ id: 'nessuno', nome: 'Senza impianto', colore: 'var(--terziario)', guide: scelte.filter(this.orfana) });
            return gruppi.filter(g => g.guide.length && (this.impianto === 'tutti' || g.id === this.impianto));
        }
    },
    watch: { tutte() { if (!this.tutte.length) this.modifica = false; } },
    methods: {
        puoModificare,
        /// Guida aperta: in cima tra le "Aperte di recente" (su questo dispositivo).
        ricorda(d) {
            this.idRecenti = [d.id, ...this.idRecenti.filter(id => id !== d.id)].slice(0, 8);
            localStorage.setItem(CHIAVE_RECENTI, JSON.stringify(this.idRecenti));
        }
    }
};

/// Riduce le foto a un lato massimo di 2000 px in JPEG, per contenere lo spazio occupato.
export async function riduciFoto(file) {
    try {
        const immagine = await createImageBitmap(file);
        const fattore = Math.min(1, 2000 / Math.max(immagine.width, immagine.height));
        const tela = document.createElement('canvas');
        tela.width = Math.round(immagine.width * fattore); tela.height = Math.round(immagine.height * fattore);
        tela.getContext('2d').drawImage(immagine, 0, 0, tela.width, tela.height);
        const blob = await new Promise(r => tela.toBlob(r, 'image/jpeg', 0.82));
        return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch {
        return file;
    }
}

export const componentiManuale = { RigaDocumento, GuidaFoglio };
