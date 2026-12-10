// Logica dell'app (calcoli su scorte, allarmi, stato della casa), indipendente dall'interfaccia.
import { db, stato, puoModificare } from './store.js';
import { COLORE_SEZIONE } from './icone.js';
import { giorno, aggiungiGiorni, aggiungiMesi, giorniTra, giorniTrascorsi, dataBreve, quantita } from './format.js';

// ---------------------------------------------------------------------
// Tipi e categorie
// ---------------------------------------------------------------------
export const TIPI_OPERAZIONE = {
    ph: { nome: 'pH', icona: 'provetta' },
    ossigeno: { nome: 'Ossigeno', icona: 'bolle' },
    cambioAcqua: { nome: 'Cambio acqua', icona: 'ciclo' },
    pellet: { nome: 'Pellet', icona: 'fiamma' },
    cenere: { nome: 'Svuotamento cenere', icona: 'cenere' },
    storico: { nome: 'Manutenzioni', icona: 'chiave' },
    lavori: { nome: 'Lavori', icona: 'pennello' },
    bollette: { nome: 'Bollette luce', icona: 'lampadina' },
    generica: { nome: 'Operazione', icona: 'lista' }
};

/// Simbolo di un'operazione: quello scelto, altrimenti quello del suo tipo.
// Il vecchio simbolo della cenere era il cestino, che fa pensare a "elimina": diventa il secchio della cenere.
export const iconaOperazione = o => (o?.tipo === 'cenere' && o?.icona === 'cestino' ? 'cenere' : o?.icona) || TIPI_OPERAZIONE[o?.tipo]?.icona || 'lista';

/// Colore di un impianto (quello della sua icona), usato per i simboli di operazioni e prodotti.
export const coloreImpianto = sezioneId => COLORE_SEZIONE[db.sezioni.find(s => s.id === sezioneId)?.icona] ?? 'var(--accento)';

/// Impianto speciale "Manutenzioni Generali": lavori della casa non legati a un impianto, divisi per categoria.
export const eGenerale = sezione => sezione?.speciale === 'generale';

export const CATEGORIE = {
    ossigeno: 'Ossigeno', ph: 'Correttore pH', flocculante: 'Flocculante', pellet: 'Pellet', altro: 'Altro'
};

export const nomeMovimento = (tipo, categoria) => ({
    acquisto: 'Acquisto',
    consumo: ['ossigeno', 'ph', 'flocculante'].includes(categoria) ? 'Riempimento' : 'Consumo',
    rettifica: 'Rettifica giacenza'
})[tipo];

// ---------------------------------------------------------------------
// Scadenze
// ---------------------------------------------------------------------
/// 'scaduta' | 'inScadenza' | 'ok'
export function statoScadenza(scadenza, preavvisoGiorni) {
    const mancano = giorniTra(new Date(), scadenza);
    if (mancano < 0) return 'scaduta';
    return mancano <= Math.max(0, preavvisoGiorni) ? 'inScadenza' : 'ok';
}

const ORDINE_STATI = { scaduta: 0, inScadenza: 1, ok: 2 };

// ---------------------------------------------------------------------
// Scorte
// ---------------------------------------------------------------------
// A parità di data (dal più recente): consumo, acquisto, rettifica. In ordine cronologico quindi
// prima la rettifica (lettura della giacenza), poi l'acquisto, poi il consumo.
const ORDINE_MOVIMENTI = { consumo: 0, acquisto: 1, rettifica: 2 };
/// Unità con cui si mostra la scorta: il pellet si acquista in quintali ma il deposito si legge in kg.
export function unitaScorta(p) {
    return p?.categoria === 'pellet' && p.unita === 'q' ? { unita: 'kg', fattore: 100 } : { unita: p?.unita ?? '', fattore: 1 };
}
/// Quantità di scorta (nell'unità del prodotto) scritta nell'unità di lettura: 21,2 q → "2.120 kg".
export const quantitaScorta = (p, valore) => quantita(Number(valore) * unitaScorta(p).fattore, unitaScorta(p).unita);

/// Letture del deposito pellet (kg sul pannello della caldaia), dalla più recente.
export const lettureDeposito = prodotto => db.letture_deposito.filter(l => l.prodotto_id === prodotto.id)
    .sort((a, b) => b.momento.localeCompare(a.momento));

/// Stanze del riscaldamento a pavimento, per piano (dall'alto in basso, come in Casa di Apple).
/// "f" = nome femminile, "plurale" = più stanze (per scrivere "Sala accesa", "Studio acceso", "Camere Ospiti accese").
export const PIANI_CASA = [
    { piano: 1, nome: 'Piano +1', breve: '+1', stanze: [
        { id: 'matrimoniale', nome: 'Camera Matrimoniale', icona: 'letto', f: true },
        { id: 'studio', nome: 'Studio', icona: 'scrivania' },
        { id: 'ragazzi', nome: 'Camera Ragazzi', icona: 'letto', f: true }] },
    { piano: 0, nome: 'Piano terra', breve: 'terra', stanze: [
        { id: 'sala', nome: 'Sala', icona: 'divano', f: true }] },
    { piano: -1, nome: 'Piano −1', breve: '−1', stanze: [
        { id: 'spa', nome: 'Taverna/Spa', icona: 'bolle', f: true },
        { id: 'ospiti', nome: 'Camere Ospiti', icona: 'letto', f: true, plurale: true }] }
];
export const STANZE = PIANI_CASA.flatMap(p => p.stanze.map(s => ({ ...s, piano: p.piano })));
/// Riscaldamento della piscina: impianto a parte (non a pavimento) che consuma pellet; solo acceso o spento.
export const PISCINA = { id: 'piscina', nome: 'Piscina', icona: 'piscina', f: true };
export const STATI_STANZA = [['on', 'Acceso'], ['antigelo', 'Antigelo'], ['off', 'Spento']];
export const nomeStatoStanza = st => Object.fromEntries(STATI_STANZA)[st] ?? 'Spento';

/// Le vecchie letture del deposito avevano lo stato per piano: P0 = Sala, P1 = le tre stanze del +1,
/// Spa = Taverna/Spa, P-1 = Camere Ospiti; Stand-by = Antigelo. La Piscina allora non si segnava.
const STANZE_DEI_PIANI = { P0: ['sala'], P1: ['studio', 'ragazzi', 'matrimoniale'], Spa: ['spa'], 'P-1': ['ospiti'] };
export function stanzeDaPiani(piani) {
    const stanze = { [PISCINA.id]: 'off' };
    for (const [piano, ids] of Object.entries(STANZE_DEI_PIANI)) {
        const v = piani?.[piano];
        for (const id of ids) stanze[id] = v === 'on' ? 'on' : v === 'standby' ? 'antigelo' : 'off';
    }
    return stanze;
}

/// Cronologia dello stato delle stanze, dal più recente: i cambi registrati (tabella "riscaldamento")
/// più le letture del deposito con lo stato delle stanze (o, quelle vecchie, per piano).
export function cronologiaRiscaldamento() {
    const cambi = (db.riscaldamento ?? []).map(r => ({ ...r, stanze: r.stanze ?? {} }));
    // Le letture nuove salvano lo stato delle stanze del momento in cui sono state inserite ("piani.stanze");
    // quelle vecchie avevano lo stato per piano.
    const vecchie = db.letture_deposito.filter(l => Object.keys(l.piani ?? {}).length)
        .map(l => ({ id: 'l' + l.id, momento: l.momento, stanze: l.piani.stanze ?? stanzeDaPiani(l.piani), daLettura: true }));
    return [...cambi, ...vecchie].sort((a, b) => b.momento.localeCompare(a.momento));
}

/// Stato delle stanze in un momento (l'ultimo cambio fino a quel momento); senza cambi = tutto spento.
export function stanzeAl(momento, cronologia = cronologiaRiscaldamento()) {
    const t = new Date(momento).toISOString();
    return cronologia.find(c => new Date(c.momento).toISOString() <= t)?.stanze ?? {};
}
export const statoStanza = (stanze, id) => stanze?.[id] ?? 'off';

