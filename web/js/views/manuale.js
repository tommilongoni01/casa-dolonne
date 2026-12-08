// Guide degli impianti: file PDF (manuali e schede tecniche), ognuna legata a un impianto (tabella "documenti").
// Si gestiscono dal menu Guide e compaiono anche nella scheda Documenti dell'impianto.
import { db, salva, elimina, caricaFile, puoModificare } from '../store.js';
import * as f from '../format.js';
import { apriAllegato } from '../components.js';

/// Categorie delle guide. Le categorie di prima (uso, manutenzione, schemi, certificazioni) contano come
/// manuali, le "schede" come schede tecniche.
export const CATEGORIE_GUIDE = [['manuale', 'Manuali', 'Manuale'], ['scheda', 'Schede tecniche', 'Scheda tecnica']];
export const categoriaGuida = d => (d.categoria === 'scheda' || d.categoria === 'schede') ? 'scheda' : 'manuale';
export const nomeCategoriaGuida = c => (CATEGORIE_GUIDE.find(([id]) => id === (c === 'schede' ? 'scheda' : c)) ?? CATEGORIE_GUIDE[0])[2];

const ordinaTitoli = (a, b) => a.titolo.localeCompare(b.titolo, 'it', { numeric: true });

/// Guide di un impianto, divise per categoria (solo le categorie con almeno una guida).
export function guidePerCategoria(sezioneId) {
    const guide = db.documenti.filter(d => d.sezione_id === sezioneId && !d.prodotto_id).sort(ordinaTitoli);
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
    props: { documento: Object, conImpianto: Boolean, conCategoria: Boolean },
    emits: ['modifica'],
    template: `
      <RigaScorrevole tabella="documenti" :id="documento.id" cosa="la guida" @modifica="$emit('modifica', documento)">
        <Riga :icona="icona" :titolo="documento.titolo" :sottotitolo="dettaglio" freccia @click="apriFile(documento.percorso, documento.nome_file || documento.titolo)"/>
      </RigaScorrevole>`,
    computed: {
        icona() { return /\.(jpe?g|png|heic|gif)$/i.test(this.documento.nome_file) ? 'foto' : 'documento'; },
        dettaglio() {
            const d = this.documento;
            const impianto = this.conImpianto ? db.sezioni.find(s => s.id === d.sezione_id)?.nome : '';
            const categoria = this.conImpianto || this.conCategoria ? nomeCategoriaGuida(categoriaGuida(d)) : '';
            return [impianto, categoria, d.versione, d.note, f.dimensioneFile(d.dimensione)].filter(Boolean).join(' · ');
        }
    },
    methods: { apriFile }
};

// ---------------------------------------------------------------------
// Nuova guida / modifica: titolo, categoria, data o versione, PDF, impianto, nota.
// ---------------------------------------------------------------------
export const GuidaFoglio = {
    props: { sezioneId: String, guida: Object },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="guida ? 'Modifica guida' : 'Nuova guida'" :conferma-disabilitata="!b.titolo.trim() || !b.sezione_id || (!guida && !file) || caricamento"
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
        <Gruppo>
          <CampoScelta v-model="b.sezione_id" etichetta="Impianto" :opzioni="impianti"/>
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
                 versione: g.versione ?? '', note: g.note ?? '', sezione_id: g.sezione_id ?? this.sezioneId ?? null }
        };
    },
    computed: {
        impianti() {
            const elenco = db.sezioni.slice().sort((a, b) => a.ordine - b.ordine).map(s => ({ valore: s.id, nome: s.nome }));
            return this.b.sezione_id ? elenco : [{ valore: null, nome: 'Scegli' }, ...elenco];
        }
    },
    methods: {
        scegliFile(file) {
            if (!file) return;
            this.file = file;
            if (!this.b.titolo.trim()) this.b.titolo = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        },
        async salvaGuida() {
            this.caricamento = true;
            try {
                const dati = { ...(this.guida ?? {}), sezione_id: this.b.sezione_id, titolo: this.b.titolo.trim(), categoria: this.b.categoria,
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
// Menu Guide: tutte le guide divise per impianto, con filtro per categoria e ricerca.
// ---------------------------------------------------------------------
export const GuideElenco = {
    template: `
      <Pagina titolo="Guide" grande :con-indietro="false">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="foglio = {}" aria-label="Nuova guida"><Icona nome="piu"/></button>
        </template>
        <Vuoto v-if="!tutte.length" icona="libro" colore="var(--blu)" titolo="Nessuna guida"
               testo="Carica manuali e schede tecniche in PDF: li ritrovi qui e nella pagina di ogni impianto."
               :azione="puoModificare() ? 'Nuova guida' : ''" @azione="foglio = {}"/>
        <template v-else>
          <div class="segmenti segmenti-guide">
            <button v-for="[id, nome] in filtri" :key="id" :class="{ attivo: filtro === id }" @click="filtro = id">{{ nome }}</button>
          </div>
          <div class="ricerca-guide"><Icona nome="ricerca" :dimensione="16"/><input v-model="cerca" type="search" placeholder="Cerca una guida"></div>
          <Gruppo v-for="g in gruppi" :key="g.id" :titolo="g.nome">
            <RigaDocumento v-for="d in g.guide" :key="d.id" :documento="d" con-categoria @modifica="d => foglio = { guida: d }"/>
          </Gruppo>
          <Vuoto v-if="!gruppi.length" compatto icona="ricerca" titolo="Nessuna guida trovata"/>
        </template>
        <GuidaFoglio v-if="foglio" :guida="foglio.guida" @chiudi="foglio = null"/>
      </Pagina>`,
    data() { return { foglio: null, filtro: 'tutte', cerca: '', filtri: [['tutte', 'Tutte'], ...CATEGORIE_GUIDE.map(([id, nome]) => [id, nome])] }; },
    computed: {
        /// Le guide degli impianti (le schede tecniche dei prodotti restano nel Magazzino).
        tutte() { return db.documenti.filter(d => !d.prodotto_id); },
        gruppi() {
            const testo = this.cerca.trim().toLowerCase();
            const scelte = this.tutte
                .filter(d => this.filtro === 'tutte' || categoriaGuida(d) === this.filtro)
                .filter(d => !testo || [d.titolo, d.versione, d.note].some(t => (t ?? '').toLowerCase().includes(testo)))
                .sort(ordinaTitoli);
            const gruppi = db.sezioni.slice().sort((a, b) => a.ordine - b.ordine)
                .map(s => ({ id: s.id, nome: s.nome, guide: scelte.filter(d => d.sezione_id === s.id) }));
            gruppi.push({ id: 'nessuno', nome: 'Senza impianto', guide: scelte.filter(d => !db.sezioni.some(s => s.id === d.sezione_id)) });
            return gruppi.filter(g => g.guide.length);
        }
    },
    methods: { puoModificare }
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
