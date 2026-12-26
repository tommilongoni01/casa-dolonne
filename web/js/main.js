// Avvio della web app Casa Dolonne.
import { createApp, computed, ref } from 'vue';
import { componenti, vConta, VisoreAllegato } from './components.js';
import { db, stato, avvia, puoModificare, caricaTutto } from './store.js';
import { nav, pila, cambiaScheda, SCHEDE, diviso } from './nav.js';
import { avvisi } from './logic.js';
import { aggiornamento, registraServizio } from './aggiorna.js';
import { Accesso, NonAutorizzato } from './views/accesso.js';
import * as manutenzione from './views/manutenzione.js';
import * as operazione from './views/operazione.js';
import * as acqua from './views/acqua.js';
import * as manuale from './views/manuale.js';
import * as casa from './views/casa.js';
import * as contatti from './views/contatti.js';
import * as impostazioni from './views/impostazioni.js';
import * as caldaia from './views/caldaia.js';
import * as chiusura from './views/chiusura.js';
import * as luci from './views/luci.js';
import * as energia from './views/energia.js';
import * as pdc from './views/pdc.js';

// Errori visibili sullo schermo: utili quando l'app è installata sulla Home e non c'è la console.
const riquadroErrori = document.getElementById('errori');
function mostraErrore(testo) {
    riquadroErrori.style.display = 'block';
    riquadroErrori.textContent = `${testo}\n\n${riquadroErrori.textContent}`.slice(0, 3000);
    setTimeout(() => { riquadroErrori.style.display = 'none'; }, 12000);
}
window.addEventListener('error', e => mostraErrore(e.message));
window.addEventListener('unhandledrejection', e => mostraErrore(e.reason?.message ?? String(e.reason)));

const RADICI = {
    casa: casa.CasaHome,
    magazzino: manutenzione.Magazzino,
    contratti: manutenzione.Contratti,
    guide: manuale.GuideElenco,
    contatti: contatti.ContattiLista,
    impostazioni: impostazioni.Impostazioni
};

/// Pagine apribili nella pila di una scheda (nome → componente con prop "id").
const PAGINE = {
    impianto: casa.ImpiantoPagina,
    contratto: manutenzione.ContrattoPagina,
    prodotto: manutenzione.ProdottoPagina,
    operazione: operazione.OperazionePagina,
    contatore: acqua.ContatorePagina,
    processo: operazione.ProcessoPagina,
    contatto: contatti.ContattoPagina,
    famiglia: impostazioni.Famiglia,
    costi: casa.CostiPagina,
    produzione: casa.ProduzionePagina,
    backup: impostazioni.BackupPagina,
    caldaia: caldaia.CaldaiaPagina,
    chiusura: chiusura.ChiusuraPagina,
    luci: luci.LuciPagina,
    energia: energia.EnergiaPagina,
    sauna: pdc.SaunaPagina
};

const ETICHETTE = {
    casa: { nome: 'Casa', icona: 'casa' },
    magazzino: { nome: 'Magazzino', icona: 'scatola' },
    contratti: { nome: 'Contratti', icona: 'documento' },
    guide: { nome: 'Guide', icona: 'libro' },
    contatti: { nome: 'Contatti', icona: 'persone' },
    impostazioni: { nome: 'Impostazioni', icona: 'ingranaggio' }
};

const PaginaDellaPila = {
    props: { pagina: Object },
    template: `<component :is="componente" v-bind="pagina" />`,
    computed: { componente() { return PAGINE[this.pagina.nome] ?? manutenzione.PaginaMancante; } }
};

