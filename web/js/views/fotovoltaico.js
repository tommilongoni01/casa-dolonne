// Produzione del fotovoltaico letta in automatico da FusionSolar (link Kiosk, sola lettura): ogni 15 minuti
// Supabase salva potenza, resa e curva della giornata (vedi supabase/aggiornamento-24-fotovoltaico.sql).
// Statistiche mese per mese (resa, consumo, rete, batteria) dai report di FusionSolar (aggiornamento-25 e 26).
import { db } from '../store.js';
import { backend } from '../backend.js';
import * as f from '../format.js';
import { serieEnergia, sommaEnergia, prezzoKwhAl } from '../logic.js';

const VERDE = '#34C759';
const COLORI_ANNI = ['#34C759', '#0A84FF', '#FF9500', '#AF52DE'];
// Colori come in FusionSolar: resa (autoconsumo verde scuro, immessa verde chiaro), consumo (da FV arancione, da rete giallo).
const COLORI = { autoconsumo: '#0A9B55', immessa: '#8BD45F', daFv: '#FF5A1F', daRete: '#FFC226', consumo: '#FF9500' };
const NOMI_MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const NOMI_MESI_LUNGHI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const VISTE = [['mese', 'Mese'], ['anno', 'Anno'], ['totale', 'Durata di vita']];

const kwh = v => v >= 1000 ? f.numero(Math.round(v / 10) / 100) + ' MWh' : f.numero(Math.round(v * 10) / 10) + ' kWh';
const kw = v => f.numero(Math.round(v * 100) / 100) + ' kW';
const oraDi = i => String(Math.floor(i / 12)).padStart(2, '0') + ':' + String(i % 12 * 5).padStart(2, '0');
const isoGiorno = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const somma = (righe, k) => righe.some(r => r[k] !== null && r[k] !== undefined) ? righe.reduce((t, r) => t + (Number(r[k]) || 0), 0) : null;
const percento = (v, totale) => totale > 0 ? f.numero(Math.round(v / totale * 1000) / 10) + '%' : '–';

/// Anello a due parti con il totale al centro e le due voci ai lati, come in FusionSolar.
const AnelloEnergia = {
    props: { titolo: String, totale: Number, parti: Array },   // parti: [{ nome, valore, colore }] (due)
    template: `
      <div class="fv-anello">
        <div class="fv-anello-titolo">{{ titolo }}</div>
        <div class="fv-anello-riga">
          <div class="fv-anello-voce" v-for="(p, i) in parti" :key="p.nome" :style="{ order: i === 0 ? 0 : 2 }">
            <b :style="{ color: p.colore }">{{ kwh(p.valore) }}</b>
            <span>{{ p.nome }}</span>
            <small>{{ percento(p.valore, totale) }}</small>
          </div>
          <svg viewBox="0 0 120 120" class="fv-anello-svg" style="order: 1">
            <circle cx="60" cy="60" r="48" class="fv-anello-fondo"/>
            <circle v-for="a in archi" :key="a.colore" cx="60" cy="60" r="48" fill="none" :stroke="a.colore" stroke-width="13"
                    stroke-linecap="round" :stroke-dasharray="a.lunghezza + ' ' + C" :stroke-dashoffset="-a.inizio" transform="rotate(-90 60 60)"/>
            <text x="60" y="58" text-anchor="middle" class="fv-anello-totale">{{ numero(totale) }}</text>
            <text x="60" y="76" text-anchor="middle" class="fv-anello-unita">{{ unita(totale) }}</text>
          </svg>
        </div>
      </div>`,
    computed: {
        C() { return 2 * Math.PI * 48; },
        /// Archi con un piccolo stacco tra le parti (le parti quasi nulle restano un puntino).
        archi() {
            const tot = this.parti.reduce((t, p) => t + Math.max(0, p.valore || 0), 0);
            if (!tot) return [];
            const stacco = this.parti.filter(p => p.valore > 0).length > 1 ? 14 : 0;
            let inizio = stacco / 2;
            return this.parti.filter(p => p.valore > 0).map(p => {
                const lunghezza = Math.max(0.1, p.valore / tot * this.C - stacco);
                const arco = { colore: p.colore, inizio, lunghezza };
                inizio += lunghezza + stacco;
                return arco;
            });
        }
    },
    methods: {
        kwh, percento,
        numero(v) { return v >= 1000 ? f.numero(Math.round(v / 10) / 100) : f.numero(Math.round(v * 100) / 100); },
        unita(v) { return v >= 1000 ? 'MWh' : 'kWh'; }
    }
};

