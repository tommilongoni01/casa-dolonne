// Impianto idraulico: Filtri (ogni filtro con il suo manuale di pulizia, le puliture e il promemoria)
// e Acqua (contatori letti ogni 6 mesi con foto da inviare, consumi per semestre e bollette).
import { db, stato, salva, elimina, caricaFile, puoModificare, urlFile } from '../store.js';
import { apri, indietro } from '../nav.js';
import { riduciFoto } from './manuale.js';
import { apriAllegato } from '../components.js';
import * as f from '../format.js';
import {
    tipologieDi, ultimoInterventoDi, prossimaScadenza, statoScadenza, contatoriDi, lettureContatore, prossimaLettura, bolletteAcqua
} from '../logic.js';

/// "1.234,5 m³"
export const m3 = v => f.numero(Math.round(Number(v) * 100) / 100) + ' m³';
/// "Sanitaria", "Giardino": il nome del contatore senza "Contatore H2O".
export const nomeBreve = c => { const n = (c?.nome ?? '').replace(/^contatore\s*(h2o|acqua)?\s*/i, '').trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : c?.nome ?? ''; };
const ogniMesi = n => !n ? 'Nessun promemoria' : n % 12 === 0 ? (n === 12 ? 'Ogni anno' : `Ogni ${n / 12} anni`) : n === 1 ? 'Ogni mese' : `Ogni ${n} mesi`;
const COLORI_CONTATORI = ['#0A84FF', '#34C759', '#AF52DE', '#FF9F0A'];
const isoDi = d => f.isoGiorno(d);

/// Stato di una scadenza: 'scaduta' | 'inScadenza' | 'ok' | '' (nessuna) e il testo: "Da fare dal 20 giu", "Entro il 20 giu", "Prossima il 20 giu".
function scadenza(data) {
    if (!data) return { stato: '', testo: '' };
    const s = statoScadenza(data, 14), g = f.dataBreve(isoDi(data));
    return { stato: s, testo: s === 'scaduta' ? `Da fare dal ${g}` : s === 'inScadenza' ? `Entro il ${g}` : `Prossima il ${g}` };
}

/// Elenco dei familiari per "Chi l'ha fatto".
function familiari(attuale) {
    const nomi = db.membri.map(m => m.nome || m.email).filter(Boolean);
    if (attuale && !nomi.includes(attuale)) nomi.push(attuale);
    return [{ valore: '', nome: 'Scegli' }, ...nomi.map(n => ({ valore: n, nome: n }))];
}

/// Carica le foto scelte (ridotte) e restituisce gli allegati [{ percorso, nome }].
async function caricaFoto(files, cartella) {
    const allegati = [];
    for (const file of files) {
        const daCaricare = file.type.startsWith('image/') ? await riduciFoto(file) : file;
        allegati.push({ percorso: await caricaFile(daCaricare, cartella), nome: file.name || 'foto.jpg' });
    }
    return allegati;
}

/// Manda le foto con la condivisione del telefono (Mail, WhatsApp, Messaggi…); dove non si può, apre la foto.
export async function inviaFoto(allegati, testo) {
    const foto = (allegati ?? []).filter(a => !/\.pdf$/i.test(a.nome ?? ''));
    if (!foto.length) return;
    try {
        const files = [];
        for (const a of foto) {
            const blob = await (await fetch(await urlFile(a.percorso))).blob();
            files.push(new File([blob], a.nome || 'contatore.jpg', { type: blob.type || 'image/jpeg' }));
        }
        if (navigator.canShare?.({ files })) { await navigator.share({ files, text: testo }); return; }
    } catch (e) {
        if (e?.name === 'AbortError') return;   // condivisione annullata
    }
    apriAllegato(foto[0].percorso, foto[0].nome);
}

/// Anteprima di una foto salvata (si apre in grande toccandola).
const FotoSalvata = {
    props: { allegato: Object, piccola: Boolean },
    template: `
      <button type="button" class="foto-salvata" :class="{ piccola }" @click.stop="apriAllegato(allegato.percorso, allegato.nome)" :aria-label="'Apri ' + (allegato.nome || 'foto')">
        <img v-if="url" :src="url" alt="" loading="lazy"><Icona v-else nome="foto" :dimensione="20"/>
      </button>`,
    data() { return { url: null }; },
    watch: { 'allegato.percorso': { immediate: true, async handler(p) { this.url = null; try { this.url = await urlFile(p); } catch { this.url = null; } } } },
    methods: { apriAllegato }
};

// ---------------------------------------------------------------------
// Filtri
// ---------------------------------------------------------------------
/// Stato di un filtro: ultima pulitura e prossima.
function statoFiltro(t) {
    const ultima = ultimoInterventoDi(t);
    // Mai pulito con promemoria attivo: da fare (come negli avvisi), finché non si segna la prima pulitura.
    if (!ultima && t.mesi_avviso) return { ultima, stato: 'scaduta', testo: 'Da pulire' };
    return { ultima, ...scadenza(prossimaScadenza(t)) };
}

