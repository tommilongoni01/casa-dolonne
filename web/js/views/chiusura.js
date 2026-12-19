// Chiudi casa: le cose da fare prima di partire dallo chalet, divise per zona.
// Le spunte sono condivise: chi chiude in due vede in tempo reale cosa ha già fatto l'altro.
// Si conserva solo la chiusura in corso (o l'ultima): "Ricomincia" toglie tutte le spunte.
import { db, salva, salvaMolti, elimina, aggiornaTabella, puoModificare } from '../store.js';
import { backend } from '../backend.js';
import * as f from '../format.js';
import { apri } from '../nav.js';
import { statoLuci, GIALLO_LUCE } from './luci.js';

/// Lista proposta la prima volta (poi chi può modificare la cambia dall'app).
const VOCI_PROPOSTE = [
    ['Riscaldamento', 'Stanze in antigelo o spente', 'Dal pannello della caldaia, piano per piano.'],
    ['Riscaldamento', 'Riscaldamento della piscina spento', ''],
    ['Riscaldamento', 'Pellet sufficiente nel silo', 'Se è sotto la scorta minima, ordinalo prima di partire.'],
    ['Riscaldamento', 'Camino spento', ''],
    ['Acqua', 'Rubinetto generale dell’acqua chiuso', ''],
    ['Acqua', 'Nessun rubinetto che gocciola', ''],
    ['Acqua', 'Lavatrice e lavastoviglie spente, sportelli socchiusi', 'Così non prendono odore.'],
    ['Cucina', 'Frigorifero senza cibi che scadono', ''],
    ['Cucina', 'Forno, piano cottura e macchina del caffè spenti', ''],
    ['Elettricità', 'Luci spente in tutti i piani', ''],
    ['Elettricità', 'Prese staccate', 'TV, caricabatterie, piccoli elettrodomestici.'],
    ['Rifiuti', 'Spazzatura portata via', 'Umido, plastica, carta e vetro.'],
    ['Finestre e porte', 'Finestre chiuse', 'Anche bagni e piano interrato.'],
    ['Finestre e porte', 'Persiane e tapparelle chiuse', ''],
    ['Finestre e porte', 'Garage chiuso', ''],
    ['Finestre e porte', 'Porta d’ingresso chiusa a chiave', ''],
    ['Sicurezza', 'Allarme inserito', '']
];

/// Voci in ordine: le zone nell'ordine della loro prima voce, dentro ogni zona per "ordine".
export function zoneChiusura() {
    const voci = [...(db.chiusura_voci ?? [])].sort((a, b) => a.ordine - b.ordine || a.testo.localeCompare(b.testo));
    const zone = [];
    for (const v of voci) {
        const nome = v.zona?.trim() || 'Altro';
        let z = zone.find(x => x.nome === nome);
        if (!z) zone.push(z = { nome, voci: [] });
        z.voci.push(v);
    }
    return zone;
}

/// A che punto è la chiusura: { totale, fatte, completa, ultima: voce spuntata per ultima }.
export function statoChiusura() {
    const voci = db.chiusura_voci ?? [];
    const fatte = voci.filter(v => v.fatta_il);
    const ultima = fatte.reduce((a, v) => (!a || v.fatta_il > a.fatta_il ? v : a), null);
    return { totale: voci.length, fatte: fatte.length, completa: voci.length > 0 && fatte.length === voci.length, ultima };
}

/// Quando, in breve: "alle 18:02" oggi, "ieri alle 18:02", altrimenti "il 12 dic alle 18:02".
function quando(iso) {
    const d = new Date(iso), oggi = new Date();
    const ieri = new Date(oggi); ieri.setDate(oggi.getDate() - 1);
    if (d.toDateString() === oggi.toDateString()) return 'alle ' + f.ora(iso);
    if (d.toDateString() === ieri.toDateString()) return 'ieri alle ' + f.ora(iso);
    return 'il ' + f.giornoMese(iso) + ' alle ' + f.ora(iso);
}
const daChi = v => v.fatta_da ? ' da ' + v.fatta_da : '';

/// Anello di avanzamento, come gli anelli di Fitness.
const Anello = {
    props: { fatte: Number, totale: Number, dimensione: { type: Number, default: 34 }, conNumero: Boolean },
    template: `
      <span class="anello-chiusura" :class="{ completo }" :style="{ width: dimensione + 'px', height: dimensione + 'px' }">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="16" class="anello-fondo"/>
          <circle cx="20" cy="20" r="16" class="anello-pieno" :style="{ strokeDasharray: arco + ' 200', opacity: fatte ? 1 : 0 }"/>
        </svg>
        <Icona v-if="completo" nome="spunta" :dimensione="Math.round(dimensione * 0.42)"/>
        <b v-else-if="conNumero">{{ fatte }}<small>/{{ totale }}</small></b>
      </span>`,
    computed: {
        completo() { return this.totale > 0 && this.fatte === this.totale; },
        // Circonferenza 2π·16 ≈ 100,5: la parte colorata è proporzionale alle voci fatte.
        arco() { return this.totale ? (100.53 * this.fatte / this.totale).toFixed(2) : 0; }
    }
};