const elenco = nomi => nomi.length > 1 ? nomi.slice(0, -1).join(', ') + ' e ' + nomi.at(-1) : nomi[0];

/// Nome della combinazione, per piani: "Piano terra e +1 accesi", "Piano +1 acceso · Piano −1 antigelo",
/// "Sala e Studio accesi · resto antigelo", "Tutto in antigelo", "Solo Piscina", "… + Piscina".
export function nomeCombinazione(stanze) {
    const piscina = statoStanza(stanze, PISCINA.id) === 'on';
    const con = STANZE.filter(s => statoStanza(stanze, s.id) === 'on');
    const gelo = STANZE.filter(s => statoStanza(stanze, s.id) === 'antigelo');
    let nome;
    if (!con.length && !gelo.length) return piscina ? 'Solo Piscina' : 'Tutto spento';
    if (gelo.length === STANZE.length) nome = 'Tutto in antigelo';
    else if (con.length === STANZE.length) nome = 'Tutto acceso';
    else {
        // Un piano tutto nello stesso stato si chiama per nome ("Piano terra e +1"), altrimenti le sue stanze.
        const ordine = [0, 1, -1].map(n => PIANI_CASA.find(p => p.piano === n));
        const descrivi = (scelte, st) => {
            let piani = ordine.filter(p => p.stanze.every(s => statoStanza(stanze, s.id) === st));
            // Il piano terra da solo (ha solo la Sala) si chiama con il nome della stanza.
            if (piani.length === 1 && piani[0].stanze.length === 1) piani = [];
            const posizione = s => ordine.findIndex(p => p.piano === s.piano);
            const sciolte = scelte.filter(s => !piani.some(p => p.piano === s.piano)).sort((x, y) => posizione(x) - posizione(y));
            const parti = [];
            if (piani.length) parti.push('Piano ' + elenco(piani.map(p => p.breve)));
            if (sciolte.length) parti.push(elenco(sciolte.map(s => s.nome)));
            const unita = piani.length + sciolte.length;
            return { testo: elenco(parti), plurale: unita > 1 || sciolte.some(s => s.plurale),
                     femminile: !piani.length && sciolte.every(s => s.f) };
        };
        const parti = [];
        if (con.length) {
            const d = descrivi(con, 'on');
            parti.push(d.testo + ' ' + (d.plurale ? (d.femminile ? 'accese' : 'accesi') : (d.femminile ? 'accesa' : 'acceso')));
        }
        if (gelo.length) parti.push(con.length && con.length + gelo.length === STANZE.length ? 'resto antigelo' : descrivi(gelo, 'antigelo').testo + ' antigelo');
        nome = parti.join(' · ');
    }
    return piscina ? nome + ' + Piscina' : nome;
}

/// Colore della combinazione nel grafico del deposito: piano terra e +1 (azzurro), anche Taverna/Spa (blu scuro),
/// anche Camere Ospiti (viola), solo antigelo (grigio-azzurro), solo Piscina (verde acqua), tutto spento (arancione).
export const COLORI_RISCALDAMENTO = {
    spento: '#FF9500', piscina: '#30B0C7', antigelo: '#8FA3B8', piani: '#5AC8FA', spa: '#1D4ED8', 'p-1': '#AF52DE'
};
export function configurazioneStanze(stanze) {
    const acceso = id => statoStanza(stanze, id) === 'on';
    const id = acceso('ospiti') ? 'p-1' : acceso('spa') ? 'spa'
        : STANZE.some(s => acceso(s.id)) ? 'piani'
        : STANZE.some(s => statoStanza(stanze, s.id) === 'antigelo') ? 'antigelo'
        : acceso(PISCINA.id) ? 'piscina' : 'spento';
    return { id, nome: nomeCombinazione(stanze), colore: COLORI_RISCALDAMENTO[id] };
}
/// Configurazione in vigore al momento di una lettura del deposito.
export const configurazioneRiscaldamento = (lettura, cronologia) => configurazioneStanze(stanzeAl(lettura.momento, cronologia));

/// Riepilogo breve delle stanze: "3 stanze accese · 2 in antigelo" (vuoto se sono tutte spente).
export function riepilogoStanze(stanze) {
    const conta = st => STANZE.filter(s => statoStanza(stanze, s.id) === st).length;
    const on = conta('on'), gelo = conta('antigelo');
    return [on ? `${on} ${on === 1 ? 'stanza accesa' : 'stanze accese'}` : '', gelo ? `${gelo} in antigelo` : ''].filter(Boolean).join(' · ');
}

const isoLocale = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function movimentiDi(prodotto) {
    return db.movimenti.filter(m => m.prodotto_id === prodotto.id)
        .sort((a, b) => (b.data || '').localeCompare(a.data || '') || ORDINE_MOVIMENTI[a.tipo] - ORDINE_MOVIMENTI[b.tipo]);
}

/// Giacenza letta prima di un acquisto (es. pellet nel silo prima del carico), se indicata.
export const giacenzaPrima = m => {
    const v = m.dettagli?.precarico;
    return v === null || v === undefined || v === '' ? null : Number(v);
};

// Confezioni (es. taniche da 5 l e da 1 l): il prodotto ne elenca i formati,
// ogni movimento indica quante confezioni di ciascun formato.
/// Formati del prodotto, dal più grande.
export const formatiDi = prodotto => (prodotto?.confezioni ?? []).map(Number).filter(v => v > 0).sort((a, b) => b - a);

export const nomeConfezione = (prodotto, numero) => prodotto?.unita === 'l'
    ? (numero === 1 ? 'tanica' : 'taniche')
    : (numero === 1 ? 'confezione' : 'confezioni');

/// "2 taniche da 5 l · 1 tanica da 1 l"
export function descriviConfezioni(prodotto, confezioni) {
    return (confezioni ?? []).filter(c => c.numero > 0)
        .map(c => `${c.numero} ${nomeConfezione(prodotto, c.numero)} da ${quantita(c.litri, prodotto.unita)}`).join(' · ');
}