/// Riquadri dei filtri nella pagina dell'operazione Filtri.
export const Filtri = {
    props: { operazione: Object },
    template: `
      <h2 class="sezione-operazione">Filtri</h2>
      <Vuoto v-if="!filtri.length" compatto icona="filtro" titolo="Nessun filtro" testo="Aggiungi i filtri dell'acqua: per ognuno il manuale di pulizia e le date delle puliture."/>
      <div v-else class="griglia-filtri">
        <button v-for="t in filtri" :key="t.id" type="button" class="tessera-filtro" :class="'stato-' + s(t).stato" @click="apri({ nome: 'filtro', id: t.id })">
          <span class="tessera-filtro-icona"><Icona nome="filtro" :dimensione="20"/></span>
          <i v-if="s(t).stato === 'scaduta' || s(t).stato === 'inScadenza'" class="tessera-pallino" aria-hidden="true"></i>
          <b>{{ t.nome }}</b>
          <small>{{ s(t).ultima ? 'Pulito il ' + f.dataBreve(s(t).ultima.data) : 'Mai pulito' }}</small>
          <small class="tessera-filtro-prossima">{{ s(t).testo || ogniMesi(t.mesi_avviso) }}</small>
        </button>
      </div>
      <Gruppo v-if="puoModificare()"><Riga azione icona="piuCerchio" titolo="Aggiungi filtro" @click="aggiungi"/></Gruppo>`,
    computed: { filtri() { return tipologieDi(this.operazione); } },
    methods: {
        apri, puoModificare, ogniMesi, s: statoFiltro,
        async aggiungi() {
            const nome = prompt('Nome del filtro', '');
            if (nome?.trim()) await salva('tipologie', { operazione_id: this.operazione.id, nome: nome.trim(), mesi_avviso: 6, ordine: this.filtri.length, descrizione: '', passaggi: [] });
        }
    },
    setup() { return { f }; }
};

/// Pagina di un filtro: come si pulisce, puliture registrate e promemoria.
export const FiltroPagina = {
    components: { FotoSalvata },
    props: { id: String },
    template: `
      <Pagina v-if="t" :titolo="t.nome">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="modifica = true">Modifica</button>
        </template>

        <div class="filtro-testa" :class="'stato-' + st.stato">
          <span class="filtro-testa-icona"><Icona nome="filtro" :dimensione="28"/></span>
          <div>
            <h2>{{ st.ultima ? 'Pulito ' + quanto(st.ultima.data) : 'Mai pulito' }}</h2>
            <p>{{ st.testo || ogniMesi(t.mesi_avviso) }}</p>
          </div>
        </div>
        <button v-if="puoModificare()" type="button" class="pulsante-grande" @click="pulitura = {}">
          <Icona nome="spuntaCerchio" :dimensione="20"/>Registra pulitura
        </button>

        <h2 class="sezione-operazione">Come si pulisce</h2>
        <Vuoto v-if="!t.descrizione && !(t.passaggi ?? []).length" compatto icona="libro" titolo="Manuale da scrivere"
               :testo="puoModificare() ? 'Tocca Modifica in alto e scrivi i passaggi della pulizia, con una foto per ogni passaggio.' : 'Il manuale di pulizia non è ancora stato scritto.'"/>
        <div v-else class="manuale-filtro">
          <p v-if="t.descrizione" class="testo-descrizione">{{ t.descrizione }}</p>
          <div v-for="(p, i) in t.passaggi" :key="i" class="passo-manuale">
            <span class="passaggio-numero">{{ i + 1 }}</span>
            <div class="passo-manuale-testi">
              <span class="testo-descrizione">{{ p.testo }}</span>
              <FotoSalvata v-if="p.foto" :allegato="{ percorso: p.foto, nome: 'Passaggio ' + (i + 1) }"/>
            </div>
          </div>
        </div>

        <h2 class="sezione-operazione">Puliture</h2>
        <Gruppo>
          <Riga v-if="!puliture.length" titolo="Nessuna pulitura registrata" class="secondario"/>
          <Riga v-for="i in (tutte ? puliture : puliture.slice(0, 5))" :key="i.id" :titolo="f.data(i.data)"
                :sottotitolo="[i.esecutore, i.note].filter(Boolean).join(' · ')"
                :valore="(i.allegati ?? []).length ? (i.allegati.length === 1 ? '1 foto' : i.allegati.length + ' foto') : ''"
                :freccia="puoModificare()" @click="puoModificare() && (pulitura = { voce: i })"/>
          <RigaEspandi v-if="puliture.length > 5" :totale="puliture.length" v-model:aperto="tutte"/>
        </Gruppo>

        <h2 class="sezione-operazione">Promemoria</h2>
        <Gruppo nota="Dall'ultima pulitura: quando manca poco compare tra le cose da fare.">
          <Passo :model-value="t.mesi_avviso" :min="0" :max="36" :disabilitato="!puoModificare()" @update:model-value="v => salva('tipologie', { ...t, mesi_avviso: v })">
            Pulizia<br><small class="secondario">{{ ogniMesi(t.mesi_avviso) }}</small>
          </Passo>
        </Gruppo>

        <PuliziaFoglio v-if="pulitura" :filtro="t" :intervento="pulitura.voce" @chiudi="pulitura = null"/>
        <ManualeFiltroFoglio v-if="modifica" :filtro="t" @chiudi="modifica = false"/>
      </Pagina>
      <PaginaMancante v-else/>`,
    data() { return { pulitura: null, modifica: false, tutte: false }; },
    computed: {
        t() { return db.tipologie.find(t => t.id === this.id); },
        st() { return statoFiltro(this.t); },
        puliture() { return db.interventi.filter(i => i.tipologia_id === this.t.id).sort((a, b) => (b.data || '').localeCompare(a.data || '')); }
    },
    methods: {
        puoModificare, salva, ogniMesi,
        quanto(d) { const g = f.giorniTrascorsi(d); return g === 0 ? 'oggi' : g === 1 ? 'ieri' : `${g} giorni fa`; }
    },
    setup() { return { f }; }
};

