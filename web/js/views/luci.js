// Luci esterne CAME Domotic, in sola lettura: stato attuale e storico di accensioni e spegnimenti.
// Le legge la ESP32 allo chalet ogni 2 minuti (solo accesso, elenco delle luci, uscita) e le invia a Supabase.
import { db } from '../store.js';
import { backend } from '../backend.js';
import * as f from '../format.js';

export const GIALLO_LUCE = '#FFB800';
const VECCHIA_MS = 40 * 60000;   // la ESP32 invia almeno ogni 30 minuti: oltre i 40 la lettura è ferma

/// Luci in ordine, con quante sono accese e quando è arrivata l'ultima lettura.
export function statoLuci() {
    const luci = [...(db.luci ?? [])].sort((a, b) => a.ordine - b.ordine || a.nome.localeCompare(b.nome));
    const accese = luci.filter(l => l.acceso);
    const letto = luci.reduce((m, l) => (l.letto && (!m || l.letto > m) ? l.letto : m), null);
    return { luci, accese, letto, ferma: !!letto && Date.now() - new Date(letto) > VECCHIA_MS };
}

/// "Tutte spente", "1 accesa", "3 accese".
export const testoLuci = n => n === 0 ? 'Tutte spente' : n === 1 ? '1 accesa' : `${n} accese`;

/// Da quanto: "adesso", "da 25 min", "da 3 h".
const daQuanto = iso => {
    const ms = Date.now() - new Date(iso);
    return ms < 90000 ? 'adesso' : 'da ' + f.durata(ms);
};

/// Periodi di accensione di una luce dagli eventi (in ordine di tempo): [{ dal, al (null = ancora accesa) }].
function periodiAccesa(eventi, luce) {
    const periodi = [];
    for (const e of eventi.filter(e => e.act_id === luce.act_id)) {
        const aperto = periodi.at(-1)?.al === null ? periodi.at(-1) : null;
        if (e.acceso && !aperto) periodi.push({ dal: e.momento, al: null });
        else if (!e.acceso && aperto) aperto.al = e.momento;
    }
    return periodi;
}

