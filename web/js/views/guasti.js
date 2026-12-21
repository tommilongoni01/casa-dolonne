// Guasti: segnalazioni aperte e risolte di un impianto, con foto.
// Chiunque della famiglia (anche in sola lettura) può segnalare un guasto e segnarlo risolto;
// solo gli editor possono eliminarlo (vedi supabase/aggiornamento-43-guasti.sql).
import { db, stato, salva, elimina, caricaFile, puoModificare } from '../store.js';
import { riduciFoto } from './manuale.js';
import { apriAllegato } from '../components.js';
import * as f from '../format.js';
import { controllaSubito } from '../notifiche.js';

/// Guasti di un impianto: prima gli aperti (dal più recente), poi i risolti.
export const guastiDi = sezioneId => (db.guasti ?? []).filter(g => g.sezione_id === sezioneId)
    .sort((a, b) => (a.stato === 'aperto') !== (b.stato === 'aperto') ? (a.stato === 'aperto' ? -1 : 1) : String(b.aperto_il).localeCompare(String(a.aperto_il)));

const nomeMembro = () => stato.membro?.nome || stato.utente?.email || '';

/// Foglio per segnalare un guasto o vederne uno (con "Segna risolto").
export const GuastoFoglio = {
    props: { guasto: Object, sezioneId: String },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="guasto ? (guasto.stato === 'risolto' ? 'Guasto risolto' : 'Guasto aperto') : 'Segnala un guasto'"
              :conferma-disabilitata="!b.titolo.trim() || caricamento" @annulla="$emit('chiudi')" @conferma="conferma">
        <Gruppo :nota="guasto ? 'Segnalato da ' + (guasto.aperto_da || 'un familiare') + ' ' + f.art('il', f.data(guasto.aperto_il)) + '.' : 'La segnalazione arriva a tutta la famiglia. Aggiungi una foto se aiuta a capire.'">
          <CampoTesto v-model="b.titolo" segnaposto="Cosa non va (es. perdita sotto il lavandino)"/>
          <CampoTesto v-model="b.descrizione" multilinea segnaposto="Dettagli: dove, da quando, cosa hai già provato…"/>
        </Gruppo>
        <Gruppo titolo="Foto">
          <Riga v-for="(a, k) in b.allegati" :key="a.percorso" icona="foto" :titolo="a.nome" freccia @click="apriAllegato(a.percorso, a.nome)">
            <template #fine><button type="button" class="scollega" @click.stop="b.allegati.splice(k, 1)" aria-label="Togli foto">−</button></template>
          </Riga>
          <label class="riga toccabile azione"><span class="riga-icona"><Icona nome="foto"/></span>
            <span class="riga-testi">{{ caricamento ? 'Caricamento…' : 'Aggiungi foto' }}</span>
            <input type="file" multiple accept="image/*" hidden @change="allega">
          </label>
        </Gruppo>
        <Gruppo v-if="guasto" titolo="Soluzione" :nota="guasto.stato === 'risolto' ? 'Risolto da ' + (guasto.risolto_da || 'un familiare') + ' ' + f.art('il', f.data(guasto.risolto_il)) + '.' : ''">
          <CampoTesto v-model="b.soluzione" multilinea segnaposto="Com’è stato risolto (facoltativo)"/>
          <Riga v-if="guasto.stato === 'aperto'" azione icona="spunta" titolo="Segna risolto" @click="risolvi(true)"/>
          <Riga v-else azione icona="avviso" titolo="Riapri il guasto" @click="risolvi(false)"/>
        </Gruppo>
        <Gruppo v-if="guasto && puoModificare()"><Riga distruttiva titolo="Elimina segnalazione" @click="eliminaGuasto"/></Gruppo>
      </Foglio>`,
    data() {
        const g = this.guasto ?? {};
        return { caricamento: false, b: { titolo: g.titolo ?? '', descrizione: g.descrizione ?? '', soluzione: g.soluzione ?? '', allegati: [...(g.allegati ?? [])] } };
    },
    methods: {
        apriAllegato, puoModificare,
        async allega(e) {
            this.caricamento = true;
            try {
                for (const file of e.target.files) this.b.allegati.push({ percorso: await caricaFile(await riduciFoto(file), 'guasti'), nome: file.name });
            } catch (err) { alert('Caricamento non riuscito: ' + (err?.message ?? err)); }
            finally { this.caricamento = false; e.target.value = ''; }
        },
        campi() {
            return { titolo: this.b.titolo.trim(), descrizione: this.b.descrizione.trim(), soluzione: this.b.soluzione.trim(), allegati: this.b.allegati };
        },
        async conferma() {
            if (this.guasto) await salva('guasti', { ...this.guasto, ...this.campi() });
            else await salva('guasti', { sezione_id: this.sezioneId, stato: 'aperto', aperto_il: new Date().toISOString(),
                                         aperto_da: nomeMembro(), aperto_email: stato.utente?.email ?? '', ...this.campi() });
            if (!this.guasto && stato.modo === 'supabase') controllaSubito();   // notifica alla famiglia subito
            this.$emit('chiudi');
        },
        async risolvi(risolto) {
            await salva('guasti', { ...this.guasto, ...this.campi(), stato: risolto ? 'risolto' : 'aperto',
                                    risolto_il: risolto ? new Date().toISOString() : null, risolto_da: risolto ? nomeMembro() : '' });
            if (risolto && stato.modo === 'supabase') controllaSubito();
            this.$emit('chiudi');
        },
        async eliminaGuasto() {
            if (!confirm('Eliminare la segnalazione?')) return;
            await elimina('guasti', this.guasto.id);
            this.$emit('chiudi');
        }
    },
    setup() { return { f }; }
};

/// Sezione "Guasti" nella pagina dell'impianto: aperti in evidenza, risolti a richiesta, e "Segnala un guasto" per tutti.
export const GuastiImpianto = {
    components: { GuastoFoglio },
    props: { sezione: Object },
    template: `
      <div class="titolo-sezione"><h2>Guasti</h2><span v-if="aperti.length">{{ aperti.length === 1 ? '1 aperto' : aperti.length + ' aperti' }}</span></div>
      <Gruppo class="gruppo-sezione">
        <Riga v-for="g in visibili" :key="g.id" :icona="g.stato === 'aperto' ? 'avviso' : 'spunta'" :colore="g.stato === 'aperto' ? 'var(--rosso)' : 'var(--verde)'"
              :titolo="g.titolo" :sottotitolo="sottotitolo(g)" freccia @click="aperto = g"/>
        <Riga v-if="risolti.length && !tutti" azione icona="frecciaGiu" :titolo="'Mostra risolti (' + risolti.length + ')'" @click="tutti = true"/>
        <Riga azione icona="piuCerchio" titolo="Segnala un guasto" @click="aperto = {}"/>
      </Gruppo>
      <GuastoFoglio v-if="aperto" :guasto="aperto.id ? aperto : null" :sezione-id="sezione.id" @chiudi="aperto = null"/>`,
    data() { return { aperto: null, tutti: false }; },
    computed: {
        elenco() { return guastiDi(this.sezione.id); },
        aperti() { return this.elenco.filter(g => g.stato === 'aperto'); },
        risolti() { return this.elenco.filter(g => g.stato !== 'aperto'); },
        visibili() { return this.tutti ? this.elenco : this.aperti; }
    },
    methods: {
        sottotitolo(g) {
            return g.stato === 'aperto'
                ? [g.aperto_da, f.dataBreve(g.aperto_il), (g.allegati ?? []).length ? g.allegati.length + ' foto' : ''].filter(Boolean).join(' · ')
                : 'Risolto ' + f.art('il', f.dataBreve(g.risolto_il)) + (g.risolto_da ? ' da ' + g.risolto_da : '');
        }
    }
};