/// Registra (o modifica) una pulitura: data, chi, note e foto.
const PuliziaFoglio = {
    components: { FotoSalvata },
    props: { filtro: Object, intervento: Object },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="intervento ? 'Modifica pulitura' : 'Pulitura'" :conferma-disabilitata="caricamento" @annulla="$emit('chiudi')" @conferma="salvaPulitura">
        <Gruppo :titolo="filtro.nome">
          <CampoData v-model="b.data" etichetta="Data"/>
          <CampoScelta v-model="b.esecutore" etichetta="Chi" :opzioni="familiari(b.esecutore)"/>
        </Gruppo>
        <Gruppo titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="es. cartuccia sostituita, molto sporco…"/></Gruppo>
        <Gruppo titolo="Foto">
          <div v-if="b.allegati.length" class="foto-elenco">
            <span v-for="(a, k) in b.allegati" :key="a.percorso" class="foto-con-togli">
              <FotoSalvata :allegato="a" piccola/><button type="button" class="scollega" @click="b.allegati.splice(k, 1)" aria-label="Togli foto">−</button>
            </span>
          </div>
          <label class="riga toccabile azione"><span class="riga-icona"><Icona nome="foto"/></span>
            <span class="riga-testi">{{ caricamento ? 'Caricamento…' : 'Aggiungi foto' }}</span>
            <input type="file" multiple accept="image/*" hidden @change="allega">
          </label>
        </Gruppo>
        <Gruppo v-if="intervento"><Riga distruttiva titolo="Elimina pulitura" @click="eliminaPulitura"/></Gruppo>
      </Foglio>`,
    data() {
        const i = this.intervento ?? {};
        return { caricamento: false, b: { data: i.data ?? f.oggiISO(), esecutore: i.esecutore ?? (i.id ? '' : stato.membro?.nome || ''), note: i.note ?? '', allegati: [...(i.allegati ?? [])] } };
    },
    methods: {
        familiari,
        async allega(e) {
            this.caricamento = true;
            try { this.b.allegati.push(...await caricaFoto(e.target.files, 'filtri')); }
            catch (err) { alert('Caricamento non riuscito: ' + (err?.message ?? err)); }
            finally { this.caricamento = false; e.target.value = ''; }
        },
        async salvaPulitura() {
            await salva('interventi', { ...(this.intervento ?? {}), id: this.intervento?.id, operazione_id: this.filtro.operazione_id, tipologia_id: this.filtro.id,
                                       data: this.b.data, eseguito_da: 'proprio', esecutore: (this.b.esecutore ?? '').trim(), note: this.b.note.trim(),
                                       allegati: this.b.allegati, costo: this.intervento?.costo ?? 0, titolo: this.intervento?.titolo ?? '' });
            this.$emit('chiudi');
        },
        async eliminaPulitura() { if (confirm('Eliminare questa pulitura?')) { await elimina('interventi', this.intervento.id); this.$emit('chiudi'); } }
    }
};

/// Modifica del filtro: nome, introduzione e passaggi della pulizia (ognuno con una foto).
const ManualeFiltroFoglio = {
    components: { FotoSalvata },
    props: { filtro: Object },
    emits: ['chiudi'],
    template: `
      <Foglio titolo="Modifica filtro" :conferma-disabilitata="!b.nome.trim() || caricamento !== null" @annulla="$emit('chiudi')" @conferma="salvaFiltro">
        <Gruppo><CampoTesto v-model="b.nome" etichetta="Nome" segnaposto="es. Filtro ingresso acqua 1"/></Gruppo>
        <Gruppo titolo="Introduzione" nota="Facoltativa: dove si trova il filtro, cosa serve (attrezzi, ricambi), avvertenze.">
          <CampoTesto v-model="b.descrizione" multilinea segnaposto="es. Il filtro è nel locale tecnico, sotto il contatore. Serve la chiave in dotazione."/>
        </Gruppo>
        <Gruppo v-for="(p, i) in b.passaggi" :key="p.chiave" :titolo="'Passaggio ' + (i + 1)">
          <CampoTesto v-model="p.testo" multilinea segnaposto="es. Chiudi la valvola a monte del filtro"/>
          <div v-if="p.foto" class="foto-elenco">
            <span class="foto-con-togli"><FotoSalvata :allegato="{ percorso: p.foto, nome: 'Passaggio ' + (i + 1) }" piccola/>
              <button type="button" class="scollega" @click="p.foto = null" aria-label="Togli foto">−</button></span>
          </div>
          <label v-else class="riga toccabile azione"><span class="riga-icona"><Icona nome="foto"/></span>
            <span class="riga-testi">{{ caricamento === i ? 'Caricamento…' : 'Aggiungi foto' }}</span>
            <input type="file" accept="image/*" hidden @change="e => allega(e, p, i)">
          </label>
          <div class="strumenti-passo">
            <button type="button" :disabled="i === 0" @click="sposta(i, -1)" aria-label="Sposta su">↑</button>
            <button type="button" :disabled="i === b.passaggi.length - 1" @click="sposta(i, 1)" aria-label="Sposta giù">↓</button>
            <button type="button" class="distruttivo" @click="b.passaggi.splice(i, 1)">Togli</button>
          </div>
        </Gruppo>
        <Gruppo><Riga azione icona="piuCerchio" titolo="Aggiungi passaggio" @click="aggiungi"/></Gruppo>
        <Gruppo><Riga distruttiva titolo="Elimina filtro" @click="eliminaFiltro"/></Gruppo>
      </Foglio>`,
    data() {
        const t = this.filtro;
        let n = 0;
        return { caricamento: null, b: { nome: t.nome ?? '', descrizione: t.descrizione ?? '',
            passaggi: (t.passaggi ?? []).map(p => ({ chiave: n++, testo: typeof p === 'string' ? p : p.testo ?? '', foto: typeof p === 'string' ? null : p.foto ?? null })) } };
    },
    methods: {
        aggiungi() { this.b.passaggi.push({ chiave: Date.now(), testo: '', foto: null }); },
        sposta(i, d) { const p = this.b.passaggi; [p[i], p[i + d]] = [p[i + d], p[i]]; },
        async allega(e, p, i) {
            this.caricamento = i;
            try { p.foto = (await caricaFoto([e.target.files[0]], 'filtri'))[0].percorso; }
            catch (err) { alert('Caricamento non riuscito: ' + (err?.message ?? err)); }
            finally { this.caricamento = null; e.target.value = ''; }
        },
        async salvaFiltro() {
            const passaggi = this.b.passaggi.filter(p => p.testo.trim() || p.foto).map(p => ({ testo: p.testo.trim(), foto: p.foto }));
            await salva('tipologie', { ...this.filtro, nome: this.b.nome.trim(), descrizione: this.b.descrizione.trim(), passaggi });
            this.$emit('chiudi');
        },
        async eliminaFiltro() {
            const n = db.interventi.filter(i => i.tipologia_id === this.filtro.id).length;
            if (!confirm(n ? `Eliminare il filtro? Le ${n} puliture registrate restano nell'operazione ma senza filtro.` : 'Eliminare il filtro?')) return;
            await elimina('tipologie', this.filtro.id);
            this.$emit('chiudi');
            indietro();
        }
    }
};