export const ProduzioneFotovoltaico = {
    template: `
      <div class="fotovoltaico">
        <Vuoto v-if="!stato || !stato.aggiornato" icona="sole" :colore="VERDE" titolo="Collegamento con FusionSolar non attivo"
               :testo="stato?.errore || 'Quando il collegamento è attivo, qui compaiono potenza, produzione e grafici aggiornati ogni 15 minuti.'"/>
        <template v-else>
          <Gruppo v-if="avvisi.length">
            <Riga v-for="a in avvisi" :key="a" icona="avviso" colore="var(--arancione)" :titolo="a"/>
          </Gruppo>

          <!-- Adesso -->
          <div class="fv-adesso">
            <div class="fv-potenza">
              <small>Potenza adesso</small>
              <b v-conta="kw(stato.potenza_kw)">{{ kw(stato.potenza_kw) }}</b>
              <span>Aggiornato {{ quando }}</span>
            </div>
            <span class="fv-sole" :class="{ attivo: Number(stato.potenza_kw) > 0.05 }"><Icona nome="sole" :dimensione="30"/></span>
          </div>
          <div class="numeri-chiave fv-numeri">
            <div v-for="n in numeri" :key="n.nome"><small>{{ n.nome }}</small><b v-conta="n.valore">{{ n.valore }}</b><span v-if="n.dettaglio">{{ n.dettaglio }}</span></div>
          </div>

          <!-- Giornata, in stile Borsa -->
          <h2 class="sezione-operazione">Giornata</h2>
          <div class="scheda-borsa">
            <div class="fv-giorno">
              <button type="button" class="pulsante-barra" :disabled="indiceGiorno >= giorni.length - 1" @click="indiceGiorno++" aria-label="Giorno precedente"><Icona nome="indietro" :dimensione="18"/></button>
              <span>{{ nomeGiorno }}</span>
              <button type="button" class="pulsante-barra" :disabled="indiceGiorno <= 0" @click="indiceGiorno--" aria-label="Giorno seguente"><Icona nome="avanti" :dimensione="18"/></button>
            </div>
            <div class="borsa-testa">
              <small>{{ testa.etichetta }}</small>
              <b>{{ testa.valore }}</b>
              <span v-if="testa.dettaglio" class="borsa-variazione">{{ testa.dettaglio }}</span>
            </div>
            <div v-if="numeriGiorno.length" class="numeri-chiave fv-numeri-statistiche fv-numeri-giorno">
              <div v-for="n in numeriGiorno" :key="n.nome"><small>{{ n.nome }}</small><b>{{ n.valore }}</b><span v-if="n.dettaglio">{{ n.dettaglio }}</span></div>
            </div>
            <GraficoBorsa v-if="punti.length" :punti="punti" :colore="VERDE" :formato="v => f.numero(v)" unita="kW" :quante-x="5" :formato-x="d => oraDi(Math.round((d - inizioGiorno) / 300000))"
                          @scorri="i => scorso = i"/>
            <p v-else class="borsa-nota">La curva di potenza c'è solo per i giorni letti dal Kiosk (da dicembre 2026).</p>
          </div>

          <!-- Statistiche come in FusionSolar: resa, consumo, batteria e grafico per mese, anno o tutta la vita -->
          <template v-if="mesi.length">
            <h2 class="sezione-operazione">Statistiche</h2>
            <div class="scheda-borsa fv-statistiche">
              <div class="segmenti">
                <button v-for="[id, nome] in VISTE" :key="id" :class="{ attivo: vista === id }" @click="scegliVista(id)">{{ nome }}</button>
              </div>
              <div v-if="vista !== 'totale'" class="fv-giorno">
                <button type="button" class="pulsante-barra" :disabled="indiceAttivo <= 0" @click="indicePeriodo = indiceAttivo - 1" aria-label="Periodo precedente"><Icona nome="indietro" :dimensione="18"/></button>
                <span>{{ nomePeriodo }}</span>
                <button type="button" class="pulsante-barra" :disabled="indiceAttivo >= periodi.length - 1" @click="indicePeriodo = indiceAttivo + 1" aria-label="Periodo seguente"><Icona nome="avanti" :dimensione="18"/></button>
              </div>
              <div class="fv-anelli">
                <AnelloEnergia titolo="Resa" :totale="dati.produzione" :parti="[
                    { nome: 'Autoconsumo', valore: dati.autoconsumo, colore: COLORI.autoconsumo },
                    { nome: 'Immessa in rete', valore: dati.immessa, colore: COLORI.immessa }]"/>
                <AnelloEnergia v-if="dati.consumo !== null" titolo="Consumo" :totale="dati.consumo" :parti="[
                    { nome: 'Da FV', valore: dati.daFv, colore: COLORI.daFv },
                    { nome: 'Da rete', valore: dati.daRete, colore: COLORI.daRete }]"/>
              </div>
              <div class="numeri-chiave fv-numeri-statistiche">
                <div v-for="n in numeriPeriodo" :key="n.nome"><small>{{ n.nome }}</small><b>{{ n.valore }}</b><span v-if="n.dettaglio">{{ n.dettaglio }}</span></div>
              </div>
              <div v-if="barrePeriodo.length" class="fv-barre">
                <Barre :voci="barrePeriodo" :colore="VERDE" :colore-confronto="COLORI.consumo" nome="Produzione" :nome-confronto="dati.consumo !== null ? 'Consumo' : ''"
                       :formato="v => f.numero(Math.round(v))"/>
              </div>
              <p v-if="notaPeriodo" class="borsa-nota">{{ notaPeriodo }}</p>
            </div>
          </template>

          <!-- Ultimi 30 giorni -->
          <h2 class="sezione-operazione">Ultimi 30 giorni</h2>
          <Gruppo :nota="notaStorico" nota-sempre>
            <Barre :voci="ultimi30" :colore="VERDE" :formato="v => f.numero(Math.round(v * 10) / 10)"/>
          </Gruppo>

          <!-- Mese per mese, un colore per anno -->
          <template v-if="serieAnni.length">
            <h2 class="sezione-operazione">Mese per mese</h2>
            <Gruppo nota="Produzione di ogni mese negli anni (kWh): tocca un mese per leggere i valori." nota-sempre>
              <BarreAnni :serie="serieAnni" :formato="v => kwh(v)"/>
            </Gruppo>
          </template>
        </template>
      </div>`,
    components: { AnelloEnergia },
    data() { return { VERDE, COLORI, VISTE, indiceGiorno: 0, scorso: null, vista: 'anno', indicePeriodo: null }; },
    computed: {
        stato() { return db.fotovoltaico_stato?.[0] ?? null; },
        /// Giorni salvati, dal più recente.
        giorni() { return [...(db.fotovoltaico_giorni ?? [])].sort((a, b) => String(b.giorno).localeCompare(String(a.giorno))); },
        giorno() { return this.giorni[this.indiceGiorno] ?? null; },
        inizioGiorno() { return new Date(this.giorno?.giorno + 'T00:00:00'); },
        quando() {
            const t = new Date(this.stato.aggiornato), oggi = isoGiorno(new Date()) === isoGiorno(t);
            return (oggi ? 'alle ' : f.data(isoGiorno(t)) + ' alle ') + f.ora(t);
        },
        /// Prezzo di un kWh (€/kWh): dalla "quota per consumi" della bolletta più recente, con accisa e IVA;
        /// se nessuna bolletta ce l'ha, il costo medio delle bollette degli ultimi 12 mesi (stima per eccesso).
        prezzoMedio() { return sommaEnergia(serieEnergia().slice(-12)).prezzo; },
        prezzo() { return prezzoKwhAl(isoGiorno(new Date())) ?? this.prezzoMedio; },
        prezzoDaBolletta() { return prezzoKwhAl(isoGiorno(new Date())) !== null; },
        numeri() {
            const s = this.stato, valore = v => this.prezzo && v ? ' · ≈ ' + f.euro(v * this.prezzo) : '';
            return [
                { nome: 'Oggi', valore: kwh(Number(s.oggi_kwh) || 0), dettaglio: valore(Number(s.oggi_kwh)).slice(3) },
                { nome: 'Questo mese', valore: kwh(Number(s.mese_kwh) || 0), dettaglio: valore(Number(s.mese_kwh)).slice(3) },
                { nome: "Quest'anno", valore: kwh(Number(s.anno_kwh) || 0), dettaglio: valore(Number(s.anno_kwh)).slice(3) },
                { nome: "Dall'installazione", valore: kwh(Number(s.totale_kwh) || 0), dettaglio: valore(Number(s.totale_kwh)).slice(3) }
            ];
        },
        avvisi() {
            const elenco = [];
            if (this.stato.errore) elenco.push(this.stato.errore);
            const ore = (Date.now() - new Date(this.stato.aggiornato)) / 3600000;
            if (ore > 2) elenco.push(`Nessun dato nuovo da ${ore > 48 ? Math.round(ore / 24) + ' giorni' : Math.round(ore) + ' ore'}`);
            if (this.stato.scadenza_kiosk) {
                const giorni = Math.round((new Date(this.stato.scadenza_kiosk) - Date.now()) / 86400000);
                if (giorni <= 30) elenco.push(giorni < 0 ? 'Il link Kiosk di FusionSolar è scaduto: va rinnovato' : `Il link Kiosk di FusionSolar scade tra ${giorni} giorni: va rinnovato`);
            }
            return elenco;
        },
        nomeGiorno() {
            if (!this.giorno) return '';
            const oggi = isoGiorno(new Date()), ieri = isoGiorno(new Date(Date.now() - 86400000));
            return this.giorno.giorno === oggi ? 'Oggi' : this.giorno.giorno === ieri ? 'Ieri' : f.data(this.giorno.giorno);
        },
        /// Curva del giorno scelto: un punto ogni 5 minuti (null = nessun dato, es. ore future).
        punti() {
            const curva = this.giorno?.curva ?? [];
            const base = new Date(this.giorno?.giorno + 'T00:00:00');
            // Un punto in più a mezzanotte (24:00), così l'asse ha le ore tonde 00 · 06 · 12 · 18 · 24.
            const punti = curva.map((v, i) => ({ x: new Date(base.getTime() + i * 300000), y: v === null || v === undefined ? null : Number(v) }));
            if (punti.length) punti.push({ x: new Date(base.getTime() + curva.length * 300000), y: null });
            return punti;
        },
        testa() {
            if (this.scorso !== null && this.punti[this.scorso]) {
                const p = this.punti[this.scorso];
                return { etichetta: oraDi(this.scorso), valore: p.y === null ? '–' : kw(p.y) };
            }
            const valori = this.punti.filter(p => p.y !== null);
            const picco = valori.reduce((m, p) => (p.y > (m?.y ?? -1) ? p : m), null);
            return {
                etichetta: 'Prodotti ' + (this.nomeGiorno === 'Oggi' || this.nomeGiorno === 'Ieri' ? this.nomeGiorno.toLowerCase() : 'il ' + this.nomeGiorno),
                valore: kwh(Number(this.giorno?.kwh) || 0),
                dettaglio: picco && picco.y > 0 ? `Picco ${kw(picco.y)} alle ${oraDi(this.punti.indexOf(picco))}` : ''
            };
        },
        /// Consumo, rete e batteria del giorno (dai report mensili; i giorni letti solo dal Kiosk non li hanno).
        numeriGiorno() {
            const g = this.giorno;
            if (!g || g.consumo === null || g.consumo === undefined) return [];
            const daFv = Math.max(0, Number(g.consumo) - (Number(g.prelevata) || 0));
            return [
                { nome: 'Consumo', valore: kwh(Number(g.consumo)), dettaglio: `${percento(daFv, Number(g.consumo))} da FV` },
                { nome: 'Da rete', valore: kwh(Math.min(Number(g.prelevata) || 0, Number(g.consumo))) },
                { nome: 'Immessa in rete', valore: kwh(Number(g.immessa) || 0) },
                ...(g.carica !== null && g.carica !== undefined ? [{ nome: 'Batteria', valore: kwh(Number(g.carica)) + ' / ' + kwh(Number(g.scarica) || 0), dettaglio: 'Caricata / scaricata' }] : [])
            ];
        },
        ultimi30() {
            const perGiorno = Object.fromEntries(this.giorni.map(g => [g.giorno, Number(g.kwh) || 0]));
            return Array.from({ length: 30 }, (_, k) => {
                const d = new Date(); d.setDate(d.getDate() - 29 + k);
                const chiave = isoGiorno(d);
                const segnato = k % 5 === 4;
                // Valore scritto sopra le barre solo ogni 5 giorni (altrimenti i numeri si sovrappongono).
                return { chiave, etichetta: segnato ? String(d.getDate()) : '', valore: perGiorno[chiave] ?? null, testo: segnato ? undefined : '' };
            });
        },
        notaStorico() {
            const primo = this.giorni.at(-1)?.giorno;
            return primo ? `kWh prodotti ogni giorno (dati ${f.art('dal', f.data(primo))}).` : '';
        },
        /// Produzione mese per mese (storico dei report + mese in corso dal Kiosk), un anno per serie (gli ultimi 4).
        serieAnni() {
            const anni = {};
            for (const m of this.mesi) {
                const [a, n] = m.chiave.split('-').map(Number);
                (anni[a] ??= Array(12).fill(null))[n - 1] = m.produzione;
            }
            return Object.keys(anni).sort().slice(-4).map((a, i) => ({ anno: a, colore: COLORI_ANNI[i], valori: anni[a] }));
        },

        // ----- Statistiche -----
        /// Mesi salvati, dal più vecchio: { chiave 'AAAA-MM', produzione, immessa, prelevata, consumo, ... }.
        mesi() {
            return [...(db.fotovoltaico_mesi ?? [])]
                .map(m => ({ ...m, chiave: String(m.mese).slice(0, 7) }))
                .sort((a, b) => a.chiave.localeCompare(b.chiave));
        },
        /// Periodi tra cui scorrere: i mesi ('AAAA-MM') o gli anni ('AAAA').
        periodi() {
            if (this.vista === 'mese') return this.mesi.map(m => m.chiave);
            return [...new Set(this.mesi.map(m => m.chiave.slice(0, 4)))];
        },
        /// Periodo mostrato: quello scelto con le frecce, altrimenti il più recente.
        indiceAttivo() { return this.indicePeriodo ?? this.periodi.length - 1; },
        periodo() { return this.vista === 'totale' ? null : this.periodi[this.indiceAttivo]; },
        righePeriodo() { return this.vista === 'totale' ? this.mesi : this.mesi.filter(m => m.chiave.startsWith(this.periodo)); },
        nomePeriodo() {
            if (!this.periodo) return '';
            if (this.vista === 'anno') return this.periodo;
            const [a, m] = this.periodo.split('-').map(Number);
            return NOMI_MESI_LUNGHI[m - 1] + ' ' + a;
        },
        /// Totali del periodo. L'autoconsumo è la produzione non immessa in rete (così il mese in corso,
        /// la cui produzione si aggiorna dal Kiosk, resta coerente); "da FV" è il consumo non preso dalla rete.
        dati() {
            const r = this.righePeriodo;
            const produzione = somma(r, 'produzione') ?? 0, immessa = somma(r, 'immessa') ?? 0;
            const consumo = somma(r, 'consumo'), prelevata = somma(r, 'prelevata') ?? 0;
            return {
                produzione, immessa, autoconsumo: Math.max(0, produzione - immessa),
                // La rete può caricare anche la batteria: la parte "da rete" del consumo non supera il consumo.
                consumo, prelevata, daRete: consumo === null ? 0 : Math.min(prelevata, consumo),
                daFv: consumo === null ? 0 : Math.max(0, consumo - prelevata),
                carica: somma(r, 'carica'), scarica: somma(r, 'scarica'),
                picco: Math.max(0, ...r.map(m => Number(m.picco_kw) || 0))
            };
        },
        numeriPeriodo() {
            const d = this.dati, elenco = [];
            if (d.consumo !== null && this.prezzo) {
                // Mese per mese, ognuno con il prezzo della sua bolletta.
                const risparmio = this.righePeriodo.reduce((t, m) => {
                    const daFv = m.consumo === null || m.consumo === undefined ? 0 : Math.max(0, Number(m.consumo) - (Number(m.prelevata) || 0));
                    return t + daFv * (prezzoKwhAl(m.chiave + '-15') ?? this.prezzoMedio ?? 0);
                }, 0);
                elenco.push({ nome: 'Risparmio in bolletta', valore: '≈ ' + f.euro(risparmio),
                              dettaglio: this.prezzoDaBolletta ? 'Energia FV usata in casa × prezzo del kWh' : 'Stima col costo medio delle bollette' });
            }
            if (d.carica !== null) elenco.push({ nome: 'Batteria', valore: kwh(d.carica) + ' / ' + kwh(d.scarica ?? 0), dettaglio: 'Caricata / scaricata' });
            if (d.picco > 0) elenco.push({ nome: 'Potenza di picco', valore: kw(d.picco) });
            return elenco;
        },
        /// Grafico del periodo: anno → 12 mesi, durata di vita → un anno per barra, mese → produzione giorno per giorno (dal Kiosk).
        barrePeriodo() {
            if (this.vista === 'anno') {
                return NOMI_MESI.map((nome, i) => {
                    const m = this.righePeriodo.find(r => Number(r.chiave.slice(5)) === i + 1);
                    return { chiave: nome, etichetta: nome.charAt(0).toUpperCase(), valore: m?.produzione ?? null,
                             confronto: m?.consumo ?? null, testo: '' };
                });
            }
            if (this.vista === 'totale') {
                return this.periodiAnni.map(a => {
                    const r = this.mesi.filter(m => m.chiave.startsWith(a));
                    return { chiave: a, etichetta: a, valore: somma(r, 'produzione'), confronto: somma(r, 'consumo') };
                });
            }
            const giorni = this.giorni.filter(g => String(g.giorno).startsWith(this.periodo));
            if (!giorni.length) return [];
            const [a, m] = this.periodo.split('-').map(Number), quanti = new Date(a, m, 0).getDate();
            const perGiorno = Object.fromEntries(giorni.map(g => [Number(String(g.giorno).slice(8)), g]));
            return Array.from({ length: quanti }, (_, k) => {
                const g = perGiorno[k + 1];
                return { chiave: String(k + 1), etichetta: (k + 1) % 5 === 0 ? String(k + 1) : '', testo: '',
                         valore: g ? Number(g.kwh) || 0 : null, confronto: g?.consumo ?? null };
            });
        },
        periodiAnni() { return [...new Set(this.mesi.map(m => m.chiave.slice(0, 4)))]; },
        notaPeriodo() {
            const parziale = this.righePeriodo.find(m => m.consumo !== null && m.dati_fino_al && m.dati_fino_al < this.fineMese(m.chiave));
            const parti = [];
            if (this.vista === 'mese' && !this.barrePeriodo.length) parti.push('Per i mesi passati ci sono solo i totali del mese.');
            if (this.vista === 'anno') parti.push('Barre: produzione (verde) e consumo (arancione) di ogni mese, in kWh.');
            if (this.vista === 'mese' && this.barrePeriodo.some(v => v.confronto !== null && v.confronto !== undefined)) parti.push('Barre: produzione (verde) e consumo (arancione) di ogni giorno, in kWh.');
            if (parziale) parti.push(`Consumo, rete e batteria di ${NOMI_MESI_LUNGHI[Number(parziale.chiave.slice(5)) - 1]} sono fermi ${f.art('al', f.data(parziale.dati_fino_al))} (ultimo report importato); la produzione è aggiornata.`);
            return parti.join(' ');
        }
    },
    watch: {
        indiceGiorno() { this.scorso = null; },
        /// I giorni passati arrivano senza la curva di potenza: si scarica quando si apre quel giorno.
        giorno: {
            immediate: true,
            async handler(g) {
                if (!g || g.curva !== undefined || !backend.curvaFotovoltaico) return;
                try { g.curva = await backend.curvaFotovoltaico(g.giorno); } catch { g.curva = []; }
            }
        }
    },
    methods: {
        kw, kwh, oraDi,
        scegliVista(v) { this.vista = v; this.indicePeriodo = null; },
        fineMese(chiave) { const [a, m] = chiave.split('-').map(Number); return `${chiave}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; }
    },
    setup() { return { f }; }
};
