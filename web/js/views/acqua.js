// Impianto idraulico: Componenti (filtri da pulire e dosatore da caricare, con i promemoria)
// e Acqua (contatori letti ogni 6 mesi con foto da inviare, consumi per semestre e bollette).
import { db, stato, salva, elimina, caricaFile, puoModificare, urlFile } from '../store.js';
import { apri } from '../nav.js';
import { riduciFoto } from './manuale.js';
import { apriAllegato } from '../components.js';
import * as f from '../format.js';
import {
    tipologieDi, statoComponente, movimentiDi, CAPIENZA_DOSATORE, statoScadenza, contatoriDi, lettureContatore, prossimaLettura, bolletteAcqua
} from '../logic.js';

/// "1.234,5 m³"
export const m3 = v => f.numero(Math.round(Number(v) * 100) / 100) + '\u00a0m³';
/// "Sanitaria", "Giardino": il nome del contatore senza "Contatore H2O".
export const nomeBreve = c => { const n = (c?.nome ?? '').replace(/^contatore\s*(h2o|acqua)?\s*/i, '').trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : c?.nome ?? ''; };
const ogniMesi = n => !n ? 'Nessun promemoria' : n % 12 === 0 ? (n === 12 ? 'Ogni anno' : `Ogni ${n / 12} anni`) : n === 1 ? 'Ogni mese' : `Ogni ${n} mesi`;
const COLORI_CONTATORI = ['#0A84FF', '#34C759', '#AF52DE', '#FF9F0A'];
const isoDi = d => f.isoGiorno(d);