// ---------------------------------------------------------------------
// Acqua: contatori e bollette
// ---------------------------------------------------------------------
/// Consumi per semestre (dalle letture): ogni consumo va al semestre in cui è fatta la lettura.
/// Colonne per il grafico a barre impilate, una parte per contatore; gli ultimi 8 semestri.
export function consumiSemestri(contatori) {
    const semestri = new Map();
    contatori.forEach((c, n) => {
        for (const l of lettureContatore(c)) {
            if (l.consumo === null) continue;
            const anno = Number(l.data.slice(0, 4)), s = Number(l.data.slice(5, 7)) <= 6 ? 1 : 2, chiave = `${anno}-${s}`;
            const voce = semestri.get(chiave) ?? { chiave, etichetta: `${s === 1 ? 'I' : 'II'} ${String(anno).slice(2)}`, nome: `${s === 1 ? 'Gennaio–giugno' : 'Luglio–dicembre'} ${anno}`, valori: {} };
            voce.valori[c.id] = (voce.valori[c.id] ?? 0) + Math.max(0, l.consumo);
            semestri.set(chiave, voce);
        }
    });
    return [...semestri.values()].sort((a, b) => a.chiave.localeCompare(b.chiave)).slice(-8)
        .map(v => ({ ...v, parti: contatori.map((c, n) => ({ id: c.id, nome: nomeBreve(c), colore: COLORI_CONTATORI[n % COLORI_CONTATORI.length], valore: v.valori[c.id] ?? 0 })) }));
}