export const LuciPagina = {
    props: { id: String },   // l'impianto Giardino da cui si apre (non serve ai dati)
    template: `
      <Pagina titolo="Luci esterne" aggiorna>
        <Vuoto v-if="!s.luci.length" icona="lampadina" titolo="Ancora nessuna lettura"
               testo="Le luci arrivano dalla ESP32 allo chalet, dopo aver salvato utente e password dell'impianto CAME nella sua pagina Luci."/>
        <template v-else>
          <!-- Stato, come in cima alla pagina Caldaia -->
          <div class="luci-testa" :class="{ accese: s.accese.length, vecchia: s.ferma }">
            <span class="luci-testa-icona"><Icona nome="lampadina" :dimensione="30"/></span>
            <div>
              <small class="caldaia-etichetta">Adesso</small>
              <h2>{{ testoLuci(s.accese.length) }}</h2>
              <p :class="{ ferma: s.ferma }">{{ s.ferma ? 'Nessuna lettura ' + daQuanto(s.letto) + ': la ESP32 è accesa?' : 'Ultima lettura ' + quando(s.letto) }}</p>
            </div>
          </div>

          <!-- Tre riquadri, come i widget della Caldaia -->
          <div class="caldaia-widget luci-widget">
            <div class="cw" :style="{ '--cw': s.accese.length ? GIALLO_LUCE : 'var(--secondario)' }">
              <small><Icona nome="lampadina" :dimensione="14"/>Accese</small>
              <b>{{ s.accese.length }}</b><span>su {{ s.luci.length }}</span>
            </div>
            <div class="cw" style="--cw: var(--accento)">
              <small><Icona nome="orologio" :dimensione="14"/>7 giorni</small>
              <b>{{ oreBrevi(totaleSettimana) }}</b><span>di luci accese</span>
            </div>
            <div class="cw" :style="{ '--cw': s.ferma ? 'var(--arancione)' : 'var(--verde)' }">
              <small><Icona nome="ciclo" :dimensione="14"/>Lettura</small>
              <b>{{ f.ora(s.letto) }}</b><span>{{ s.ferma ? 'ferma' : 'ogni 2 minuti' }}</span>
            </div>
          </div>

          <!-- Le luci come gli accessori dell'app Casa: si illuminano quando sono accese -->
          <div class="titolo-sezione"><h2>Luci</h2></div>
          <div class="griglia-luci" :class="{ vecchia: s.ferma }">
            <button v-for="l in s.luci" :key="l.act_id" type="button" class="tessera-luce" :class="{ accesa: l.acceso }" @click="scelta = l">
              <span class="tessera-luce-icona"><Icona nome="lampadina" :dimensione="20"/></span>
              <span class="tessera-luce-nome">{{ l.nome }}</span>
              <span class="tessera-luce-stato">{{ l.acceso ? 'Accesa' + (l.dal ? ' ' + daQuanto(l.dal) : '') : 'Spenta' }}</span>
            </button>
          </div>
          <p class="luci-nota">Solo lettura: dall'app non si accende né si spegne niente. Tocca una luce per vederne lo storico.</p>
        </template>

        <Foglio v-if="scelta" :titolo="scelta.nome" solo-chiudi @annulla="scelta = null">
          <Gruppo>
            <Riga titolo="Adesso" :valore="(scelta.acceso ? 'Accesa ' : 'Spenta ') + (scelta.dal ? daQuanto(scelta.dal) : '')"/>
            <Riga titolo="Accesa negli ultimi 7 giorni" :valore="oreSettimana(scelta) || '0 min'"/>
            <Riga titolo="Accesa negli ultimi 30 giorni" :valore="f.durata(msAccesa(scelta, 30)) "/>
          </Gruppo>
          <Gruppo titolo="Accensioni">
            <Segnaposto v-if="caricando && !periodi(scelta).length" :righe="3"/>
            <Riga v-for="p in periodi(scelta)" :key="p.dal" :titolo="giornoOra(p.dal) + (p.al ? ' – ' + soloOra(p.al, p.dal) : '')"
                  :valore="p.al ? f.durata(new Date(p.al) - new Date(p.dal)) : 'accesa'"/>
            <Riga v-if="!caricando && !periodi(scelta).length" titolo="Nessuna accensione negli ultimi 30 giorni"/>
          </Gruppo>
        </Foglio>
      </Pagina>`,
    data() { return { scelta: null, eventi: [], caricando: false, ora: Date.now() }; },
    computed: {
        s() { void this.ora; return statoLuci(); },
        /// Ore di accensione di tutte le luci negli ultimi 7 giorni.
        totaleSettimana() { void this.ora; return this.s.luci.reduce((t, l) => t + this.msAccesa(l, 7), 0); }
    },
    watch: {
        // A ogni nuova lettura con cambi (tempo reale) si ricarica lo storico.
        'db.luci': { handler() { this.carica(); }, deep: true }
    },
    async mounted() {
        this.carica();
        this.timer = setInterval(() => { this.ora = Date.now(); }, 30000);   // "da 25 min" che avanza
    },
    unmounted() { clearInterval(this.timer); },
    methods: {
        testoLuci, daQuanto,
        async carica() {
            this.caricando = true;
            try { this.eventi = await backend.leggiDal('luci_eventi', 'momento', new Date(Date.now() - 30 * 86400000).toISOString()); }
            catch { this.eventi = []; }
            finally { this.caricando = false; }
        },
        quando(iso) { return new Date(iso).toDateString() === new Date().toDateString() ? 'alle ' + f.ora(iso) : f.dataOra(iso); },
        giornoOra(iso) { return f.dataOra(iso); },
        /// Ora di fine: solo l'ora se è lo stesso giorno dell'inizio.
        soloOra(al, dal) { return new Date(al).toDateString() === new Date(dal).toDateString() ? f.ora(al) : f.dataOra(al); },
        /// Dal più recente; se manca l'evento di accensione (luce accesa da prima dello storico) si parte da "dal".
        periodi(l) {
            const p = periodiAccesa(this.eventi, l);
            if (l.acceso && !p.some(x => x.al === null) && l.dal) p.push({ dal: l.dal, al: null });
            return p.reverse();
        },
        msAccesa(l, giorni) {
            const da = Date.now() - giorni * 86400000;
            return periodiAccesa(this.eventi, l).reduce((t, p) => {
                const inizio = Math.max(da, +new Date(p.dal)), fine = p.al ? +new Date(p.al) : Date.now();
                return t + Math.max(0, fine - inizio);
            }, 0);
        },
        /// Breve per i riquadri: "0", "45 min", "12 h", "2 g".
        oreBrevi(ms) { const min = Math.round(ms / 60000); return min < 1 ? '0' : min < 60 ? min + ' min' : min < 2880 ? Math.round(min / 60) + ' h' : Math.round(min / 1440) + ' g'; },
        oreSettimana(l) { const ms = this.msAccesa(l, 7); return ms >= 60000 ? f.durata(ms) : ''; }
    },
    setup() { return { f, db, GIALLO_LUCE }; }
};