// ---------------------------------------------------------------------
// Riquadro nella home
// ---------------------------------------------------------------------
export const SchedaChiusura = {
    components: { Anello },
    emits: ['apri'],
    template: `
      <button type="button" class="scheda-chiusura" :class="{ completa: s.completa, 'in-corso': s.fatte && !s.completa }" @click="$emit('apri')">
        <IconaQuadrata nome="lucchetto" :colore="s.completa ? 'var(--verde)' : s.fatte ? 'var(--arancione)' : 'var(--accento)'" :dimensione="34"/>
        <span class="scheda-chiusura-testi">
          <b>{{ s.completa ? 'Casa chiusa' : 'Chiudi casa' }}</b>
          <span class="secondario">{{ testo }}</span>
        </span>
        <Anello v-if="s.totale" :fatte="s.fatte" :totale="s.totale"/>
        <Icona nome="avanti" :dimensione="16" class="secondario"/>
      </button>`,
    computed: {
        s() { return statoChiusura(); },
        testo() {
            const s = this.s;
            if (!s.totale) return 'Prepara la lista delle cose da fare prima di partire';
            if (s.completa) return 'Tutto fatto ' + quando(s.ultima.fatta_il) + daChi(s.ultima);
            if (s.fatte) return `In corso · ${s.fatte} di ${s.totale}`;
            return `${s.totale} cose da fare prima di partire`;
        }
    }
};