/// Riquadri dei contatori, grafico dei consumi e bollette, nella pagina dell'operazione Acqua.
export const Acqua = {
    props: { operazione: Object },
    template: `
      <h2 class="sezione-operazione">Contatori</h2>
      <Vuoto v-if="!contatori.length" compatto icona="goccia" titolo="Nessun contatore" testo="Esegui l'aggiornamento 37 in Supabase per creare i contatori."/>
      <div v-else class="griglia-contatori">
        <button v-for="(c, n) in contatori" :key="c.id" type="button" class="scheda-contatore" :class="'stato-' + sc(c).stato" :style="{ '--c': colore(n) }"
                @click="apri({ nome: 'contatore', id: c.id })">
          <span class="sc-testa"><span class="sc-icona"><Icona nome="goccia" :dimensione="15"/></span><b>{{ nomeBreve(c) }}</b><Icona nome="avanti" :dimensione="14" class="sc-freccia"/></span>
          <span class="sc-valore"><b>{{ ultima(c) ? f.numero(ultima(c).valore) : '–' }}</b><small>m³</small></span>
          <small>{{ ultima(c) ? 'Letto il ' + f.dataBreve(ultima(c).data) : 'Nessuna lettura' }}</small>
          <small v-if="ultima(c) && ultima(c).consumo !== null">+{{ m3(ultima(c).consumo) }} in {{ ultima(c).giorni }} giorni</small>
          <small v-if="sc(c).testo" class="sc-prossima">{{ sc(c).testo }}</small>
        </button>
      </div>
      <button v-if="puoModificare() && contatori.length" type="button" class="pulsante-grande" @click="lettura = {}">
        <Icona nome="foto" :dimensione="20"/>Nuova lettura
      </button>

      <template v-if="colonne.length">
        <h2 class="sezione-operazione">Consumi per semestre</h2>
        <div class="scheda-borsa">
          <BarreImpilate :colonne="colonne" :formato="v => f.numero(Math.round(v))" :altezza="160"/>
          <p class="borsa-nota">m³ consumati, dalla differenza tra una lettura e la precedente (il consumo va al semestre della lettura).</p>
        </div>
      </template>

      <h2 class="sezione-operazione">Bollette</h2>
      <Vuoto v-if="!bollette.length" compatto icona="documento" titolo="Nessuna bolletta"
             testo="Registra le bollette dell'acqua con importo e PDF: finiscono anche nei Costi della casa."
             :azione="puoModificare() ? 'Aggiungi bolletta' : ''" @azione="bolletta = {}"/>
      <Gruppo v-else>
        <Riga v-for="b in (tutte ? bollette : bollette.slice(0, 4))" :key="b.id" icona="documento" colore="#5AC8FA"
              :titolo="b.dal && b.al ? f.dataBreve(b.dal) + ' – ' + f.dataBreve(b.al) : f.data(b.data)"
              :sottotitolo="dettaglioBolletta(b)" :valore="b.importo != null ? f.euro(b.importo) : ''" freccia @click="bolletta = { voce: b }"/>
        <RigaEspandi v-if="bollette.length > 4" :totale="bollette.length" v-model:aperto="tutte"/>
        <Riga v-if="puoModificare()" azione icona="piuCerchio" titolo="Aggiungi bolletta" @click="bolletta = {}"/>
      </Gruppo>
      <Gruppo v-if="spesaAnno"><Riga :titolo="'Spesa ' + anno" :valore="f.euro(spesaAnno)" style="font-weight:600"/></Gruppo>

      <LetturaContatoreFoglio v-if="lettura" :contatori="contatori" @chiudi="lettura = null"/>
      <BollettaAcquaFoglio v-if="bolletta" :operazione="operazione" :bolletta="bolletta.voce" @chiudi="bolletta = null"/>`,
    data() { return { lettura: null, bolletta: null, tutte: false, anno: new Date().getFullYear() }; },
    computed: {
        contatori() { return contatoriDi(this.operazione); },
        colonne() { return consumiSemestri(this.contatori); },
        bollette() { return bolletteAcqua().filter(b => b.operazione_id === this.operazione.id); },
        spesaAnno() { return this.bollette.filter(b => (b.data ?? '').startsWith(String(this.anno))).reduce((t, b) => t + (Number(b.importo) || 0), 0); }
    },
    methods: {
        apri, puoModificare, m3, nomeBreve,
        colore: n => COLORI_CONTATORI[n % COLORI_CONTATORI.length],
        ultima: c => lettureContatore(c)[0] ?? null,
        sc: c => scadenza(prossimaLettura(c)),
        dettaglioBolletta(b) {
            const c = this.contatori.find(c => c.id === b.contatore_id);
            return [c ? nomeBreve(c) : '', b.m3 ? m3(b.m3) : '', b.fornitore, (b.allegati ?? []).length ? '📎' : ''].filter(Boolean).join(' · ');
        }
    },
    setup() { return { f }; }
};

