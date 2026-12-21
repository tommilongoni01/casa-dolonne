// Pompa di calore e sauna: pagine pronte, con i dati da collegare più avanti (sola lettura).
// Contratto dei dati: valori nell'ultima lettura (caldaia_stato.valori / testi), con questi nomi:
//   pompa di calore → pdc_stato (testo: Riscaldamento, Acqua calda, Antigelo, Spenta…), pdc_mandata, pdc_ritorno, pdc_acs,
//                     pdc_esterna, pdc_potenza_kw (elettrica), pdc_cop, pdc_kwh_el_oggi, pdc_kwh_th_oggi,
//                     pdc_kwh_el_mese, pdc_kwh_th_mese, pdc_ore_compressore, pdc_sbrinamenti, errori in pdc_errore (testo)
//   sauna           → sauna_stato (testo: Accesa / Spenta), sauna_temp, sauna_obiettivo, sauna_accesa_dal (ISO), sauna_kw
// Chi raccoglie i dati (ESP32, Mac o servizio del produttore) li scrive lì: le pagine si riempiono da sole.
import { db } from '../store.js';
import { apri } from '../nav.js';
import * as f from '../format.js';
import { statoCaldaia, quandoLettura, TestaStato } from './caldaia.js';
import { prezzoKwhAl, prezzoEffettivoKwh, PREZZO_KWH_PREDEFINITO, copGiornalieri, caloCop, CALO_COP, sessioniSauna } from '../logic.js';
import { backend } from '../backend.js';

export const ORE_AVVISO_SAUNA = 3;

const numero = (s, k) => { const v = Number(s?.valori?.[k]); return s?.valori?.[k] != null && isFinite(v) ? v : null; };
const testo = (s, k) => s?.testi?.[k] ?? null;

/// Dati della pompa di calore dall'ultima lettura, oppure null se non ancora collegata.
export function datiPdc() {
    const s = statoCaldaia();
    if (!s || !Object.keys(s.valori ?? {}).some(k => k.startsWith('pdc_')) && !testo(s, 'pdc_stato')) return null;
    const v = k => numero(s, k);
    const cop = v('pdc_cop') ?? (v('pdc_kwh_el_oggi') > 0 && v('pdc_kwh_th_oggi') !== null ? v('pdc_kwh_th_oggi') / v('pdc_kwh_el_oggi') : null);
    return { momento: s.momento, stato: testo(s, 'pdc_stato') ?? '–', mandata: v('pdc_mandata'), ritorno: v('pdc_ritorno'), acs: v('pdc_acs'),
             esterna: v('pdc_esterna'), potenza: v('pdc_potenza_kw'), cop, elOggi: v('pdc_kwh_el_oggi'), thOggi: v('pdc_kwh_th_oggi'),
             elMese: v('pdc_kwh_el_mese'), thMese: v('pdc_kwh_th_mese'), ore: v('pdc_ore_compressore'), sbrinamenti: v('pdc_sbrinamenti'),
             errore: testo(s, 'pdc_errore') };
}

/// Dati della sauna dall'ultima lettura, oppure null se non ancora collegata.
export function datiSauna() {
    const s = statoCaldaia();
    if (!s || (numero(s, 'sauna_temp') === null && !testo(s, 'sauna_stato'))) return null;
    const accesa = /^(on|accesa|riscald)/i.test(testo(s, 'sauna_stato') ?? '');
    const dal = testo(s, 'sauna_accesa_dal');
    return { momento: s.momento, accesa, temp: numero(s, 'sauna_temp'), obiettivo: numero(s, 'sauna_obiettivo'), kw: numero(s, 'sauna_kw'),
             dal, ore: accesa && dal ? (Date.now() - new Date(dal)) / 3600000 : null };
}

const gradi = v => v === null ? '–' : f.numero(Math.round(v * 10) / 10) + ' °C';
const kwh = v => v === null ? '–' : f.numero(Math.round(v * 10) / 10) + ' kWh';
const prezzoLuce = () => prezzoKwhAl(f.oggiISO()) ?? prezzoEffettivoKwh(PREZZO_KWH_PREDEFINITO);
/// Storico delle ultime 30 giorni (caldaia_letture): lo stesso usato dalla pagina della caldaia.
const lettureRecenti = async () => { try { return await backend.leggiDal('caldaia_letture', 'momento', new Date(Date.now() - 30 * 86400000).toISOString()); } catch { return []; } };

/// Avviso finché i dati non arrivano: la pagina mostra comunque come sarà.
const InAttesa = {
    props: { cosa: String },
    template: `
      <div class="in-attesa">
        <Icona nome="link" :dimensione="18"/>
        <span><b>Dati non ancora collegati</b><small>Qui compariranno i valori {{ cosa }} appena il collegamento in sola lettura sarà pronto. Intanto puoi usare operazioni e guide.</small></span>
      </div>`
};

