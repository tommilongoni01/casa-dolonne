// Guide degli impianti: file PDF divisi per categoria, collegabili alle operazioni (tabella "documenti").
import { db, salva, elimina, caricaFile, urlFile, puoModificare } from '../store.js';
import * as f from '../format.js';

/// Categorie delle guide, uguali per tutti gli impianti (nell'ordine in cui compaiono).
export const CATEGORIE_GUIDE = [
    ['uso', 'Uso quotidiano'],
    ['manutenzione', 'Manutenzione'],
    ['schede', 'Schede tecniche'],
    ['schemi', 'Schemi e impianto'],
    ['certificazioni', 'Certificazioni e garanzie']
];
const NOMI_CATEGORIE = Object.fromEntries(CATEGORIE_GUIDE);
export const nomeCategoriaGuida = c => NOMI_CATEGORIE[c] ?? 'Schede tecniche';

const ordinaTitoli = (a, b) => a.titolo.localeCompare(b.titolo, 'it', { numeric: true });

/// Guide di un impianto, divise per categoria (solo le categorie con almeno una guida).
export function guidePerCategoria(sezioneId) {
    const guide = db.documenti.filter(d => d.sezione_id === sezioneId).sort(ordinaTitoli);
    return CATEGORIE_GUIDE
        .map(([id, nome]) => ({ id, nome, guide: guide.filter(g => (NOMI_CATEGORIE[g.categoria] ? g.categoria : 'schede') === id) }))
        .filter(c => c.guide.length);
}

/// Guide collegate a un'operazione.
export const guideOperazione = o => db.documenti.filter(d => (d.operazioni ?? []).includes(o.id)).sort(ordinaTitoli);

/// Apre un file in una nuova finestra (aperta subito, nel gesto del tocco, poi le si assegna l'indirizzo firmato).
async function apriFile(percorso) {
    const finestra = window.open('', '_blank');
    const url = await urlFile(percorso);
    if (finestra) finestra.location = url; else location.href = url;
}

// ---------------------------------------------------------------------
// Riga di una guida: tocco = apre il PDF; scorrendo, Modifica ed Elimina.
// ---------------------------------------------------------------------
export const RigaDocumento = {
    // operazione: nella pagina di un'operazione il "−" scollega la guida (senza eliminarla).
    props: { documento: Object, conImpianto: Boolean, operazione: String },
    emits: ['modifica'],
    template: `
      <Riga v-if="operazione" :icona="icona" :titolo="documento.titolo" :sottotitolo="dettaglio" freccia @click="apriFile(documento.percorso)">
        <template v-if="puoModificare()" #fine>
          <button type="button" class="scollega" @click.stop="scollega" :aria-label="'Scollega ' + documento.titolo">−</button>
        </template>
      </Riga>
      <RigaScorrevole v-else tabella="documenti" :id="documento.id" cosa="la guida" @modifica="$emit('modifica', documento)">
        <Riga :icona="icona" :titolo="documento.titolo" :sottotitolo="dettaglio" freccia @click="apriFile(documento.percorso)"/>
      </RigaScorrevole>`,
    computed: {
        icona() { return /\.(jpe?g|png|heic|gif)$/i.test(this.documento.nome_file) ? 'foto' : 'documento'; },
        dettaglio() {
            const d = this.documento;
            const impianto = this.conImpianto ? db.sezioni.find(s => s.id === d.sezione_id)?.nome : '';
            return [impianto, this.conImpianto ? nomeCategoriaGuida(d.categoria) : '', d.versione, d.note, f.dimensioneFile(d.dimensione)].filter(Boolean).join(' · ');
        }
    },
    methods: {
        apriFile, puoModificare,
        async scollega() {
            if (!confirm(`Scollegare "${this.documento.titolo}" da questa operazione? La guida resta nei documenti dell'impianto.`)) return;
            await salva('documenti', { ...this.documento, operazioni: (this.documento.operazioni ?? []).filter(id => id !== this.operazione) });
        }
    }
};

