// Manutenzione: stato della casa, sistemi, contratti e prodotti a scorta.
import { computed } from 'vue';
import { db, salva, elimina, caricaFile, puoModificare } from '../store.js';
import { nav, pila, apri, apriDaElenco, indietro, stessaPagina } from '../nav.js';
import { nomeContatto } from '../logic.js';
import * as f from '../format.js';
import {
    avvisi, operazioniDi, analisiScorta, sottoScorta, kgSiloDallaCaldaia, lettureDeposito, ultimoCaricoSilo, caloSilo,
    mostraPrevisioni, movimentiDi, nomeMovimento, statoScadenza, sezioneDi,
    ultimoRiempimento, interventiDi, tipologieDi, contatoriDi, lettureContatore, bolletteAcqua, carichiOrdinati, svuotamentiOrdinati, pelletDallUltimoSvuotamento, formatiDi, nomeConfezione, descriviConfezioni,
    prodottiOperazione, operazioneDiProdotto, categoriaPerOperazione, STATI_PRODOTTO, UNITA_MISURA, allarmi, coloreImpianto,
    calcoliAcquisto, fornitoriDi, nomeUnita, prezzoProdotto,
    conAvviso, costoContratto, costoAnnuoContratto, scadenzaContratto, mesiContratto, fornitoreContratto, quantitaScorta,
    bolletteOrdinate, nomeBimestre, impiantiContratto, contrattoDiImpianto, pianoContratto, costiVociAnno, anniContratto, costoContrattoNellAnno, interventiContrattoNellAnno
} from '../logic.js';
import { backend } from '../backend.js';
import { apriAllegato } from '../components.js';

// ---------------------------------------------------------------------
// Riquadri degli impianti (come l'app Casa di Apple)
// ---------------------------------------------------------------------
/// "oggi", "tra 5 giorni", "tra 4 mesi", "tra 2 anni"
export function traQuanto(data) {
    const giorni = f.giorniTra(new Date(), data);
    if (giorni <= 0) return 'oggi';
    if (giorni === 1) return 'domani';
    if (giorni < 45) return `tra ${giorni} giorni`;
    if (giorni < 548) return `tra ${Math.round(giorni / 30.4)} mesi`;
    return `tra ${Math.round(giorni / 365)} anni`;
}

/// Dato principale di un'operazione da mostrare in cima alla pagina dell'impianto: { tipo, etichetta, valore }.
function datoChiave(o) {
    if (o.tipo === 'ph') {
        const ultima = db.misure_ph.slice().sort((a, b) => b.data.localeCompare(a.data))[0];
        return ultima ? { tipo: o.tipo, etichetta: 'pH', valore: f.ph(ultima.dosimetro ?? ultima.scuba) } : null;
    }
    if (o.tipo === 'cenere') {
        const ultimo = svuotamentiOrdinati()[0];
        if (!ultimo) return null;
        const giorni = f.giorniTrascorsi(ultimo.data);
        return { tipo: o.tipo, etichetta: 'Cenere svuotata', valore: giorni === 0 ? 'oggi' : `${giorni} gg fa` };
    }
    if (o.tipo === 'cambioAcqua') {
        const inCorso = db.processi_acqua.find(p => !p.fine);
        return inCorso ? { tipo: o.tipo, etichetta: 'Acqua', valore: `${inCorso.tipo === 'svuotamento' ? 'Svuotamento' : 'Riempimento'} in corso` } : null;
    }
    const prodotti = prodottiOperazione(o);
    if (prodotti.length === 1) {
        const p = prodotti[0], a = analisiScorta(p);
        return { tipo: o.tipo, etichetta: o.titolo, valore: quantitaScorta(p, a.giacenza) };
    }
    return null;
}

/// Stato (rosso/arancione/verde/grigio), dati principali e prossima scadenza di un impianto.
export function riassuntoImpianto(sezione) {
    const operazioni = operazioniDi(sezione);
    const elenco = avvisi({ sezione });
    const stato = !operazioni.length ? 'vuoto'
        : elenco.some(a => a.gravita === 'scaduto') ? 'scaduto'
        : elenco.some(a => a.gravita === 'inScadenza' || a.gravita === 'inCorso') ? 'inScadenza' : 'ok';
    const etichetta = {
        vuoto: 'Nessuna operazione',
        scaduto: `${elenco.filter(a => a.gravita === 'scaduto').length} da fare`,
        inScadenza: elenco.length === 1 ? '1 avviso' : `${elenco.length} avvisi`,
        ok: 'In regola'
    }[stato];
    const dati = operazioni.map(datoChiave).filter(Boolean);
    // Prossima scadenza non ancora passata (anche se già in avviso), con l'operazione da aprire.
    const future = operazioni.flatMap(o => allarmi(o).filter(a => a.stato !== 'scaduta' && a.data)
        .map(a => ({ titolo: a.titolo, data: a.data, pagina: { nome: 'operazione', id: o.id } })));
    // Anche i contratti dell'impianto che non sono ancora scaduti.
    for (const c of db.contratti.filter(c => contrattoDiImpianto(c, sezione.id) && conAvviso(c))) {
        const data = scadenzaContratto(c);
        if (data && statoScadenza(data, c.preavviso_giorni) !== 'scaduta') future.push({ titolo: c.titolo, data, pagina: { nome: 'contratto', id: c.id } });
    }
    const p = future.sort((a, b) => a.data - b.data)[0];
    const prossima = p ? { titolo: p.titolo.replace(` · ${sezione.nome}`, '').replace(` ${sezione.nome}`, ''), data: p.data,
                           quando: traQuanto(p.data), pagina: p.pagina } : null;
    return { stato, etichetta, dati, prossima };
}

/// Riquadro compatto di un impianto nella home: solo icona e nome (stato e scadenze sono nel cruscotto).
export const TesseraImpianto = {
    props: { sezione: Object, selezionata: Boolean },
    template: `
      <button class="tessera-impianto" :class="{ selezionata }">
        <IconaQuadrata :nome="sezione.icona" :dimensione="32"/>
        <span class="ti-nome">{{ sezione.nome }}</span>
      </button>`
};

// ---------------------------------------------------------------------
// Codici QR da stampare e attaccare sugli impianti
// ---------------------------------------------------------------------
/// Indirizzo che apre direttamente un impianto (anche da fotocamera).
export const indirizzoImpianto = sezione => `${location.origin}${location.pathname}#casa/impianto:${sezione.id}`;

