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
import { statoCaldaia, quandoLettura } from './caldaia.js';
import { prezzoKwhAl, prezzoEffettivoKwh, PREZZO_KWH_PREDEFINITO } from '../logic.js';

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

/// Avviso finché i dati non arrivano: la pagina mostra comunque come sarà.
const InAttesa = {
    props: { cosa: String },
    template: `
      <div class="in-attesa">
        <Icona nome="link" :dimensione="18"/>
        <span><b>Dati non ancora collegati</b><small>Qui compariranno i valori {{ cosa }} appena il collegamento in sola lettura sarà pronto. Intanto puoi usare operazioni, guide e carta d’identità.</small></span>
      </div>`
};

export const PdcPagina = {
    components: { InAttesa },
    props: { id: String },
    template: `
      <Pagina titolo="Pompa di calore">
        <InAttesa v-if="!d" cosa="della pompa di calore"/>
        <div class="eroe-dati" :class="{ spento: !d }">
          <small>{{ d ? 'Ultima lettura ' + quandoLettura(d.momento) : 'Stato' }}</small>
          <b>{{ d?.stato ?? '–' }}</b>
          <span v-if="d?.errore" class="eroe-errore"><Icona nome="avviso" :dimensione="14"/>{{ d.errore }}</span>
        </div>
        <div class="caldaia-widget">
          <div class="cw" style="--cw: #FF3B30"><small><Icona nome="termometro" :dimensione="14"/>Mandata</small><b>{{ gradi(d?.mandata ?? null) }}</b><span>ritorno {{ gradi(d?.ritorno ?? null) }}</span></div>
          <div class="cw" style="--cw: #FF9500"><small><Icona nome="goccia" :dimensione="14"/>Acqua calda</small><b>{{ gradi(d?.acs ?? null) }}</b><span>accumulo</span></div>
          <div class="cw" style="--cw: #0A84FF"><small><Icona nome="neve" :dimensione="14"/>Esterno</small><b>{{ gradi(d?.esterna ?? null) }}</b><span>sonda della macchina</span></div>
          <div class="cw" style="--cw: #FFCC00"><small><Icona nome="fulmine" :dimensione="14"/>Potenza</small><b>{{ d?.potenza != null ? f.numero(Math.round(d.potenza * 100) / 100) + ' kW' : '–' }}</b><span>elettrica adesso</span></div>
        </div>

        <h2 class="sezione-operazione">Efficienza</h2>
        <Gruppo nota="COP: kWh di calore prodotti per ogni kWh di luce. Sopra 3 la pompa di calore conviene sul pellet; d’inverno, col freddo, scende." nota-sempre>
          <div class="valore-grande">
            <div class="etichetta">COP di oggi</div>
            <div class="numero">{{ d?.cop != null ? f.numero(Math.round(d.cop * 10) / 10) : '–' }}</div>
            <div class="secondario">{{ d?.cop ? 'Calore a ' + euroKwh(prezzoLuce() / d.cop) : 'Si calcola da kWh di calore e di luce' }}</div>
          </div>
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
    computed: { d() { return datiPdc(); } },
    methods: { apri, gradi, kwh, prezzoLuce, quandoLettura, euroKwh: v => f.numero(Math.round(v * 1000) / 1000) + ' €/kWh' },
    setup() { return { f }; }
};

export const SaunaPagina = {
    components: { InAttesa },
    props: { id: String },
    template: `
      <Pagina titolo="Sauna">
        <InAttesa v-if="!d" cosa="della sauna"/>
        <div class="eroe-dati" :class="{ spento: !d || !d.accesa, acceso: d?.accesa }">
          <small>{{ d ? 'Ultima lettura ' + quandoLettura(d.momento) : 'Stato' }}</small>
          <b>{{ d ? (d.accesa ? 'Accesa' : 'Spenta') : '–' }}</b>
          <span v-if="d?.accesa && d.ore !== null" :class="{ 'eroe-errore': d.ore >= ORE_AVVISO_SAUNA }">da {{ durata(d.ore) }}</span>
        </div>
        <div class="caldaia-widget">
          <div class="cw" style="--cw: #FF9500"><small><Icona nome="termometro" :dimensione="14"/>Temperatura</small><b>{{ d?.temp != null ? f.numero(Math.round(d.temp)) + ' °C' : '–' }}</b><span>{{ d?.obiettivo != null ? 'obiettivo ' + f.numero(d.obiettivo) + ' °C' : 'cabina' }}</span></div>
          <div class="cw" style="--cw: #FFCC00"><small><Icona nome="fulmine" :dimensione="14"/>Potenza</small><b>{{ d?.kw != null ? f.numero(d.kw) + ' kW' : '–' }}</b><span>{{ d?.kw && d?.ore ? '≈ ' + f.euro(d.kw * d.ore * prezzoLuce()) + ' finora' : 'stufa' }}</span></div>
        </div>
        <Gruppo :nota="'Se resta accesa più di ' + ORE_AVVISO_SAUNA + ' ore arriva un avviso (anche come notifica). L’app non la accende né la spegne.'" nota-sempre>
          <Riga titolo="Costo di un’ora" :valore="d?.kw ? f.euro(d.kw * prezzoLuce()) : '–'"/>
        </Gruppo>
      </Pagina>`,
    data() { return { ORE_AVVISO_SAUNA }; },
    computed: { d() { return datiSauna(); } },
    methods: {
        prezzoLuce, quandoLettura,
        durata(ore) { return ore < 1 ? Math.round(ore * 60) + ' min' : f.numero(Math.floor(ore)) + ' h ' + Math.round((ore % 1) * 60) + ' min'; }
    },
    setup() { return { f }; }
};