/// Giacenza, consumi e costi calcolati dai movimenti (nessuna stima: giacenza reale).
export function analisiScorta(prodotto) {
    const ordinati = movimentiDi(prodotto).slice().reverse();
    let giacenza = 0, acquistato = 0, consumato = 0, costo = 0;
    let primaData = ordinati[0]?.data ?? null, ultimaDataConsumo = null;
    const andamento = [];
    // Confezioni presenti per formato: { 5: 3, 1: 2 }.
    const confezioni = {};
    for (const m of ordinati) {
        const q = Number(m.quantita) || 0;
        const righe = (m.confezioni ?? []).filter(c => Number(c.litri) > 0);
        if (m.tipo === 'acquisto') {
            // La giacenza letta prima dell'acquisto vale come una rettifica: il calo è stato consumato.
            const prima = giacenzaPrima(m);
            if (prima !== null) {
                if (giacenza - prima > 0) { consumato += giacenza - prima; ultimaDataConsumo = m.data; }
                giacenza = prima;
                andamento.push({ data: m.data, valore: giacenza, lettura: true });
            }
            giacenza += q; acquistato += q; costo += Number(m.costo) || 0;
        }
        else if (m.tipo === 'consumo') { giacenza -= q; consumato += q; ultimaDataConsumo = m.data; }
        else if (m.tipo === 'rettifica') {
            const differenza = giacenza - q;
            if (differenza > 0) { consumato += differenza; ultimaDataConsumo = m.data; }
            giacenza = q;
            // Una rettifica con le confezioni fissa il conteggio di tutti i formati.
            if (righe.length) for (const k of Object.keys(confezioni)) confezioni[k] = 0;
        }
        for (const c of righe) {
            const n = Number(c.numero) || 0;
            const segno = m.tipo === 'consumo' ? -1 : 1;
            confezioni[c.litri] = (m.tipo === 'rettifica' ? 0 : (confezioni[c.litri] ?? 0)) + segno * n;
        }
        andamento.push({ data: m.data, valore: giacenza, lettura: m.tipo === 'rettifica' });
    }
    // Se i consumi non si registrano (es. pellet) la giacenza è affidabile solo dalla prima lettura in poi.
    const primaLettura = andamento.findIndex(p => p.lettura);
    const senzaConsumi = !ordinati.some(m => m.tipo === 'consumo');
    if (senzaConsumi && primaLettura > 0) andamento.splice(0, primaLettura);
    // Pellet: la giacenza vera è l'ultima lettura del deposito (kg sul pannello) più i carichi dei giorni successivi.
    const lettura = prodotto.categoria === 'pellet' ? lettureDeposito(prodotto)[0] : null;
    if (lettura) {
        const giornoLettura = isoLocale(new Date(lettura.momento));
        const dopo = ordinati.filter(m => m.tipo === 'acquisto' && m.data > giornoLettura).reduce((t, m) => t + (Number(m.quantita) || 0), 0);
        giacenza = Number(lettura.kg) / 100 + dopo;
    }
    let consumoGiornaliero = null;
    const fisso = Number(prodotto.consumo_mensile) || 0;
    if (fisso > 0) consumoGiornaliero = fisso / 30.4;
    else if (primaData && ultimaDataConsumo && consumato > 0) {
        const giorni = giorniTra(primaData, ultimaDataConsumo);
        if (giorni >= 1) consumoGiornaliero = consumato / giorni;
    }
    const attuale = Math.max(0, giacenza);
    const autonomia = consumoGiornaliero > 0 ? Math.floor(attuale / consumoGiornaliero) : null;
    return {
        giacenza: attuale,
        ultimoMovimento: ordinati.at(-1)?.data ?? null,
        acquistato, consumato, costo,
        costoMedio: acquistato > 0 ? costo / acquistato : null,
        consumoMensile: consumoGiornaliero ? consumoGiornaliero * 30.4 : null,
        consumoImpostato: fisso > 0,
        autonomia,
        confezioni: formatiDi(prodotto).map(litri => ({ litri, numero: Math.max(0, confezioni[litri] ?? 0) })),
        esaurimento: autonomia !== null ? aggiungiGiorni(new Date(), autonomia) : null,
        andamento
    };
}

/// Unità di misura dei prodotti (valore salvato → nome nel menu).
export const UNITA_MISURA = [
    ['kg', 'Chilogrammi (kg)'], ['g', 'Grammi (g)'], ['q', 'Quintali (q)'], ['t', 'Tonnellate (t)'],
    ['l', 'Litri (l)'], ['ml', 'Millilitri (ml)'], ['m³', 'Metri cubi (m³)'], ['pz', 'Pezzi (pz)'], ['sacchi', 'Sacchi']
];

/// "Chilogrammi (kg)" → per il menu delle unità.
export const nomeUnita = u => UNITA_MISURA.find(([v]) => v === u)?.[1] ?? u;

/// Fornitori di un prodotto: [{ nome, link }] (anche dai vecchi campi fornitore/fornitore_link).
export function fornitoriDi(p) {
    const elenco = (p?.fornitori ?? []).filter(x => x?.nome?.trim());
    if (!elenco.length && p?.fornitore?.trim()) return [{ nome: p.fornitore.trim(), link: p.fornitore_link ?? '' }];
    return elenco;
}

/// Calcolo di un acquisto come nel foglio "costo prodotto": importo, sconto %, trasporto, IVA %.
export function calcoliAcquisto({ quantita, prezzo, sconto, trasporto, iva }) {
    const importo = (Number(quantita) || 0) * (Number(prezzo) || 0);
    const scontato = importo * (1 - (Number(sconto) || 0) / 100);
    const imponibile = scontato + (Number(trasporto) || 0);
    const imposta = imponibile * (Number(iva) || 0) / 100;
    return { importo, scontato, imponibile, imposta, totale: imponibile + imposta };
}

/// Prezzo del prodotto per unità di magazzino, con IVA e sconto ma senza trasporto (per il grafico dei prezzi).
export function prezzoProdotto(m) {
    const d = m.dettagli ?? {}, q = Number(m.quantita) || 0;
    if (!q) return null;
    if (d.prezzo_unitario == null) return (Number(m.costo) || 0) / q;
    const formato = Number(d.formato) || 1;
    return d.prezzo_unitario / formato * (1 - (Number(d.sconto) || 0) / 100) * (1 + (Number(d.iva_percentuale) || 0) / 100);
}

export const STATI_PRODOTTO = ['Liquido', 'Polvere', 'Granulare', 'Pastiglie', 'Solido', 'Gas'];

/// Prodotti del magazzino collegati a un'operazione (es. Ossigeno → UNIOXY POOL; pH → pH-, pH+).
export function prodottiOperazione(operazione) {
    if (!operazione) return [];
    const collegati = db.prodotti.filter(p => p.operazione_id === operazione.id);
    // Dati precedenti al magazzino: l'operazione puntava a un solo prodotto.
    const vecchio = !collegati.length && db.prodotti.find(p => p.id === operazione.prodotto_id);
    return (vecchio ? [vecchio] : collegati).sort((a, b) => a.ordine - b.ordine || a.nome.localeCompare(b.nome));
}

/// Operazione a cui è collegato un prodotto.
export const operazioneDiProdotto = p => !p?.id ? null
    : db.operazioni.find(o => p.operazione_id && o.id === p.operazione_id)
      ?? db.operazioni.find(o => o.prodotto_id === p.id) ?? null;

/// Categoria del prodotto ricavata dall'operazione (serve per i nomi dei movimenti e le previsioni).
export const categoriaPerOperazione = o => ({ ossigeno: 'ossigeno', ph: 'ph', pellet: 'pellet' })[o?.tipo] ?? 'altro';

export const sottoScorta = p => (Number(p.scorta_minima) || 0) > 0 && analisiScorta(p).giacenza <= Number(p.scorta_minima);
export const mostraPrevisioni = p => p.categoria !== 'ph';

// ---------------------------------------------------------------------
// Operazioni e allarmi
// ---------------------------------------------------------------------
export const sezioneDi = id => db.sezioni.find(s => s.id === id);
export const prodottoDi = id => db.prodotti.find(p => p.id === id);

export function operazioniDi(sezione) {
    return db.operazioni.filter(o => o.sezione_id === sezione.id).sort((a, b) => a.ordine - b.ordine);
}

export function tipologieDi(operazione) {
    return db.tipologie.filter(t => t.operazione_id === operazione.id).sort((a, b) => a.ordine - b.ordine);
}

export function interventiDi(operazione) {
    return db.interventi.filter(i => i.operazione_id === operazione.id)
        .sort((a, b) => (b.data || '').localeCompare(a.data || ''));
}

export function ultimoInterventoDi(tipologia) {
    return db.interventi.filter(i => i.tipologia_id === tipologia.id)
        .sort((a, b) => (b.data || '').localeCompare(a.data || ''))[0] ?? null;
}

export function prossimaScadenza(tipologia) {
    const ultimo = ultimoInterventoDi(tipologia);
    if (!tipologia.mesi_avviso || !ultimo) return null;
    return aggiungiMesi(ultimo.data, tipologia.mesi_avviso);
}

export function ultimoRiempimento(operazione) {
    const ids = prodottiOperazione(operazione).map(p => p.id);
    if (!ids.length) return null;
    return db.movimenti.filter(m => ids.includes(m.prodotto_id) && m.tipo === 'consumo')
        .map(m => m.data).sort().at(-1) ?? null;
}

// ---------------------------------------------------------------------
// Contratti
// ---------------------------------------------------------------------
/// Avviso di scadenza attivo (preavviso_giorni = -1 vuol dire "nessun avviso").
export const conAvviso = c => Number(c.preavviso_giorni ?? 30) >= 0;