export const PdcPagina = {
    components: { InAttesa, TestaStato },
    props: { id: String },
    template: `
      <Pagina titolo="Pompa di calore">
        <InAttesa v-if="!d" cosa="della pompa di calore"/>
        <TestaStato icona="pdc" colore="#0A84FF" :acceso="!!d && !/spent|off|standby/i.test(d.stato)" :stato="d?.stato" :momento="d?.momento"
                    titolo="Pompa di calore" vuoto="Stato e modalità (riscaldamento, acqua calda, antigelo) appena arrivano i dati."/>
        <div v-if="d?.errore" class="banner-avvisi">
          <div class="banner-avviso gravita-scaduto">
            <span class="banner-icona"><Icona nome="avviso" :dimensione="18"/></span>
            <span class="banner-testi"><b>{{ d.errore }}</b><small class="a-capo">Errore segnalato dalla pompa di calore</small></span>
          </div>
        </div>
        <div class="caldaia-widget">
          <div class="cw" style="--cw: #FF3B30"><small><Icona nome="termometro" :dimensione="14"/>Mandata</small><b>{{ gradi(d?.mandata ?? null) }}</b><span>ritorno {{ gradi(d?.ritorno ?? null) }}</span></div>
          <div class="cw" style="--cw: #FF9500"><small><Icona nome="goccia" :dimensione="14"/>Acqua calda</small><b>{{ gradi(d?.acs ?? null) }}</b><span>accumulo</span></div>
          <div class="cw" style="--cw: #0A84FF"><small><Icona nome="neve" :dimensione="14"/>Esterno</small><b>{{ gradi(d?.esterna ?? null) }}</b><span>sonda della macchina</span></div>
          <div class="cw" style="--cw: #FFCC00"><small><Icona nome="fulmine" :dimensione="14"/>Potenza</small><b>{{ d?.potenza != null ? f.numero(Math.round(d.potenza * 100) / 100) + ' kW' : '–' }}</b><span>elettrica adesso</span></div>
        </div>

        <h2 class="sezione-operazione">Efficienza</h2>
        <Gruppo :nota="'COP: kWh di calore prodotti per ogni kWh di luce, giorno per giorno negli ultimi 30 giorni. Sopra 3 la pompa di calore conviene sul pellet; d’inverno, col freddo, scende. Avviso (anche come notifica) se un giorno scende sotto il ' + Math.round(CALO_COP * 100) + '% della media.'" nota-sempre>
          <div class="valore-grande">
            <div class="etichetta">COP di oggi</div>
            <div class="numero">{{ d?.cop != null ? f.numero(Math.round(d.cop * 10) / 10) : '–' }}</div>
            <div class="secondario">{{ d?.cop ? 'Calore a ' + euroKwh(prezzoLuce() / d.cop) : 'Si calcola da kWh di calore e di luce' }}</div>
          </div>
          <div v-if="calo" class="in-attesa avviso-calo">
            <Icona nome="avviso" :dimensione="18"/>
            <span><b>COP in calo</b><small>Ieri {{ f.numero(Math.round(calo.cop * 10) / 10) }} contro una media di {{ f.numero(Math.round(calo.media * 10) / 10) }} nei giorni prima ({{ Math.round(calo.calo * 100) }}% in meno). Può dipendere dal freddo, dagli sbrinamenti o da filtri e batteria da pulire.</small></span>
          </div>
          <Segnaposto v-if="caricamento" :altezza="140"/>
          <Barre v-else-if="giorniCop.length > 1" :voci="vociCop" colore="#0A84FF" :formato="v => f.numero(Math.round(v * 10) / 10)" :altezza="140"/>
          <Riga titolo="Calore oggi" :sottotitolo="'con ' + kwh(d?.elOggi ?? null) + ' di luce'" :valore="kwh(d?.thOggi ?? null)"/>
          <Riga titolo="Calore questo mese" :sottotitolo="'con ' + kwh(d?.elMese ?? null) + ' di luce'" :valore="kwh(d?.thMese ?? null)"/>
        </Gruppo>

        <h2 class="sezione-operazione">Funzionamento</h2>
        <Gruppo>
          <Riga titolo="Ore del compressore" :valore="d?.ore != null ? f.numero(Math.round(d.ore)) + ' h' : '–'"/>
          <Riga titolo="Sbrinamenti" :valore="d?.sbrinamenti != null ? f.numero(d.sbrinamenti) : '–'"/>
        </Gruppo>
        <Gruppo><Riga icona="andamento" colore="#FFCC00" titolo="Energia della casa" sottotitolo="Confronto pellet e pompa di calore" freccia @click="apri({ nome: 'energia' })"/></Gruppo>
      </Pagina>`,
    data() { return { letture: [], caricamento: true, CALO_COP }; },
    async mounted() { this.letture = await lettureRecenti(); this.caricamento = false; },
    computed: {
        d() { return datiPdc(); },
        giorniCop() { return copGiornalieri(this.letture); },
        vociCop() {
            // Un'etichetta ogni 5 giorni (e l'ultimo), come il grafico del fotovoltaico: con 30 colonne i numeri si accavallano.
            const n = this.giorniCop.length;
            return this.giorniCop.map((g, i) => ({ chiave: g.giorno, etichetta: n <= 10 || (n - 1 - i) % 5 === 0 ? String(Number(g.giorno.slice(8))) : '', valore: g.cop }));
        },
        calo() { return caloCop(this.giorniCop); }
    },
    methods: { apri, gradi, kwh, prezzoLuce, quandoLettura, euroKwh: v => f.numero(Math.round(v * 1000) / 1000) + ' €/kWh' },
    setup() { return { f }; }
};

export const SaunaPagina = {
    components: { InAttesa, TestaStato },
    props: { id: String },
    template: `
      <Pagina titolo="Sauna">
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
