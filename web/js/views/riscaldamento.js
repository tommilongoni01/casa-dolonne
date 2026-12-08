// Stanze del riscaldamento a pellet, in stile Casa di Apple: riquadri divisi per piano con Acceso / Antigelo / Spento.
// Ogni cambio salva lo stato di tutte le stanze con data e ora (tabella "riscaldamento"): da lì il grafico
// del deposito sa quali stanze erano accese tra una lettura e l'altra.
import { db, stato, salva, elimina, puoModificare } from '../store.js';
import * as f from '../format.js';
import {
    PIANI_CASA, STANZE, PISCINA, STATI_STANZA, nomeStatoStanza, statoStanza, cronologiaRiscaldamento,
    configurazioneStanze, riepilogoStanze, nomeCombinazione
} from '../logic.js';

const ICONE_STATO = { on: 'fiamma', antigelo: 'neve', off: 'accensione' };

/// Scene come in Casa: un tocco per tutta la casa.
const SCENE = [
    { stato: 'on', nome: 'Accendi tutto' },
    { stato: 'antigelo', nome: 'Antigelo ovunque' },
    { stato: 'off', nome: 'Spegni tutto' }
];

/// "Accese: Sala, Studio · Antigelo: Piscina" (solo le stanze cambiate rispetto a prima).
const TUTTE = [...STANZE, PISCINA];

function descriviDifferenze(prima, dopo) {
    const cambiate = TUTTE.filter(s => statoStanza(prima, s.id) !== statoStanza(dopo, s.id));
    if (!cambiate.length) return nomeCombinazione(dopo);
    const scena = SCENE.find(sc => STANZE.every(s => statoStanza(dopo, s.id) === sc.stato));
    if (scena && cambiate.length > 2) return scena.nome;
    const gruppi = { on: 'Accese', antigelo: 'Antigelo', off: 'Spente' };
    return Object.entries(gruppi)
        .map(([st, nome]) => [nome, cambiate.filter(s => statoStanza(dopo, s.id) === st).map(s => s.nome)])
        .filter(([, nomi]) => nomi.length).map(([nome, nomi]) => `${nome}: ${nomi.join(', ')}`).join(' · ');
}