// ---------------------------------------------------------------------
// Nuova guida / modifica: titolo, categoria, data o versione, PDF, operazioni collegate, nota.
// ---------------------------------------------------------------------
export const GuidaFoglio = {
    props: { sezioneId: String, guida: Object, operazioneIniziale: String },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="guida ? 'Modifica guida' : 'Nuova guida'" :conferma-disabilitata="!b.titolo.trim() || (!guida && !file) || caricamento"
              @annulla="$emit('chiudi')" @conferma="salvaGuida">
        <Gruppo>
          <CampoTesto v-model="b.titolo" etichetta="Titolo" segnaposto="Es. Pulizia del bruciatore"/>
          <CampoScelta v-model="b.categoria" etichetta="Categoria" :opzioni="categorie"/>
          <CampoTesto v-model="b.versione" etichetta="Data o versione" segnaposto="Es. 2026 o rev. 3"/>
        </Gruppo>
        <Gruppo :nota="guida ? 'Caricando un nuovo PDF sostituisci il vecchio: i collegamenti alle operazioni restano.' : ''">
          <label class="riga toccabile azione"><span class="riga-icona"><Icona nome="importa"/></span>
            <span class="riga-testi">
              <span class="riga-titolo">{{ file ? file.name : (guida ? 'Sostituisci il PDF' : 'Scegli il PDF') }}</span>
              <span v-if="!file && guida" class="riga-sottotitolo">{{ guida.nome_file }}</span>
            </span>
            <input type="file" accept="application/pdf,image/*" hidden @change="e => scegliFile(e.target.files[0])">
          </label>
        </Gruppo>
        <Gruppo v-if="operazioni.length" titolo="Operazioni collegate" nota="La guida compare anche nella pagina di queste operazioni.">
          <Interruttore v-for="o in operazioni" :key="o.id" :etichetta="o.titolo" :model-value="b.operazioni.includes(o.id)"
                        @update:model-value="v => cambiaOperazione(o.id, v)"/>
        </Gruppo>
        <Gruppo titolo="Nota"><CampoTesto v-model="b.note" multilinea segnaposto="Facoltativa: a cosa serve, quando usarla…"/></Gruppo>
        <Gruppo v-if="guida"><Riga distruttiva titolo="Elimina guida" @click="eliminaGuida"/></Gruppo>
      </Foglio>`,
    data() {
        const g = this.guida ?? {};
        return {
            file: null, caricamento: false,
            categorie: CATEGORIE_GUIDE.map(([valore, nome]) => ({ valore, nome })),
            b: { titolo: g.titolo ?? '', categoria: NOMI_CATEGORIE[g.categoria] ? g.categoria : (this.guida ? 'schede' : 'uso'),
                 versione: g.versione ?? '', note: g.note ?? '',
                 operazioni: [...(g.operazioni ?? (this.operazioneIniziale ? [this.operazioneIniziale] : []))] }
        };
    },
    computed: {
        impianto() { return this.guida?.sezione_id ?? this.sezioneId; },
        operazioni() { return db.operazioni.filter(o => o.sezione_id === this.impianto).sort((a, b) => a.ordine - b.ordine); }
    },
    methods: {
        scegliFile(file) {
            if (!file) return;
            this.file = file;
            if (!this.b.titolo.trim()) this.b.titolo = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        },
        cambiaOperazione(id, attiva) { this.b.operazioni = attiva ? [...this.b.operazioni, id] : this.b.operazioni.filter(x => x !== id); },
        async salvaGuida() {
            this.caricamento = true;
            try {
                const dati = { ...(this.guida ?? {}), sezione_id: this.impianto, titolo: this.b.titolo.trim(), categoria: this.b.categoria,
                               versione: this.b.versione.trim(), note: this.b.note.trim(), operazioni: this.b.operazioni };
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