/// Nome del fornitore del contratto (campo libero, oppure il contatto collegato nei contratti vecchi).
export function fornitoreContratto(c) {
    if (c.fornitore?.trim()) return c.fornitore.trim();
    const k = db.contatti.find(x => x.id === c.fornitore_id);
    return k ? nomeContatto(k) : '';
}

/// Durata in mesi: dai campi durata, altrimenti da inizio e fine.
export function mesiContratto(c) {
    if (Number(c.durata_valore) > 0) return Number(c.durata_valore) * (c.durata_unita === 'mesi' ? 1 : 12);
    if (c.inizio && c.scadenza) return Math.max(1, Math.round(giorniTra(c.inizio, c.scadenza) / 30.44));
    return 12;
}

/// Impianti di un contratto (un contratto può riguardare più impianti; i vecchi ne avevano uno solo).
export const impiantiContratto = c => (c.sezioni?.length ? c.sezioni : (c.sezione_id ? [c.sezione_id] : []));
export const contrattoDiImpianto = (c, sezioneId) => impiantiContratto(c).includes(sezioneId);

/// Costi del contratto: voci con costo annuo (IVA esclusa) e IVA propria, adeguamento annuo % e variazioni
/// ("dal 2024 il canone costa 262 €"). I contratti salvati prima avevano un costo totale o i costi anno per anno:
/// vengono letti come una sola voce.
export function pianoContratto(c) {
    const adeguamento = Number(c.adeguamento_percentuale) || 0;
    const voci = (c.voci ?? []).filter(v => v && (v.nome?.trim() || Number(v.importo) > 0))
        .map(v => ({ nome: v.nome?.trim() || 'Voce', importo: Number(v.importo) || 0, iva: Number(v.iva) || 0 }));
    if (voci.length) {
        const variazioni = (c.variazioni ?? []).filter(v => v.anno && v.importo != null && v.importo !== '' && voci[v.voce ?? 0])
            .map(v => ({ anno: Number(v.anno), voce: Number(v.voce ?? 0), importo: Number(v.importo), nota: v.nota ?? '' })).sort((x, y) => x.anno - y.anno);
        return { voci, variazioni, adeguamento };
    }
    const iva = Number(c.iva_percentuale) || 0;
    const vecchi = (c.costi_anni ?? []).filter(r => r.anno && r.importo != null && r.importo !== '')
        .map(r => ({ anno: Number(r.anno), importo: Number(r.importo), nota: r.nota ?? '' })).sort((x, y) => x.anno - y.anno);
    if (vecchi.length) return { voci: [{ nome: 'Canone', importo: vecchi[0].importo, iva }],
                                variazioni: vecchi.slice(1).map(r => ({ ...r, voce: 0 })), adeguamento };
    if (c.costo != null && Number(c.costo) > 0) return { voci: [{ nome: 'Canone', importo: Number(c.costo) / Math.max(1, mesiContratto(c) / 12), iva }], variazioni: [], adeguamento };
    if (Number(c.costo_annuo) > 0) return { voci: [{ nome: 'Canone', importo: Number(c.costo_annuo), iva: 0 }], variazioni: [], adeguamento };
    return { voci: [], variazioni: [], adeguamento };
}

/// Anni del contratto (uno per ogni anno di durata, a partire da quello d'inizio); con il tacito rinnovo
/// continua fino all'anno in corso.
export function anniContratto(c) {
    if (!c.inizio) return [];
    const primo = giorno(c.inizio).getFullYear();
    let n = Math.max(1, Math.round(mesiContratto(c) / 12));
    if (c.rinnovo_automatico) n = Math.max(n, new Date().getFullYear() - primo + 1);
    return Array.from({ length: n }, (_, i) => primo + i);
}

/// Costo annuo di una voce in un anno (IVA esclusa): l'ultima variazione fino a quell'anno, altrimenti il costo
/// iniziale, aumentati dell'adeguamento per ogni anno trascorso.
function costoVoceAnno(c, piano, indice, anno) {
    const variazione = piano.variazioni.filter(v => v.voce === indice && v.anno <= anno).at(-1);
    const base = variazione ? variazione.importo : piano.voci[indice].importo;
    const da = variazione ? variazione.anno : (c.inizio ? giorno(c.inizio).getFullYear() : anno);
    return base * (1 + piano.adeguamento / 100) ** Math.max(0, anno - da);
}

/// Dettaglio di un anno: costo di ogni voce IVA esclusa e inclusa (i contratti più brevi di un anno pagano la loro parte).
export function costiVociAnno(c, anno) {
    const piano = pianoContratto(c), quota = !c.rinnovo_automatico && mesiContratto(c) < 12 ? mesiContratto(c) / 12 : 1;
    return piano.voci.map((v, i) => {
        const netto = costoVoceAnno(c, piano, i, anno) * quota;
        return { nome: v.nome, netto, lordo: netto * (1 + v.iva / 100), iva: v.iva, variata: piano.variazioni.some(x => x.voce === i && x.anno === anno) };
    });
}

/// Costo di un anno del contratto, IVA inclusa (0 se il contratto non è attivo quell'anno).
export function costoContrattoNellAnno(c, anno) {
    if (!anniContratto(c).includes(anno)) return 0;
    return costiVociAnno(c, anno).reduce((t, v) => t + v.lordo, 0);
}

/// Costo complessivo del contratto con IVA: somma di tutti i suoi anni.
export const costoContratto = c => anniContratto(c).reduce((t, a) => t + costoContrattoNellAnno(c, a), 0);

/// Costo dell'anno in corso (o dell'ultimo anno del contratto), IVA inclusa.
export function costoAnnuoContratto(c) {
    const anni = anniContratto(c), oggi = new Date().getFullYear();
    if (!anni.length) return pianoContratto(c).voci.reduce((t, v) => t + v.importo * (1 + v.iva / 100), 0);
    return costoContrattoNellAnno(c, anni.includes(oggi) ? oggi : anni.at(-1));
}

/// Interventi registrati con questo contratto in un anno (per confrontarli con quelli previsti).
export const interventiContrattoNellAnno = (c, anno) => db.interventi.filter(i => i.contratto_id === c.id && i.data && Number(i.data.slice(0, 4)) === anno);

/// Fine del primo periodo del contratto: quella indicata, altrimenti inizio + durata.
export function fineContratto(c) {
    if (c.scadenza) return giorno(c.scadenza);
    return c.inizio ? aggiungiMesi(c.inizio, mesiContratto(c)) : null;
}

/// Prossima scadenza: con il tacito rinnovo il contratto si rinnova di periodo in periodo, quindi conta la prossima data futura.
export function scadenzaContratto(c) {
    let fine = fineContratto(c);
    if (!fine || !c.rinnovo_automatico) return fine;
    const mesi = mesiContratto(c), oggi = giorno(new Date());
    for (let n = 0; fine < oggi && n < 500; n++) fine = aggiungiMesi(fine, mesi);
    return fine;
}