const App = {
    components: { Accesso, NonAutorizzato, PaginaDellaPila, VisoreAllegato },
    template: `
      <div v-if="!stato.pronto" class="caricamento" role="status" aria-label="Caricamento"><img src="icone/icona-180.png" alt=""><span>Casa Dolonne</span></div>
      <Accesso v-else-if="!stato.utente"/>
      <NonAutorizzato v-else-if="!stato.membro"/>
      <div v-else class="app" :class="{ largo: nav.largo, diviso: diviso(), pieno: nav.largo && !diviso() }">
        <div v-if="!inLinea" class="striscia-prova striscia-offline" role="status">Sei offline · vedi i dati dell’ultimo caricamento</div>
        <div v-if="aggiornamento.inCorso" class="striscia-prova striscia-aggiorna" role="status">Aggiornamento · le letture dello chalet arrivano entro un minuto</div>
        <div v-if="stato.modo === 'prova'" class="striscia-prova">Modalità prova · i dati restano solo su questo dispositivo</div>
        <div v-else-if="stato.modo === 'backup'" class="striscia-prova striscia-backup">
          Backup del {{ dataBackup }} · sola lettura <button type="button" onclick="location.reload()">Chiudi</button>
        </div>
        <div class="colonne">
          <!-- Schermo largo: barra laterale come nelle app Apple per Mac e iCloud.com -->
          <aside v-if="nav.largo" class="barra-laterale">
            <div class="marchio"><img src="icone/icona-180.png" alt=""><span>Casa Dolonne</span></div>
            <nav class="laterale-voci">
              <button v-for="s in schede" :key="s" class="laterale-voce" :class="{ attiva: nav.scheda === s }"
                      :title="etichette[s].nome" @click="cambiaScheda(s)">
                <Icona :nome="etichette[s].icona" :dimensione="20"/>
                <span class="laterale-nome">{{ etichette[s].nome }}</span>
                <span v-if="s === 'casa' && numeroAvvisi" class="contatore-avvisi">{{ numeroAvvisi }}</span>
              </button>
            </nav>
            <button type="button" class="laterale-utente" :class="{ attiva: nav.scheda === 'impostazioni' }" title="Impostazioni" @click="cambiaScheda('impostazioni')">
              <span class="avatar" style="width:32px;height:32px;font-size:13px">{{ (stato.membro.nome || stato.membro.email).slice(0, 1).toUpperCase() }}</span>
              <span class="laterale-nome">
                <span>{{ stato.membro.nome || stato.membro.email }}</span>
                <small>{{ puoModificare() ? 'Può modificare' : 'Sola lettura' }}</small>
              </span>
            </button>
          </aside>
          <div class="colonna-elenco">
            <component :is="radice" :key="nav.scheda"/>
            <div v-if="!diviso() && cima" class="sovrapposta" :key="chiaveCima">
              <PaginaDellaPila :pagina="cima"/>
            </div>
          </div>
          <div v-if="diviso()" class="colonna-dettaglio">
            <PaginaDellaPila v-if="cima" :pagina="cima" :key="chiaveCima"/>
            <div v-else class="pagina"><Vuoto :icona="etichette[nav.scheda].icona" :titolo="segnaposto"/></div>
          </div>
        </div>
        <nav v-if="!nav.largo" class="schede">
          <button v-for="s in schede" :key="s" class="scheda" :class="{ attiva: nav.scheda === s }" @click="cambiaScheda(s)">
            <Icona :nome="etichette[s].icona" :dimensione="24"/>
            <span>{{ etichette[s].nome }}</span>
            <span v-if="s === 'casa' && numeroAvvisi" class="contatore-avvisi">{{ numeroAvvisi }}</span>
          </button>
        </nav>
        <VisoreAllegato/>
      </div>`,
    setup() {
        const cima = computed(() => pila().at(-1));
        // Connessione: senza rete si vede una striscia, come "Nessuna connessione" nelle app Apple.
        const inLinea = ref(navigator.onLine);
        addEventListener('online', () => { inLinea.value = true; if (stato.modo === 'supabase') caricaTutto().catch(() => {}); });
        addEventListener('offline', () => { inLinea.value = false; });
        const segnaposti = {
            casa: 'Scegli un impianto o un avviso', magazzino: 'Scegli un prodotto', contratti: 'Scegli un contratto', guide: 'Tocca una guida per aprirla',
            contatti: 'Nessun contatto selezionato', impostazioni: ''
        };
        return {
            stato, nav, cima, inLinea, aggiornamento, cambiaScheda, diviso, schede: SCHEDE.filter(s => s !== 'impostazioni'), etichette: ETICHETTE, puoModificare,
            radice: computed(() => RADICI[nav.scheda]),
            chiaveCima: computed(() => `${nav.scheda}-${pila().length}-${cima.value?.nome}-${cima.value?.id ?? ''}`),
            segnaposto: computed(() => segnaposti[nav.scheda]),
            numeroAvvisi: computed(() => avvisi().filter(a => a.gravita === 'scaduto').length),
            dataBackup: computed(() => stato.backup?.creato.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) ?? '')
        };
    }
};

const app = createApp(App);
const globali = { InterventoFoglio: operazione.InterventoFoglio, ...componenti, ...manutenzione.componentiManutenzione, ...manuale.componentiManuale };
for (const [nome, componente] of Object.entries(globali)) app.component(nome, componente);
app.directive('conta', vConta);
app.config.errorHandler = (errore) => { console.error(errore); mostraErrore(errore?.message ?? String(errore)); };
app.mount('#app');

avvia().then(async () => {
    // In modalità prova i contenuti iniziali vengono creati da soli, così l'app si può provare subito.
    if (stato.modo === 'prova' && !db.sezioni.length) {
        const { inizializzaDati } = await import('./seed.js');
        await inizializzaDati();
    }
    apriPercorsoDiProva();
});

/// Solo per i test in modalità prova: ?percorso=casa/impianto:Caldaia/operazione:Pellet apre le pagine per nome.
function apriPercorsoDiProva() {
    const percorso = new URLSearchParams(location.search).get('percorso');
    if (!percorso || stato.modo !== 'prova') return;
    const [scheda, ...pagine] = percorso.split('/');
    const cerca = (elenco, campo, testo) => elenco.find(x => (x[campo] ?? '').toLowerCase().startsWith(testo.toLowerCase()));
    let sezione = null;
    nav.scheda = scheda;
    nav.pile[scheda] = pagine.map(p => {
        const [nome, testo] = p.split(':');
        let voce = null;
        if (nome === 'impianto') voce = sezione = cerca(db.sezioni, 'nome', testo);
        else if (nome === 'operazione') voce = cerca(db.operazioni.filter(o => !sezione || o.sezione_id === sezione.id), 'titolo', testo);
        else if (nome === 'prodotto') voce = cerca(db.prodotti, 'nome', testo);
        else if (nome === 'contatto') voce = cerca(db.contatti, 'nome', testo);
        else if (nome === 'processo') voce = db.processi_acqua[0];
        return voce ? { nome, id: voce.id } : { nome };
    });
}

// Servizio offline e nuove versioni dell'app (si caricano da sole tornando nell'app, oppure con il tasto Aggiorna).
registraServizio();