export const StanzeRiscaldamento = {
    template: `
      <div class="casa-stanze">
        <div class="stanze-riepilogo">
          <span class="stanze-pallino" :style="{ background: configurazione.colore }"></span>
          <div>
            <div class="stanze-stato">{{ configurazione.nome }}</div>
            <div class="stanze-quando">{{ sottotitolo }}</div>
          </div>
        </div>

        <div v-if="puoModificare()" class="scene">
          <button v-for="sc in SCENE" :key="sc.stato" type="button" class="scena" :class="'stato-' + sc.stato" @click="tutte(sc.stato)">
            <span class="stanza-icona"><Icona :nome="ICONE_STATO[sc.stato]" :dimensione="18"/></span>{{ sc.nome }}
          </button>
        </div>

        <section v-for="p in PIANI_CASA" :key="p.piano" class="stanze-piano">
          <div class="stanze-piano-testa">
            <span>{{ p.nome }}</span>
            <button v-if="puoModificare() && p.stanze.length > 1" type="button" class="pulsante-testo" @click="apriScheda(p.nome, p.stanze)">Tutto il piano</button>
          </div>
          <div class="stanze-griglia">
            <button v-for="s in p.stanze" :key="s.id" type="button" class="stanza" :class="'stato-' + st(s.id)" :disabled="!puoModificare()"
                    @click="tocca(s)" @contextmenu.prevent="apriScheda(s.nome, [s])"
                    @pointerdown="inizioPressione(s)" @pointerup="finePressione" @pointerleave="finePressione" @pointercancel="finePressione">
              <span class="stanza-icona"><Icona :nome="st(s.id) === 'antigelo' ? 'neve' : s.icona"/></span>
              <span class="stanza-testi">
                <span class="stanza-nome">{{ s.nome }}</span>
                <span class="stanza-stato">{{ nomeStatoStanza(st(s.id)) }}</span>
              </span>
            </button>
          </div>
        </section>
        <p v-if="puoModificare()" class="stanze-nota">{{ notaUso }}</p>

        <!-- Piscina: impianto a parte (non a pavimento) che consuma pellet; un tocco la accende o la spegne -->
        <section class="stanze-piano">
          <div class="stanze-piano-testa"><span>Piscina</span></div>
          <div class="stanze-griglia">
            <button type="button" class="stanza" :class="'stato-' + st(PISCINA.id)" :disabled="!puoModificare()" @click="applica({ [PISCINA.id]: st(PISCINA.id) === 'on' ? 'off' : 'on' })">
              <span class="stanza-icona"><Icona :nome="PISCINA.icona"/></span>
              <span class="stanza-testi">
                <span class="stanza-nome">Riscaldamento piscina</span>
                <span class="stanza-stato">{{ st(PISCINA.id) === 'on' ? 'Acceso' : 'Spento' }}</span>
              </span>
            </button>
          </div>
        </section>
        <p class="stanze-nota">Impianto a parte, non a pavimento: anche lui consuma pellet.</p>

        <Gruppo v-if="cambi.length" titolo="Cronologia">
          <RigaScorrevole v-for="c in (tutti ? cambi : cambi.slice(0, 3))" :key="c.id" tabella="riscaldamento" :id="c.id" cosa="il cambio"
                          @modifica="modificaCambio(c)">
            <Riga :titolo="descriviCambio(c)" :sottotitolo="f.dataOra(c.momento) + (c.autore ? ' · ' + c.autore : '')"
                  @click="puoModificare() && modificaCambio(c)"/>
          </RigaScorrevole>
          <Riga v-if="cambi.length > 3" azione :icona="tutti ? 'frecciaSu' : 'frecciaGiu'"
                :titolo="tutti ? 'Mostra solo gli ultimi' : 'Mostra tutti (' + cambi.length + ')'" @click="tutti = !tutti"/>
        </Gruppo>

        <!-- Tenendo premuta una stanza (o "Tutto il piano"): i tre stati grandi, come in Casa -->
        <Foglio v-if="scheda" :titolo="scheda.titolo" solo-chiudi @annulla="scheda = null">
          <div class="stati-stanza">
            <button v-for="[v, nome] in STATI_STANZA" :key="v" type="button" class="stato-stanza" :class="['stato-' + v, { attivo: statoScheda === v }]"
                    @click="scegli(v)">
              <span class="stanza-icona"><Icona :nome="ICONE_STATO[v]"/></span>
              <span class="stato-stanza-nome">{{ nome }}</span>
              <Icona v-if="statoScheda === v" nome="spunta" class="stato-stanza-spunta"/>
            </button>
          </div>
          <Gruppo v-if="scheda.stanze.length === 1 && storiaStanza.length" titolo="Ultimi cambi di questa stanza">
            <Riga v-for="(c, i) in storiaStanza" :key="i" :titolo="nomeStatoStanza(c.stato)" :valore="f.dataOra(c.momento)"/>
          </Gruppo>
        </Foglio>

        <!-- Correzione di un cambio: ora e stato delle stanze (es. se l'hai segnato in ritardo) -->
        <Foglio v-if="modifica" titolo="Modifica cambio" @annulla="modifica = null" @conferma="salvaModifica">
          <Gruppo nota="Se hai acceso o spento in un altro momento, correggi qui l'ora: il grafico del deposito si aggiorna.">
            <CampoData v-model="b.momento" etichetta="Data e ora" con-ora/>
          </Gruppo>
          <Gruppo v-for="p in PIANI_CASA" :key="p.piano" :titolo="p.nome">
            <CampoScelta v-for="s in p.stanze" :key="s.id" v-model="b.stanze[s.id]" :etichetta="s.nome" :opzioni="opzioniStato"/>
          </Gruppo>
          <Gruppo titolo="Piscina">
            <CampoScelta v-model="b.stanze[PISCINA.id]" etichetta="Riscaldamento piscina" :opzioni="opzioniPiscina"/>
          </Gruppo>
          <Gruppo><Riga distruttiva titolo="Elimina cambio" @click="eliminaCambio"/></Gruppo>
        </Foglio>
      </div>`,
    data() {
        return { scheda: null, modifica: null, b: {}, tutti: false, PIANI_CASA, PISCINA, STATI_STANZA, SCENE, ICONE_STATO,
                 notaUso: "Tocca una stanza per accenderla o spegnerla; tienila premuta per scegliere l'antigelo." };
    },
    computed: {
        cronologia() { return cronologiaRiscaldamento(); },
        attuali() { return this.cronologia[0]?.stanze ?? {}; },
        cambi() { return this.cronologia.filter(c => !c.daLettura); },
        ultimo() { return this.cambi[0] ?? null; },
        configurazione() { return configurazioneStanze(this.attuali); },
        riepilogo() { return riepilogoStanze(this.attuali); },
        sottotitolo() {
            const parti = [this.riepilogo === this.configurazione.nome ? '' : this.riepilogo, this.ultimo ? this.testoUltimo : 'Nessun cambio registrato'];
            return parti.filter(Boolean).join(' · ');
        },
        testoUltimo() { return 'dal ' + f.dataOra(this.ultimo.momento) + (this.ultimo.autore ? ' · ' + this.ultimo.autore : ''); },
        statoScheda() {
            const stati = new Set(this.scheda?.stanze.map(s => this.st(s.id)));
            return stati.size === 1 ? [...stati][0] : null;
        },
        /// Quando la stanza della scheda ha cambiato stato (gli ultimi 5 cambi).
        storiaStanza() {
            const id = this.scheda?.stanze[0]?.id, elenco = [];
            const cr = [...this.cronologia].reverse();
            cr.forEach((c, i) => {
                const st = statoStanza(c.stanze, id);
                if (i === 0 || st !== statoStanza(cr[i - 1].stanze, id)) elenco.push({ stato: st, momento: c.momento });
            });
            return elenco.reverse().slice(0, 5);
        },
        opzioniStato() { return STATI_STANZA.map(([valore, nome]) => ({ valore, nome })); },
        opzioniPiscina() { return [{ valore: 'on', nome: 'Acceso' }, { valore: 'off', nome: 'Spento' }]; }
    },
    methods: {
        puoModificare, nomeStatoStanza,
        st(id) { return statoStanza(this.attuali, id); },
        descriviCambio(c) {
            const i = this.cronologia.indexOf(c);
            return descriviDifferenze(this.cronologia[i + 1]?.stanze ?? {}, c.stanze);
        },
        // Tocco = acceso/spento; pressione lunga = scheda con i tre stati.
        inizioPressione(s) {
            this.premuto = false;
            clearTimeout(this.timer);
            this.timer = setTimeout(() => { this.premuto = true; navigator.vibrate?.(10); this.apriScheda(s.nome, [s]); }, 450);
        },
        finePressione() { clearTimeout(this.timer); },
        tocca(s) {
            if (this.premuto) { this.premuto = false; return; }
            this.applica({ [s.id]: this.st(s.id) === 'on' ? 'off' : 'on' });
        },
        apriScheda(titolo, stanze) { this.scheda = { titolo, stanze }; },
        scegli(v) {
            this.applica(Object.fromEntries(this.scheda.stanze.map(s => [s.id, v])));
            this.scheda = null;
        },
        tutte(v) { this.applica(Object.fromEntries(STANZE.map(s => [s.id, v]))); },
        /// I cambi si salvano uno alla volta, in ordine: con tocchi rapidi ognuno parte dallo stato già aggiornato
        /// dal tocco precedente (prima un tocco poteva cancellare quello appena fatto).
        applica(nuove) {
            this.coda = (this.coda ?? Promise.resolve()).then(() => this.applicaOra(nuove)).catch(e => alert('Non riesco a salvare: ' + (e?.message ?? e)));
            return this.coda;
        },
        async applicaOra(nuove) {
            const stanze = { ...Object.fromEntries(TUTTE.map(s => [s.id, this.st(s.id)])), ...nuove };
            if (TUTTE.every(s => stanze[s.id] === this.st(s.id))) return;
            const autore = stato.membro?.nome || stato.utente?.email || '';
            const adesso = new Date().toISOString(), ultimo = this.cronologia[0];
            // Più tocchi di seguito (entro 3 minuti, della stessa persona) diventano un solo cambio nella cronologia.
            const unisci = ultimo && !ultimo.daLettura && ultimo.autore === autore && Date.now() - new Date(ultimo.momento) < 3 * 60 * 1000;
            await salva('riscaldamento', unisci ? { ...ultimo, momento: adesso, stanze } : { momento: adesso, stanze, autore, note: '' });
        },
        modificaCambio(c) {
            this.b = { momento: c.momento, stanze: Object.fromEntries(TUTTE.map(s => [s.id, statoStanza(c.stanze, s.id)])) };
            this.modifica = c;
        },
        async salvaModifica() {
            await salva('riscaldamento', { ...db.riscaldamento.find(r => r.id === this.modifica.id), momento: this.b.momento, stanze: this.b.stanze });
            this.modifica = null;
        },
        async eliminaCambio() {
            if (!confirm('Eliminare questo cambio dalla cronologia?')) return;
            await elimina('riscaldamento', this.modifica.id);
            this.modifica = null;
        }
    },
    setup() { return { f }; }
};