// ---------------------------------------------------------------------
// Costi
// ---------------------------------------------------------------------
/// Voci di costo di un anno: contratti (quota dell'anno), interventi e acquisti di prodotti, con il loro impianto.
export function vociCosto(anno) {
    const voci = [];
    for (const c of db.contratti) {
        const importo = costoContrattoNellAnno(c, anno);
        if (!(importo > 0)) continue;
        // Contratto di più impianti: il costo si divide in parti uguali tra gli impianti.
        const impianti = impiantiContratto(c).length ? impiantiContratto(c) : [null];
        for (const sid of impianti) voci.push({ id: 'c' + c.id + (sid ?? ''), origine: 'c' + c.id, tipo: 'contratti', sezione_id: sid, titolo: c.titolo,
            dettaglio: [fornitoreContratto(c), impianti.length > 1 ? `diviso tra ${impianti.length} impianti` : ''].filter(Boolean).join(' · '),
            data: c.inizio ? `${anno}${c.inizio.slice(4, 10)}` : null, importo: importo / impianti.length, pagina: { nome: 'contratto', id: c.id } });
    }
    for (const i of db.interventi) {
        if (!i.data || Number(i.data.slice(0, 4)) !== anno || !(Number(i.costo) > 0)) continue;
        const o = db.operazioni.find(o => o.id === i.operazione_id);
        const t = db.tipologie.find(t => t.id === i.tipologia_id);
        voci.push({ id: 'i' + i.id, tipo: 'interventi', sezione_id: o?.sezione_id ?? null,
            titolo: i.titolo?.trim() || (o?.tipo === 'lavori' ? o.titolo : i.contratto_id ? 'Intervento da contratto' : (t?.nome && t.nome !== 'Principale' ? t.nome : 'Intervento di manutenzione')),
            dettaglio: [i.esecutore, i.note].filter(Boolean).join(' · '), data: i.data, importo: Number(i.costo),
            pagina: o ? { nome: 'operazione', id: o.id } : null });
    }
    for (const m of db.movimenti) {
        if (m.tipo !== 'acquisto' || !m.data || Number(m.data.slice(0, 4)) !== anno || !(Number(m.costo) > 0)) continue;
        const p = db.prodotti.find(p => p.id === m.prodotto_id);
        const o = p ? operazioneDiProdotto(p) : null;
        // Il pellet è energia (riscaldamento), non un prodotto di manutenzione.
        voci.push({ id: 'm' + m.id, tipo: p?.categoria === 'pellet' ? 'energia' : 'prodotti', sezione_id: o?.sezione_id ?? null, titolo: p?.nome ?? 'Prodotto',
            dettaglio: [quantita(m.quantita, p?.unita ?? ''), m.fornitore].filter(Boolean).join(' · '), data: m.data,
            importo: Number(m.costo), pagina: o ? { nome: 'operazione', id: o.id } : null });
    }
    for (const b of db.bollette) {
        const data = dataBolletta(b);
        if (Number(data.slice(0, 4)) !== anno || !(Number(b.importo) > 0)) continue;
        const o = db.operazioni.find(o => o.id === b.operazione_id);
        voci.push({ id: 'b' + b.id, tipo: 'energia', sezione_id: o?.sezione_id ?? null,
            titolo: eAltroCosto(b) ? (b.note?.trim() || 'Altro costo energia') : `Bolletta luce ${nomeBimestre(b.anno, b.bimestre)}`,
            dettaglio: [b.fornitore, !eAltroCosto(b) && b.kwh ? quantita(b.kwh, 'kWh') : ''].filter(Boolean).join(' · '),
            data, importo: Number(b.importo), pagina: o ? { nome: 'operazione', id: o.id } : null });
    }
    return voci.sort((a, b) => (b.data ?? '').localeCompare(a.data ?? ''));
}

/// Anni con almeno un costo, dal più recente (sempre compreso l'anno in corso).
export function anniCosti() {
    const anni = new Set([new Date().getFullYear()]);
    for (const m of db.movimenti) if (m.tipo === 'acquisto' && m.data && Number(m.costo) > 0) anni.add(Number(m.data.slice(0, 4)));
    for (const i of db.interventi) if (i.data && Number(i.costo) > 0) anni.add(Number(i.data.slice(0, 4)));
    for (const b of db.bollette) if (Number(b.importo) > 0) anni.add(Number(dataBolletta(b).slice(0, 4)));
    for (const c of db.contratti) {
        if (!c.inizio) continue;
        for (const a of anniContratto(c)) anni.add(a);
    }
    return [...anni].sort((a, b) => b - a);
}

export const totale = voci => voci.reduce((t, v) => t + v.importo, 0);

/// Data dell'ultima volta che l'operazione è stata fatta (per l'avviso periodico).
export function ultimaEsecuzione(operazione) {
    if (operazione.tipo === 'cenere') return svuotamentiOrdinati()[0]?.data ?? null;
    if (operazione.tipo === 'cambioAcqua') {
        return db.processi_acqua.map(p => (p.fine ?? p.inizio)?.slice(0, 10)).filter(Boolean).sort().at(-1) ?? null;
    }
    return ultimoRiempimento(operazione);
}

/// "svuotamento", "cambio acqua", "riempimento", "consumo"…
export function nomeEsecuzione(operazione) {
    if (operazione.tipo === 'cenere') return 'svuotamento';
    if (operazione.tipo === 'cambioAcqua') return 'cambio acqua';
    return nomeMovimento('consumo', prodottiOperazione(operazione)[0]?.categoria).toLowerCase();
}

/// Allarmi di un'operazione: riempimento dopo N giorni e scadenze delle tipologie di manutenzione.
export function allarmi(operazione) {
    const elenco = [];
    const ultimo = ultimaEsecuzione(operazione);
    if (operazione.giorni_allarme > 0 && ultimo) {
        const data = aggiungiGiorni(ultimo, operazione.giorni_allarme);
        const nome = nomeEsecuzione(operazione);
        elenco.push({
            id: 'periodico', data, preavviso: 2,
            titolo: operazione.tipo === 'ossigeno' ? `Riempimento ${operazione.titolo.toLowerCase()}` : operazione.titolo,
            dettaglio: `Ultimo ${nome} ${giorniTrascorsi(ultimo)} giorni fa`
        });
    }
    // Le manutenzioni non hanno scadenze proprie: gli avvisi arrivano dai contratti.
    for (const a of elenco) a.stato = statoScadenza(a.data, a.preavviso);
    return elenco.sort((a, b) => a.data - b.data);
}

export function statoOperazione(operazione) {
    const stati = allarmi(operazione).map(a => a.stato);
    if (prodottiOperazione(operazione).some(sottoScorta)) stati.push('scaduta');
    return stati.sort((a, b) => ORDINE_STATI[a] - ORDINE_STATI[b])[0] ?? null;
}

// ---------------------------------------------------------------------
// Stato della casa
// ---------------------------------------------------------------------
/// gravita: 'scaduto' | 'inScadenza' | 'inCorso' | 'info'
export function avvisi({ sezione = null } = {}) {
    const elenco = [];
    const operazioni = sezione ? operazioniDi(sezione) : db.operazioni;
    const contratti = db.contratti.filter(c => !sezione || contrattoDiImpianto(c, sezione.id));

    const conCambioAcqua = !sezione || operazioni.some(o => o.tipo === 'cambioAcqua');
    if (conCambioAcqua) {
        for (const p of db.processi_acqua.filter(p => !p.fine)) {
            elenco.push({
                id: `processo-${p.id}`, gravita: 'inCorso', icona: p.tipo === 'svuotamento' ? 'giu' : 'su',
                titolo: `${p.tipo === 'svuotamento' ? 'Svuotamento' : 'Riempimento'} piscina in corso`,
                dettaglio: 'Tocca per registrare il livello', data: new Date(p.inizio),
                pagina: { nome: 'processo', id: p.id }
            });
        }
    }
    for (const o of operazioni) {
        for (const a of allarmi(o)) {
            if (a.stato === 'ok') continue;
            elenco.push({
                id: `op-${o.id}-${a.id}`, gravita: a.stato === 'scaduta' ? 'scaduto' : 'inScadenza',
                icona: iconaOperazione(o), titolo: a.titolo, dettaglio: a.dettaglio,
                data: a.data, sezione_id: o.sezione_id, pagina: { nome: 'operazione', id: o.id }
            });
        }
    }
    for (const c of contratti) {
        const scad = scadenzaContratto(c);
        if (!scad || !conAvviso(c)) continue;
        const s = statoScadenza(scad, c.preavviso_giorni);
        if (s === 'ok') continue;
        elenco.push({
            id: `contratto-${c.id}`, gravita: s === 'scaduta' ? 'scaduto' : 'inScadenza', icona: 'documento',
            titolo: c.titolo, dettaglio: c.rinnovo_automatico ? 'Rinnovo del contratto' : 'Scadenza contratto', data: scad, sezione_id: impiantiContratto(c)[0] ?? null,
            pagina: { nome: 'contratto', id: c.id }
        });
    }
    const prodotti = sezione ? db.prodotti.filter(p => operazioni.includes(operazioneDiProdotto(p))) : db.prodotti;
    for (const p of prodotti.filter(sottoScorta)) {
        elenco.push({
            id: `scorta-${p.id}`, gravita: 'inScadenza', icona: 'scatola',
            titolo: `Scorta bassa: ${p.nome}`, dettaglio: `Restano ${quantitaScorta(p, analisiScorta(p).giacenza)}`,
            data: null,
            // Le scorte si gestiscono nell'operazione: l'avviso apre quella (o il prodotto, se non è collegato).
            pagina: operazioneDiProdotto(p) ? { nome: 'operazione', id: operazioneDiProdotto(p).id } : { nome: 'prodotto', id: p.id },
            sezione_id: operazioneDiProdotto(p)?.sezione_id ?? null
        });
    }
    // Promemoria del backup (solo nella home e per chi può modificare): dopo 30 giorni dall'ultimo.
    if (!sezione && stato.modo === 'supabase' && puoModificare()) {
        const ultimo = db.impostazioni.find(r => r.chiave === 'backup')?.valore?.data;
        const giorni = ultimo ? giorniTrascorsi(ultimo) : null;
        if (giorni === null || giorni > 30) {
            elenco.push({
                id: 'backup', gravita: 'inScadenza', icona: 'importa', sistema: 'Casa Dolonne',
                titolo: 'Fai un backup dei dati', dettaglio: giorni === null ? 'Non è ancora stato fatto nessun backup' : `L'ultimo è di ${giorni} giorni fa`,
                data: null, pagina: { nome: 'backup' }
            });
        }
    }
    const peso = { scaduto: 0, inScadenza: 1, inCorso: 2, info: 3 };
    return elenco.sort((a, b) => (peso[a.gravita] - peso[b.gravita]) || ((a.data ?? Infinity) - (b.data ?? Infinity)));
}