/// SVG del codice QR (libreria qrcode-generator, in vendor/qrcode.js).
function svgQR(testo) {
    const qr = window.qrcode(0, 'M');
    qr.addData(testo);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

export const CodiciQR = {
    props: { id: String },
    template: `
      <Pagina :titolo="id ? 'Codice QR' : 'Codici QR degli impianti'">
        <template #azioni>
          <button class="pulsante-barra" @click="stampa"><Icona nome="stampa" :dimensione="20"/> Stampa</button>
        </template>
        <Gruppo nota="Stampa e attacca il codice vicino all'impianto (caldaia, locale piscina, quadro elettrico…): inquadrandolo con la fotocamera dell'iPhone si apre direttamente la sua pagina, con operazioni, guide e contatti. La prima volta, nel browser, chiede l'accesso con email e codice.">
        </Gruppo>
        <div ref="area" class="codici-qr">
          <div v-for="s in impianti" :key="s.id" class="cartellino-qr">
            <div class="cartellino-testa"><img src="icone/icona-180.png" alt=""><span>Casa Dolonne</span></div>
            <div class="cartellino-nome"><IconaQuadrata :nome="s.icona" :dimensione="30"/>{{ s.nome }}</div>
            <div class="cartellino-codice" v-html="qr(s)"></div>
            <div class="cartellino-nota">Inquadra con la fotocamera per aprire istruzioni, operazioni e contatti</div>
          </div>
        </div>
      </Pagina>`,
    computed: {
        impianti() {
            const tutte = db.sezioni.slice().sort((a, b) => a.ordine - b.ordine);
            return this.id ? tutte.filter(s => s.id === this.id) : tutte;
        }
    },
    methods: {
        qr: s => svgQR(indirizzoImpianto(s)),
        /// Stampa solo i cartellini: copia temporanea fuori dall'app, nascosta sullo schermo.
        stampa() {
            const copia = document.createElement('div');
            copia.id = 'stampa';
            copia.innerHTML = this.$refs.area.outerHTML;
            document.body.append(copia);
            document.body.classList.add('in-stampa');
            const fine = () => { copia.remove(); document.body.classList.remove('in-stampa'); window.removeEventListener('afterprint', fine); };
            window.addEventListener('afterprint', fine);
            setTimeout(() => window.print(), 100);
        }
    }
};

// ---------------------------------------------------------------------
// Riepilogo delle operazioni (usato nella pagina dell'impianto)
// ---------------------------------------------------------------------
/// Riassunto dei dati live mostrato sotto il nome dell'operazione.
export function riepilogoOperazione(o) {
    const parti = [];
    switch (o.tipo) {
        case 'ph': {
            const ultima = db.misure_ph.slice().sort((a, b) => b.data.localeCompare(a.data))[0];
            if (ultima) parti.push(`pH ${f.ph(ultima.dosimetro ?? ultima.scuba)}`);
            const n = prodottiOperazione(o).length;
            if (n) parti.push(n === 1 ? '1 prodotto' : `${n} prodotti`);
            break;
        }
        case 'ossigeno': {
            const ultimo = ultimoRiempimento(o);
            if (ultimo) parti.push(`Ultimo riempimento ${f.giorniTrascorsi(ultimo)} giorni fa`);
            break;
        }
        case 'cambioAcqua': {
            const inCorso = db.processi_acqua.find(p => !p.fine);
            const ultimo = db.processi_acqua.slice().sort((a, b) => b.inizio.localeCompare(a.inizio))[0];
            if (inCorso) parti.push(`${inCorso.tipo === 'svuotamento' ? 'Svuotamento' : 'Riempimento'} in corso`);
            else if (ultimo) parti.push(`Ultimo ${f.art('il', f.dataBreve(ultimo.inizio))}`);
            break;
        }
        case 'pellet': {
            const ultimo = carichiOrdinati()[0];
            // Stesso valore della home e della pagina Caldaia: prima il pannello, poi la giacenza del magazzino.
            const pel = prodottiOperazione(o).find(p => p.categoria === 'pellet');
            const kg = kgSiloDallaCaldaia() ?? (pel ? analisiScorta(pel).giacenza * 100 : null);
            if (kg !== null) parti.push(`${f.quantita(Math.round(kg), 'kg')} nel silo`);
            if (ultimo) parti.push(`ultimo carico ${f.art('il', f.dataBreve(ultimo.data))}`);
            break;
        }
        case 'cenere': {
            const ultimo = svuotamentiOrdinati()[0];
            const kg = pelletDallUltimoSvuotamento()?.kg ?? null;
            if (ultimo) parti.push(`Ultimo svuotamento ${f.giorniTrascorsi(ultimo.data)} giorni fa${kg !== null ? ' · ' + f.quantita(Math.round(kg), 'kg') + ' bruciati' : ''}`);
            break;
        }
        case 'bollette': {
            const ultima = bolletteOrdinate().find(b => b.tipo !== 'altro');
            if (ultima) parti.push(`Ultima ${nomeBimestre(ultima.anno, ultima.bimestre)}${Number(ultima.importo) > 0 ? ' · ' + f.euro(ultima.importo) : ''}${Number(ultima.kwh) > 0 ? ' · ' + f.quantita(ultima.kwh, 'kWh') : ''}`);
            break;
        }
        case 'lavori': {
            const ultimo = interventiDi(o)[0];
            const n = interventiDi(o).length;
            parti.push(ultimo ? `${ultimo.titolo || 'Ultimo lavoro'} · ${f.dataBreve(ultimo.data)}` : 'Nessun lavoro registrato');
            if (n > 1) parti.push(`${n} lavori`);
            break;
        }
        case 'storico': {
            const ultimo = interventiDi(o)[0];
            parti.push(ultimo ? `Ultima ${f.art('il', f.dataBreve(ultimo.data))}` : 'Nessuna manutenzione registrata');
            break;
        }
        case 'chiusure': {
            const voci = tipologieDi(o), daFare = allarmi(o).filter(a => a.stato !== 'ok').length;
            parti.push(daFare ? (daFare === 1 ? '1 da fare' : `${daFare} da fare`) : voci.length ? 'Tutto fatto' : 'Nessuna voce');
            break;
        }
        case 'filtri': {
            const comp = tipologieDi(o), daFare = allarmi(o).filter(a => a.stato !== 'ok').length;
            parti.push(comp.length === 1 ? '1 componente' : `${comp.length} componenti`);
            if (daFare) parti.push(daFare === 1 ? '1 da fare' : `${daFare} da fare`);
            break;
        }
        case 'acqua': {
            const ultime = contatoriDi(o).map(c => lettureContatore(c)[0]).filter(Boolean).sort((a, b) => b.data.localeCompare(a.data));
            parti.push(ultime.length ? `Letto ${f.art('il', f.dataBreve(ultime[0].data))}` : 'Nessuna lettura');
            const b = bolletteAcqua().find(b => b.operazione_id === o.id);
            if (b?.importo != null) parti.push(`bolletta ${f.euro(b.importo)}`);
            break;
        }
        default:
            if (o.passaggi?.length) parti.push(`${o.passaggi.length} passaggi`);
    }
    const prodotti = prodottiOperazione(o);
    if (prodotti.length === 1 && !['ph', 'pellet'].includes(o.tipo)) parti.push(`scorta ${quantitaScorta(prodotti[0], analisiScorta(prodotti[0]).giacenza)}`);
    return parti.join(' · ');
}

export const PaginaMancante = {
    template: `<Pagina titolo=""><Vuoto icona="avviso" titolo="Elemento non trovato" testo="Potrebbe essere stato eliminato."/></Pagina>`
};

// ---------------------------------------------------------------------
// Contratti
// ---------------------------------------------------------------------
/// Stato della scadenza di un contratto e testo breve: "Si rinnova il 30 giu 2027", "Scade il …", "Scaduto il …".
export function scadenzaInfo(c) {
    const fine = scadenzaContratto(c);
    if (!fine) return { fine: null, stato: 'ok', testo: '' };
    const stato = conAvviso(c) ? statoScadenza(fine, c.preavviso_giorni) : 'ok';
    const verbo = stato === 'scaduta' ? 'Scaduto il' : c.rinnovo_automatico ? 'Si rinnova il' : 'Scade il';
    return { fine, stato, testo: `${verbo} ${f.dataBreve(fine)}` };
}

/// Pillole colorate degli impianti coperti da un contratto.
export const PilloleImpianti = {
    props: { contratto: Object },
    template: `
      <span v-if="impianti.length" class="pillole-impianti">
        <span v-for="s in impianti" :key="s.id" class="pillola-impianto" :style="{ '--c': coloreImpianto(s.id) }">{{ s.nome }}</span>
      </span>`,
    computed: { impianti() { return impiantiContratto(this.contratto).map(id => sezioneDi(id)).filter(Boolean).sort((a, b) => a.ordine - b.ordine); } },
    methods: { coloreImpianto }
};

/// Riga di un contratto: titolo, impianti coperti, fornitore e costo; la scadenza come badge solo quando si avvicina.
export const RigaContratto = {
    components: { PilloleImpianti },
    props: { contratto: Object },
    template: `
      <Riga quadrata icona="documento" :colore="coloreIcona" :titolo="contratto.titolo" freccia>
        <template #sottotitolo>
          <PilloleImpianti :contratto="contratto"/>
          <span class="riga-contratto-dettaglio">{{ dettaglio }}</span>
        </template>
        <template #fine><BadgeScadenza v-if="s.fine && s.stato !== 'ok'" :data="s.fine" :stato="s.stato"/></template>
      </Riga>`,
    computed: {
        s() { return scadenzaInfo(this.contratto); },
        coloreIcona() { return { scaduta: 'var(--rosso)', inScadenza: 'var(--arancione)' }[this.s.stato] ?? 'var(--blu)'; },
        dettaglio() {
            const c = this.contratto;
            return [fornitoreContratto(c), costoContratto(c) ? f.euro(costoAnnuoContratto(c)) + '/anno' : '', c.obbligo_legge ? 'obbligo di legge' : '',
                    this.s.stato === 'ok' ? this.s.testo.toLowerCase() : ''].filter(Boolean).join(' · ');
        }
    }
};

/// Scheda Contratti: ogni contratto una volta, dal più vicino alla scadenza; in cima costo, prossima scadenza e interventi.
export const Contratti = {
    components: { RigaContratto },
    template: `
      <Pagina titolo="Contratti" grande :con-indietro="false">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="nuovo = true" aria-label="Nuovo contratto"><Icona nome="piu"/></button>
        </template>
        <Vuoto v-if="!db.contratti.length" icona="documento" colore="var(--blu)" azione="Nuovo contratto" @azione="nuovo = true" titolo="Nessun contratto" testo="Aggiungi i contratti di manutenzione, assistenza e verifica degli impianti."/>
        <template v-else>
          <div class="capsule-stato">
            <div class="capsula-stato" style="--c: var(--verde)">
              <span class="capsula-icona piena"><Icona nome="andamento" :dimensione="17"/></span>
              <span class="capsula-testi"><small>Costo annuo</small><b v-conta="f.euro(totale)">{{ f.euro(totale) }}</b></span>
            </div>
            <button v-if="prossimo" type="button" class="capsula-stato" :class="{ attenzione: prossimo.s.stato === 'inScadenza', urgente: prossimo.s.stato === 'scaduta' }"
                    style="--c: var(--blu)" @click="apriDaElenco({ nome: 'contratto', id: prossimo.c.id })">
              <span class="capsula-icona" :class="{ piena: prossimo.s.stato !== 'ok' }"><Icona nome="calendario" :dimensione="17"/></span>
              <span class="capsula-testi"><small>Prossima scadenza</small><b>{{ f.dataBreve(prossimo.s.fine) }}</b></span>
            </button>
            <div v-if="interventi.previsti" class="capsula-stato" :class="{ attenzione: interventi.fatti < interventi.previsti }" style="--c: var(--arancione)">
              <span class="capsula-icona"><Icona nome="spuntaCerchio" :dimensione="17"/></span>
              <span class="capsula-testi"><small>Interventi {{ anno }}</small><b>{{ interventi.fatti }} di {{ interventi.previsti }}</b></span>
            </div>
          </div>
          <Gruppo class="griglia-schede">
            <RigaContratto v-for="c in ordinati" :key="c.id" :contratto="c" :selezionata="selezionata(c)" @click="apriDaElenco({ nome: 'contratto', id: c.id })"/>
          </Gruppo>
        </template>
        <ContrattoFoglio v-if="nuovo" @chiudi="nuovo = false"/>
      </Pagina>`,
    data() { return { nuovo: false, anno: new Date().getFullYear() }; },
    computed: {
        db() { return db; },
        /// Dal più vicino alla scadenza; quelli senza scadenza in fondo, per titolo.
        ordinati() {
            const fine = c => scadenzaContratto(c)?.getTime?.() ?? Infinity;
            return db.contratti.slice().sort((a, b) => fine(a) - fine(b) || a.titolo.localeCompare(b.titolo));
        },
        prossimo() {
            const c = this.ordinati.find(c => scadenzaContratto(c));
            return c ? { c, s: scadenzaInfo(c) } : null;
        },
        interventi() {
            return db.contratti.filter(c => Number(c.interventi_anno) > 0).reduce((t, c) => ({
                previsti: t.previsti + Number(c.interventi_anno),
                fatti: t.fatti + Math.min(Number(c.interventi_anno), interventiContrattoNellAnno(c, this.anno).length)
            }), { previsti: 0, fatti: 0 });
        },
        totale() { return db.contratti.reduce((t, c) => t + costoAnnuoContratto(c), 0); }
    },
    methods: {
        apriDaElenco, puoModificare,
        selezionata(c) { return nav.largo && stessaPagina(pila()[0], { nome: 'contratto', id: c.id }); }
    },
    setup() { return { f }; }
};

export const ContrattoPagina = {
    components: { PilloleImpianti },
    props: { id: String },
    template: `
      <Pagina v-if="contratto" :titolo="contratto.titolo">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="modifica = true">Modifica</button>
        </template>
        <!-- Intestazione come impianti e prodotti: fornitore, impianti, numeri chiave e contatto del fornitore -->
        <div class="eroe-impianto eroe-contratto" :style="{ '--colore-impianto': coloreIcona, '--colore-stato': coloreIcona }">
          <IconaQuadrata nome="documento" :colore="coloreIcona" :dimensione="60"/>
          <h2>{{ contratto.titolo }}</h2>
          <span v-if="fornitore" class="eroe-sottotitolo">{{ fornitore }}<template v-if="contratto.obbligo_legge"> · obbligo di legge</template></span>
          <PilloleImpianti :contratto="contratto"/>
          <div class="eroe-numeri">
            <div class="eroe-numero"><b>{{ costoContratto(contratto) ? f.euro(costoAnnuoContratto(contratto)) : '–' }}</b><small>All’anno</small></div>
            <div class="eroe-numero"><b :style="{ color: s.stato !== 'ok' ? coloreIcona : null }">{{ s.fine ? f.dataBreve(s.fine) : '–' }}</b>
              <small>{{ s.stato === 'scaduta' ? 'Scaduto' : contratto.rinnovo_automatico ? 'Rinnovo' : 'Scadenza' }}</small></div>
            <div v-if="contratto.interventi_anno > 0" class="eroe-numero"><b>{{ interventiAnno.length }} di {{ contratto.interventi_anno }}</b><small>Interventi {{ annoCorrente }}</small></div>
          </div>
          <div v-if="contatto" class="azioni-contatto azioni-contratto">
            <component :is="tel ? 'a' : 'span'" :href="tel ? 'tel:' + tel : null"><Icona nome="telefono"/>chiama</component>
            <component :is="contatto.email ? 'a' : 'span'" :href="contatto.email ? 'mailto:' + contatto.email : null"><Icona nome="posta"/>email</component>
            <a href="#" @click.prevent="apri({ nome: 'contatto', id: contatto.id })"><Icona nome="persona"/>contatto</a>
          </div>
        </div>

        <!-- Periodo in corso: quanto ne è passato e quanto manca al rinnovo o alla scadenza -->
        <Gruppo v-if="periodo" :nota="periodo.nota" nota-sempre>
          <div class="riga riga-spazio">
            <div class="spazio-testa"><span>{{ periodo.titolo }}</span><span class="spazio-valore">{{ periodo.mancano }}</span></div>
            <div class="spazio-barra"><span :style="{ width: periodo.percento + '%', background: coloreIcona }"></span></div>
          </div>
        </Gruppo>

        <!-- Interventi previsti dal contratto e quelli registrati quest'anno (nelle Manutenzioni dell'impianto) -->
        <Gruppo v-if="contratto.interventi_anno > 0" titolo="Interventi"
                nota="Registra qui ogni intervento fatto: finisce anche nelle Manutenzioni dell'impianto, legato a questo contratto." nota-sempre>
          <Riga :titolo="'Fatti nel ' + annoCorrente" :sottotitolo="testoPrevisti">
            <template #fine>
              <span class="pallini-interventi" :aria-label="interventiAnno.length + ' di ' + contratto.interventi_anno">
                <i v-for="n in Number(contratto.interventi_anno)" :key="n" :class="{ fatto: n <= interventiAnno.length }"></i>
              </span>
            </template>
          </Riga>
          <Riga v-for="i in interventiAnno" :key="i.id" icona="spunta" colore="var(--verde)" :titolo="i.titolo || 'Intervento'"
                :sottotitolo="[f.dataBreve(i.data), i.esecutore].filter(Boolean).join(' · ')" @click="puoModificare() && (intervento = { voce: i })"/>
          <Riga v-if="puoModificare() && operazioneManutenzioni" azione icona="piuCerchio" titolo="Registra intervento fatto" @click="intervento = {}"/>
        </Gruppo>
        <InterventoFoglio v-if="intervento" :operazione="operazioneDi(intervento.voce)" :intervento="intervento.voce"
                          :contratto-iniziale="contratto.id" @chiudi="intervento = null"/>
        <Gruppo v-if="piano.voci.length" titolo="Voci del contratto" :nota="notaVoci" nota-sempre>
          <Riga v-for="(v, i) in piano.voci" :key="i" :titolo="v.nome" :sottotitolo="v.iva ? 'IVA ' + f.numero(v.iva) + '%' : 'senza IVA'"
                :valore="f.euro(v.importo) + ' l\u2019anno'"/>
        </Gruppo>
        <Gruppo titolo="Costi per anno" :nota="impianti.length > 1 ? 'Nei costi degli impianti il contratto è diviso in parti uguali tra ' + impianti.length + ' impianti.' : 'IVA inclusa.'" nota-sempre>
          <Riga v-if="!righeAnni.length" titolo="Nessun costo indicato" class="secondario"/>
          <Riga v-for="r in righeAnni" :key="r.anno" :titolo="String(r.anno)" :sottotitolo="r.dettaglio" :valore="f.euro(r.costo)"/>
          <Riga v-if="righeAnni.length > 1" titolo="Totale" :valore="f.euro(costoContratto(contratto))" style="font-weight:600"/>
        </Gruppo>
        <Gruppo titolo="Dettagli">
          <Riga v-if="contratto.numero" titolo="Numero" :valore="contratto.numero"/>
          <Riga titolo="Durata" :valore="durata + (contratto.rinnovo_automatico ? ', tacito rinnovo' : '')"/>
          <Riga v-if="contratto.inizio" titolo="Inizio" :valore="f.data(contratto.inizio)"/>
          <Riga titolo="Avviso di scadenza" :valore="conAvviso(contratto) ? (contratto.preavviso_giorni ?? 30) + ' giorni prima' : 'No'"/>
        </Gruppo>
        <Gruppo v-if="contratto.allegato" titolo="Documento">
          <Riga icona="documento" :titolo="contratto.nome_allegato || 'Apri contratto'" freccia @click="apriAllegato"/>
        </Gruppo>
        <Gruppo v-if="contratto.note" titolo="Note"><div class="riga testo-descrizione">{{ contratto.note }}</div></Gruppo>
        <ContrattoFoglio v-if="modifica" :contratto="contratto" @chiudi="modifica = false"/>
      </Pagina>
      <PaginaMancante v-else/>`,
    data() { return { modifica: false, intervento: null }; },
    computed: {
        contratto() { return db.contratti.find(c => c.id === this.id); },
        /// Operazione Manutenzioni del primo impianto del contratto: lì vengono salvati gli interventi.
        operazioneManutenzioni() {
            for (const id of impiantiContratto(this.contratto)) {
                const o = db.operazioni.find(o => o.sezione_id === id && o.tipo === 'storico');
                if (o) return o;
            }
            return null;
        },
        impianti() { return impiantiContratto(this.contratto).map(id => sezioneDi(id)).filter(Boolean); },
        annoCorrente() { return new Date().getFullYear(); },
        testoPrevisti() { return `${this.contratto.interventi_anno} previsti all’anno`; },
        s() { return scadenzaInfo(this.contratto); },
        coloreIcona() { return { scaduta: 'var(--rosso)', inScadenza: 'var(--arancione)' }[this.s.stato] ?? 'var(--blu)'; },
        /// Fornitore nei Contatti: stessa azienda o stesso nome (senza maiuscole e spazi in più).
        contatto() {
            const n = this.fornitore.toLowerCase().trim();
            if (!n) return null;
            return db.contatti.find(c => [c.azienda, nomeContatto(c)].some(x => (x ?? '').toLowerCase().trim() === n))
                ?? db.contatti.find(c => (c.azienda ?? '').trim() && ((c.azienda.toLowerCase().includes(n)) || n.includes(c.azienda.toLowerCase().trim()))) ?? null;
        },
        tel() { return (this.contatto?.cellulare || this.contatto?.telefono || '').replace(/[^\d+]/g, ''); },
        /// Periodo in corso: dall'ultimo rinnovo (o dall'inizio) alla prossima scadenza.
        periodo() {
            const fine = this.s.fine;
            if (!fine || this.s.stato === 'scaduta') return null;
            const inizio = f.aggiungiMesi(fine, -this.mesi);
            const tot = fine - inizio, passato = Date.now() - inizio;
            const giorni = Math.max(0, Math.ceil((fine - Date.now()) / 86400000));
            const mesi = Math.round(giorni / 30.44);
            const mancano = giorni <= 45 ? (giorni === 1 ? 'manca 1 giorno' : `mancano ${giorni} giorni`) : mesi === 1 ? 'manca 1 mese' : `mancano ${mesi} mesi`;
            return {
                titolo: this.contratto.rinnovo_automatico ? 'Al prossimo rinnovo' : 'Alla scadenza',
                mancano, percento: Math.min(100, Math.max(2, passato / tot * 100)),
                nota: `Periodo dal ${f.dataBreve(inizio)} al ${f.dataBreve(fine)}.` + (conAvviso(this.contratto) ? ` Avviso ${this.contratto.preavviso_giorni ?? 30} giorni prima.` : '')
            };
        },
        interventiAnno() { return interventiContrattoNellAnno(this.contratto, this.annoCorrente).sort((a, b) => a.data.localeCompare(b.data)); },
        piano() { return pianoContratto(this.contratto); },
        notaVoci() {
            const p = Number(this.piano.adeguamento) || 0;
            return 'Costo annuo IVA esclusa' + (p ? ` · adeguamento ${f.numero(p)}% l'anno` : '') + (this.piano.variazioni.length ? ' · con variazioni negli anni' : '') + '.';
        },
        /// Costo di ogni anno del contratto (dal più recente), con le voci e le variazioni di quell'anno.
        righeAnni() {
            if (!this.piano.voci.length) return [];
            return anniContratto(this.contratto).map(anno => {
                const voci = costiVociAnno(this.contratto, anno);
                const parti = voci.length > 1 ? voci.map(v => `${v.nome} ${f.euro(v.lordo)}`) : [];
                const variazioni = this.piano.variazioni.filter(v => v.anno === anno).map(v => v.nota || `nuovo costo ${this.piano.voci[v.voce].nome.toLowerCase()}`);
                return { anno, costo: costoContrattoNellAnno(this.contratto, anno), dettaglio: [...parti, ...variazioni].join(' · ') };
            }).reverse();
        },
        fornitore() { return fornitoreContratto(this.contratto); },
        fine() { return scadenzaContratto(this.contratto); },
        mesi() { return mesiContratto(this.contratto); },
        durata() { return descriviDurata(this.mesi); },
        stato() { return statoScadenza(this.fine, this.contratto.preavviso_giorni); }
    },
    methods: {
        puoModificare, conAvviso, costoContratto, costoAnnuoContratto, apri,
        operazioneDi(i) { return (i && db.operazioni.find(o => o.id === i.operazione_id)) || this.operazioneManutenzioni; },
        apriAllegato() { apriAllegato(this.contratto.allegato, this.contratto.nome_allegato || 'Contratto.pdf'); }
    },
    setup() { return { f }; }
};

/// "2 anni", "6 mesi", "1 anno e 6 mesi"
export function descriviDurata(mesi) {
    const a = Math.floor(mesi / 12), m = mesi % 12;
    const anni = a ? (a === 1 ? '1 anno' : `${a} anni`) : '', resto = m ? (m === 1 ? '1 mese' : `${m} mesi`) : '';
    return [anni, resto].filter(Boolean).join(' e ') || '–';
}

export const ContrattoFoglio = {
    props: { contratto: Object, sezioneId: String },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="contratto ? 'Modifica contratto' : 'Nuovo contratto'" :conferma-disabilitata="!b.titolo.trim()"
              @annulla="$emit('chiudi')" @conferma="salvaContratto">
        <Gruppo>
          <CampoTesto v-model="b.titolo" etichetta="Nome" segnaposto="es. Manutenzione caldaia"/>
          <CampoTesto v-model="b.fornitore" etichetta="Fornitore" segnaposto="Nome della ditta"/>
          <CampoTesto v-model="b.numero" etichetta="Numero" segnaposto="facoltativo"/>
          <Interruttore v-model="b.obbligo_legge" etichetta="Obbligo di legge"/>
        </Gruppo>
        <!-- Impianti: un contratto può riguardarne più di uno -->
        <Gruppo titolo="Impianti" nota="Il contratto compare in tutti gli impianti scelti; i suoi costi si dividono in parti uguali tra loro.">
          <Interruttore v-for="sz in impiantiTutti" :key="sz.id" :etichetta="sz.nome" :model-value="b.sezioni.includes(sz.id)"
                        @update:model-value="v => b.sezioni = v ? [...b.sezioni, sz.id] : b.sezioni.filter(x => x !== sz.id)"/>
        </Gruppo>
        <Gruppo titolo="Interventi" nota="Quanti interventi prevede il contratto ogni anno (es. 2 manutenzioni semestrali). Vuoto se non previsti.">
          <CampoNumero v-model="b.interventi_anno" etichetta="Interventi all'anno" segnaposto="es. 2"/>
        </Gruppo>
        <Gruppo titolo="Durata" :nota="b.durata_valore ? 'La fine si calcola da inizio e durata; puoi comunque modificarla.' : ''">
          <CampoNumero v-model="b.durata_valore" etichetta="Durata" segnaposto="es. 2"/>
          <CampoScelta v-model="b.durata_unita" etichetta="In" :opzioni="[{ valore: 'mesi', nome: 'Mesi' }, { valore: 'anni', nome: 'Anni' }]"/>
          <CampoData v-model="b.inizio" etichetta="Inizio"/>
          <CampoData v-model="b.scadenza" etichetta="Fine"/>
          <Interruttore v-model="b.rinnovo_automatico" etichetta="Tacito rinnovo"/>
        </Gruppo>
        <Gruppo titolo="Avviso di scadenza">
          <Interruttore v-model="b.avviso" etichetta="Avvisami prima della scadenza"/>
          <CampoNumero v-if="b.avviso" v-model="b.preavviso_giorni" etichetta="Giorni prima" unita="giorni"/>
        </Gruppo>
        <!-- Voci del contratto, ognuna con il suo costo annuo e la sua IVA: il totale è costo annuo × anni -->
        <Gruppo titolo="Voci e costo annuo (IVA esclusa)" nota="Es. Manutenzione annuale 262 € con IVA 10% e Gestione SIM 45 € con IVA 22%. Il costo totale è il costo annuo per gli anni del contratto.">
          <div v-for="(v, i) in b.voci" :key="i" class="costo-anno">
            <CampoTesto v-model="v.nome" etichetta="Voce" segnaposto="es. Manutenzione annuale"/>
            <CampoNumero v-model="v.importo" etichetta="Costo annuo" unita="€"/>
            <CampoNumero v-model="v.iva" etichetta="IVA" unita="%" segnaposto="0"/>
            <Riga v-if="b.voci.length > 1" distruttiva titolo="Togli questa voce" @click="togliVoce(i)"/>
          </div>
          <Riga azione icona="piuCerchio" titolo="Aggiungi voce" @click="b.voci.push({ nome: '', importo: null, iva: b.voci.at(-1)?.iva ?? null })"/>
          <CampoNumero v-model="b.adeguamento_percentuale" etichetta="Adeguamento annuo" unita="%" segnaposto="0"/>
          <Riga titolo="Costo del primo anno" :valore="f.euro(primoAnno)" :sottotitolo="anniDurata > 1 ? 'Totale ' + anniDurata + ' anni: ' + f.euro(totale) : ''" style="font-weight:600"/>
        </Gruppo>
        <!-- Aumenti non previsti: da un certo anno una voce costa un importo diverso -->
        <Gruppo titolo="Variazioni negli anni" nota="Se in un anno una voce cambia costo (es. aumento non previsto), scrivi l'anno e il nuovo costo annuo: vale da quell'anno in poi.">
          <div v-for="(r, i) in b.variazioni" :key="i" class="costo-anno">
            <CampoNumero v-model="r.anno" etichetta="Dal" segnaposto="es. 2025"/>
            <CampoScelta v-if="b.voci.length > 1" v-model="r.voce" etichetta="Voce" :opzioni="b.voci.map((v, k) => ({ valore: k, nome: v.nome || 'Voce ' + (k + 1) }))"/>
            <CampoNumero v-model="r.importo" etichetta="Nuovo costo annuo" unita="€"/>
            <CampoTesto v-model="r.nota" etichetta="Nota" segnaposto="facoltativa"/>
            <Riga distruttiva titolo="Togli variazione" @click="b.variazioni.splice(i, 1)"/>
          </div>
          <Riga azione icona="piuCerchio" titolo="Aggiungi variazione" @click="aggiungiVariazione"/>
        </Gruppo>
        <Gruppo titolo="Documento">
          <Riga v-if="b.allegato" icona="documento" :titolo="b.nome_allegato"/>
          <label class="riga toccabile azione"><span class="riga-icona"><Icona nome="graffetta"/></span>
            <span class="riga-testi">{{ b.allegato ? 'Sostituisci documento' : 'Allega PDF o foto' }}</span>
            <input type="file" accept="application/pdf,image/*" hidden @change="scegliFile">
          </label>
        </Gruppo>
        <Gruppo titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="Note"/></Gruppo>
        <Gruppo v-if="contratto"><Riga distruttiva titolo="Elimina contratto" @click="eliminaContratto"/></Gruppo>
      </Foglio>`,
    data() {
        const c = this.contratto ?? {};
        return {
            file: null,
            b: {
                titolo: c.titolo ?? '', numero: c.numero ?? '', fornitore: c.id ? fornitoreContratto(c) : '',
                sezioni: impiantiContratto(c).length ? [...impiantiContratto(c)] : (this.sezioneId ? [this.sezioneId] : []),
                interventi_anno: Number(c.interventi_anno) > 0 ? Number(c.interventi_anno) : null,
                voci: pianoContratto(c).voci.length ? pianoContratto(c).voci.map(v => ({ ...v, importo: Math.round(v.importo * 100) / 100 })) : [{ nome: 'Canone', importo: null, iva: null }],
                variazioni: pianoContratto(c).variazioni.map(v => ({ ...v })),
                adeguamento_percentuale: c.adeguamento_percentuale || null,
                inizio: c.inizio ?? f.oggiISO(), scadenza: c.scadenza ?? null,
                durata_valore: c.durata_valore ?? null, durata_unita: c.durata_unita || 'anni',
                avviso: c.id ? conAvviso(c) : true, preavviso_giorni: Math.max(0, Number(c.preavviso_giorni ?? 30)),
                rinnovo_automatico: c.rinnovo_automatico ?? false, obbligo_legge: c.obbligo_legge ?? false,
                note: c.note ?? '', allegato: c.allegato ?? '', nome_allegato: c.nome_allegato ?? ''
            }
        };
    },
    watch: {
        // Con inizio e durata la fine si calcola da sola.
        'b.durata_valore'() { this.calcolaFine(); },
        'b.durata_unita'() { this.calcolaFine(); },
        'b.inizio'() { this.calcolaFine(); }
    },
    computed: {
        /// Anteprima dei costi con i dati del modulo.
        bozza() { return { ...this.b, voci: this.b.voci, variazioni: this.b.variazioni, adeguamento_percentuale: this.b.adeguamento_percentuale }; },
        anniDurata() { return anniContratto({ ...this.bozza, rinnovo_automatico: false }).length || 1; },
        primoAnno() { const a = anniContratto(this.bozza)[0]; return a ? costoContrattoNellAnno(this.bozza, a) : 0; },
        totale() { return anniContratto({ ...this.bozza, rinnovo_automatico: false }).reduce((t, a) => t + costoContrattoNellAnno(this.bozza, a), 0); },
        impiantiTutti() { return db.sezioni.slice().sort((a, b) => a.ordine - b.ordine); },
    },
    methods: {
        calcolaFine() {
            if (!this.b.inizio || !(this.b.durata_valore > 0)) return;
            const mesi = this.b.durata_valore * (this.b.durata_unita === 'mesi' ? 1 : 12);
            const d = f.aggiungiMesi(this.b.inizio, mesi);
            this.b.scadenza = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        },
        aggiungiVariazione() {
            const ultima = this.b.variazioni.at(-1);
            const anno = ultima?.anno ? Number(ultima.anno) + 1 : new Date().getFullYear();
            this.b.variazioni.push({ anno, voce: 0, importo: this.b.voci[0]?.importo ?? null, nota: '' });
        },
        togliVoce(i) {
            this.b.voci.splice(i, 1);
            this.b.variazioni = this.b.variazioni.filter(v => v.voce !== i).map(v => ({ ...v, voce: v.voce > i ? v.voce - 1 : v.voce }));
        },
        scegliFile(e) { this.file = e.target.files[0]; if (this.file) { this.b.nome_allegato = this.file.name; this.b.allegato = 'nuovo'; } },
        async salvaContratto() {
            const { avviso, ...campi } = this.b;
            const voci = campi.voci.filter(v => v.nome?.trim() || Number(v.importo) > 0)
                .map(v => ({ nome: (v.nome ?? '').trim() || 'Canone', importo: Number(v.importo) || 0, iva: Number(v.iva) || 0 }));
            const variazioni = campi.variazioni.filter(v => v.anno && v.importo != null && voci[Number(v.voce ?? 0)])
                .map(v => ({ anno: Math.round(Number(v.anno)), voce: Number(v.voce ?? 0), importo: Number(v.importo), nota: (v.nota ?? '').trim() }))
                .sort((x, y) => x.anno - y.anno);
            const record = {
                ...(this.contratto ?? {}), ...campi, id: this.contratto?.id, titolo: campi.titolo.trim(), fornitore: campi.fornitore.trim(),
                voci, variazioni,
                interventi_anno: Number(campi.interventi_anno) > 0 ? Math.round(Number(campi.interventi_anno)) : 0,
                adeguamento_percentuale: Number(campi.adeguamento_percentuale) || 0,
                preavviso_giorni: avviso ? Math.max(0, Math.round(Number(campi.preavviso_giorni) || 0)) : -1
            };
            if (this.file) record.allegato = await caricaFile(this.file, 'contratti');
            await salva('contratti', record);
            this.$emit('chiudi');
        },
        async eliminaContratto() {
            if (!confirm('Eliminare il contratto?')) return;
            this.$emit('chiudi');
            await elimina('contratti', this.contratto.id);
            indietro();
        }
    },
    setup() { return { f }; }
};

// ---------------------------------------------------------------------
// Prodotti a scorta
// ---------------------------------------------------------------------
/// Scorta di un prodotto per il magazzino: giacenza (il pellet dal silo), se è sotto la scorta minima, ultimo acquisto e spesa.
export function scortaProdotto(p) {
    if (p.categoria === 'pellet') {
        const kg = kgSiloDallaCaldaia() ?? (lettureDeposito(p)[0] ? Number(lettureDeposito(p)[0].kg) : null);
        const acquisti = movimentiDi(p).filter(m => m.tipo === 'acquisto');
        // Pellet: ritmo degli ultimi 7 giorni dal calo del silo (d'estate la caldaia quasi non brucia: niente stima).
        const settimana = caloSilo(p, new Date(Date.now() - 7 * 86400000));
        const giorni = kg != null && settimana > 7 ? kg / (settimana / 7) : null;
        return { giacenza: kg, testo: kg == null ? '' : f.numero(Math.round(kg)) + ' kg', basso: false, pellet: true, ...durata(giorni),
                 ultimoAcquisto: ultimoCaricoSilo(p)?.momento ?? acquisti[0]?.data ?? null, spesaAnno: spesaAnno(acquisti) };
    }
    const a = analisiScorta(p), movimenti = movimentiDi(p);
    if (!movimenti.length) return { giacenza: null, testo: '', basso: false, ultimoAcquisto: null, spesaAnno: 0 };
    const acquisti = movimenti.filter(m => m.tipo === 'acquisto');
    return { giacenza: a.giacenza, testo: f.quantita(a.giacenza, p.unita), basso: sottoScorta(p), ...durata(giorniRimasti(p, a.giacenza, movimenti)),
             ultimoAcquisto: acquisti[0]?.data ?? null, spesaAnno: spesaAnno(acquisti), costoTotale: a.costo };
}
/// Giorni prima che il prodotto finisca, dal consumo recente: consumi registrati negli ultimi 60 giorni (almeno due),
/// divisi per i giorni dal primo di questi a oggi. Così un prodotto stagionale (ossigeno della piscina) non dà stime
/// a stagione finita, e il ritmo è quello di adesso e non la media di anni. Se c'è un consumo mensile impostato vale quello.
/// I correttori di pH si usano a richiesta: niente stima.
const GIORNI_RITMO = 60;
function giorniRimasti(p, giacenza, movimenti) {
    if (!mostraPrevisioni(p) || !(giacenza > 0)) return null;
    const fisso = Number(p.consumo_mensile) || 0;
    if (fisso > 0) return giacenza / (fisso / 30.4);
    const da = new Date(Date.now() - GIORNI_RITMO * 86400000).toISOString().slice(0, 10);
    const recenti = movimenti.filter(m => m.tipo === 'consumo' && m.data && m.data >= da);
    if (recenti.length < 2) return null;
    const primo = recenti.reduce((x, m) => m.data < x ? m.data : x, recenti[0].data);
    const giorni = Math.max(7, (Date.now() - new Date(primo + 'T00:00:00')) / 86400000);
    const consumato = recenti.reduce((t, m) => t + (Number(m.quantita) || 0), 0);
    return consumato > 0 ? giacenza / (consumato / giorni) : null;
}
/// { giorniRimasti, finisce: "Finisce tra circa 12 giorni", presto: entro 2 settimane }.
const PRESTO = 14;
function durata(giorni) {
    if (giorni == null || !isFinite(giorni)) return { giorniRimasti: null, finisce: '', presto: false };
    const g = Math.floor(giorni);
    const testo = g < 1 ? 'Finisce a giorni' : g === 1 ? 'Finisce tra circa 1 giorno' : g < 60 ? `Finisce tra circa ${g} giorni`
        : g < 365 ? `Finisce tra circa ${Math.round(g / 30.4)} mesi` : 'Basta per oltre un anno';
    return { giorniRimasti: g, finisce: testo, presto: g <= PRESTO };
}
const spesaAnno = acquisti => {
    const anno = String(new Date().getFullYear());
    return acquisti.filter(m => (m.data ?? '').startsWith(anno)).reduce((t, m) => t + (Number(m.costo) || 0), 0);
};

/// Riga di catalogo: nome, operazione e confezioni; a destra la giacenza (arancione sotto la scorta minima).
export const RigaProdotto = {
    props: { prodotto: Object, conOperazione: Boolean },
    template: `
      <Riga :icona="prodotto.icona || 'scatola'" quadrata :colore="colore" :titolo="prodotto.nome" freccia>
        <template v-if="sottotitolo || scorta.finisce" #sottotitolo>
          <span v-if="scorta.finisce" class="finisce" :class="{ presto: scorta.presto }">{{ scorta.finisce }}</span><template v-if="scorta.finisce && sottotitolo"> · </template>{{ sottotitolo }}
        </template>
        <template #fine>
          <span v-if="scorta.testo" class="riga-valore giacenza-riga" :class="{ bassa: scorta.basso }">
            <Icona v-if="scorta.basso" nome="avviso" :dimensione="14"/>{{ scorta.testo }}</span>
        </template>
      </Riga>`,
    computed: {
        colore() { return coloreImpianto(operazioneDiProdotto(this.prodotto)?.sezione_id); },
        scorta() { return scortaProdotto(this.prodotto); },
        sottotitolo() {
            const p = this.prodotto;
            return [this.conOperazione && operazioneDiProdotto(p)?.titolo, formatiDi(p).length ? descriviFormati(p) : '']
                .filter(Boolean).join(' · ') || p.codice || '';
        }
    }
};

/// Magazzino: prodotti divisi per impianto, con giacenza, cosa riordinare e spesa dell'anno.
export const Magazzino = {
    template: `
      <Pagina titolo="Magazzino" grande :con-indietro="false">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="nuovo = true" aria-label="Nuovo prodotto"><Icona nome="piu"/></button>
        </template>
        <Vuoto v-if="!db.prodotti.length" icona="scatola" colore="var(--arancione)" azione="Nuovo prodotto" @azione="nuovo = true" titolo="Magazzino vuoto"
               testo="Aggiungi i prodotti che usate (ossigeno, correttori pH…) e collegali all'operazione in cui si usano."/>
        <template v-else>
          <!-- Capsule come nella Home: quanti prodotti, cosa riordinare, spesa dell'anno -->
          <div class="capsule-stato">
            <button type="button" class="capsula-stato" style="--c: var(--accento)" @click="filtro = 'tutti'">
              <span class="capsula-icona piena"><Icona nome="scatola" :dimensione="17"/></span>
              <span class="capsula-testi"><small>Prodotti</small><b>{{ db.prodotti.length }}</b></span>
            </button>
            <button type="button" class="capsula-stato" :class="{ attenzione: daRiordinare.length }" style="--c: var(--arancione)"
                    @click="filtro = daRiordinare.length ? 'riordinare' : 'tutti'">
              <span class="capsula-icona" :class="{ piena: daRiordinare.length }"><Icona nome="carrello" :dimensione="17"/></span>
              <span class="capsula-testi"><small>Da riordinare</small><b>{{ daRiordinare.length || 'Nessuno' }}</b></span>
            </button>
            <button v-if="spesa" type="button" class="capsula-stato" style="--c: var(--verde)">
              <span class="capsula-icona piena"><Icona nome="andamento" :dimensione="17"/></span>
              <span class="capsula-testi"><small>Spesa {{ anno }}</small><b v-conta="f.euro(spesa)">{{ f.euro(spesa) }}</b></span>
            </button>
          </div>
          <label v-if="db.prodotti.length > 4" class="campo-ricerca"><Icona nome="ricerca" :dimensione="18"/>
            <input v-model="ricerca" placeholder="Cerca nome, codice, fornitore" type="search"></label>
          <div class="segmenti segmenti-magazzino">
            <button :class="{ attivo: filtro === 'tutti' }" @click="filtro = 'tutti'">Tutti</button>
            <button :class="{ attivo: filtro === 'riordinare' }" @click="filtro = 'riordinare'">Da riordinare<template v-if="daRiordinare.length"> ({{ daRiordinare.length }})</template></button>
          </div>
          <Vuoto v-if="!gruppi.length" icona="spuntaCerchio" colore="var(--verde)"
                 :titolo="ricerca ? 'Nessun risultato' : 'Niente da riordinare'"
                 :testo="ricerca ? 'Prova con un altro nome, codice o fornitore.' : 'Tutti i prodotti sono sopra la scorta minima.'"/>
          <Gruppo v-for="g in gruppi" :key="g.id" class="griglia-schede">
            <template #intestazione><span class="titolo-impianto"><i :style="{ background: g.colore }"></i>{{ g.nome }}</span></template>
            <RigaProdotto v-for="p in g.prodotti" :key="p.id" :prodotto="p" con-operazione
                          :selezionata="selezionata(p)" @click="apriDaElenco({ nome: 'prodotto', id: p.id })"/>
          </Gruppo>
        </template>
        <ProdottoFoglio v-if="nuovo" @chiudi="nuovo = false"/>
      </Pagina>`,
    data() { return { nuovo: false, ricerca: '', filtro: 'tutti', anno: new Date().getFullYear() }; },
    computed: {
        db() { return db; },
        daRiordinare() { return db.prodotti.filter(p => scortaProdotto(p).basso); },
        spesa() { return db.prodotti.reduce((t, p) => t + scortaProdotto(p).spesaAnno, 0); },
        gruppi() {
            const testo = this.ricerca.trim().toLowerCase();
            const prodotti = db.prodotti
                .filter(p => this.filtro === 'tutti' || scortaProdotto(p).basso)
                .filter(p => !testo || [p.nome, p.codice, ...fornitoriDi(p).map(x => x.nome)].some(v => (v ?? '').toLowerCase().includes(testo)))
                .sort((a, b) => a.ordine - b.ordine || a.nome.localeCompare(b.nome));
            const gruppi = db.sezioni.slice().sort((a, b) => a.ordine - b.ordine).map(s => ({
                id: s.id, nome: s.nome, colore: coloreImpianto(s.id), prodotti: prodotti.filter(p => operazioneDiProdotto(p)?.sezione_id === s.id)
            }));
            gruppi.push({ id: 'nessuno', nome: 'Da collegare a un impianto', colore: 'var(--terziario)', prodotti: prodotti.filter(p => !operazioneDiProdotto(p)) });
            return gruppi.filter(g => g.prodotti.length);
        }
    },
    methods: {
        apriDaElenco, puoModificare,
        selezionata(p) { return nav.largo && stessaPagina(pila()[0], { nome: 'prodotto', id: p.id }); }
    },
    setup() { return { f }; }
};

/// Pagina del prodotto: intestazione con la giacenza, scorta completa (come nell'operazione), scheda e schede tecniche.
export const ProdottoPagina = {
    props: { id: String },
    template: `
      <Pagina v-if="prodotto" :titolo="prodotto.nome">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="impostazioni = true">Modifica</button>
        </template>

        <div class="eroe-impianto eroe-prodotto" :style="{ '--colore-impianto': colore, '--colore-stato': coloreStato }">
          <IconaQuadrata :nome="prodotto.icona || 'scatola'" :colore="colore" :dimensione="60"/>
          <h2>{{ prodotto.nome }}</h2>
          <span class="ti-stato"><i></i>{{ etichettaStato }}</span>
          <div class="eroe-numeri">
            <div class="eroe-numero">
              <b :class="{ 'arancione-t': scorta.basso }" v-conta="scorta.testo || '–'">{{ scorta.testo || '–' }}</b>
              <small>{{ scorta.pellet ? 'Nel silo' : 'Giacenza' }}</small>
            </div>
            <div class="eroe-numero"><b>{{ scorta.ultimoAcquisto ? f.dataBreve(scorta.ultimoAcquisto) : '–' }}</b><small>{{ scorta.pellet ? 'Ultimo carico' : 'Ultimo acquisto' }}</small></div>
            <div class="eroe-numero"><b>{{ scorta.spesaAnno ? f.euro(scorta.spesaAnno) : '–' }}</b><small>Spesa {{ anno }}</small></div>
          </div>
        </div>

        <!-- Pellet: carichi e silo hanno le loro pagine -->
        <Gruppo v-if="scorta.pellet && operazione">
          <Riga quadrata icona="carrello" colore="var(--verde)" titolo="Registro carichi" sottotitolo="Acquisti di pellet e nuovi carichi" freccia @click="apri({ nome: 'operazione', id: operazione.id })"/>
          <Riga quadrata icona="fiamma" colore="var(--arancione)" titolo="Silo e caldaia" sottotitolo="Livello del silo, consumi e riscaldamento" freccia @click="apri({ nome: 'caldaia', id: operazione.sezione_id })"/>
        </Gruppo>
        <SezioniScorta v-else-if="operazione" :prodotto="prodotto" con-grafici senza-giacenza :key="prodotto.id"/>
        <p v-else class="gruppo-nota nota-sola">Collega il prodotto a un’operazione (Modifica) per registrare acquisti e consumi.</p>

        <Gruppo titolo="Scheda prodotto">
          <Riga v-if="operazione" titolo="Usato in" :valore="impianto" freccia @click="apri({ nome: 'operazione', id: operazione.id })"/>
          <Riga v-if="prodotto.codice" titolo="Codice" :valore="prodotto.codice"/>
          <Riga v-if="prodotto.stato" titolo="Stato" :valore="prodotto.stato"/>
          <Riga titolo="Confezioni" :valore="confezioni"/>
          <Riga v-if="Number(prodotto.scorta_minima) > 0" titolo="Scorta minima" :valore="f.quantita(prodotto.scorta_minima, prodotto.unita)"/>
          <Riga v-for="(x, i) in fornitori" :key="i" :titolo="fornitori.length > 1 ? 'Fornitore ' + (i + 1) : 'Fornitore'" :valore="x.nome"
                :sottotitolo="x.link" :freccia="!!x.link" @click="x.link && apriSito(x.link)"/>
          <div v-if="prodotto.note" class="riga testo-descrizione">{{ prodotto.note }}</div>
        </Gruppo>
        <SchedeTecniche :prodotto="prodotto"/>
        <ProdottoFoglio v-if="impostazioni" :prodotto="prodotto" @chiudi="impostazioni = false"/>
      </Pagina>
      <PaginaMancante v-else/>`,
    data() { return { impostazioni: false, anno: new Date().getFullYear() }; },
    computed: {
        prodotto() { return db.prodotti.find(p => p.id === this.id); },
        operazione() { return operazioneDiProdotto(this.prodotto); },
        colore() { return coloreImpianto(this.operazione?.sezione_id); },
        scorta() { return scortaProdotto(this.prodotto); },
        coloreStato() { return this.scorta.basso || this.scorta.presto ? 'var(--arancione)' : this.scorta.finisce ? 'var(--verde)' : this.scorta.testo && Number(this.prodotto.scorta_minima) > 0 ? 'var(--verde)' : 'var(--secondario)'; },
        etichettaStato() {
            const finisce = this.scorta.finisce ? this.scorta.finisce.charAt(0).toLowerCase() + this.scorta.finisce.slice(1) : '';
            if (this.scorta.basso) return 'Da riordinare' + (finisce ? ' · ' + finisce : '');
            if (this.scorta.finisce) return this.scorta.finisce;
            if (this.scorta.testo && Number(this.prodotto.scorta_minima) > 0) return 'Scorta sufficiente';
            return this.impianto || 'Non collegato a un impianto';
        },
        impianto() {
            if (!this.operazione) return '';
            return [sezioneDi(this.operazione.sezione_id)?.nome, this.operazione.titolo].filter(Boolean).join(' · ');
        },
        confezioni() { return formatiDi(this.prodotto).length ? descriviFormati(this.prodotto) : 'Sfuso, in ' + nomeUnita(this.prodotto.unita).toLowerCase(); },
        fornitori() { return fornitoriDi(this.prodotto); }
    },
    methods: {
        puoModificare, apri,
        apriSito(link) {
            window.open(/^https?:\/\//i.test(link) ? link : 'https://' + link, '_blank', 'noopener');
        }
    },
    setup() { return { f }; }
};

/// "Taniche da 5 l e 1 l", oppure solo l'unità di misura.
export function descriviFormati(p) {
    const formati = formatiDi(p);
    if (!formati.length) return `Sfuso · ${p.unita}`;
    const nome = nomeConfezione(p, 2);
    return `${nome.charAt(0).toUpperCase() + nome.slice(1)} da ${formati.map(l => f.quantita(l, p.unita)).join(' e ')}`;
}

/// Giacenza, pulsanti movimento, grafico e storico di un prodotto.
export const SezioniScorta = {
    props: { prodotto: Object, conGrafici: Boolean,
             senzaAndamenti: Boolean,     // senza i grafici di giacenza e consumi (es. il dosatore ha il suo grafico del livello)
             senzaGiacenza: Boolean },    // la giacenza è già nell'intestazione della pagina (pagina del prodotto)
    template: `
      <!-- Il titolo serve solo dove la pagina non ha già "Gestione scorte" sopra -->
      <Gruppo :titolo="senzaAndamenti ? 'Scorta del prodotto' : ''">
        <div v-if="!senzaGiacenza" class="valore-grande">
          <div class="etichetta">Giacenza attuale</div>
          <div class="numero" :class="{ rosso: basso }">{{ f.quantita(a.giacenza, prodotto.unita) }}</div>
          <div v-if="basso" class="arancione-t" style="font-size:14px">Sotto la scorta minima ({{ f.quantita(prodotto.scorta_minima, prodotto.unita) }})</div>
        </div>
        <Riga v-if="a.ultimoMovimento" titolo="Ultimo movimento" :valore="f.data(a.ultimoMovimento)"/>
        <Riga titolo="Totale acquistato" :valore="f.quantita(a.acquistato, prodotto.unita)"/>
        <Riga titolo="Totale consumato" :valore="f.quantita(a.consumato, prodotto.unita)"/>
        <Riga v-if="a.costo" titolo="Spesa totale" :valore="f.euro(a.costo)"/>
        <Riga v-if="a.costoMedio" titolo="Costo medio" :valore="f.euro(a.costoMedio) + ' / ' + prodotto.unita"/>
      </Gruppo>
      <Azioni v-if="puoModificare()" :voci="azioni" @scegli="t => movimento = { tipo: t }"/>
      <Gruppo v-if="conGrafici && !senzaAndamenti && a.andamento.length > 1" titolo="Andamento giacenza"
              :nota="Number(prodotto.scorta_minima) > 0 ? 'La linea tratteggiata è la scorta minima.' : ''" nota-sempre>
        <Grafico :serie="[{ nome: 'Giacenza', colore: 'var(--accento)', punti: a.andamento.map(p => ({ x: f.giorno(p.data), y: p.valore })) }]"
                 :riferimento="Number(prodotto.scorta_minima) > 0 ? Number(prodotto.scorta_minima) : null"
                 :gradini="movimenti.some(m => m.tipo === 'consumo')"/>
      </Gruppo>
      <Gruppo v-if="conGrafici && prezzi.length > 1" titolo="Prezzo nel tempo" nota="Prezzo del prodotto con IVA, senza trasporto." nota-sempre>
        <Grafico :serie="[{ nome: 'Prezzo', colore: 'var(--verde)', punti: prezzi }]" :formato-y="v => f.numero(v) + ' €'" valori/>
      </Gruppo>
      <!-- Consumi degli ultimi 12 mesi a barre, con accanto (più chiaro) lo stesso mese dell'anno prima -->
      <Gruppo v-if="conGrafici && !senzaAndamenti && numeroConsumi > 1" :titolo="nomeMovimento('consumo', prodotto) + ' negli ultimi 12 mesi'"
              :nota="notaConsumi" nota-sempre>
        <Barre :voci="consumiMensili" colore="var(--arancione)" :formato="v => f.numero(v)" nome="Ultimi 12 mesi" nome-confronto="Anno prima"/>
      </Gruppo>
      <Gruppo :titolo="'Acquisti e ' + nomeMovimento('consumo', prodotto).toLowerCase()">
        <Riga v-if="!movimenti.length" titolo="Nessun movimento registrato" class="secondario"/>
        <RigaScorrevole v-for="m in (tutti ? movimenti : movimenti.slice(0, 3))" :key="m.id" tabella="movimenti" :id="m.id" cosa="il movimento" @modifica="movimento = { tipo: m.tipo, voce: m }">
          <Riga :icona="icona(m.tipo)" :colore="colore(m.tipo)"
              :titolo="nomeMovimento(m.tipo, prodotto)" :sottotitolo="sottotitolo(m)"
              @click="puoModificare() && (movimento = { tipo: m.tipo, voce: m })">
          <template #fine>
            <span class="riga-valore">{{ segno(m.tipo) }}{{ f.quantita(m.quantita, prodotto.unita) }}<br v-if="m.costo">
              <small v-if="m.costo" class="secondario">{{ f.euro(m.costo) }}</small></span>
          </template>
        </Riga>
        </RigaScorrevole>
        <RigaEspandi :totale="movimenti.length" :mostrati="3" v-model:aperto="tutti"/>
      </Gruppo>
      <MovimentoFoglio v-if="movimento" :prodotto-iniziale="prodotto" :tipo="movimento.tipo" :movimento="movimento.voce" @chiudi="movimento = null"/>`,
    data() { return { movimento: null, tutti: false }; },
    computed: {
        a() { return analisiScorta(this.prodotto); },
        basso() { return sottoScorta(this.prodotto); },
        previsioni() { return mostraPrevisioni(this.prodotto); },
        movimenti() { return movimentiDi(this.prodotto); },
        /// Prezzo per unità di ogni acquisto (es. €/kg), dal più vecchio.
        prezzi() {
            return this.movimenti.filter(m => m.tipo === 'acquisto').map(m => ({ x: f.giorno(m.data), y: prezzoProdotto(m) }))
                .filter(p => p.y != null).reverse();
        },
        numeroConsumi() { return this.movimenti.filter(m => m.tipo === 'consumo').length; },
        /// Consumo di ciascuno degli ultimi 12 mesi (fino al mese in corso) e dello stesso mese dell'anno prima.
        consumiMensili() {
            const perMese = {};
            for (const m of this.movimenti) if (m.tipo === 'consumo' && m.data) {
                const k = m.data.slice(0, 7);
                perMese[k] = (perMese[k] ?? 0) + (Number(m.quantita) || 0);
            }
            const oggi = new Date(), chiave = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const conDati = Object.keys(perMese).sort()[0] ?? chiave(oggi);
            return Array.from({ length: 12 }, (_, i) => {
                const d = new Date(oggi.getFullYear(), oggi.getMonth() - 11 + i, 1), prima = new Date(d.getFullYear() - 1, d.getMonth(), 1);
                return { chiave: chiave(d), etichetta: 'GFMAMGLASOND'[d.getMonth()],
                         valore: chiave(d) >= conDati ? (perMese[chiave(d)] ?? 0) : null,
                         confronto: chiave(prima) >= conDati ? (perMese[chiave(prima)] ?? 0) : null };
            });
        },
        notaConsumi() {
            const tot = this.consumiMensili.reduce((t, m) => t + (m.valore ?? 0), 0), u = this.prodotto.unita || '';
            const media = this.a.consumoMensile > 0 ? ` · in media ${f.numero(Math.round(this.a.consumoMensile * 10) / 10)} ${u} al mese` : '';
            return `Totale ultimi 12 mesi: ${f.numero(tot)} ${u}${media}.`;
        },
        azioni() {
            return [
                { id: 'acquisto', nome: 'Acquisto', icona: 'carrello' },
                { id: 'consumo', nome: nomeMovimento('consumo', this.prodotto), icona: 'meno' },
                { id: 'rettifica', nome: 'Rettifica giacenza', icona: 'lista' }
            ];
        }
    },
    methods: {
        puoModificare, nomeMovimento, nomeConfezione, salva,
        maiuscola: t => t.charAt(0).toUpperCase() + t.slice(1),
        icona: t => ({ acquisto: 'carrello', consumo: 'meno', rettifica: 'lista' })[t],
        colore: t => ({ acquisto: 'var(--verde)', consumo: 'var(--arancione)', rettifica: 'var(--blu)' })[t],
        segno: t => ({ acquisto: '+', consumo: '−', rettifica: '= ' })[t],
        sottotitolo(m) {
            return [f.dataBreve(m.data), descriviConfezioni(this.prodotto, m.confezioni), m.descrizione_prodotto, m.fornitore, m.note]
                .filter(Boolean).join(' · ');
        }
    },
    setup() { return { f }; }
};

/// Schede tecniche (e altri documenti) allegate a un prodotto a scorta.
export const SchedeTecniche = {
    props: { prodotto: Object },
    template: `
      <Gruppo v-if="documenti.length || puoModificare()" titolo="Schede tecniche"
              :nota="documenti.length && puoModificare() ? 'Per eliminare una scheda tocca Modifica nella pagina del prodotto.' : ''">
        <RigaDocumento v-for="d in documenti" :key="d.id" :documento="d"/>
        <label v-if="puoModificare()" class="riga toccabile azione"><span class="riga-icona"><Icona nome="graffetta"/></span>
          <span class="riga-testi">{{ caricamento ? 'Caricamento…' : 'Allega scheda tecnica' }}</span>
          <input type="file" multiple hidden accept=".pdf,image/*" @change="allega">
        </label>
      </Gruppo>`,
    data() { return { caricamento: false }; },
    computed: { documenti() { return schedeDi(this.prodotto); } },
    methods: {
        puoModificare,
        async allega(e) {
            this.caricamento = true;
            try {
                for (const file of e.target.files) {
                    const percorso = await caricaFile(file, 'schede');
                    await salva('documenti', { prodotto_id: this.prodotto.id, titolo: file.name.replace(/\.[^.]+$/, ''),
                                               nome_file: file.name, percorso, dimensione: file.size });
                }
            } catch (errore) {
                alert('Caricamento non riuscito: ' + (errore?.message ?? errore));
            } finally { this.caricamento = false; e.target.value = ''; }
        }
    }
};

export const schedeDi = prodotto => db.documenti.filter(d => d.prodotto_id === prodotto.id).sort((a, b) => a.titolo.localeCompare(b.titolo));

export const MovimentoFoglio = {
    // prodottoIniziale: prodotto da cui si apre il foglio. Per un movimento nuovo si può scegliere un altro prodotto
    // della stessa operazione (es. pH- / pH+): unità, confezioni, prezzi, IVA e fornitori si aggiornano in base alla scelta.
    // titolo e testo: facoltativi, per chi apre il foglio da un contesto preciso (es. carica del dosatore).
    props: { prodottoIniziale: Object, tipo: String, movimento: Object, titolo: String, testo: String },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="titolo || nomeMovimento(tipo, prodotto)" :conferma-disabilitata="!(quantitaFinale > 0) && tipo !== 'rettifica'"
              @annulla="$emit('chiudi')" @conferma="salvaMovimento">
        <Gruppo>
          <CampoScelta v-if="!movimento && opzioniProdotto.length > 1" v-model="sceltoId" etichetta="Prodotto" :opzioni="opzioniProdotto"/>
          <Riga v-else titolo="Prodotto" :valore="prodotto.nome + (prodotto.codice ? ' · ' + prodotto.codice : '')"/>
          <CampoData v-model="b.data" etichetta="Data"/>
          <template v-if="acquisto">
            <CampoScelta v-if="opzioniFornitori.length > 1" v-model="b.fornitore" etichetta="Fornitore" :opzioni="opzioniFornitori"/>
            <CampoTesto v-if="opzioniFornitori.length <= 1 || b.fornitore === ALTRO" v-model="b.fornitoreLibero" etichetta="Fornitore" segnaposto="Nome fornitore"/>
          </template>
        </Gruppo>
        <!-- La spiegazione parla della quantità: sta sotto il suo campo -->
        <Gruppo :nota="[nota, notaQuantita].filter(Boolean).join(' ')">
          <CampoScelta v-if="opzioniUnita.length > 1" v-model="b.unita" etichetta="Unità di misura" :opzioni="opzioniUnita"/>
          <CampoNumero v-model="b.quantita" :etichetta="etichettaQuantita" :unita="unitaBreve"/>
          <Riga v-if="b.unita !== 'base' && quantitaFinale" titolo="In magazzino" :valore="segno + f.quantita(quantitaFinale, prodotto.unita)"/>
        </Gruppo>
        <Gruppo v-if="acquisto" titolo="Costo">
          <CampoNumero v-model="b.prezzo" :etichetta="'Prezzo per ' + unitaBreve" unita="€"/>
          <Riga titolo="Importo" :valore="f.euro(c.importo)"/>
          <CampoNumero v-model="b.sconto" etichetta="Sconto" unita="%" segnaposto="0"/>
          <Riga v-if="b.sconto" titolo="Importo scontato" :valore="f.euro(c.scontato)"/>
          <CampoNumero v-model="b.trasporto" etichetta="Trasporto" unita="€" segnaposto="0"/>
          <CampoNumero v-model="b.iva" etichetta="IVA" unita="%" segnaposto="inclusa"/>
          <Riga titolo="Imponibile" :valore="f.euro(c.imponibile)"/>
          <Riga v-if="b.iva" titolo="Imposta" :valore="f.euro(c.imposta)"/>
          <Riga titolo="Costo totale" :valore="f.euro(c.totale)" style="font-weight:600"/>
        </Gruppo>
        <Gruppo v-if="acquisto && prodotto.categoria === 'pellet'" titolo="Deposito"
                nota="Facoltativo: pellet presente nel silo prima del carico, come lo indica il pannello della caldaia.">
          <CampoNumero v-model="b.precarico" etichetta="Prima del carico" :unita="prodotto.unita"/>
          <Riga v-if="b.precarico !== null" titolo="Dopo il carico" :valore="f.quantita(b.precarico + (quantitaFinale || 0), prodotto.unita)"/>
        </Gruppo>
        <Gruppo titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="Note"/></Gruppo>
        <Gruppo v-if="movimento"><Riga distruttiva titolo="Elimina" @click="eliminaMovimento"/></Gruppo>
      </Foglio>`,
    data() { return { sceltoId: this.prodottoIniziale.id, b: {}, ALTRO: '__altro__' }; },
    created() { this.b = this.campi(); },
    watch: {
        /// Nuovo prodotto scelto: i campi che dipendono dal prodotto ripartono, data e note restano.
        sceltoId() { const { data, note } = this.b; this.b = { ...this.campi(), data, note }; }
    },
    computed: {
        prodotto() { return db.prodotti.find(p => p.id === this.sceltoId) ?? this.prodottoIniziale; },
        acquisto() { return this.tipo === 'acquisto'; },
        /// Prodotti del magazzino collegati alla stessa operazione.
        opzioniProdotto() {
            const operazione = operazioneDiProdotto(this.prodottoIniziale);
            const prodotti = operazione ? prodottiOperazione(operazione) : [this.prodottoIniziale];
            return prodotti.map(p => ({ valore: p.id, nome: p.codice ? `${p.nome} · ${p.codice}` : p.nome }));
        },
        /// Unità con cui si inserisce la quantità: confezioni del prodotto oppure la sua unità di misura.
        opzioniUnita() {
            const p = this.prodotto;
            return [...formatiDi(p).map(l => ({ valore: String(l), nome: `${nomeConfezione(p, 2)} da ${f.quantita(l, p.unita)}` })),
                    { valore: 'base', nome: nomeUnita(p.unita) }];
        },
        formato() { return this.b.unita === 'base' ? 1 : Number(this.b.unita) || 1; },
        unitaBreve() { return this.b.unita === 'base' ? this.prodotto.unita : nomeConfezione(this.prodotto, 1); },
        quantitaFinale() { return this.b.quantita == null ? null : this.b.quantita * this.formato; },
        segno() { return { acquisto: '+', consumo: '−', rettifica: '= ' }[this.tipo]; },
        opzioniFornitori() {
            const nomi = fornitoriDi(this.prodotto).map(x => x.nome);
            if (this.b.fornitore && this.b.fornitore !== this.ALTRO && !nomi.includes(this.b.fornitore)) nomi.push(this.b.fornitore);
            return [...nomi.map(n => ({ valore: n, nome: n })), { valore: this.ALTRO, nome: 'Altro…' }];
        },
        c() { return calcoliAcquisto({ quantita: this.b.quantita, prezzo: this.b.prezzo, sconto: this.b.sconto, trasporto: this.b.trasporto, iva: this.b.iva }); },
        etichettaQuantita() { return this.tipo === 'rettifica' ? 'Quantità presente' : 'Quantità'; },
        notaQuantita() {
            if (this.b.unita === 'base' || this.opzioniUnita.length < 2) return '';
            return `La quantità è il numero di ${nomeConfezione(this.prodotto, 2)}; in magazzino si conta in ${this.prodotto.unita}.`;
        },
        nota() {
            if (this.testo) return this.testo;   // testo scelto da chi apre il foglio
            return {
                acquisto: 'Il carico si aggiunge alla scorta.',
                consumo: 'La quantità utilizzata viene sottratta dalla scorta.',
                rettifica: 'Forza la giacenza al valore indicato, ad esempio dopo aver controllato quanto è rimasto davvero.'
            }[this.tipo];
        }
    },
    methods: {
        /// Campi del modulo per il prodotto scelto (e per il movimento da modificare).
        campi() {
            const m = this.movimento ?? {}, d = m.dettagli ?? {}, p = this.prodotto;
            const formati = formatiDi(p);
            // Unità: quella salvata, altrimenti la prima confezione (se c'è) oppure l'unità del prodotto.
            let unita = d.formato ? String(d.formato) : m.id ? 'base' : (formati[0] ? String(formati[0]) : 'base');
            const conf = (m.confezioni ?? []).filter(c => c.numero > 0);
            if (!d.formato && conf.length === 1) unita = String(conf[0].litri);
            const fmt = unita === 'base' ? 1 : Number(unita);
            const precedente = movimentiDi(p).find(x => x.tipo === 'acquisto' && x.dettagli?.iva_percentuale != null);
            const iva = m.id ? (d.iva_percentuale ?? null) : (precedente?.dettagli.iva_percentuale ?? null);
            const nomiFornitori = fornitoriDi(p).map(x => x.nome);
            const fornitore = m.id ? (m.fornitore || '') : (nomiFornitori[0] ?? '');
            // Con fornitori in elenco si usa il menu (il nome salvato resta tra le opzioni), altrimenti il campo libero.
            const prezzoVecchio = m.costo && m.quantita ? m.costo / (m.quantita / fmt) / (1 + (Number(iva) || 0) / 100) : null;
            return {
                data: m.data ?? f.oggiISO(), unita, quantita: m.quantita != null ? m.quantita / fmt : null,
                prezzo: d.prezzo_unitario ?? (d.trasporto == null ? prezzoVecchio : null),
                sconto: d.sconto ?? null, trasporto: d.trasporto ?? null, iva, precarico: d.precarico ?? null,
                fornitore: nomiFornitori.length ? (fornitore || nomiFornitori[0]) : '', fornitoreLibero: nomiFornitori.length ? '' : fornitore,
                note: m.note ?? '', descrizione_prodotto: m.descrizione_prodotto ?? ''
            };
        },
        nomeMovimento,
        async salvaMovimento() {
            const fornitore = this.opzioniFornitori.length > 1 && this.b.fornitore !== this.ALTRO ? this.b.fornitore : this.b.fornitoreLibero.trim();
            const confezioni = this.b.unita !== 'base' && this.b.quantita ? [{ litri: this.formato, numero: this.b.quantita }] : [];
            await salva('movimenti', {
                id: this.movimento?.id, prodotto_id: this.prodotto.id, tipo: this.tipo, data: this.b.data,
                quantita: this.quantitaFinale ?? 0, costo: this.acquisto ? this.c.totale : 0, fornitore: this.acquisto ? fornitore : '',
                descrizione_prodotto: this.b.descrizione_prodotto, note: this.b.note, confezioni,
                dettagli: this.acquisto ? {
                    ...(this.movimento?.dettagli ?? {}), formato: this.b.unita === 'base' ? null : this.formato,
                    prezzo_unitario: this.b.prezzo, sconto: this.b.sconto, trasporto: this.b.trasporto,
                    iva_percentuale: this.b.iva, precarico: this.b.precarico
                } : {}
            });
            this.$emit('chiudi');
        },
        async eliminaMovimento() {
            if (!confirm('Eliminare questo movimento?')) return;
            await elimina('movimenti', this.movimento.id);
            this.$emit('chiudi');
        }
    },
    setup() { return { f }; }
};

export const ProdottoFoglio = {
    props: { prodotto: Object, operazioneId: String },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="prodotto ? 'Modifica prodotto' : 'Nuovo prodotto'" :conferma-disabilitata="!b.nome.trim()"
              @annulla="$emit('chiudi')" @conferma="salvaProdotto">
        <Gruppo>
          <CampoTesto v-model="b.nome" segnaposto="Nome prodotto"/>
          <CampoTesto v-model="b.codice" etichetta="Codice" segnaposto="es. CK120914S"/>
        </Gruppo>
        <Gruppo nota="L'operazione in cui si usa: lì si registrano acquisti e consumi e si impostano gli avvisi di scorta.">
          <CampoScelta v-model="b.operazione_id" etichetta="Impianto e operazione" :opzioni="operazioni"/>
        </Gruppo>
        <Gruppo titolo="Simbolo" nota="Il colore è quello dell'impianto collegato.">
          <SceltaIcona v-model="b.icona" :colore="coloreScelto" predefinita="scatola"/>
        </Gruppo>
        <Gruppo titolo="Prodotto" :nota="'Confezioni: formati in cui si compra, separati da virgola (5, 1 = taniche da 5 e da 1 ' + (b.unita || 'unità') + '). Negli acquisti e nei consumi si indica il numero di confezioni. Vuoto se è sfuso.'">
          <CampoScelta v-model="b.stato" etichetta="Stato" :opzioni="stati"/>
          <CampoScelta v-model="b.unita" etichetta="Unità di misura" :opzioni="unita"/>
          <CampoTesto v-model="b.formati" etichetta="Confezioni da" :segnaposto="'es. 5, 1 (' + (b.unita || 'unità') + ')'"/>
        </Gruppo>
        <Gruppo titolo="Fornitori" nota="Negli acquisti si sceglie il fornitore da questo elenco. Svuota il nome per toglierlo.">
          <template v-for="(x, i) in b.fornitori" :key="i">
            <CampoTesto v-model="x.nome" :etichetta="'Fornitore ' + (i + 1)" segnaposto="Nome"/>
            <CampoTesto v-model="x.link" segnaposto="Sito (es. https://www.gecostore.it)" tipo="url"/>
          </template>
          <Riga azione icona="piu" titolo="Aggiungi fornitore" @click="b.fornitori.push({ nome: '', link: '' })"/>
        </Gruppo>
        <Gruppo titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="Note (dosaggi, avvertenze…)"/></Gruppo>
        <Gruppo v-if="schede.length" titolo="Schede tecniche" nota="Tocca una scheda per eliminarla. Per aggiungerle usa “Allega scheda tecnica” nella pagina del prodotto.">
          <Riga v-for="d in schede" :key="d.id" icona="cestino" colore="var(--rosso)" :titolo="d.titolo" @click="eliminaScheda(d)"/>
        </Gruppo>
        <Gruppo v-if="prodotto"><Riga distruttiva titolo="Elimina prodotto e movimenti" @click="eliminaProdotto"/></Gruppo>
      </Foglio>`,
    data() {
        const p = this.prodotto ?? {};
        return { b: {
            nome: p.nome ?? '', codice: p.codice ?? '', stato: p.stato ?? '', unita: p.unita ?? 'kg', icona: p.icona || '',
            operazione_id: p.operazione_id ?? this.operazioneId ?? null,
            fornitori: (fornitoriDi(p).length ? fornitoriDi(p) : [{ nome: '', link: '' }]).map(x => ({ nome: x.nome, link: x.link ?? '' })),
            note: p.note ?? '',
            formati: formatiDi(p).map(v => String(v).replace('.', ',')).join(', ')
        } };
    },
    computed: {
        operazioni() {
            const opzioni = [{ valore: null, nome: 'Nessuna' }];
            for (const s of db.sezioni.slice().sort((a, b) => a.ordine - b.ordine)) {
                for (const o of operazioniDi(s).filter(o => o.tipo !== 'storico')) opzioni.push({ valore: o.id, nome: `${s.nome} · ${o.titolo}` });
            }
            return opzioni;
        },
        stati() { return [{ valore: '', nome: '–' }, ...STATI_PRODOTTO.map(v => ({ valore: v, nome: v }))]; },
        /// Unità del menu; un'unità già usata ma non in elenco resta selezionabile.
        unita() {
            const elenco = UNITA_MISURA.map(([valore, nome]) => ({ valore, nome }));
            if (this.b.unita && !elenco.some(u => u.valore === this.b.unita)) elenco.push({ valore: this.b.unita, nome: this.b.unita });
            return elenco;
        },
        coloreScelto() { return coloreImpianto(db.operazioni.find(o => o.id === this.b.operazione_id)?.sezione_id); },
        schede() { return this.prodotto ? schedeDi(this.prodotto) : []; }
    },
    methods: {
        async eliminaScheda(d) {
            if (!confirm(`Eliminare la scheda "${d.titolo}"?`)) return;
            await elimina('documenti', d.id);
            if (!d.percorso.startsWith('statico/')) backend.rimuoviFile(d.percorso).catch(() => {});
        },
        async salvaProdotto() {
            const { formati, ...campi } = this.b;
            const confezioni = [...new Set(formati.split(/[;\s]+|,\s+/).map(f.leggiNumero).filter(v => v > 0))];
            const operazione = db.operazioni.find(o => o.id === campi.operazione_id);
            await salva('prodotti', {
                ...(this.prodotto ?? { scorta_minima: 0, consumo_mensile: null }), ...campi, confezioni, id: this.prodotto?.id,
                categoria: categoriaPerOperazione(operazione), icona: campi.icona === 'scatola' ? '' : campi.icona,
                fornitori: campi.fornitori.map(x => ({ nome: x.nome.trim(), link: x.link.trim() })).filter(x => x.nome),
                ordine: this.prodotto?.ordine ?? db.prodotti.length
            });
            this.$emit('chiudi');
        },
        async eliminaProdotto() {
            if (!confirm(`Eliminare "${this.prodotto.nome}" e tutti i suoi movimenti?`)) return;
            this.$emit('chiudi');
            await elimina('prodotti', this.prodotto.id);
            indietro();
        }
    }
};

// Componenti usati anche dalle altre schermate.
export const componentiManutenzione = { TesseraImpianto, RigaContratto, RigaProdotto, SezioniScorta, SchedeTecniche, MovimentoFoglio, ProdottoFoglio, ContrattoFoglio, PaginaMancante };