/// Pagina di un contatore: letture con consumo e foto, memo e promemoria.
export const ContatorePagina = {
    components: { FotoSalvata },
    props: { id: String },
    template: `
      <Pagina v-if="c" :titolo="c.nome">
        <template #azioni>
          <button v-if="puoModificare()" class="pulsante-barra" @click="impostazioni = true">Modifica</button>
        </template>

        <div class="contatore-testa">
          <span class="sc-icona grande"><Icona nome="goccia" :dimensione="26"/></span>
          <div>
            <h2>{{ ultima ? m3(ultima.valore) : 'Nessuna lettura' }}</h2>
            <p>{{ ultima ? 'Letto il ' + f.data(ultima.data) + (ultima.consumo !== null ? ' · +' + m3(ultima.consumo) + ' in ' + ultima.giorni + ' giorni' : '') : 'Segna il primo valore del contatore.' }}</p>
            <p v-if="sc.testo" class="contatore-prossima" :class="'stato-' + sc.stato">{{ sc.testo }}</p>
          </div>
        </div>
        <button v-if="puoModificare()" type="button" class="pulsante-grande" @click="lettura = {}"><Icona nome="foto" :dimensione="20"/>Nuova lettura</button>

        <Gruppo v-if="c.memo" titolo="Memo"><div class="riga testo-descrizione">{{ c.memo }}</div></Gruppo>

        <h2 class="sezione-operazione">Letture</h2>
        <Gruppo :nota="letture.length ? 'Consumo: differenza con la lettura precedente.' : ''">
          <Riga v-if="!letture.length" titolo="Nessuna lettura" class="secondario"/>
          <Riga v-for="l in (tutte ? letture : letture.slice(0, 6))" :key="l.id" :titolo="f.data(l.data)"
                :sottotitolo="l.consumo !== null ? '+' + m3(l.consumo) + ' in ' + l.giorni + ' giorni' : 'Prima lettura'"
                :valore="m3(l.valore)" :icona="(l.allegati ?? []).length ? 'foto' : 'goccia'" :colore="(l.allegati ?? []).length ? 'var(--accento)' : 'var(--terziario)'"
                freccia @click="lettura = { voce: l }"/>
          <RigaEspandi v-if="letture.length > 6" :totale="letture.length" v-model:aperto="tutte"/>
        </Gruppo>

        <h2 class="sezione-operazione">Promemoria</h2>
        <Gruppo nota="Dall'ultima lettura: quando manca poco compare tra le cose da fare, con il memo.">
          <Passo :model-value="c.mesi_promemoria" :min="0" :max="24" :disabilitato="!puoModificare()" @update:model-value="v => salva('contatori', { ...c, mesi_promemoria: v })">
            Lettura<br><small class="secondario">{{ ogniMesi(c.mesi_promemoria) }}</small>
          </Passo>
        </Gruppo>

        <LetturaContatoreFoglio v-if="lettura" :contatori="[c]" :lettura="lettura.voce" @chiudi="lettura = null"/>
        <Foglio v-if="impostazioni" titolo="Contatore" :conferma-disabilitata="!b.nome.trim()" @annulla="impostazioni = false" @conferma="salvaContatore">
          <Gruppo><CampoTesto v-model="b.nome" etichetta="Nome"/></Gruppo>
          <Gruppo titolo="Memo" nota="Compare nella pagina e nel promemoria della lettura (es. a chi mandare la foto e come).">
            <CampoTesto v-model="b.memo" multilinea segnaposto="es. Mandare la foto a … entro fine giugno e fine dicembre"/>
          </Gruppo>
        </Foglio>
      </Pagina>
      <PaginaMancante v-else/>`,
    data() { return { lettura: null, impostazioni: false, tutte: false, b: { nome: '', memo: '' } }; },
    computed: {
        c() { return (db.contatori ?? []).find(c => c.id === this.id); },
        letture() { return lettureContatore(this.c); },
        ultima() { return this.letture[0] ?? null; },
        sc() { return scadenza(prossimaLettura(this.c)); }
    },
    watch: { impostazioni(v) { if (v) this.b = { nome: this.c.nome, memo: this.c.memo ?? '' }; } },
    methods: {
        puoModificare, salva, m3, ogniMesi,
        async salvaContatore() { await salva('contatori', { ...this.c, nome: this.b.nome.trim(), memo: this.b.memo.trim() }); this.impostazioni = false; }
    },
    setup() { return { f }; }
};