/// Scadenze dei prossimi 30 giorni non ancora in allarme.
export function prossime(giorniAvanti = 30) {
    const limite = aggiungiGiorni(new Date(), giorniAvanti);
    const elenco = [];
    for (const o of db.operazioni) {
        for (const a of allarmi(o)) {
            if (a.stato !== 'ok' || a.data > limite) continue;
            elenco.push({
                id: `op-${o.id}-${a.id}`, gravita: 'info', icona: iconaOperazione(o),
                titolo: a.titolo, dettaglio: a.dettaglio, data: a.data, pagina: { nome: 'operazione', id: o.id }
            });
        }
    }
    for (const c of db.contratti) {
        const d = scadenzaContratto(c);
        if (!d || !conAvviso(c)) continue;
        if (statoScadenza(d, c.preavviso_giorni) !== 'ok' || d > limite) continue;
        elenco.push({ id: `contratto-${c.id}`, gravita: 'info', icona: 'documento', titolo: c.titolo,
                      dettaglio: 'Scadenza contratto', data: d, pagina: { nome: 'contratto', id: c.id } });
    }
    return elenco.sort((a, b) => a.data - b.data);
}

// ---------------------------------------------------------------------
// Analisi dei costi: fissi, variabili ed energia, previsione, contratti
// ---------------------------------------------------------------------
/// Tipi di spesa, nell'ordine dei grafici, con il gruppo a cui appartengono.
export const TIPI_COSTO = [
    { id: 'contratti', nome: 'Contratti', gruppo: 'fissi', colore: '#0A84FF', icona: 'documento' },
    { id: 'interventi', nome: 'Interventi', gruppo: 'variabili', colore: '#FF9F0A', icona: 'chiave' },
    { id: 'prodotti', nome: 'Prodotti', gruppo: 'variabili', colore: '#30D158', icona: 'carrello' },
    { id: 'energia', nome: 'Energia', gruppo: 'energia', colore: '#FFCC00', icona: 'fulmine' }
];
/// Fissi: contratti. Variabili: interventi e prodotti. Energia: pellet e bollette della luce.
export const GRUPPI_COSTO = [
    { id: 'fissi', nome: 'Fissi', colore: '#0A84FF', nota: 'contratti' },
    { id: 'variabili', nome: 'Variabili', colore: '#FF9F0A', nota: 'interventi e prodotti' },
    { id: 'energia', nome: 'Energia', colore: '#FFCC00', nota: 'pellet e luce' }
];
export const gruppoCosto = v => TIPI_COSTO.find(t => t.id === v.tipo)?.gruppo ?? 'variabili';

/// Data limite "stesso periodo" dell'anno: per l'anno in corso è oggi, per gli anni passati il 31 dicembre.
const isoOggi = () => isoLocale(new Date());
const stessoGiornoNellAnno = anno => `${anno}${isoOggi().slice(4)}`;

/// Confronto con lo stesso periodo dell'anno prima (per l'anno in corso fino a oggi, per gli altri l'anno intero).
export function confrontoCosti(anno, filtro = () => true) {
    const inCorso = anno === new Date().getFullYear();
    const limite = inCorso ? stessoGiornoNellAnno(anno - 1) : `${anno - 1}-12-31`;
    const ora = totale(vociCosto(anno).filter(filtro).filter(v => !inCorso || !v.data || v.data <= isoOggi() || v.tipo === 'contratti'));
    const prima = totale(vociCosto(anno - 1).filter(filtro).filter(v => !v.data || v.data <= limite || (inCorso && v.tipo === 'contratti')));
    if (!(prima > 0)) return null;
    const percento = (ora - prima) / prima * 100;
    return { prima, percento, inCorso };
}

/// Previsione della spesa a fine anno in corso: contratti (già per intero), spese fatte finora e,
/// per i mesi che mancano, la media di quanto si è speso negli stessi mesi dei due anni prima.
export function previsioneAnno(filtro = () => true) {
    const anno = new Date().getFullYear(), oggi = isoOggi(), meseOggi = oggi.slice(5);
    const correnti = vociCosto(anno).filter(filtro);
    const fatto = totale(correnti.filter(v => v.tipo === 'contratti' || !v.data || v.data <= oggi));
    const anniPrima = [anno - 1, anno - 2].filter(a => vociCosto(a).some(filtro));
    if (!anniPrima.length) return null;
    const resto = anniPrima.map(a => totale(vociCosto(a).filter(filtro).filter(v => v.tipo !== 'contratti' && v.data && v.data.slice(5) > meseOggi)))
        .reduce((t, x) => t + x, 0) / anniPrima.length;
    return { totale: fatto + resto, fatto, resto };
}

/// Contratti che crescono: costo del primo anno, dell'anno in corso e aumento medio annuo.
export function andamentoContratti(sogliaPercento = 5, sezioneId = null) {
    const oggi = new Date().getFullYear();
    return db.contratti.filter(c => !sezioneId || contrattoDiImpianto(c, sezioneId)).map(c => {
        const anni = anniContratto(c).filter(a => a <= oggi && costoContrattoNellAnno(c, a) > 0);
        if (anni.length < 2) return null;
        const primo = costoContrattoNellAnno(c, anni[0]), ultimo = costoContrattoNellAnno(c, anni.at(-1));
        const annuo = ((ultimo / primo) ** (1 / (anni.at(-1) - anni[0])) - 1) * 100;
        return { contratto: c, daAnno: anni[0], aAnno: anni.at(-1), primo, ultimo, totale: (ultimo - primo) / primo * 100, annuo, oltre: annuo > sogliaPercento };
    }).filter(Boolean).sort((a, b) => b.annuo - a.annuo);
}