/// Stato di una scadenza: 'scaduta' | 'inScadenza' | 'ok' | '' (nessuna) e il testo: "Da fare dal 20 giu", "Entro il 20 giu", "Prossima il 20 giu".
function scadenza(data) {
    if (!data) return { stato: '', testo: '' };
    const s = statoScadenza(data, 14), g = f.dataBreve(isoDi(data));
    return { stato: s, testo: s === 'scaduta' ? `Da fare ${f.art('dal', g)}` : s === 'inScadenza' ? `Entro ${f.art('il', g)}` : `Prossima ${f.art('il', g)}` };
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
// Componenti: filtri da pulire e dosatore da caricare, ognuno con il suo promemoria
// (i manuali di pulizia stanno nelle guide)
// ---------------------------------------------------------------------
/// Stato da mostrare in un riquadro: stato della scadenza e testo ("Da fare dal…", "Prossima il…").
function statoRiquadro(t) {
    const c = statoComponente(t);
    if (!c.ultima && t.mesi_avviso) return { ...c, stato: 'scaduta', testo: c.dosatore ? 'Da caricare' : 'Da pulire' };
    return { ...c, ...scadenza(c.prossima) };
}

/// Riquadri dei componenti nella pagina dell'operazione: ultima volta, prossima, pulsante e promemoria.
export const Componenti = {
    props: { operazione: Object },
    template: `
      <h2 class="sezione-operazione">Componenti</h2>
      <Vuoto v-if="!componenti.length" compatto icona="filtro" titolo="Nessun componente" testo="Aggiungi i filtri e il dosatore dell'impianto."/>
      <div v-else class="elenco-componenti">
        <div v-for="t in componenti" :key="t.id" class="scheda-componente" :class="'stato-' + s(t).stato">
          <div class="comp-testa">
            <span class="comp-icona"><Icona :nome="s(t).dosatore ? 'goccia' : 'filtro'" :dimensione="20"/></span>
            <span class="comp-nomi">
              <b>{{ t.nome }}</b>
              <button v-if="s(t).dosatore" type="button" class="comp-prodotto" :disabled="!puoModificare()" @click="scegli = { t, prodotto_id: t.prodotto_id ?? '', capienza: Number(t.capienza) > 0 ? Number(t.capienza) : CAPIENZA_DOSATORE }">
                {{ s(t).prodotto ? s(t).prodotto.nome : 'Scegli il prodotto' }}<Icona v-if="puoModificare()" nome="avanti" :dimensione="12"/>
              </button>
              <small v-else>Filtro</small>
            </span>
            <button v-if="puoModificare()" type="button" class="comp-azione" :disabled="s(t).dosatore && !s(t).prodotto" @click="esegui(t)">
              {{ s(t).dosatore ? 'Carica' : 'Pulito' }}
            </button>
          </div>
          <div class="comp-righe">
            <span>{{ s(t).ultima ? (s(t).dosatore ? 'Caricato ' : 'Pulito ') + f.art('il', f.dataBreve(s(t).ultima)) : (s(t).dosatore ? 'Mai caricato' : 'Mai pulito') }}</span>
            <span v-if="s(t).testo" class="comp-prossima">{{ s(t).testo }}</span>
          </div>
          <!-- Promemoria del componente, qui accanto invece che in fondo alla pagina -->
          <div class="comp-promemoria">
            <Icona nome="campana" :dimensione="14"/>
            <span v-if="s(t).stima?.alGiorno">Carica · stimata dai consumi</span>
            <span v-else>{{ s(t).dosatore ? 'Carica' : 'Pulizia' }} · {{ ogniMesi(t.mesi_avviso).toLowerCase() }}</span>
            <span v-if="puoModificare() && !s(t).stima?.alGiorno" class="passo-soglia">
              <button type="button" :disabled="!t.mesi_avviso" @click="salva('tipologie', { ...t, mesi_avviso: t.mesi_avviso - 1 })" :aria-label="'Meno mesi per ' + t.nome">−</button>
              <button type="button" :disabled="t.mesi_avviso >= 36" @click="salva('tipologie', { ...t, mesi_avviso: (t.mesi_avviso || 0) + 1 })" :aria-label="'Più mesi per ' + t.nome">+</button>
            </span>
          </div>
        </div>
      </div>

      <!-- Dosatore: livello stimato nel tempo dalle cariche, per non lasciarlo mai vuoto -->
      <template v-for="t in componenti.filter(t => s(t).dosatore && s(t).stima)" :key="'l' + t.id">
        <h2 class="sezione-operazione">Livello {{ t.nome.toLowerCase().startsWith('dosatore') ? 'del dosatore' : t.nome }}</h2>
        <LivelloDosatore :stima="s(t).stima"/>
      </template>

      <!-- Le ultime puliture e cariche, tutte insieme (solo le ultime) -->
      <Gruppo v-if="storico.length" titolo="Ultime operazioni">
        <Riga v-for="v in storico.slice(0, 3)" :key="v.id" :titolo="v.nome" :sottotitolo="v.dettaglio"
              :valore="f.dataBreve(v.data)" :icona="v.icona" :colore="v.colore" :freccia="puoModificare()" @click="puoModificare() && modifica(v)"/>
      </Gruppo>

      <PuliziaFoglio v-if="pulitura" :filtro="pulitura.t" :intervento="pulitura.voce" @chiudi="pulitura = null"/>
      <MovimentoFoglio v-if="carica" :prodotto-iniziale="carica.prodotto" tipo="consumo" :movimento="carica.voce" @chiudi="carica = null"
                       titolo="Carica del dosatore" testo="Quanto prodotto hai aggiunto nel dosatore: si toglie dalla scorta e serve a stimare quando ricaricarlo."/>
      <Foglio v-if="scegli" :titolo="scegli.t.nome" :conferma-disabilitata="!scegli.prodotto_id || !(scegli.capienza > 0)" @annulla="scegli = null" @conferma="salvaProdotto">
        <Gruppo nota="Il prodotto del magazzino con cui si carica il dosatore: ogni carica è un consumo di quel prodotto, così la giacenza resta giusta.">
          <CampoScelta v-model="scegli.prodotto_id" etichetta="Prodotto" :opzioni="prodotti"/>
        </Gruppo>
        <Gruppo nota="Quanto prodotto contiene il dosatore pieno. Ogni volta lo riempi fino all'orlo: da quanto aggiungi si stima quanto ne era rimasto e il consumo.">
          <CampoNumero v-model="scegli.capienza" etichetta="Capienza" unita="kg"/>
        </Gruppo>
      </Foglio>`,
    data() { return { pulitura: null, carica: null, scegli: null }; },
    computed: {
        componenti() { return tipologieDi(this.operazione); },
        prodotti() {
            return [{ valore: '', nome: 'Scegli' }, ...db.prodotti.filter(p => p.categoria !== 'pellet')
                .sort((a, b) => a.nome.localeCompare(b.nome)).map(p => ({ valore: p.id, nome: p.nome }))];
        },
        /// Puliture dei filtri e cariche del dosatore, dalla più recente.
        storico() {
            const voci = [];
            for (const t of this.componenti) {
                const c = statoComponente(t);
                if (c.dosatore && c.prodotto) {
                    for (const m of movimentiDi(c.prodotto).filter(m => m.tipo === 'consumo'))
                        voci.push({ id: m.id, data: m.data, nome: 'Carica ' + t.nome, dettaglio: f.quantita(m.quantita, c.prodotto.unita) + (m.note ? ' · ' + m.note : ''),
                                    icona: 'goccia', colore: 'var(--blu)', t, movimento: m, prodotto: c.prodotto });
                }
                // Puliture dei filtri (e cariche del dosatore segnate prima del magazzino).
                {
                    for (const i of db.interventi.filter(i => i.tipologia_id === t.id))
                        voci.push({ id: i.id, data: i.data, nome: (c.dosatore ? 'Carica ' : 'Pulizia ') + t.nome, dettaglio: [i.esecutore, i.note].filter(Boolean).join(' · '),
                                    icona: c.dosatore ? 'goccia' : 'filtro', colore: c.dosatore ? 'var(--blu)' : 'var(--verde)', t, intervento: i });
                }
            }
            return voci.sort((a, b) => (b.data || '').localeCompare(a.data || ''));
        }
    },
    methods: {
        puoModificare, salva, ogniMesi, s: statoRiquadro,
        esegui(t) {
            const c = statoComponente(t);
            if (c.dosatore) this.carica = { prodotto: c.prodotto };
            else this.pulitura = { t };
        },
        modifica(v) {
            if (v.movimento) this.carica = { prodotto: v.prodotto, voce: v.movimento };
            else this.pulitura = { t: v.t, voce: v.intervento };
        },
        async salvaProdotto() {
            const { t, prodotto_id, capienza } = this.scegli;
            await salva('tipologie', { ...t, prodotto_id, capienza });
            // Il prodotto si collega a questa operazione: la gestione scorte compare qui sotto.
            const p = db.prodotti.find(p => p.id === prodotto_id);
            if (p && p.operazione_id !== this.operazione.id) await salva('prodotti', { ...p, operazione_id: this.operazione.id });
            this.scegli = null;
        }
    },
    setup() { return { f, CAPIENZA_DOSATORE }; }
};

/// Grafico del dosatore: kg dentro nel tempo (da 0 alla capienza). Barre: quanto ne era rimasto a ogni carica;
/// linea: livello stimato (pieno dopo ogni carica, poi cala fino a quanto restava alla carica dopo);
/// tratteggio: tendenza da oggi fino a vuoto, con il consumo medio. Linea puntinata: riserva sotto cui caricarlo.
const LivelloDosatore = {
    props: { stima: Object },
    template: `
      <div class="scheda-borsa livello-dosatore">
        <div class="borsa-testa">
          <small>{{ stima.livello !== null ? 'Adesso, stimati' : 'Cariche registrate' }}</small>
          <b>{{ stima.livello !== null ? kg(stima.livello) : stima.cariche.length }}</b>
          <span v-if="stima.alGiorno" class="borsa-variazione" :class="{ giu: stima.livello < stima.capienza * 0.2 }">
            consumo {{ f.numero(Math.round(stima.alGiorno * 30 * 100) / 100) }} kg al mese · vuoto verso il {{ f.dataBreve(f.isoGiorno(stima.vuoto)) }}
          </span>
        </div>
        <svg v-if="stima.cariche.length" :viewBox="'0 0 ' + L + ' ' + H" class="livello-svg" role="img" :aria-label="descrizione">
          <g v-for="v in tacche" :key="v">
            <line :x1="0" :x2="P" :y1="y(v)" :y2="y(v)" class="grafico-griglia"/>
            <text :x="L - 2" :y="y(v) + 4" text-anchor="end" class="grafico-etichetta">{{ f.numero(v) }}</text>
          </g>
          <line :x1="0" :x2="P" :y1="y(riserva)" :y2="y(riserva)" class="livello-riserva"/>
          <rect v-for="(c, i) in stima.cariche" :key="'b' + i" :x="x(c.data) - 5" :y="Math.min(y(c.residuo), y(0) - 3)" width="10" :height="Math.max(3, y(0) - y(c.residuo))"
                rx="3" :class="c.residuo < riserva ? 'livello-barra bassa' : 'livello-barra'"/>
          <path :d="storia" class="livello-linea"/>
          <path v-if="tendenza" :d="tendenza" class="livello-tendenza"/>
          <circle v-if="stima.livello !== null" :cx="x(oggi)" :cy="y(stima.livello)" r="4.5" class="livello-oggi"/>
          <text v-for="(e, i) in etichette" :key="'e' + i" :x="e.x" :y="H - 4" :text-anchor="e.ancora" class="grafico-etichetta">{{ e.testo }}</text>
        </svg>
        <p class="borsa-nota">Barre: kg rimasti a ogni carica (capienza {{ kg(stima.capienza) }} meno quanto hai aggiunto). Linea: livello stimato; tratteggio: tendenza fino a vuoto. La puntinata è la riserva: sotto, compare l'avviso di caricarlo.{{ stima.alGiorno ? '' : ' Dalla seconda carica si stima anche il consumo.' }}</p>
      </div>`,
    data() { return { L: 340, H: 170 }; },
    computed: {
        P() { return this.L - 30; },
        oggi() { return f.oggiISO(); },
        riserva() { return this.stima.capienza * 0.2; },
        tacche() { const c = this.stima.capienza, passo = c <= 2 ? 0.5 : c <= 5 ? 1 : Math.ceil(c / 4); const t = []; for (let v = 0; v <= c + 1e-9; v += passo) t.push(Math.round(v * 100) / 100); return t; },
        /// Estremi dell'asse del tempo (millisecondi): dalla prima carica a oggi o, se più avanti, al giorno in cui si vuota.
        da() { return +f.giorno(this.stima.cariche[0]?.data ?? this.oggi) - 5 * 86400000; },
        a() { return Math.max(+f.giorno(this.oggi), this.stima.vuoto ? +this.stima.vuoto : 0) + 5 * 86400000; },
        storia() {
            const c = this.stima.cariche, punti = [];
            c.forEach((v, i) => {
                if (i) punti.push([v.data, v.residuo]);
                punti.push([v.data, this.stima.capienza]);
            });
            if (this.stima.livello !== null) punti.push([this.oggi, this.stima.livello]);
            return punti.map(([d, v], i) => `${i ? 'L' : 'M'}${this.x(d).toFixed(1)},${this.y(v).toFixed(1)}`).join(' ');
        },
        tendenza() {
            if (this.stima.livello === null || !this.stima.vuoto) return '';
            return `M${this.x(this.oggi).toFixed(1)},${this.y(this.stima.livello).toFixed(1)} L${this.x(this.stima.vuoto).toFixed(1)},${this.y(0).toFixed(1)}`;
        },
        etichette() {
            const t = [[this.da + 5 * 86400000, 'start'], [+f.giorno(this.oggi), 'middle'], [this.a - 5 * 86400000, 'end']];
            return t.map(([ms, ancora], i) => ({ x: this.xMs(ms), ancora, testo: i === 1 ? 'oggi' : f.giornoMese(new Date(ms)) }))
                .filter((e, i, tutte) => i !== 1 || (e.x - tutte[0].x > 64 && tutte[2].x - e.x > 64));
        },
        descrizione() {
            return `Livello del dosatore: ${this.stima.cariche.length} cariche` + (this.stima.livello !== null ? `, adesso circa ${this.kg(this.stima.livello)}` : '');
        }
    },
    methods: {
        kg: v => f.numero(Math.round(v * 100) / 100) + ' kg',
        xMs(ms) { return 14 + (ms - this.da) / Math.max(1, this.a - this.da) * (this.P - 22); },
        x(d) { return this.xMs(d instanceof Date ? +d : +f.giorno(d)); },
        y(v) { return 8 + (1 - v / this.stima.capienza) * (this.H - 30); }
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
          <small>{{ ultima(c) ? 'Letto ' + f.art('il', f.dataBreve(ultima(c).data)) : 'Nessuna lettura' }}</small>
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
            <p>{{ ultima ? 'Letto ' + f.art('il', f.data(ultima.data)) + (ultima.consumo !== null ? ' · +' + m3(ultima.consumo) + ' in ' + ultima.giorni + ' giorni' : '') : 'Segna il primo valore del contatore.' }}</p>
            <p v-if="sc.testo" class="contatore-prossima" :class="'stato-' + sc.stato">{{ sc.testo }}</p>
          </div>
        </div>
        <button v-if="puoModificare()" type="button" class="pulsante-grande" @click="lettura = {}"><Icona nome="foto" :dimensione="20"/>Nuova lettura</button>

        <Gruppo v-if="c.memo" titolo="Memo"><div class="riga testo-descrizione">{{ c.memo }}</div></Gruppo>

        <!-- Consumi nei vari periodi (tra una lettura e la successiva); con le bollette arriveranno anche i costi stimati -->
        <template v-if="periodi.length">
          <h2 class="sezione-operazione">Consumi</h2>
          <div class="caldaia-widget luci-widget">
            <div class="cw" style="--cw: var(--blu)">
              <small><Icona nome="goccia" :dimensione="14"/>Ultimo</small>
              <b>{{ f.numero(Math.round(periodi.at(-1).valore * 10) / 10) }}</b><span>m³ in {{ periodi.at(-1).giorni }} giorni</span>
            </div>
            <div class="cw" style="--cw: var(--accento)">
              <small><Icona nome="orologio" :dimensione="14"/>Al giorno</small>
              <b>{{ f.numero(Math.round(mediaGiorno * 1000)) }}</b><span>litri, media</span>
            </div>
            <div class="cw" style="--cw: var(--verde)">
              <small><Icona nome="calendario" :dimensione="14"/>12 mesi</small>
              <b>{{ f.numero(Math.round(anno * 10) / 10) }}</b><span>m³ letti</span>
            </div>
          </div>
          <div class="scheda-borsa">
            <Barre :voci="periodi.slice(-8)" colore="var(--blu)" :formato="v => f.numero(Math.round(v * 10) / 10)" nome="m³ nel periodo"/>
            <p class="borsa-nota">m³ consumati tra una lettura e la successiva (sotto la data della lettura). Al giorno: media dalla prima lettura.</p>
          </div>
        </template>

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
        sc() { return scadenza(prossimaLettura(this.c)); },
        /// Un periodo per lettura (dalla seconda), dal più vecchio: m³ consumati e giorni.
        periodi() {
            return this.letture.filter(l => l.consumo !== null).reverse()
                .map(l => ({ chiave: l.id, etichetta: f.dataBreve(l.data).replace(/\s\d{4}$/, ''), valore: Math.max(0, l.consumo), giorni: l.giorni }));
        },
        /// m³ al giorno su tutti i periodi.
        mediaGiorno() {
            const g = this.periodi.reduce((t, p) => t + (p.giorni || 0), 0);
            return g ? this.periodi.reduce((t, p) => t + p.valore, 0) / g : 0;
        },
        /// m³ delle letture degli ultimi 12 mesi.
        anno() {
            const da = f.isoGiorno(new Date(Date.now() - 365 * 86400000));
            return this.letture.filter(l => l.consumo !== null && l.data > da).reduce((t, l) => t + Math.max(0, l.consumo), 0);
        }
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
            const testo = `${this.contatore?.nome ?? 'Contatore'}: ${this.b.valore !== null ? m3(this.b.valore) : ''} ${f.art('il', f.data(this.b.data))}`;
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
Componenti.components = { PuliziaFoglio, LivelloDosatore };
Acqua.components = { FotoSalvata, LetturaContatoreFoglio, BollettaAcquaFoglio };
ContatorePagina.components = { FotoSalvata, LetturaContatoreFoglio };