/// Nuova lettura (o modifica): contatore, data, valore in m³ (con il consumo dalla lettura prima), foto e note.
const LetturaContatoreFoglio = {
    components: { FotoSalvata },
    props: { contatori: Array, lettura: Object },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="lettura ? 'Lettura' : 'Nuova lettura'" :conferma-disabilitata="!puoModificare() || b.valore === null || !b.contatore_id || caricamento"
              :solo-chiudi="!puoModificare()" @annulla="$emit('chiudi')" @conferma="salvaLettura">
        <Gruppo>
          <CampoScelta v-if="contatori.length > 1 && !lettura" v-model="b.contatore_id" etichetta="Contatore" :opzioni="contatori.map(c => ({ valore: c.id, nome: c.nome }))"/>
          <Riga v-else :titolo="contatore?.nome"/>
          <CampoData v-model="b.data" etichetta="Data"/>
          <CampoNumero v-model="b.valore" etichetta="Valore" unita="m³"/>
        </Gruppo>
        <Gruppo v-if="precedente" :nota="b.valore !== null && b.valore < Number(precedente.valore) ? 'Il valore è più basso della lettura precedente: controlla le cifre.' : ''">
          <Riga :titolo="'Lettura precedente (' + f.dataBreve(precedente.data) + ')'" :valore="m3(precedente.valore)"/>
          <Riga titolo="Consumo" :valore="b.valore !== null ? (b.valore >= Number(precedente.valore) ? '+' : '') + m3(b.valore - Number(precedente.valore)) : '–'" style="font-weight:600"/>
        </Gruppo>
        <Gruppo titolo="Foto del contatore">
          <div v-if="b.allegati.length" class="foto-elenco">
            <span v-for="(a, k) in b.allegati" :key="a.percorso" class="foto-con-togli">
              <FotoSalvata :allegato="a"/><button v-if="puoModificare()" type="button" class="scollega" @click="b.allegati.splice(k, 1)" aria-label="Togli foto">−</button>
            </span>
          </div>
          <label v-if="puoModificare()" class="riga toccabile azione"><span class="riga-icona"><Icona nome="foto"/></span>
            <span class="riga-testi">{{ caricamento ? 'Caricamento…' : b.allegati.length ? 'Aggiungi un’altra foto' : 'Fai la foto' }}</span>
            <input type="file" accept="image/*" capture="environment" hidden @change="allega">
          </label>
          <Riga v-if="b.allegati.length" azione icona="posta" titolo="Invia la foto" @click="invia"/>
        </Gruppo>
        <Gruppo titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="Note"/></Gruppo>
        <Gruppo v-if="lettura && puoModificare()"><Riga distruttiva titolo="Elimina lettura" @click="eliminaLettura"/></Gruppo>
      </Foglio>`,
    data() {
        const l = this.lettura ?? {};
        return { caricamento: false, b: { contatore_id: l.contatore_id ?? this.contatori[0]?.id ?? null, data: l.data ?? f.oggiISO(),
                 valore: l.valore != null ? Number(l.valore) : null, note: l.note ?? '', allegati: [...(l.allegati ?? [])] } };
    },
    computed: {
        contatore() { return this.contatori.find(c => c.id === this.b.contatore_id) ?? (db.contatori ?? []).find(c => c.id === this.b.contatore_id); },
        /// La lettura prima di questa data (esclusa quella che si sta modificando).
        precedente() {
            if (!this.contatore) return null;
            return lettureContatore(this.contatore).find(l => l.id !== this.lettura?.id && l.data <= this.b.data) ?? null;
        }
    },
    methods: {
        puoModificare, m3,
        async allega(e) {
            this.caricamento = true;
            try { this.b.allegati.push(...await caricaFoto(e.target.files, 'contatori')); }
            catch (err) { alert('Caricamento non riuscito: ' + (err?.message ?? err)); }
            finally { this.caricamento = false; e.target.value = ''; }
        },
        invia() {
            const testo = `${this.contatore?.nome ?? 'Contatore'}: ${this.b.valore !== null ? m3(this.b.valore) : ''} il ${f.data(this.b.data)}`;
            inviaFoto(this.b.allegati, testo);
        },
        async salvaLettura() {
            await salva('letture_contatori', { ...(this.lettura ?? {}), id: this.lettura?.id, contatore_id: this.b.contatore_id, data: this.b.data,
                                               valore: this.b.valore, note: this.b.note.trim(), allegati: this.b.allegati });
            this.$emit('chiudi');
        },
        async eliminaLettura() { if (confirm('Eliminare questa lettura?')) { await elimina('letture_contatori', this.lettura.id); this.$emit('chiudi'); } }
    },
    setup() { return { f }; }
};

/// Bolletta dell'acqua: data, periodo, importo, m³, contatore, fornitore, PDF e note.
const BollettaAcquaFoglio = {
    props: { operazione: Object, bolletta: Object },
    emits: ['chiudi'],
    template: `
      <Foglio :titolo="bolletta ? 'Bolletta acqua' : 'Nuova bolletta acqua'" :conferma-disabilitata="!puoModificare() || b.importo === null || caricamento"
              :solo-chiudi="!puoModificare()" @annulla="$emit('chiudi')" @conferma="salvaBolletta">
        <Gruppo>
          <CampoData v-model="b.data" etichetta="Data della bolletta"/>
          <CampoNumero v-model="b.importo" etichetta="Importo" unita="€"/>
        </Gruppo>
        <Gruppo titolo="Periodo e consumo" nota="Facoltativi: si completano quando sappiamo come sono fatte le fatture.">
          <CampoData v-model="b.dal" etichetta="Dal"/>
          <CampoData v-model="b.al" etichetta="Al"/>
          <CampoNumero v-model="b.m3" etichetta="Consumo fatturato" unita="m³"/>
          <CampoScelta v-model="b.contatore_id" etichetta="Contatore" :opzioni="[{ valore: null, nome: 'Entrambi / non indicato' }, ...contatori.map(c => ({ valore: c.id, nome: c.nome }))]"/>
          <CampoTesto v-model="b.fornitore" etichetta="Fornitore" segnaposto="es. gestore dell'acquedotto"/>
        </Gruppo>
        <Gruppo titolo="Fattura">
          <Riga v-for="(a, k) in b.allegati" :key="a.percorso" :icona="/\\.pdf$/i.test(a.nome) ? 'documento' : 'foto'" :titolo="a.nome" freccia @click="apriAllegato(a.percorso, a.nome)">
            <template #fine><button v-if="puoModificare()" type="button" class="scollega" @click.stop="b.allegati.splice(k, 1)" aria-label="Togli allegato">−</button></template>
          </Riga>
          <label v-if="puoModificare()" class="riga toccabile azione"><span class="riga-icona"><Icona nome="graffetta"/></span>
            <span class="riga-testi">{{ caricamento ? 'Caricamento…' : 'Allega PDF o foto' }}</span>
            <input type="file" multiple accept="image/*,application/pdf" hidden @change="allega">
          </label>
        </Gruppo>
        <Gruppo titolo="Note"><CampoTesto v-model="b.note" multilinea segnaposto="Note"/></Gruppo>
        <Gruppo v-if="bolletta && puoModificare()"><Riga distruttiva titolo="Elimina bolletta" @click="eliminaBolletta"/></Gruppo>
      </Foglio>`,
    data() {
        const x = this.bolletta ?? {};
        const n = v => v != null ? Number(v) : null;
        return { caricamento: false, b: { data: x.data ?? f.oggiISO(), dal: x.dal ?? null, al: x.al ?? null, importo: n(x.importo), m3: n(x.m3),
                 contatore_id: x.contatore_id ?? null, fornitore: x.fornitore ?? '', note: x.note ?? '', allegati: [...(x.allegati ?? [])] } };
    },
    computed: { contatori() { return contatoriDi(this.operazione); } },
    methods: {
        puoModificare, apriAllegato,
        async allega(e) {
            this.caricamento = true;
            try { this.b.allegati.push(...await caricaFoto(e.target.files, 'bollette-acqua')); }
            catch (err) { alert('Caricamento non riuscito: ' + (err?.message ?? err)); }
            finally { this.caricamento = false; e.target.value = ''; }
        },
        async salvaBolletta() {
            await salva('bollette_acqua', { ...(this.bolletta ?? {}), ...this.b, id: this.bolletta?.id, operazione_id: this.operazione.id,
                                            fornitore: this.b.fornitore.trim(), note: this.b.note.trim() });
            this.$emit('chiudi');
        },
        async eliminaBolletta() { if (confirm('Eliminare questa bolletta?')) { await elimina('bollette_acqua', this.bolletta.id); this.$emit('chiudi'); } }
    }
};

// I fogli sono definiti dopo le pagine che li usano: si registrano qui.
FiltroPagina.components = { FotoSalvata, PuliziaFoglio, ManualeFiltroFoglio };
Acqua.components = { FotoSalvata, LetturaContatoreFoglio, BollettaAcquaFoglio };
ContatorePagina.components = { FotoSalvata, LetturaContatoreFoglio };