// ---------------------------------------------------------------------
// Pagina
// ---------------------------------------------------------------------
export const ChiusuraPagina = {
    components: { Anello },
    template: `
      <Pagina titolo="Chiudi casa">
        <template #azioni>
          <button v-if="puoModificare() && s.totale" class="pulsante-barra" :class="{ 'pulsante-fine': modifica }" @click="modifica = !modifica">{{ modifica ? 'Fine' : 'Modifica' }}</button>
        </template>

        <Vuoto v-if="!s.totale" icona="lucchetto" titolo="Nessuna voce"
               testo="La lista delle cose da fare prima di partire: chi chiude spunta le voci, e tutta la famiglia vede a che punto è."
               azione="Usa la lista proposta" @azione="proponi">
          <button v-if="puoModificare()" type="button" class="pulsante-testo" style="margin-top:8px" @click="nuova">Comincia da una lista vuota</button>
        </Vuoto>

        <template v-else>
          <!-- In cima: a che punto è la chiusura -->
          <div v-if="!modifica" class="chiusura-testa">
            <Anello :fatte="s.fatte" :totale="s.totale" :dimensione="64" con-numero/>
            <div class="chiusura-testa-testi">
              <b>{{ titoloStato }}</b>
              <span class="secondario">{{ dettaglioStato }}</span>
            </div>
            <button v-if="s.fatte" type="button" class="pulsante-testo" @click="ricomincia">Ricomincia</button>
          </div>

          <!-- Dalla lettura automatica: luci esterne rimaste accese -->
          <Gruppo v-if="!modifica && luciAccese.length">
            <Riga icona="lampadina" :colore="GIALLO_LUCE" :titolo="luciAccese.length === 1 ? 'Una luce esterna è accesa' : luciAccese.length + ' luci esterne accese'"
                  :sottotitolo="luciAccese.map(l => l.nome).join(', ')" freccia @click="apri({ nome: 'luci' })"/>
          </Gruppo>
          <Gruppo v-for="z in zone" :key="z.nome" :titolo="z.nome">
            <template v-if="!modifica">
              <button v-for="v in z.voci" :key="v.id" type="button" class="riga toccabile voce-chiusura" :class="{ fatta: v.fatta_il }"
                      role="checkbox" :aria-checked="!!v.fatta_il" @click="segna(v)">
                <span class="spunta-cerchio"><Icona v-if="v.fatta_il" nome="spunta" :dimensione="14"/></span>
                <span class="riga-testi">
                  <span class="riga-titolo">{{ v.testo }}</span>
                  <span v-if="v.fatta_il" class="riga-sottotitolo">Fatto {{ quando(v.fatta_il) }}{{ daChi(v) }}</span>
                  <span v-else-if="v.nota" class="riga-sottotitolo">{{ v.nota }}</span>
                </span>
              </button>
            </template>
            <template v-else>
              <Riga v-for="(v, i) in z.voci" :key="v.id" :titolo="v.testo" :sottotitolo="v.nota" @click="voce = { ...v }">
                <template #fine>
                  <span class="strumenti" style="margin:0">
                    <button type="button" :disabled="i === 0" @click.stop="sposta(v, -1)" aria-label="Sposta su">↑</button>
                    <button type="button" :disabled="i === z.voci.length - 1" @click.stop="sposta(v, 1)" aria-label="Sposta giù">↓</button>
                  </span>
                </template>
              </Riga>
            </template>
          </Gruppo>

          <Gruppo v-if="modifica" nota="Tocca una voce per cambiarla o eliminarla; con le frecce cambi l'ordine dentro la zona.">
            <Riga azione icona="piu" titolo="Aggiungi voce" @click="nuova"/>
          </Gruppo>
          <p v-else class="chiusura-nota secondario">Le spunte si vedono da tutta la famiglia. Alla prossima partenza tocca “Ricomincia”.</p>
        </template>

        <Foglio v-if="voce" :titolo="voce.id ? 'Modifica voce' : 'Nuova voce'" :conferma-disabilitata="!voce.testo.trim()"
                @annulla="voce = null" @conferma="salvaVoce">
          <Gruppo>
            <CampoTesto v-model="voce.testo" etichetta="Cosa fare" segnaposto="Es. Finestre chiuse"/>
            <CampoTesto v-model="voce.zona" etichetta="Zona" segnaposto="Es. Finestre e porte"/>
          </Gruppo>
          <div v-if="nomiZone.length" class="zone-proposte">
            <button v-for="n in nomiZone" :key="n" type="button" :class="{ attiva: voce.zona.trim() === n }" @click="voce.zona = n">{{ n }}</button>
          </div>
          <Gruppo titolo="Dettagli">
            <CampoTesto v-model="voce.nota" multilinea segnaposto="Come si fa o dove si trova (facoltativo)"/>
          </Gruppo>
          <Gruppo v-if="voce.id"><Riga distruttiva titolo="Elimina voce" @click="eliminaVoce"/></Gruppo>
        </Foglio>
      </Pagina>`,
    data() { return { modifica: false, voce: null, GIALLO_LUCE }; },
    computed: {
        s() { return statoChiusura(); },
        zone() { return zoneChiusura(); },
        nomiZone() { return this.zone.map(z => z.nome); },
        luciAccese() { return statoLuci().accese; },
        titoloStato() {
            const s = this.s;
            if (s.completa) return 'Casa chiusa';
            if (!s.fatte) return 'Da fare prima di partire';
            const mancano = s.totale - s.fatte;
            return mancano === 1 ? 'Manca una voce' : `Mancano ${mancano} voci`;
        },
        dettaglioStato() {
            const s = this.s;
            if (!s.fatte) return `${s.totale} voci: tocca ognuna quando l'hai fatta.`;
            return (s.completa ? 'Tutto fatto ' : 'Ultima spunta ') + quando(s.ultima.fatta_il) + daChi(s.ultima);
        }
    },
    methods: {
        puoModificare, quando, daChi, apri,
        /// Spunta o toglie la spunta subito sullo schermo, poi la salva (il nome lo mette il server).
        async segna(v) {
            const fatta = !v.fatta_il;
            Object.assign(v, { fatta_il: fatta ? new Date().toISOString() : null });
            try { await backend.segnaChiusura(v.id, fatta); }
            finally { await aggiornaTabella('chiusura_voci'); }
        },
        async ricomincia() {
            if (!confirm('Togliere tutte le spunte e ricominciare la chiusura?')) return;
            try { await backend.azzeraChiusura(); }
            finally { await aggiornaTabella('chiusura_voci'); }
        },
        async proponi() {
            await salvaMolti('chiusura_voci', VOCI_PROPOSTE.map(([zona, testo, nota], i) => ({ zona, testo, nota, ordine: (i + 1) * 10 })));
        },
        nuova() {
            const ultima = this.zone.at(-1)?.nome ?? '';
            this.voce = { testo: '', zona: ultima, nota: '' };
        },
        async salvaVoce() {
            const v = this.voce;
            const dati = { zona: v.zona.trim(), testo: v.testo.trim(), nota: (v.nota ?? '').trim() };
            if (v.id) {
                const prima = db.chiusura_voci.find(x => x.id === v.id);
                await salva('chiusura_voci', { ...prima, ...dati });
            } else {
                // In fondo alla sua zona: subito dopo l'ultima voce della zona (o in fondo a tutto).
                const zona = this.zone.find(z => z.nome === (dati.zona || 'Altro'));
                const dopo = zona ? zona.voci.at(-1).ordine : Math.max(0, ...db.chiusura_voci.map(x => x.ordine));
                await salva('chiusura_voci', { ...dati, ordine: dopo + 1 });
                await this.rinumera();
            }
            this.voce = null;
        },
        async eliminaVoce() {
            if (!confirm('Eliminare questa voce?')) return;
            await elimina('chiusura_voci', this.voce.id);
            this.voce = null;
        },
        /// Scambia una voce con la vicina della stessa zona.
        async sposta(v, verso) {
            const tutte = this.zone.flatMap(z => z.voci);
            const i = tutte.indexOf(v), j = i + verso;
            [tutte[i], tutte[j]] = [tutte[j], tutte[i]];
            await this.rinumera(tutte);
        },
        /// Ordine 10, 20, 30… nell'ordine dato; salva solo le voci che cambiano.
        async rinumera(tutte = this.zone.flatMap(z => z.voci)) {
            const cambiate = tutte.map((x, k) => ({ ...x, ordine: (k + 1) * 10 })).filter((x, k) => x.ordine !== tutte[k].ordine);
            if (cambiate.length) await salvaMolti('chiusura_voci', cambiate);
        }
    }
};
