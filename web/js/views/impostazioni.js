// Impostazioni: aspetto, account, familiari e contenuti iniziali.
import { db, stato, salva, elimina, esci, puoModificare } from '../store.js';
import { nav, pila, apriDaElenco, stessaPagina, cambiaScheda } from '../nav.js';
import { backend } from '../backend.js';
import { inizializzaDati } from '../seed.js';
import { creaBackup, apriBackup, salvaFile, segnaBackup, ultimoBackup, scaricaBackupAutomatico, GIORNI_PROMEMORIA } from '../backup.js';
import * as f from '../format.js';
import { statoNotifiche, attivaNotifiche, disattivaNotifiche, provaNotifica, generaChiavi, chiavePubblica } from '../notifiche.js';

export const Impostazioni = {
    template: `
      <Pagina titolo="Impostazioni" grande :con-indietro="false">
        <template #azioni>
          <button class="pulsante-barra" style="font-weight:600" @click="cambiaScheda('casa')">Fine</button>
        </template>
        <Gruppo nota="Automatico segue l'impostazione chiaro/scuro del dispositivo.">
          <CampoScelta etichetta="Aspetto" :model-value="tema" :opzioni="temi" @update:model-value="cambiaTema"/>
        </Gruppo>

        <Gruppo titolo="Account">
          <Riga icona="persona" :titolo="stato.membro?.nome || stato.utente?.email" :sottotitolo="stato.utente?.email"
                :valore="stato.membro?.ruolo === 'editor' ? 'Può modificare' : 'Sola lettura'"/>
          <Riga v-if="puoModificare()" icona="persone" titolo="Famiglia" :valore="db.membri.length" freccia
                :selezionata="nav.largo && stessaPagina(pila()[0], { nome: 'famiglia' })" @click="apriDaElenco({ nome: 'famiglia' })"/>
          <Riga v-if="stato.modo === 'supabase'" icona="esci" titolo="Esci" @click="esciConferma"/>
        </Gruppo>

        <!-- Notifiche push: avvisi della casa sull'iPhone anche ad app chiusa -->
        <Gruppo v-if="stato.modo === 'supabase'" titolo="Notifiche" :nota="notaNotifiche" nota-sempre>
          <Riga v-if="statoN === 'attive'" icona="campana" colore="var(--verde)" titolo="Notifiche attive su questo dispositivo"/>
          <Riga v-if="statoN === 'spente' && chiavePubblica()" azione icona="campana" :titolo="lavoro || 'Attiva le notifiche'" @click="esegui(attivaNotifiche)"/>
          <Riga v-if="statoN === 'attive'" azione icona="messaggio" :titolo="lavoro || 'Invia una notifica di prova'" @click="esegui(provaNotifica, 'Notifica inviata: arriva tra qualche secondo.')"/>
          <Riga v-if="statoN === 'attive'" distruttiva titolo="Disattiva su questo dispositivo" @click="esegui(disattivaNotifiche)"/>
          <Riga v-if="puoModificare()" azione icona="lucchetto" :titolo="chiavePubblica() ? 'Rigenera le chiavi delle notifiche' : 'Prepara le notifiche (una volta)'" @click="prepara"/>
        </Gruppo>
        <Foglio v-if="chiavi" titolo="Chiavi delle notifiche" solo-chiudi @annulla="chiavi = null">
          <Gruppo nota="Copia questi due valori in Supabase → Edge Functions → Secrets (VAPID_PRIVATA e NOTIFICHE_SEGRETO), insieme a VAPID_PUBBLICA. La chiave privata non viene salvata da nessuna parte: chiudendo questo foglio non si rivede più (in caso, si rigenera)." nota-sempre>
            <div class="riga chiave-notifiche"><small>VAPID_PUBBLICA</small><code>{{ chiavi.pubblica }}</code></div>
            <div class="riga chiave-notifiche"><small>VAPID_PRIVATA</small><code>{{ chiavi.privata }}</code></div>
            <div class="riga chiave-notifiche"><small>NOTIFICHE_SEGRETO</small><code>{{ chiavi.segreto }}</code></div>
          </Gruppo>
        </Foglio>

        <Gruppo v-if="puoModificare() || stato.modo === 'backup'" titolo="Backup">
          <Riga icona="importa" titolo="Backup dei dati" :valore="testoUltimo" freccia
                :selezionata="nav.largo && stessaPagina(pila()[0], { nome: 'backup' })" @click="apriDaElenco({ nome: 'backup' })"/>
        </Gruppo>

        <!-- Stato del sistema: spazio del piano gratuito di Supabase e ultimi dati arrivati, per accorgersi da soli dei problemi -->
        <Gruppo v-if="stato.modo === 'supabase'" titolo="Stato del sistema" :nota="notaSistema" nota-sempre>
          <Segnaposto v-if="sistema === null" :righe="2"/>
          <Riga v-else-if="sistema === false" icona="avviso" colore="var(--arancione)" titolo="Non disponibile" sottotitolo="Esegui su Supabase l’aggiornamento 47"/>
          <template v-else>
            <Riga icona="scatola" :colore="coloreSpazio(sistema.database, 500)" titolo="Database" :sottotitolo="tabellePesanti" :valore="mb(sistema.database) + ' su 500 MB'"/>
            <Riga icona="graffetta" :colore="coloreSpazio(sistema.file, 1024)" titolo="Foto e PDF" :valore="mb(sistema.file) + ' su 1 GB'"/>
            <Riga icona="importa" :colore="vecchio(sistema.ultimo_backup, 20 * 24) ? 'var(--arancione)' : 'var(--verde)'" titolo="Backup automatico"
                  :valore="sistema.ultimo_backup ? f.dataBreve(sistema.ultimo_backup) : 'mai'"/>
            <Riga icona="fiamma" :colore="vecchio(sistema.ultima_caldaia, 2) ? 'var(--arancione)' : 'var(--verde)'" titolo="Caldaia" :valore="quando(sistema.ultima_caldaia)"/>
            <Riga icona="sole" :colore="vecchio(sistema.ultimo_fotovoltaico, 24) ? 'var(--arancione)' : 'var(--verde)'" titolo="Fotovoltaico" :valore="quando(sistema.ultimo_fotovoltaico)"/>
            <Riga v-if="sistema.ultime_luci" icona="lampadina" :colore="vecchio(sistema.ultime_luci, 2) ? 'var(--arancione)' : 'var(--verde)'" titolo="Luci esterne" :valore="quando(sistema.ultime_luci)"/>
          </template>
        </Gruppo>

        <Gruppo v-if="db.sezioni.length" titolo="Impianti" nota="Cartellini con codice QR da stampare e attaccare vicino a ogni impianto.">
          <Riga icona="qr" titolo="Codici QR degli impianti" freccia
                :selezionata="nav.largo && stessaPagina(pila()[0], { nome: 'codiciQR' })" @click="apriDaElenco({ nome: 'codiciQR' })"/>
        </Gruppo>

        <Gruppo v-if="puoModificare() && !db.sezioni.length" titolo="Contenuti iniziali"
                nota="Crea i sistemi e le operazioni e carica le schede tecniche della Caldaia (PDF) e i 16 carichi di pellet. Va fatto una sola volta.">
          <Riga azione icona="importa" :titolo="avanzamento || 'Carica contenuti iniziali'" :disabilitata="!!avanzamento" @click="inizializza"/>
        </Gruppo>

        <Gruppo v-if="stato.modo === 'prova'" titolo="Modalità prova"
                nota="I dati sono salvati solo in questo browser. Quando Supabase sarà configurato, i dati veri saranno condivisi con la famiglia.">
          <Riga distruttiva titolo="Azzera i dati di prova" @click="azzera"/>
        </Gruppo>

        <Gruppo titolo="Informazioni">
          <Riga titolo="Versione" valore="1.0 (web)"/>
          <Riga titolo="Dati" :valore="{ supabase: 'Condivisi (Supabase)', prova: 'Solo su questo dispositivo', backup: 'Backup (sola lettura)' }[stato.modo]"/>
        </Gruppo>
      </Pagina>`,
    data() {
        return {
            tema: localStorage.getItem('casaDolonne.tema') ?? 'automatico', avanzamento: '', statoN: '', lavoro: '', chiavi: null, sistema: null,
            temi: [{ valore: 'automatico', nome: 'Automatico' }, { valore: 'chiaro', nome: 'Chiaro' }, { valore: 'scuro', nome: 'Scuro' }]
        };
    },
    async mounted() {
        if (stato.modo === 'supabase' && backend.statoSistema) this.sistema = await backend.statoSistema().catch(() => false);
        this.statoN = await statoNotifiche().catch(() => 'nonSupportate');
    },
    computed: {
        /// Le tre tabelle più pesanti, per capire cosa occupa spazio.
        tabellePesanti() {
            const t = Object.entries(this.sistema?.tabelle ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
            return t.map(([nome, b]) => nome.replace(/_/g, ' ') + ' ' + this.mb(b)).join(' · ');
        },
        notaSistema() {
            return 'Limiti del piano gratuito di Supabase. Ogni notte le letture automatiche più vecchie si diradano da sole (caldaia oltre 60 giorni, silo oltre 400). '
                + 'In arancione: qualcosa da controllare, vedi LEGGIMI → Manutenzione nel tempo. Oltre l’80% arriva anche una notifica.';
        },
        notaNotifiche() {
            if (!chiavePubblica()) return 'Le notifiche non sono ancora configurate' + (puoModificare() ? ': tocca “Prepara le notifiche” e segui il LEGGIMI.' : ': chiedi a chi gestisce l’app.');
            return {
                attive: 'Arrivano gelo, errori della caldaia, raccoglitore fermo, silo in riserva, scorte basse e scadenze: ognuno una volta sola.',
                spente: 'Ricevi gli avvisi della casa anche ad app chiusa.',
                bloccate: 'Notifiche bloccate: riattivale da Impostazioni dell’iPhone → Notifiche → Casa Dolonne.',
                daInstallare: 'Su iPhone le notifiche funzionano solo dall’app sulla schermata Home: in Safari tocca Condividi → Aggiungi alla schermata Home, poi apri l’app da lì.',
                nonSupportate: 'Questo browser non supporta le notifiche push.'
            }[this.statoN] ?? '';
        },
        testoUltimo() {
            if (stato.modo === 'backup') return 'Consultazione';
            const u = ultimoBackup();
            return u ? f.dataBreve(u.data) : 'Mai';
        }
    },
    methods: {
        mb: b => new Intl.NumberFormat('it-IT', { maximumFractionDigits: b < 10 * 1048576 ? 1 : 0 }).format((Number(b) || 0) / 1048576) + ' MB',
        coloreSpazio: (b, limiteMb) => (Number(b) || 0) / 1048576 > limiteMb * 0.8 ? 'var(--rosso)' : (Number(b) || 0) / 1048576 > limiteMb * 0.6 ? 'var(--arancione)' : 'var(--verde)',
        vecchio: (momento, ore) => !momento || Date.now() - new Date(momento) > ore * 3600000,
        quando(momento) {
            if (!momento) return 'mai';
            const min = Math.round((Date.now() - new Date(momento)) / 60000);
            return min < 60 ? min + ' min fa' : min < 48 * 60 ? Math.round(min / 60) + ' h fa' : f.dataBreve(momento);
        },
        puoModificare, apriDaElenco, stessaPagina, pila, cambiaScheda, chiavePubblica, attivaNotifiche, disattivaNotifiche, provaNotifica,
        async esegui(azione, fatto = '') {
            this.lavoro = 'Un momento…';
            try { await azione(); if (fatto) alert(fatto); }
            catch (e) { alert(e?.message ?? String(e)); }
            finally { this.lavoro = ''; this.statoN = await statoNotifiche().catch(() => 'nonSupportate'); }
        },
        async prepara() {
            if (chiavePubblica() && !confirm('Rigenerare le chiavi? I dispositivi già iscritti dovranno riattivare le notifiche.')) return;
            this.chiavi = await generaChiavi();
        },
        cambiaTema(v) {
            this.tema = v;
            localStorage.setItem('casaDolonne.tema', v);
            if (v === 'automatico') delete document.documentElement.dataset.tema;
            else document.documentElement.dataset.tema = v;
        },
        async inizializza() {
            try { await inizializzaDati(t => { this.avanzamento = t; }); }
            catch (e) { alert(e.message); }
            finally { this.avanzamento = ''; }
        },
        async esciConferma() { if (confirm('Vuoi uscire? Per rientrare servirà un nuovo codice via email.')) await esci(); },
        azzera() {
            if (!confirm('Cancellare tutti i dati di prova?')) return;
            backend.azzera();
            location.reload();
        }
    },
    setup() { return { db, stato, nav }; }
};

// ---------------------------------------------------------------------
// Backup: crea il file ZIP con dati e file, oppure apre un backup salvato in sola lettura.
// ---------------------------------------------------------------------
export const BackupPagina = {
    template: `
      <Pagina titolo="Backup">
        <template v-if="stato.modo === 'backup'">
          <Gruppo nota="Stai consultando un backup: tutto è in sola lettura e non serve internet. Chiudendolo torni ai dati condivisi.">
            <Riga icona="importa" titolo="Backup aperto" :valore="f.dataOra(stato.backup.creato)"/>
            <Riga v-if="stato.backup.autore" icona="persona" titolo="Creato da" :valore="stato.backup.autore"/>
          </Gruppo>
          <Gruppo><Riga azione icona="chiudi" titolo="Chiudi il backup" @click="chiudi"/></Gruppo>
        </template>

        <template v-else>
          <div class="backup-testa">
            <span class="backup-icona"><Icona nome="importa" :dimensione="30"/></span>
            <h2>Copia di sicurezza</h2>
            <p>Un unico file ZIP con tutti i dati dell'app, i PDF delle guide, le foto e gli allegati. Conservalo sul Mac o in iCloud Drive: se Supabase smettesse di funzionare, lo riapri qui e vedi tutto, anche senza internet.</p>
          </div>

          <Gruppo :nota="notaUltimo" nota-sempre>
            <Riga icona="calendario" titolo="Ultimo backup" :valore="ultimo ? f.dataBreve(ultimo.data) : 'Mai'" :sottotitolo="ultimo?.autore ? 'da ' + ultimo.autore : ''"/>
          </Gruppo>

          <Gruppo v-if="!pronto" nota="Può volerci qualche minuto: si scaricano anche tutti i PDF e le foto. Con molti file conviene farlo dal Mac.">
            <Riga azione icona="importa" :titolo="avanzamento || 'Crea il backup'" :disabilitata="!!avanzamento" @click="crea"/>
          </Gruppo>
          <template v-else>
            <Gruppo :nota="notaPronto" nota-sempre>
              <Riga icona="spuntaCerchio" colore="var(--verde)" :titolo="pronto.nome" :sottotitolo="dimensione(pronto.blob.size) + ' · ' + pronto.file + (pronto.file === 1 ? ' file' : ' file allegati')"/>
              <Riga azione icona="importa" titolo="Salva il backup" @click="salvaPronto"/>
            </Gruppo>
            <Gruppo v-if="pronto.mancanti.length" titolo="File non scaricati">
              <Riga v-for="m in pronto.mancanti" :key="m" icona="avviso" colore="var(--arancione)" :titolo="m.split('/').pop()" :sottotitolo="m"/>
            </Gruppo>
          </template>
        </template>

        <!-- Copie salvate dal server ogni 15 giorni (aggiornamento 34) -->
        <Gruppo v-if="stato.modo === 'supabase'" titolo="Backup automatici" :nota="notaAutomatici" nota-sempre>
          <template v-if="automaticoPronto">
            <Riga icona="spuntaCerchio" colore="var(--verde)" :titolo="automaticoPronto.nome" :sottotitolo="dimensione(automaticoPronto.blob.size)"/>
            <Riga azione icona="importa" titolo="Salva questa copia" @click="salvaAutomatico"/>
            <Riga azione icona="chiudi" titolo="Annulla" @click="automaticoPronto = null"/>
          </template>
          <template v-else>
            <Segnaposto v-if="!automatici.length && !automaticiCaricati" :righe="3"/>
            <Riga v-else-if="!automatici.length" titolo="Ancora nessun backup automatico" class="secondario"/>
            <Riga v-for="b in (tuttiAutomatici ? automatici : automatici.slice(0, 5))" :key="b.id" icona="orologio"
                  :titolo="b.id === inPreparazione ? 'Preparazione…' : f.dataOra(b.momento)" :sottotitolo="f.numero(b.righe) + ' righe'" freccia
                  @click="preparaAutomatico(b)"/>
            <RigaEspandi v-if="automatici.length > 5" :totale="automatici.length" v-model:aperto="tuttiAutomatici"/>
          </template>
        </Gruppo>

        <Gruppo titolo="Consulta un backup" nota="Apri un file di backup salvato in precedenza: i dati si vedono in sola lettura, senza modificare quelli condivisi.">
          <label class="riga toccabile azione"><span class="riga-icona"><Icona nome="libro"/></span>
            <span class="riga-testi"><span class="riga-titolo">{{ apertura || 'Apri un backup…' }}</span></span>
            <input type="file" accept=".zip,application/zip" hidden @change="e => apri(e.target.files[0])">
          </label>
        </Gruppo>
      </Pagina>`,
    data() {
        return { avanzamento: '', pronto: null, apertura: '',
                 automatici: [], automaticiCaricati: false, tuttiAutomatici: false, inPreparazione: null, automaticoPronto: null };
    },
    async mounted() {
        if (stato.modo !== 'supabase') return;
        try { this.automatici = await backend.elencoBackupAutomatici(); } catch (e) { console.warn(e); }
        finally { this.automaticiCaricati = true; }
    },
    computed: {
        ultimo() { return ultimoBackup(); },
        notaUltimo() {
            if (!this.ultimo) return 'Non è ancora stato fatto nessun backup.';
            const giorni = f.giorniTrascorsi(this.ultimo.data);
            return giorni > GIORNI_PROMEMORIA ? `Sono passati ${giorni} giorni: è il momento di farne uno nuovo.`
                : `Il promemoria compare nella home dopo ${GIORNI_PROMEMORIA} giorni dall'ultimo backup.`;
        },
        notaAutomatici() {
            return 'Il server salva da solo una copia dei dati ogni 15 giorni (il 1° e il 16 del mese) e tiene le ultime 24, circa un anno. '
                + 'Tocca una copia per scaricarla e riaprirla qui in sola lettura. Non contiene PDF, foto e allegati: per quelli serve il backup completo qui sopra.';
        },
        notaPronto() {
            return /iPad|iPhone|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1
                ? 'Tocca "Salva il backup" e scegli "Salva su File" (es. iCloud Drive).'
                : 'Il file finisce nella cartella Download.';
        }
    },
    methods: {
        dimensione: b => b > 1048576 ? f.numero(Math.round(b / 104857.6) / 10) + ' MB' : f.numero(Math.max(1, Math.round(b / 1024))) + ' KB',
        async crea() {
            try { this.pronto = await creaBackup(t => { this.avanzamento = t; }); }
            catch (e) { alert('Backup non riuscito: ' + e.message); }
            finally { this.avanzamento = ''; }
        },
        async salvaPronto() {
            if (!await salvaFile(this.pronto.blob, this.pronto.nome)) return;
            try { await segnaBackup(); } catch (e) { console.warn(e); }
        },
        /// Prima si prepara lo ZIP, poi si salva con un secondo tocco (Safari condivide solo subito dopo un gesto).
        async preparaAutomatico(b) {
            if (this.inPreparazione) return;
            this.inPreparazione = b.id;
            try { this.automaticoPronto = await scaricaBackupAutomatico(b.id); }
            catch (e) { alert('Copia non scaricata: ' + e.message); }
            finally { this.inPreparazione = null; }
        },
        async salvaAutomatico() {
            if (await salvaFile(this.automaticoPronto.blob, this.automaticoPronto.nome)) this.automaticoPronto = null;
        },
        async apri(file) {
            if (!file) return;
            this.apertura = 'Apertura…';
            try { await apriBackup(file); cambiaScheda('casa'); }
            catch (e) { alert(e.message); }
            finally { this.apertura = ''; }
        },
        chiudi() { location.reload(); }
    },
    setup() { return { stato, f }; }
};

export const Famiglia = {
    template: `
      <Pagina titolo="Famiglia">
        <template #azioni>
          <button class="pulsante-barra" @click="nuovo = { email: '', nome: '', ruolo: 'lettore' }" aria-label="Aggiungi familiare"><Icona nome="piu"/></button>
        </template>
        <Gruppo nota="Chi è in questo elenco può entrare nell'app con la propria email. Gli editor possono anche modificare i dati.">
          <Riga v-for="m in membri" :key="m.email" icona="persona" :titolo="m.nome || m.email" :sottotitolo="m.email"
                :valore="m.ruolo === 'editor' ? 'Può modificare' : 'Sola lettura'" freccia @click="modifica = { ...m }"/>
        </Gruppo>
        <Foglio v-if="nuovo || modifica" :titolo="nuovo ? 'Nuovo familiare' : 'Modifica familiare'"
                :conferma-disabilitata="!/^\\S+@\\S+\\.\\S+$/.test((nuovo || modifica).email.trim())"
                @annulla="nuovo = modifica = null" @conferma="salvaMembro">
          <Gruppo>
            <CampoTesto v-if="nuovo" v-model="nuovo.email" segnaposto="Email" tipo="email"/>
            <Riga v-else titolo="Email" :valore="modifica.email"/>
            <CampoTesto v-model="(nuovo || modifica).nome" segnaposto="Nome"/>
            <CampoScelta v-model="(nuovo || modifica).ruolo" etichetta="Ruolo" :opzioni="ruoli"/>
          </Gruppo>
          <Gruppo v-if="modifica && modifica.email !== stato.utente.email"><Riga distruttiva titolo="Rimuovi dalla famiglia" @click="rimuovi"/></Gruppo>
        </Foglio>
      </Pagina>`,
    data() {
        return { nuovo: null, modifica: null,
                 ruoli: [{ valore: 'lettore', nome: 'Sola lettura' }, { valore: 'editor', nome: 'Può modificare' }] };
    },
    computed: { membri() { return db.membri.slice().sort((a, b) => (a.nome || a.email).localeCompare(b.nome || b.email)); } },
    methods: {
        async salvaMembro() {
            const m = this.nuovo ?? this.modifica;
            if (this.modifica?.email === stato.utente.email && m.ruolo !== 'editor' && !confirm('Togli a te stesso la possibilità di modificare?')) return;
            await salva('membri', { email: m.email.trim().toLowerCase(), nome: m.nome.trim(), ruolo: m.ruolo });
            this.nuovo = this.modifica = null;
        },
        async rimuovi() {
            if (!confirm(`Rimuovere ${this.modifica.email}?`)) return;
            await elimina('membri', this.modifica.email);
            this.modifica = null;
        }
    },
    setup() { return { stato }; }
};
