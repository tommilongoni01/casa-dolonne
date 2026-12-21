// Carta d'identità dell'impianto: gli apparecchi (marca, modello, matricola, anno, installatore),
// la foto della targhetta e la garanzia con la sua scadenza (avviso 60 giorni prima, vedi logic.js).
import { db, salva, elimina, caricaFile, puoModificare } from '../store.js';
import { riduciFoto } from './manuale.js';
import { apriAllegato } from '../components.js';
import * as f from '../format.js';

export const GIORNI_AVVISO_GARANZIA = 60;

export const apparecchiDi = sezioneId => (db.apparecchi ?? []).filter(a => a.sezione_id === sezioneId)
    .sort((a, b) => (a.ordine ?? 0) - (b.ordine ?? 0) || String(a.nome).localeCompare(String(b.nome)));

/// Stato della garanzia: { testo, stato: 'ok' | 'inScadenza' | 'scaduta' | '' }.
export function statoGaranzia(a) {
    if (!a.garanzia_fino) return { testo: '', stato: '' };
    const giorni = f.giorniTra(new Date(), a.garanzia_fino);
    if (giorni < 0) return { testo: 'Garanzia scaduta ' + f.art('il', f.dataBreve(a.garanzia_fino)), stato: 'scaduta' };
    return { testo: 'In garanzia fino ' + f.art('al', f.dataBreve(a.garanzia_fino)), stato: giorni <= GIORNI_AVVISO_GARANZIA ? 'inScadenza' : 'ok' };
}

