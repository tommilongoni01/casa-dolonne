// Sauna (sola lettura): valori nell'ultima lettura della caldaia (caldaia_stato.valori / testi):
//   sauna_stato (testo: Accesa / Spenta), sauna_temp, sauna_obiettivo, sauna_accesa_dal (ISO), sauna_kw
// (La pompa di calore è nella pagina Caldaia: views/pompa.js.)
import * as f from '../format.js';
import { statoCaldaia, quandoLettura, TestaStato } from './caldaia.js';
import { prezzoKwhAl, prezzoEffettivoKwh, PREZZO_KWH_PREDEFINITO, sessioniSauna } from '../logic.js';
import { storicoCaldaia } from '../backend.js';

export const ORE_AVVISO_SAUNA = 3;

const numero = (s, k) => { const v = Number(s?.valori?.[k]); return s?.valori?.[k] != null && isFinite(v) ? v : null; };
const testo = (s, k) => s?.testi?.[k] ?? null;

/// Dati della sauna dall'ultima lettura, oppure null se non ancora collegata.
export function datiSauna() {
    const s = statoCaldaia();
    if (!s || (numero(s, 'sauna_temp') === null && !testo(s, 'sauna_stato'))) return null;
    const accesa = /^(on|accesa|riscald)/i.test(testo(s, 'sauna_stato') ?? '');
    const dal = testo(s, 'sauna_accesa_dal');
    return { momento: s.momento, accesa, temp: numero(s, 'sauna_temp'), obiettivo: numero(s, 'sauna_obiettivo'), kw: numero(s, 'sauna_kw'),
             dal, ore: accesa && dal ? (Date.now() - new Date(dal)) / 3600000 : null };
}

const kwh = v => v === null ? '–' : f.numero(Math.round(v * 10) / 10) + ' kWh';
const prezzoLuce = () => prezzoKwhAl(f.oggiISO()) ?? prezzoEffettivoKwh(PREZZO_KWH_PREDEFINITO);
/// Storico delle ultime 30 giorni (caldaia_letture), per le sessioni.
const lettureRecenti = async () => { try { return await storicoCaldaia(new Date(Date.now() - 30 * 86400000).toISOString()); } catch { return []; } };

/// Avviso finché i dati non arrivano: la pagina mostra comunque come sarà.
const InAttesa = {
    props: { cosa: String },
    template: `
      <div class="in-attesa">
        <Icona nome="link" :dimensione="18"/>
        <span><b>Dati non ancora collegati</b><small>Qui compariranno i valori {{ cosa }} appena il collegamento in sola lettura sarà pronto. Intanto puoi usare operazioni e guide.</small></span>
      </div>`
};

export const SaunaPagina = {
    components: { InAttesa, TestaStato },
    props: { id: String },
    template: `
      <Pagina titolo="Sauna" aggiorna>
        <InAttesa v-if="!d" cosa="della sauna"/>
        <TestaStato icona="fiamma" colore="#FF9500" :acceso="!!d?.accesa" :stato="d ? (d.accesa ? 'Accesa' : 'Spenta') : ''" :momento="d?.momento"
                    titolo="Sauna" vuoto="Stato e temperatura appena arrivano i dati.">
          <p v-if="d?.accesa && d.ore !== null" :class="{ 'eroe-errore': d.ore >= ORE_AVVISO_SAUNA }">Accesa da {{ durata(d.ore) }}</p>
        </TestaStato>
        <div class="caldaia-widget">
          <div class="cw" style="--cw: #FF9500"><small><Icona nome="termometro" :dimensione="14"/>Temperatura</small><b>{{ d?.temp != null ? f.numero(Math.round(d.temp)) + ' °C' : '–' }}</b><span>{{ d?.obiettivo != null ? 'obiettivo ' + f.numero(d.obiettivo) + ' °C' : 'cabina' }}</span></div>
          <div class="cw" style="--cw: #FFCC00"><small><Icona nome="fulmine" :dimensione="14"/>Potenza</small><b>{{ d?.kw != null ? f.numero(d.kw) + ' kW' : '–' }}</b><span>{{ d?.kw && d?.ore ? '≈ ' + f.euro(d.kw * d.ore * prezzoLuce()) + ' finora' : 'stufa' }}</span></div>
        </div>
        <Gruppo :nota="'Se resta accesa più di ' + ORE_AVVISO_SAUNA + ' ore arriva un avviso (anche come notifica). L’app non la accende né la spegne.'" nota-sempre>
          <Riga titolo="Costo di un’ora" :valore="d?.kw ? f.euro(d.kw * prezzoLuce()) : '–'"/>
        </Gruppo>

        <h2 class="sezione-operazione">Sessioni</h2>
        <Gruppo :nota="sessioni.length ? 'Ultimi 30 giorni: ' + sessioni.length + (sessioni.length === 1 ? ' sessione' : ' sessioni') + (totaleKwh ? ', ' + kwh(totaleKwh) + ' ≈ ' + f.euro(totaleKwh * prezzoLuce()) : '') + '. kWh stimati dalla potenza letta.' : ''" nota-sempre>
          <Segnaposto v-if="caricamento" :righe="3"/>
          <template v-else>
              <Riga v-for="s in tutte ? sessioni : sessioni.slice(0, 5)" :key="s.inizio" icona="fiamma" :colore="s.fine ? 'var(--arancione)' : 'var(--rosso)'"
                    :titolo="f.dataBreve(s.inizio)"
                    :sottotitolo="[f.ora(s.inizio) + (s.fine ? '–' + f.ora(s.fine) : ''), durataBreve(s.ore), s.temp !== null ? 'fino a ' + Math.round(s.temp) + ' °C' : '', s.fine ? '' : 'ancora accesa'].filter(Boolean).join(' · ')"
                    :valore="s.kwh !== null ? kwh(s.kwh) + ' · ' + f.euro(s.kwh * prezzoLuce()) : '–'"/>
            <RigaEspandi :totale="sessioni.length" :mostrati="5" v-model:aperto="tutte"/>
            <Riga v-if="!sessioni.length" titolo="Nessuna sessione negli ultimi 30 giorni" class="secondario"/>
          </template>
        </Gruppo>
      </Pagina>`,
    data() { return { ORE_AVVISO_SAUNA, letture: [], caricamento: true, tutte: false }; },
    async mounted() { this.letture = await lettureRecenti(); this.caricamento = false; },
    computed: {
        d() { return datiSauna(); },
        sessioni() { return sessioniSauna(this.letture); },
        totaleKwh() { return this.sessioni.reduce((t, s) => t + (s.kwh ?? 0), 0); }
    },
    methods: {
        prezzoLuce, quandoLettura, kwh,
        /// "2 h 30 min" senza a capo all'interno (per le righe delle sessioni).
        durataBreve: ore => f.durata(ore * 3600000).replace(/ /g, '\u00a0'),
        durata(ore) { return ore < 1 ? Math.round(ore * 60) + ' min' : f.numero(Math.floor(ore)) + ' h ' + Math.round((ore % 1) * 60) + ' min'; }
    },
    setup() { return { f }; }
};