/// Spese extra: interventi a pagamento negli impianti che hanno un contratto attivo quell'anno.
export function extraOltreContratti(anno, sezioneId = null) {
    const righe = [];
    for (const s of db.sezioni.filter(s => !sezioneId || s.id === sezioneId)) {
        const contratti = db.contratti.filter(c => contrattoDiImpianto(c, s.id) && costoContrattoNellAnno(c, anno) > 0);
        if (!contratti.length) continue;
        const quota = contratti.reduce((t, c) => t + costoContrattoNellAnno(c, anno) / Math.max(1, impiantiContratto(c).length), 0);
        const extra = vociCosto(anno).filter(v => v.tipo === 'interventi' && v.sezione_id === s.id);
        const totaleExtra = totale(extra);
        if (totaleExtra > 0) righe.push({ sezione: s, contratti: quota, extra: totaleExtra, numero: extra.length, percento: totaleExtra / quota * 100 });
    }
    return righe.sort((a, b) => b.percento - a.percento);
}

/// Contratti che si rinnovano o scadono nei prossimi giorni, con il loro costo annuo.
export function rinnoviInArrivo(giorni = 90, sezioneId = null) {
    const limite = aggiungiGiorni(new Date(), giorni), oggi = giorno(new Date());
    return db.contratti.filter(c => !sezioneId || contrattoDiImpianto(c, sezioneId))
        .map(c => ({ contratto: c, data: scadenzaContratto(c), costo: costoAnnuoContratto(c) }))
        .filter(r => r.data && r.data >= oggi && r.data <= limite).sort((a, b) => a.data - b.data);
}

// ---------------------------------------------------------------------
// Bollette luce: una per bimestre, più gli altri costi (es. allacciamento)
// ---------------------------------------------------------------------
const MESI_BREVI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
export const nomeMese = m => MESI_BREVI[m];
export const nomeMeseLungo = m => ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'][m];
export const mesiBimestre = b => `${MESI_BREVI[(b - 1) * 2]} – ${MESI_BREVI[(b - 1) * 2 + 1]}`;
/// "gen – feb 2026"
export const nomeBimestre = (anno, b) => `${mesiBimestre(b)} ${anno}`;
/// "mar 2026"
export const nomeMeseAnno = chiave => `${MESI_BREVI[Number(chiave.slice(5, 7)) - 1]} ${chiave.slice(0, 4)}`;
/// Periodo standard di un bimestre: dal primo giorno del primo mese all'ultimo del secondo.
export function periodoBimestre(anno, b) {
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { dal: iso(new Date(anno, (b - 1) * 2, 1)), al: iso(new Date(anno, (b - 1) * 2 + 2, 0)) };
}
export const eAltroCosto = b => b.tipo === 'altro';
const bimestrali = () => db.bollette.filter(b => !eAltroCosto(b));
/// Bollette e altri costi dal più recente.
export const bolletteOrdinate = () => db.bollette.slice().sort((a, b) => dataBolletta(b).localeCompare(dataBolletta(a)));
/// Data di riferimento: fine del periodo (bollette) o data del costo (altro).
export const dataBolletta = b => b.al ?? b.dal ?? (b.bimestre ? periodoBimestre(b.anno, b.bimestre).al : `${b.anno}-01-01`);
export const bollettaDi = (anno, b) => bimestrali().find(x => x.anno === anno && x.bimestre === b) ?? null;
const numeroONull = v => v === null || v === undefined || v === '' ? null : Number(v);
const chiaveMese = (a, m) => `${a}-${String(m + 1).padStart(2, '0')}`;

/// Serie mese per mese, dal primo all'ultimo mese con una bolletta: [{ chiave 'AAAA-MM', data, kwh, euro }].
/// kWh: quelli dei singoli mesi scritti nella bolletta, altrimenti il totale diviso in base ai giorni.
/// Euro: l'importo del bimestre diviso in proporzione ai kWh di ogni mese (come nel foglio Excel).
/// Gli altri costi (allacciamenti…) non entrano nella serie.
export function serieEnergia() {
    const mesi = {};
    const aggiungi = (k, kwh, euro) => {
        const m = (mesi[k] ??= { kwh: null, euro: null });
        if (kwh !== null) m.kwh = (m.kwh ?? 0) + kwh;
        if (euro !== null) m.euro = (m.euro ?? 0) + euro;
    };
    for (const b of bimestrali()) {
        const primo = (b.bimestre - 1) * 2;
        const m1 = numeroONull(b.kwh_mese1), m2 = numeroONull(b.kwh_mese2), tot = numeroONull(b.kwh), euro = numeroONull(b.importo);
        let parti;
        if (m1 !== null || m2 !== null) {
            parti = [[chiaveMese(b.anno, primo), m1 ?? (tot !== null && m2 !== null ? tot - m2 : null)], [chiaveMese(b.anno, primo + 1), m2 ?? (tot !== null && m1 !== null ? tot - m1 : null)]];
        } else {
            // Divisione per giorni del periodo (dal – al), mese per mese.
            const per = periodoBimestre(b.anno, b.bimestre);
            const dal = giorno(b.dal ?? per.dal), al = giorno(b.al ?? per.al), giorniTot = giorniTra(dal, al) + 1;
            const giorni = {};
            for (let d = new Date(dal); d <= al; d.setDate(d.getDate() + 1)) { const k = chiaveMese(d.getFullYear(), d.getMonth()); giorni[k] = (giorni[k] ?? 0) + 1; }
            parti = Object.entries(giorni).map(([k, g]) => [k, tot !== null && giorniTot > 0 ? tot * g / giorniTot : null, g / giorniTot]);
        }
        const kwhNoti = parti.reduce((t, p) => t + (p[1] ?? 0), 0);
        for (const [k, kwh, quota] of parti) {
            const peso = kwhNoti > 0 ? (kwh ?? 0) / kwhNoti : (quota ?? 1 / parti.length);
            aggiungi(k, kwh, euro !== null ? euro * peso : null);
        }
    }
    const chiavi = Object.keys(mesi).sort();
    if (!chiavi.length) return [];
    const serie = [];
    const [a0, m0] = chiavi[0].split('-').map(Number), [a1, m1] = chiavi.at(-1).split('-').map(Number);
    for (let d = new Date(a0, m0 - 1, 1); d <= new Date(a1, m1 - 1, 1); d.setMonth(d.getMonth() + 1)) {
        const k = chiaveMese(d.getFullYear(), d.getMonth());
        serie.push({ chiave: k, data: new Date(d), kwh: mesi[k]?.kwh ?? null, euro: mesi[k]?.euro ?? null });
    }
    return serie;
}

/// Somme di un tratto della serie mensile (i mesi senza dato non contano).
/// Quanto costa davvero un kWh in più (o in meno) in bolletta: la "quota per consumi" della bolletta
/// (Scontrino dell'energia → prezzo medio, senza imposte) + accisa, con l'IVA. Le quote fisse e di potenza
/// si pagano comunque, quindi non contano. Valori di legge per uso domestico (2026): accisa 0,0227 €/kWh, IVA 10%.
export const ACCISA_KWH = 0.0227, IVA_ENERGIA = 0.10;
/// Quota per consumi del contratto attuale (Plenitude "PerNoi luce", 2024–2026), proposta nelle bollette nuove.
export const PREZZO_KWH_PREDEFINITO = 0.179295;
export const prezzoEffettivoKwh = prezzo => (Number(prezzo) + ACCISA_KWH) * (1 + IVA_ENERGIA);

/// Prezzo effettivo del kWh in un giorno ("AAAA-MM-GG"): la bolletta che copre quel giorno, altrimenti la più
/// vicina prima (o, per i giorni prima della prima bolletta, la prima). null se nessuna bolletta ha il prezzo.
export function prezzoKwhAl(giornoIso) {
    const conPrezzo = db.bollette.filter(b => b.tipo !== 'altro' && Number(b.prezzo_kwh) > 0 && b.dal)
        .sort((a, b) => a.dal.localeCompare(b.dal));
    if (!conPrezzo.length) return null;
    const scelta = conPrezzo.find(b => b.dal <= giornoIso && (b.al ?? b.dal) >= giornoIso)
        ?? [...conPrezzo].reverse().find(b => b.dal <= giornoIso) ?? conPrezzo[0];
    return prezzoEffettivoKwh(scelta.prezzo_kwh);
}