/// Scheda di un apparecchio: in sola lettura per chi non modifica, altrimenti modulo completo.
const ApparecchioFoglio = {
    props: { apparecchio: Object, sezioneId: String },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="apparecchio ? (modifica ? 'Modifica apparecchio' : apparecchio.nome || 'Apparecchio') : 'Nuovo apparecchio'"
              :solo-chiudi="!modifica" :conferma-disabilitata="!b.nome.trim() || caricamento" @annulla="$emit('chiudi')" @conferma="conferma">
        <template v-if="modifica">
          <Gruppo>
            <CampoTesto v-model="b.nome" etichetta="Nome" segnaposto="Es. Unità esterna"/>
            <CampoTesto v-model="b.marca" etichetta="Marca"/>
            <CampoTesto v-model="b.modello" etichetta="Modello"/>
            <CampoTesto v-model="b.matricola" etichetta="Matricola"/>
            <CampoNumero v-model="b.anno" etichetta="Anno"/>
          </Gruppo>
          <Gruppo titolo="Installazione">
            <CampoTesto v-model="b.installatore" etichetta="Installatore"/>
            <CampoData v-model="b.installato_il" etichetta="Installato il"/>
          </Gruppo>
          <Gruppo titolo="Garanzia" :nota="'L’avviso arriva ' + GIORNI_AVVISO_GARANZIA + ' giorni prima della scadenza.'">
            <CampoData v-model="b.garanzia_fino" etichetta="Fino al" senza-oggi/>
          </Gruppo>
        </template>
        <template v-else>
          <Gruppo>
            <Riga v-for="r in righe" :key="r[0]" :titolo="r[0]" :valore="r[1]"/>
          </Gruppo>
        </template>
        <Gruppo titolo="Targhetta e documenti" :nota="modifica ? 'Foto della targhetta, certificato di garanzia, dichiarazione di conformità…' : ''">
          <Riga v-for="(a, k) in b.allegati" :key="a.percorso" :icona="/\\.pdf$/i.test(a.nome) ? 'documento' : 'foto'" :titolo="a.nome" freccia
                @click="apriAllegato(a.percorso, a.nome)">
            <template v-if="modifica" #fine><button type="button" class="scollega" @click.stop="b.allegati.splice(k, 1)" aria-label="Togli allegato">−</button></template>
          </Riga>
          <Riga v-if="!modifica && !b.allegati.length" titolo="Nessun documento" class="secondario"/>
          <label v-if="modifica" class="riga toccabile azione"><span class="riga-icona"><Icona nome="graffetta"/></span>
            <span class="riga-testi">{{ caricamento ? 'Caricamento…' : 'Allega foto o PDF' }}</span>
            <input type="file" multiple accept="image/*,application/pdf" hidden @change="allega">
          </label>
        </Gruppo>
        <Gruppo v-if="!modifica && b.note" titolo="Note"><div class="riga testo-descrizione">{{ b.note }}</div></Gruppo>
        <Gruppo v-if="modifica" titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="Note"/></Gruppo>
        <Gruppo v-if="modifica && apparecchio"><Riga distruttiva titolo="Elimina apparecchio" @click="eliminaApparecchio"/></Gruppo>
      </Foglio>`,
    data() {
        const a = this.apparecchio ?? {};
        return { caricamento: false, GIORNI_AVVISO_GARANZIA, b: {
            nome: a.nome ?? '', marca: a.marca ?? '', modello: a.modello ?? '', matricola: a.matricola ?? '', anno: a.anno ?? null,
            installatore: a.installatore ?? '', installato_il: a.installato_il ?? null, garanzia_fino: a.garanzia_fino ?? null,
            allegati: [...(a.allegati ?? [])], note: a.note ?? ''
        } };
    },
    computed: {
        modifica() { return puoModificare(); },
        righe() {
            const a = this.b;
            return [['Marca', a.marca], ['Modello', a.modello], ['Matricola', a.matricola], ['Anno', a.anno ? String(a.anno) : ''],
                    ['Installatore', a.installatore], ['Installato', a.installato_il ? f.data(a.installato_il) : ''],
                    ['Garanzia', a.garanzia_fino ? 'fino ' + f.art('al', f.data(a.garanzia_fino)) : '']].filter(r => r[1]);
        }
    },
    methods: {
        apriAllegato,
        async allega(e) {
            this.caricamento = true;
            try {
                for (const file of e.target.files) {
                    const daCaricare = file.type.startsWith('image/') ? await riduciFoto(file) : file;
                    this.b.allegati.push({ percorso: await caricaFile(daCaricare, 'apparecchi'), nome: file.name });
                }
            } catch (err) { alert('Caricamento non riuscito: ' + (err?.message ?? err)); }
            finally { this.caricamento = false; e.target.value = ''; }
        },
        async conferma() {
            const t = v => (v ?? '').trim();
            await salva('apparecchi', { ...(this.apparecchio ?? { sezione_id: this.sezioneId, ordine: apparecchiDi(this.sezioneId).length }),
                ...this.b, nome: t(this.b.nome), marca: t(this.b.marca), modello: t(this.b.modello), matricola: t(this.b.matricola),
                installatore: t(this.b.installatore), note: t(this.b.note) });
            this.$emit('chiudi');
        },
        async eliminaApparecchio() {
            if (!confirm('Eliminare l’apparecchio?')) return;
            await elimina('apparecchi', this.apparecchio.id);
            this.$emit('chiudi');
        }
    }
};

/// Sezione "Carta d'identità" nella pagina dell'impianto.
export const ApparecchiImpianto = {
    components: { ApparecchioFoglio },
    props: { sezione: Object },
    template: `
      <template v-if="elenco.length || puoModificare()">
        <div class="titolo-sezione"><h2>Carta d’identità</h2></div>
        <Gruppo class="gruppo-sezione">
          <Riga v-for="a in elenco" :key="a.id" icona="sigillo" :titolo="a.nome || [a.marca, a.modello].filter(Boolean).join(' ')"
                :sottotitolo="sottotitolo(a)" freccia @click="aperto = a">
            <template v-if="g(a).stato === 'inScadenza' || g(a).stato === 'scaduta'" #fine>
              <span class="badge-garanzia" :class="'stato-' + g(a).stato">{{ g(a).stato === 'scaduta' ? 'Scaduta' : 'Garanzia' }}</span>
            </template>
          </Riga>
          <Riga v-if="puoModificare()" azione icona="piuCerchio" :titolo="elenco.length ? 'Aggiungi apparecchio' : 'Aggiungi marca, modello e garanzia'" @click="aperto = {}"/>
        </Gruppo>
      </template>
      <ApparecchioFoglio v-if="aperto" :apparecchio="aperto.id ? aperto : null" :sezione-id="sezione.id" @chiudi="aperto = null"/>`,
    data() { return { aperto: null }; },
    computed: { elenco() { return apparecchiDi(this.sezione.id); } },
    methods: {
        puoModificare, g: statoGaranzia,
        sottotitolo(a) {
            const nome = a.nome ? [a.marca, a.modello].filter(Boolean).join(' ') : '';
            return [nome, a.matricola ? 'Matr. ' + a.matricola : '', statoGaranzia(a).testo].filter(Boolean).join(' · ');
        }
    }
};