export function sommaEnergia(mesi) {
    const kwh = mesi.reduce((t, m) => t + (m.kwh ?? 0), 0), euro = mesi.reduce((t, m) => t + (m.euro ?? 0), 0);
    // Prezzo medio solo sui mesi che hanno sia kWh sia importo.
    const completi = mesi.filter(m => m.kwh > 0 && m.euro !== null);
    const kwhC = completi.reduce((t, m) => t + m.kwh, 0), euroC = completi.reduce((t, m) => t + m.euro, 0);
    return { kwh, euro, prezzo: kwhC > 0 ? euroC / kwhC : null, mesi: mesi.length };
}

/// Altri costi dell'energia (allacciamenti, lavori sul contatore…).
export const altriCostiEnergia = () => db.bollette.filter(eAltroCosto).sort((a, b) => dataBolletta(b).localeCompare(dataBolletta(a)));

/// Tutte le scadenze con una data (passate in ritardo, imminenti e future), per il calendario della casa.
export function calendarioScadenze() {
    const elenco = [];
    const gravita = stato => stato === 'scaduta' ? 'scaduto' : stato === 'inScadenza' ? 'inScadenza' : 'info';
    for (const o of db.operazioni) {
        for (const a of allarmi(o)) {
            if (!a.data) continue;
            elenco.push({
                id: `op-${o.id}-${a.id}`, gravita: gravita(a.stato), icona: iconaOperazione(o),
                titolo: a.titolo, dettaglio: a.dettaglio, data: giorno(a.data), sezione_id: o.sezione_id,
                pagina: { nome: 'operazione', id: o.id }
            });
        }
    }
    for (const c of db.contratti) {
        const d = scadenzaContratto(c);
        if (!d || !conAvviso(c)) continue;
        elenco.push({ id: `contratto-${c.id}`, gravita: gravita(statoScadenza(d, c.preavviso_giorni)), icona: 'documento',
                      titolo: c.titolo, dettaglio: 'Scadenza contratto', data: d, sezione_id: impiantiContratto(c)[0] ?? null,
                      pagina: { nome: 'contratto', id: c.id } });
    }
    return elenco.sort((a, b) => a.data - b.data);
}

// ---------------------------------------------------------------------
// Cambio acqua
// ---------------------------------------------------------------------
export function puntiProcesso(p) {
    const punti = [{ ora: new Date(p.inizio), livello: Number(p.livello_iniziale) || 0 }];
    for (const l of [...(p.letture ?? [])].sort((a, b) => a.ora.localeCompare(b.ora))) {
        punti.push({ ora: new Date(l.ora), livello: Number(l.livello) });
    }
    if (p.fine && p.livello_finale !== null && p.livello_finale !== undefined) {
        punti.push({ ora: new Date(p.fine), livello: Number(p.livello_finale) });
    }
    return punti;
}

export function analisiProcesso(p) {
    const punti = puntiProcesso(p);
    const ultimo = punti.at(-1);
    const fine = p.fine ? new Date(p.fine) : ultimo.ora;
    const durata = fine - new Date(p.inizio);
    const ore = durata / 3_600_000;
    const velocita = ore > 0.01 ? (ultimo.livello - punti[0].livello) / ore : null;
    let arrivo = null;
    const obiettivo = p.livello_obiettivo;
    if (!p.fine && obiettivo !== null && obiettivo !== undefined && velocita) {
        const mancanti = (Number(obiettivo) - ultimo.livello) / velocita;
        if (mancanti >= 0) arrivo = new Date(ultimo.ora.getTime() + mancanti * 3_600_000);
    }
    return {
        punti, livello: ultimo.livello,
        variazione: Math.abs(ultimo.livello - punti[0].livello),
        durata, velocita, arrivo
    };
}

// ---------------------------------------------------------------------
// Pellet e cenere
// ---------------------------------------------------------------------
/// Prezzo unitario (IVA esclusa), IVA e totale di un acquisto; per il pellet anche il deposito prima e dopo il carico.
export function calcoliCarico(m) {
    const q = Number(m.quantita) || 0;
    const aliquota = Number(m.dettagli?.iva_percentuale) || 0;
    const prezzo = m.dettagli?.prezzo_unitario ?? (q ? (Number(m.costo) || 0) / q / (1 + aliquota / 100) : 0);
    const c = calcoliAcquisto({ quantita: q / (Number(m.dettagli?.formato) || 1), prezzo, sconto: m.dettagli?.sconto, trasporto: m.dettagli?.trasporto, iva: aliquota });
    const imponibile = c.imponibile, iva = c.imposta;
    const prima = giacenzaPrima(m);
    return { prezzo: Number(prezzo) || 0, aliquota, imponibile, iva, totale: imponibile + iva, precarico: prima, postcarico: prima === null ? null : prima + q };
}

/// Carichi di pellet: gli acquisti dei prodotti della categoria pellet, dal più recente.
export const carichiOrdinati = () => {
    const ids = db.prodotti.filter(p => p.categoria === 'pellet').map(p => p.id);
    return db.movimenti.filter(m => m.tipo === 'acquisto' && ids.includes(m.prodotto_id)).sort((a, b) => b.data.localeCompare(a.data));
};
export const svuotamentiOrdinati = () => db.svuotamenti_cenere.slice().sort((a, b) => b.data.localeCompare(a.data));

/// Pellet bruciato tra due svuotamenti (kg), considerando i carichi nel frattempo (1 q = 100 kg).
export function consumoCenere(precedente, attuale) {
    if (!precedente || precedente.scorta_kg == null || attuale.scorta_kg == null) return null;
    const caricati = carichiOrdinati()
        .filter(c => c.data > precedente.data && c.data <= attuale.data)
        .reduce((s, c) => s + (Number(c.quantita) || 0) * 100, 0);
    const valore = Number(precedente.scorta_kg) + caricati - Number(attuale.scorta_kg);
    return valore >= 0 ? valore : null;
}

/// Pellet bruciato dall'ultimo svuotamento della cenere a oggi (kg):
/// scorta registrata allo svuotamento + carichi successivi − pellet ora nel deposito (ultima lettura + carichi dopo).
/// datoVecchio: l'ultima lettura del deposito è precedente allo svuotamento, quindi serve una lettura nuova.
export function pelletDallUltimoSvuotamento() {
    const ultimo = svuotamentiOrdinati().find(s => s.scorta_kg != null);
    const prodotto = db.prodotti.find(p => p.categoria === 'pellet');
    if (!ultimo || !prodotto) return null;
    const lettura = lettureDeposito(prodotto)[0] ?? null;
    const deposito = analisiScorta(prodotto).giacenza * 100;
    const caricati = carichiOrdinati().filter(c => c.data > ultimo.data).reduce((t, c) => t + (Number(c.quantita) || 0) * 100, 0);
    const giorni = giorniTrascorsi(ultimo.data);
    const datoVecchio = !lettura || isoLocale(new Date(lettura.momento)) < ultimo.data;
    const kg = Number(ultimo.scorta_kg) + caricati - deposito;
    return {
        kg: datoVecchio || kg < 0 ? null : kg, svuotamento: ultimo, deposito, caricati, lettura, giorni, datoVecchio,
        alGiorno: !datoVecchio && kg >= 0 && giorni > 0 ? kg / giorni : null
    };
}

// ---------------------------------------------------------------------
// Contatti
// ---------------------------------------------------------------------
export function nomeContatto(c) {
    const persona = [c.nome, c.cognome].filter(Boolean).join(' ');
    return persona || c.azienda || 'Senza nome';
}

export function sottotitoloContatto(c) {
    const persona = [c.nome, c.cognome].filter(Boolean).join(' ');
    return (persona ? [c.azienda, c.ruolo] : [c.ruolo]).filter(Boolean).join(' · ');
}

export function iniziali(c) {
    return nomeContatto(c).split(/\s+/).slice(0, 2).map(p => p[0] ?? '').join('').toUpperCase();
}
