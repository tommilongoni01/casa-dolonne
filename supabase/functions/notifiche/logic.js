// Logica dell'app (calcoli su scorte, allarmi, stato della casa), indipendente dall'interfaccia.
import { db, stato, puoModificare } from './store.js';
import { COLORE_SEZIONE } from './icone.js';
import { giorno, aggiungiGiorni, aggiungiMesi, giorniTra, giorniTrascorsi, quantita, data as dataLunga, art } from './format.js';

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
    filtri: { nome: 'Componenti', icona: 'filtro' },
    acqua: { nome: 'Acqua', icona: 'goccia' },
    chiusure: { nome: 'Chiusure invernali', icona: 'neve' },
    generica: { nome: 'Operazione', icona: 'lista' }
};

/// Simbolo di un'operazione: quello scelto, altrimenti quello del suo tipo.
export const iconaOperazione = o => o?.icona || TIPI_OPERAZIONE[o?.tipo]?.icona || 'lista';

/// Colore di un impianto (quello della sua icona), usato per i simboli di operazioni e prodotti.
export const coloreImpianto = sezioneId => COLORE_SEZIONE[db.sezioni.find(s => s.id === sezioneId)?.icona] ?? 'var(--accento)';

/// Impianto speciale "Manutenzioni Generali": lavori della casa non legati a un impianto, divisi per categoria.
export const eGenerale = sezione => sezione?.speciale === 'generale';

/// Nome del movimento. Il secondo argomento è la categoria oppure il prodotto stesso
/// (così il prodotto del dosatore polifosfati diventa "Carica", come nella scheda del componente).
export function nomeMovimento(tipo, categoriaOProdotto) {
    const p = categoriaOProdotto && typeof categoriaOProdotto === 'object' ? categoriaOProdotto : null;
    const categoria = p ? p.categoria : categoriaOProdotto;
    const dosatore = p && db.tipologie.some(t => t.tipo === 'dosatore' && t.prodotto_id === p.id);
    return {
        acquisto: 'Acquisto',
        consumo: dosatore ? 'Carica' : categoria === 'ossigeno' ? 'Riempimento' : ['ph', 'flocculante'].includes(categoria) ? 'Utilizzo' : 'Consumo',
        rettifica: 'Rettifica giacenza'
    }[tipo];
}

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

/// Stanze accese al momento di una lettura del deposito. Le letture automatiche salvano lo stato dal pannello
/// della caldaia ({ sala: 'on', studio: 'off', …, piscina: 'on' }); nomi e piani vengono dall'elenco dei valori.
/// Un piano con tutte le stanze accese si chiama per nome. Esempi: "Piano Primo, Sala · Piscina", "Tutto spento".
export function descriviStanze(stanze) {
    const voci = Object.entries(stanze ?? {}).filter(([k]) => k !== 'piscina');
    if (!voci.length && !stanze?.piscina) return '';
    const variabili = (db.caldaia_variabili ?? []).filter(v => /^stanze_/.test(v.gruppo ?? '') && v.chiave.endsWith('_temp'))
        .sort((a, b) => a.ordine - b.ordine);
    const chiave = v => v.chiave.slice('stanza_'.length, -'_temp'.length);
    const nomeDi = k => variabili.find(v => chiave(v) === k)?.nome ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ');
    const posizione = k => { const i = variabili.findIndex(v => chiave(v) === k); return i < 0 ? 999 : i; };
    const accese = voci.filter(([, st]) => st === 'on').map(([k]) => k).sort((a, b) => posizione(a) - posizione(b));
    let testo;
    if (!accese.length) testo = 'Tutto spento';
    else if (accese.length === voci.length && voci.length > 1) testo = 'Tutto acceso';
    else {
        const parti = [];
        let restanti = accese;
        // Piani interi (con più di una stanza) al posto dell'elenco delle loro stanze.
        for (const [id, nome] of [['p1', 'Piano Primo'], ['pi', 'Piano Interrato']]) {
            const delPiano = variabili.filter(v => v.gruppo === 'stanze_' + id).map(chiave);
            if (delPiano.length > 1 && delPiano.every(k => accese.includes(k))) {
                parti.push(nome);
                restanti = restanti.filter(k => !delPiano.includes(k));
            }
        }
        testo = [...parti, ...restanti.map(nomeDi)].join(', ');
    }
    return stanze?.piscina === 'on' ? (accese.length ? testo + ' · Piscina' : 'Solo Piscina') : testo;
}

/// Stanze del riscaldamento divise per piano, per segnarle a mano in una lettura del deposito.
/// Vengono dall'elenco dei valori della caldaia (gruppi "stanze_pt", "stanze_p1", "stanze_pi"); se manca,
/// dalle stanze già salvate nelle letture. Esempio: [{ nome: 'Piano Terra', stanze: [{ chiave: 'sala', nome: 'Sala' }] }].
export function stanzePerPiano() {
    const variabili = (db.caldaia_variabili ?? []).filter(v => /^stanze_/.test(v.gruppo ?? '') && v.chiave.endsWith('_temp'))
        .sort((a, b) => a.ordine - b.ordine);
    const chiave = v => v.chiave.slice('stanza_'.length, -'_temp'.length);
    const piani = [['pt', 'Piano Terra'], ['p1', 'Piano Primo'], ['pi', 'Piano Interrato']]
        .map(([id, nome]) => ({ nome, stanze: variabili.filter(v => v.gruppo === 'stanze_' + id).map(v => ({ chiave: chiave(v), nome: v.nome })) }))
        .filter(p => p.stanze.length);
    if (piani.length) return piani;
    const note = new Set(db.letture_deposito.flatMap(l => Object.keys(l.stanze ?? {})).filter(k => k !== 'piscina'));
    return note.size ? [{ nome: 'Stanze', stanze: [...note].sort().map(k => ({ chiave: k, nome: k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ') })) }] : [];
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

/// Fornitori di un prodotto: [{ nome, link }].
export const fornitoriDi = p => (p?.fornitori ?? []).filter(x => x?.nome?.trim());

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
    return db.prodotti.filter(p => p.operazione_id === operazione.id).sort((a, b) => a.ordine - b.ordine || a.nome.localeCompare(b.nome));
}

/// Operazione a cui è collegato un prodotto.
export const operazioneDiProdotto = p => (p?.operazione_id && db.operazioni.find(o => o.id === p.operazione_id)) || null;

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

/// Nome del fornitore del contratto.
export const fornitoreContratto = c => c.fornitore?.trim() ?? '';

/// Durata in mesi: dai campi durata, altrimenti da inizio e fine.
export function mesiContratto(c) {
    if (Number(c.durata_valore) > 0) return Number(c.durata_valore) * (c.durata_unita === 'mesi' ? 1 : 12);
    if (c.inizio && c.scadenza) return Math.max(1, Math.round(giorniTra(c.inizio, c.scadenza) / 30.44));
    return 12;
}

/// Impianti di un contratto (un contratto può riguardare più impianti).
export const impiantiContratto = c => c.sezioni ?? [];
export const contrattoDiImpianto = (c, sezioneId) => impiantiContratto(c).includes(sezioneId);

/// Costi del contratto: voci con costo annuo (IVA esclusa) e IVA propria, adeguamento annuo % e variazioni
/// ("dal 2024 il canone costa 262 €").
export function pianoContratto(c) {
    const adeguamento = Number(c.adeguamento_percentuale) || 0;
    const voci = (c.voci ?? []).filter(v => v && (v.nome?.trim() || Number(v.importo) > 0))
        .map(v => ({ nome: v.nome?.trim() || 'Voce', importo: Number(v.importo) || 0, iva: Number(v.iva) || 0 }));
    const variazioni = (c.variazioni ?? []).filter(v => v.anno && v.importo != null && v.importo !== '' && voci[v.voce ?? 0])
        .map(v => ({ anno: Number(v.anno), voce: Number(v.voce ?? 0), importo: Number(v.importo), nota: v.nota ?? '' })).sort((x, y) => x.anno - y.anno);
    return { voci, variazioni, adeguamento };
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
    for (const b of db.bollette_acqua ?? []) {
        if (!b.data || Number(b.data.slice(0, 4)) !== anno || !(Number(b.importo) > 0)) continue;
        const o = db.operazioni.find(o => o.id === b.operazione_id);
        const c = (db.contatori ?? []).find(c => c.id === b.contatore_id);
        voci.push({ id: 'a' + b.id, tipo: 'acqua', sezione_id: o?.sezione_id ?? null, titolo: 'Bolletta acqua' + (c ? ' · ' + c.nome.replace(/^contatore\s*/i, '') : ''),
            dettaglio: [b.fornitore, b.m3 ? quantita(b.m3, 'm³') : ''].filter(Boolean).join(' · '),
            data: b.data, importo: Number(b.importo), pagina: o ? { nome: 'operazione', id: o.id } : null });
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

// ---------------------------------------------------------------------
// Acqua (contatori e bollette) e filtri
// ---------------------------------------------------------------------
export const contatoriDi = o => (db.contatori ?? []).filter(c => c.operazione_id === o.id).sort((a, b) => a.ordine - b.ordine);
/// Letture di un contatore dalla più recente, ognuna con il consumo dalla lettura precedente (m³) e i giorni trascorsi.
export function lettureContatore(c) {
    const l = (db.letture_contatori ?? []).filter(x => x.contatore_id === c.id).sort((a, b) => a.data.localeCompare(b.data));
    return l.map((x, i) => ({ ...x, consumo: i ? Number(x.valore) - Number(l[i - 1].valore) : null, giorni: i ? giorniTra(l[i - 1].data, x.data) : null })).reverse();
}
/// Data della prossima lettura (ultima lettura + mesi del promemoria), o null.
export function prossimaLettura(c) {
    const ultima = lettureContatore(c)[0];
    return c.mesi_promemoria > 0 && ultima ? aggiungiMesi(ultima.data, c.mesi_promemoria) : null;
}
export const bolletteAcqua = () => (db.bollette_acqua ?? []).slice().sort((a, b) => (b.data ?? '').localeCompare(a.data ?? ''));

/// Componente dell'operazione Componenti (una tipologia): un filtro da pulire (puliture = interventi) oppure
/// un dosatore (tipo "dosatore") da caricare con un prodotto del magazzino (cariche = consumi di quel prodotto).
/// { dosatore, prodotto, ultima: data dell'ultima pulitura/carica, prossima: Date o null }.
/// Mai fatto con promemoria attivo: da fare da ieri, così compare e si segna la prima volta.
export function statoComponente(t) {
    const dosatore = t.tipo === 'dosatore';
    const prodotto = dosatore ? db.prodotti.find(p => p.id === t.prodotto_id) ?? null : null;
    // Dosatore: l'ultima carica dal magazzino; le date segnate prima come interventi valgono ancora.
    const carica = dosatore && prodotto ? movimentiDi(prodotto).find(m => m.tipo === 'consumo')?.data ?? null : null;
    const intervento = ultimoInterventoDi(t)?.data ?? null;
    const ultima = [carica, intervento].filter(Boolean).sort().at(-1) ?? null;
    // Dosatore con abbastanza cariche: la prossima viene dalla stima del consumo, altrimenti dai mesi del promemoria.
    const stima = dosatore ? stimaDosatore(t) : null;
    const prossima = stima?.caricaEntro ?? (!t.mesi_avviso ? null : ultima ? aggiungiMesi(ultima, t.mesi_avviso) : new Date(Date.now() - 86400000));
    return { dosatore, prodotto, ultima, prossima, stima };
}

/// Capienza del dosatore (kg) se non indicata.
export const CAPIENZA_DOSATORE = 1.5;
/// Sotto questa parte della capienza conviene caricarlo (non deve mai restare vuoto).
const RISERVA_DOSATORE = 0.2;

/// Stima del dosatore dalle cariche (consumi del prodotto collegato): ogni volta si riempie fino alla capienza,
/// quindi prima della carica c'erano (capienza − aggiunto) kg e tra due cariche se n'è consumato quanto si è aggiunto.
/// { capienza, cariche: [{ data, aggiunto, residuo }] dalla più vecchia, alGiorno (kg), livello (kg stimati adesso),
///   vuoto (Date), caricaEntro (Date: quando scende alla riserva) } — alGiorno e date solo con almeno due cariche.
export function stimaDosatore(t) {
    const prodotto = db.prodotti.find(p => p.id === t.prodotto_id);
    if (!prodotto) return null;
    const capienza = Number(t.capienza) > 0 ? Number(t.capienza) : CAPIENZA_DOSATORE;
    const cariche = movimentiDi(prodotto).filter(m => m.tipo === 'consumo' && m.data && Number(m.quantita) > 0).reverse()
        .map(m => { const aggiunto = Math.min(capienza, Number(m.quantita)); return { data: m.data, aggiunto, residuo: Math.max(0, capienza - aggiunto) }; });
    if (!cariche.length) return { capienza, cariche, alGiorno: null, livello: null, vuoto: null, caricaEntro: null };
    let consumato = 0;
    for (const c of cariche.slice(1)) consumato += c.aggiunto;
    const giorni = cariche.length > 1 ? giorniTra(cariche[0].data, cariche.at(-1).data) : 0;
    const alGiorno = giorni > 0 && consumato > 0 ? consumato / giorni : null;
    const ultima = cariche.at(-1).data;
    if (!alGiorno) return { capienza, cariche, alGiorno: null, livello: null, vuoto: null, caricaEntro: null };
    const livello = Math.max(0, capienza - alGiorno * giorniTrascorsi(ultima));
    return { capienza, cariche, alGiorno, livello,
             vuoto: aggiungiGiorni(ultima, Math.floor(capienza / alGiorno)),
             caricaEntro: aggiungiGiorni(ultima, Math.floor(capienza * (1 - RISERVA_DOSATORE) / alGiorno)) };
}

/// Voce di una chiusura (tipologia): ultima volta fatta (intervento) e prossima (dopo mesi_avviso, di solito 12).
/// Mai fatta: da fare da ieri, così si spunta la prima volta.
export function statoChiusuraVoce(t) {
    const ultima = ultimoInterventoDi(t)?.data ?? null;
    // Con una data "entro il" (si usano giorno e mese, ogni anno): la scadenza è la prima dopo l'ultima volta
    // (più due mesi, così farla un po' prima o un po' dopo vale per quell'anno); mai fatta: quella di quest'anno,
    // anche se passata da poco (fino a due mesi), altrimenti quella dell'anno dopo.
    if (t.entro) {
        const [, mm, gg] = String(t.entro).slice(0, 10).split('-').map(Number);
        const da = ultima ? aggiungiMesi(ultima, 2) : aggiungiMesi(new Date(), -2);
        let d = new Date(da.getFullYear(), mm - 1, gg);
        if (d < da) d = new Date(da.getFullYear() + 1, mm - 1, gg);
        return { ultima, prossima: d };
    }
    const mesi = t.mesi_avviso || 12;
    return { ultima, prossima: ultima ? aggiungiMesi(ultima, mesi) : new Date(Date.now() - 86400000) };
}

/// L'avviso periodico non vale per il pellet: il consumo lo segue la caldaia e c'è già l'avviso di scorta minima.
export const conAvvisoPeriodico = o => !prodottiOperazione(o).some(p => p.categoria === 'pellet');

/// Allarmi di un'operazione: riempimento dopo N giorni e scadenze delle tipologie di manutenzione.
export function allarmi(operazione) {
    const elenco = [];
    const ultimo = ultimaEsecuzione(operazione);
    if (operazione.giorni_allarme > 0 && ultimo && conAvvisoPeriodico(operazione)) {
        const data = aggiungiGiorni(ultimo, operazione.giorni_allarme);
        const nome = nomeEsecuzione(operazione);
        elenco.push({
            id: 'periodico', data, preavviso: 2,
            titolo: operazione.tipo === 'ossigeno' ? `Riempimento ${operazione.titolo.toLowerCase()}` : operazione.titolo,
            dettaglio: `Ultimo ${nome} ${giorniTrascorsi(ultimo)} giorni fa`
        });
    }
    // Componenti dell'impianto idraulico: filtri da pulire e dosatore da caricare, ognuno dopo i suoi mesi.
    if (operazione.tipo === 'filtri') {
        for (const t of tipologieDi(operazione)) {
            const c = statoComponente(t);
            if (!c.prossima) continue;
            const giorni = c.ultima ? giorniTrascorsi(c.ultima) : null;
            elenco.push({ id: 'filtro-' + t.id, data: c.prossima, preavviso: 14, titolo: `${c.dosatore ? 'Carica' : 'Pulizia'} ${t.nome}`,
                dettaglio: c.ultima ? `${c.dosatore ? 'Ultima carica' : 'Ultima pulitura'} ${giorni} giorni fa`
                    : c.dosatore ? 'Mai caricato: segna l’ultima carica' : 'Mai pulito: segna l’ultima pulitura', maiFatto: !c.ultima });
        }
    }
    // Chiusure (es. invernali): ogni voce si spunta una volta l'anno (mesi_avviso), con l'avviso un mese prima.
    if (operazione.tipo === 'chiusure') {
        for (const t of tipologieDi(operazione)) {
            const c = statoChiusuraVoce(t);
            if (c.prossima) elenco.push({ id: 'chiusura-' + t.id, data: c.prossima, preavviso: 30, titolo: t.nome,
                dettaglio: c.ultima ? `Fatto l’ultima volta ${art('il', dataLunga(c.ultima))}`
                    : t.entro ? `Entro ${art('il', dataLunga(c.prossima))}` : 'Mai segnato', maiFatto: !c.ultima && !t.entro });
        }
    }
    // Acqua: lettura di ogni contatore dopo i mesi del suo promemoria (dall'ultima lettura).
    if (operazione.tipo === 'acqua') {
        for (const c of contatoriDi(operazione)) {
            const data = prossimaLettura(c);
            if (data) elenco.push({ id: 'contatore-' + c.id, data, preavviso: 14, titolo: `Lettura ${c.nome}`,
                dettaglio: c.memo?.trim() || 'Segna il valore e fai la foto del contatore' });
        }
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
                icona: iconaOperazione(o), titolo: a.titolo, dettaglio: a.dettaglio, maiFatto: a.maiFatto,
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
            pagina: p.categoria === 'pellet' && operazioneDiProdotto(p) ? { nome: 'caldaia', id: operazioneDiProdotto(p).sezione_id }
                : operazioneDiProdotto(p) ? { nome: 'operazione', id: operazioneDiProdotto(p).id } : { nome: 'prodotto', id: p.id },
            sezione_id: operazioneDiProdotto(p)?.sezione_id ?? null
        });
    }
    // Errori e avvisi attivi sul pannello della caldaia ETA (dall'ultima lettura).
    const caldaia = db.sezioni.find(s => s.icona === 'fiamma');
    if (caldaia && (!sezione || sezione.id === caldaia.id)) {
        for (const [i, e] of (db.caldaia_stato?.[0]?.errori ?? []).entries()) {
            elenco.push({
                id: `caldaia-${i}`, gravita: e.priorita === 'Errore' ? 'scaduto' : 'inScadenza', icona: 'avviso',
                titolo: e.messaggio || 'Avviso della caldaia', dettaglio: e.blocco && !/^caldaia$/i.test(e.blocco.trim()) ? `Pannello · ${e.blocco}` : 'Pannello caldaia',   // senza ripetere "Caldaia"
                data: null, sezione_id: caldaia.id, pagina: { nome: 'caldaia', id: caldaia.id },
                descrizione: e.testo || '', quando: e.quando || ''
            });
        }
    }
    // Sauna accesa da più di 3 ore (dati della sauna, quando collegati: sauna_stato / sauna_accesa_dal).
    const saunaSez = db.sezioni.find(s => /sauna/i.test(s.nome));
    const sa = db.caldaia_stato?.[0];
    if (saunaSez && (!sezione || sezione.id === saunaSez.id) && /^(on|accesa|riscald)/i.test(sa?.testi?.sauna_stato ?? '') && sa?.testi?.sauna_accesa_dal) {
        const ore = (Date.now() - new Date(sa.testi.sauna_accesa_dal)) / 3600000;
        if (ore >= 3) elenco.push({ id: 'sauna-accesa-' + sa.testi.sauna_accesa_dal, gravita: 'scaduto', icona: 'fiamma',
            titolo: `Sauna accesa da ${Math.floor(ore)} ore`, dettaglio: 'Controlla che non sia rimasta accesa per sbaglio',
            data: null, sezione_id: saunaSez.id, pagina: { nome: 'sauna', id: saunaSez.id } });
    }
    // Raccoglitore fisso allo chalet (ESP32): se non invia letture da più di 2 ore qualcosa non va
    // (corrente, Wi-Fi, caldaia). Le letture dal Mac si fermano quando si parte: lì nessun avviso, a meno che la
    // scheda sia viva (luci o pompa di calore arrivate nell'ultima ora): allora è la caldaia che non le risponde.
    const st = db.caldaia_stato?.[0];
    const recente = m => !!m && Date.now() - new Date(m) < 3600000;
    const schedaViva = (db.luci ?? []).some(l => recente(l.letto)) || (/esp32/i.test(db.pdc_stato?.[0]?.fonte ?? '') && recente(db.pdc_stato[0].momento));
    if (caldaia && (!sezione || sezione.id === caldaia.id) && st?.momento && (/esp32/i.test(st.fonte ?? '') || schedaViva)) {
        const ore = Math.floor((Date.now() - new Date(st.momento)) / 3600000);
        if (ore >= 2) {
            elenco.push({
                id: 'caldaia-silenzio', gravita: 'inScadenza', icona: 'avviso',
                titolo: `Caldaia: nessuna lettura da ${ore >= 48 ? Math.floor(ore / 24) + ' giorni' : ore + ' ore'}`,
                dettaglio: schedaViva && !/esp32/i.test(st.fonte ?? '')
                    ? 'La scheda ESP32 è accesa (luci e pompa di calore arrivano) ma non legge la caldaia: vedi la sua pagina di stato'
                    : 'Controlla che la scheda ESP32 allo chalet sia accesa e collegata al Wi-Fi',
                data: null, sezione_id: caldaia.id, pagina: { nome: 'caldaia', id: caldaia.id }
            });
        }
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
    { id: 'energia', nome: 'Energia', gruppo: 'energia', colore: '#FFCC00', icona: 'fulmine' },
    { id: 'acqua', nome: 'Acqua', gruppo: 'energia', colore: '#5AC8FA', icona: 'goccia' }
];
/// Fissi: contratti. Variabili: interventi e prodotti. Energia: pellet e bollette della luce.
export const GRUPPI_COSTO = [
    { id: 'fissi', nome: 'Fissi', colore: '#0A84FF', nota: 'contratti' },
    { id: 'variabili', nome: 'Variabili', colore: '#FF9F0A', nota: 'interventi e prodotti' },
    { id: 'energia', nome: 'Energia', colore: '#FFCC00', nota: 'pellet, luce e acqua' }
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
    // Spese già registrate con data futura (es. bolletta di nov–dic): la previsione non può stare sotto a quanto già segnato.
    const registrato = totale(correnti);
    const stima = Math.max(fatto + resto, registrato);
    return { totale: stima, fatto: registrato, resto: stima - registrato };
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

/// kg nel silo adesso secondo la caldaia (se letta nelle ultime 2 ore), altrimenti null.
export function kgSiloDallaCaldaia() {
    const st = db.caldaia_stato?.[0];
    const kg = Number(st?.valori?.deposito_scorta);
    return st?.momento && Date.now() - new Date(st.momento) < 2 * 3600000 && st.valori?.deposito_scorta != null && isFinite(kg) ? kg : null;
}

/// Pellet uscito dal silo tra due momenti (Date; a = null fino a adesso), dalle letture del deposito:
/// si sommano i cali tra una lettura e la successiva; le risalite sono carichi e non contano, quindi il conto
/// prosegue anche dopo un carico (calo prima del carico + calo dopo). Fino a adesso conta anche il valore attuale della caldaia.
/// null se nel periodo non ci sono letture.
export function caloSilo(prodotto, da, a = null) {
    if (!prodotto) return null;
    const l = lettureDeposito(prodotto).slice().reverse()
        .filter(x => new Date(x.momento) >= da && (!a || new Date(x.momento) < a)).map(x => Number(x.kg));
    if (!l.length) return null;
    let kg = 0;
    for (let i = 1; i < l.length; i++) kg += Math.max(0, l[i - 1] - l[i]);
    const ora = a ? null : kgSiloDallaCaldaia();
    if (ora !== null) kg += Math.max(0, l.at(-1) - ora);
    return kg;
}

/// Ultimo carico visto nel silo: l'ultima risalita di oltre 50 kg tra due letture del deposito
/// ({ momento della lettura dopo il carico, kg dopo il carico, kg prima }), oppure null.
export function ultimoCaricoSilo(prodotto) {
    if (!prodotto) return null;
    const l = lettureDeposito(prodotto);   // dalla più recente
    for (let i = 0; i < l.length - 1; i++) {
        if (Number(l[i].kg) - Number(l[i + 1].kg) > 50) return { momento: l[i].momento, kg: Number(l[i].kg), prima: Number(l[i + 1].kg) };
    }
    return null;
}

/// Inizio del giorno (ora locale) di una data "AAAA-MM-GG".
const inizioGiorno = iso => new Date(iso + 'T00:00:00');

/// Pellet bruciato dall'ultimo svuotamento della cenere a oggi (kg): somma dei cali del silo dal giorno dello svuotamento
/// (anche attraverso i carichi, vedi caloSilo). Senza letture da allora: scorta allo svuotamento + carichi − deposito.
export function pelletDallUltimoSvuotamento() {
    const ultimo = svuotamentiOrdinati()[0];
    const prodotto = db.prodotti.find(p => p.categoria === 'pellet');
    if (!ultimo || !prodotto) return null;
    const giorni = giorniTrascorsi(ultimo.data);
    let kg = caloSilo(prodotto, inizioGiorno(ultimo.data));
    if (kg === null && ultimo.scorta_kg != null) {
        const deposito = kgSiloDallaCaldaia() ?? analisiScorta(prodotto).giacenza * 100;
        const caricati = carichiOrdinati().filter(c => c.data > ultimo.data).reduce((t, c) => t + (Number(c.quantita) || 0) * 100, 0);
        kg = Number(ultimo.scorta_kg) + caricati - deposito;
        if (kg < 0) kg = null;
    }
    return { kg, svuotamento: ultimo, giorni, alGiorno: kg !== null && giorni > 0 ? kg / giorni : null };
}

/// Pellet bruciato tra uno svuotamento e il successivo: dai cali del silo se ci sono letture, altrimenti dalle scorte segnate.
export function consumoTraSvuotamenti(precedente, attuale) {
    if (!precedente) return null;
    const prodotto = db.prodotti.find(p => p.categoria === 'pellet');
    return caloSilo(prodotto, inizioGiorno(precedente.data), inizioGiorno(attuale.data)) ?? consumoCenere(precedente, attuale);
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

// ---------------------------------------------------------------------
// Pompa di calore e sauna: dallo storico delle letture (caldaia_letture), in sola lettura
// ---------------------------------------------------------------------
const numeroLettura = (l, k) => { const v = Number(l?.valori?.[k]); return l?.valori?.[k] != null && isFinite(v) ? v : null; };
const giornoLocale = momento => { const d = new Date(momento); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/// COP giorno per giorno: kWh di calore diviso kWh di luce, dall'ultima lettura di ogni giorno dei contatori
/// giornalieri della macchina (pdc_kwh_th_oggi, pdc_kwh_el_oggi). Si saltano i giorni quasi senza consumi.
/// letture: in ordine di momento. → [{ giorno, cop, el, th }]
export function copGiornalieri(letture) {
    const ultime = new Map();
    for (const l of letture ?? []) {
        if (numeroLettura(l, 'pdc_kwh_el_oggi') !== null && numeroLettura(l, 'pdc_kwh_th_oggi') !== null) ultime.set(giornoLocale(l.momento), l);
    }
    return [...ultime].map(([giorno, l]) => ({ giorno, el: numeroLettura(l, 'pdc_kwh_el_oggi'), th: numeroLettura(l, 'pdc_kwh_th_oggi') }))
        .filter(g => g.el >= 0.5)
        .map(g => ({ ...g, cop: g.th / g.el }))
        .sort((a, b) => a.giorno.localeCompare(b.giorno));
}

/// Il COP cala se ieri (ultimo giorno completo) è sotto l'80% della media dei 14 giorni prima (servono almeno 5 giorni).
export const CALO_COP = 0.8;
export function caloCop(giorni, oggi = new Date()) {
    const ieri = giornoLocale(new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - 1));
    const g = giorni.find(x => x.giorno === ieri);
    if (!g) return null;
    const prima = giorni.filter(x => x.giorno < ieri).slice(-14);
    if (prima.length < 5) return null;
    const media = prima.reduce((t, x) => t + x.cop, 0) / prima.length;
    return g.cop < media * CALO_COP ? { giorno: ieri, cop: g.cop, media, calo: 1 - g.cop / media } : null;
}

const saunaAccesa = l => /^(on|accesa|riscald)/i.test(l?.testi?.sauna_stato ?? '');
/// Sessioni della sauna dallo storico: inizio (sauna_accesa_dal, se c'è, altrimenti la prima lettura accesa),
/// fine (la prima lettura spenta; null se è ancora accesa), ore, temperatura massima e kWh stimati dalla potenza letta.
/// letture: in ordine di momento. → dalla più recente
export function sessioniSauna(letture) {
    const sessioni = [];
    let s = null;
    for (const l of letture ?? []) {
        if (saunaAccesa(l)) {
            if (!s) {
                // "Accesa dal" vale solo se è poco prima della prima lettura accesa (altrimenti è di una sessione precedente).
                const dal = l.testi?.sauna_accesa_dal, prima = dal && new Date(l.momento) - new Date(dal);
                s = { inizio: prima >= 0 && prima <= 3600000 ? dal : l.momento, fine: null, ultima: l.momento, temp: null, kw: [] };
            }
            s.ultima = l.momento;
            const t = numeroLettura(l, 'sauna_temp'), kw = numeroLettura(l, 'sauna_kw');
            if (t !== null) s.temp = Math.max(s.temp ?? t, t);
            if (kw !== null) s.kw.push(kw);
        } else if (s && l.testi?.sauna_stato) {
            // Se tra l'ultima lettura accesa e quella spenta passa più di un'ora (letture mancanti), si chiude all'ultima accesa.
            s.fine = new Date(l.momento) - new Date(s.ultima) > 3600000 ? s.ultima : l.momento;
            sessioni.push(s);
            s = null;
        }
    }
    if (s) sessioni.push(s);
    return sessioni.map(x => {
        const ore = Math.max(0, ((x.fine ? new Date(x.fine) : new Date()) - new Date(x.inizio)) / 3600000);
        const kw = x.kw.length ? x.kw.reduce((t, v) => t + v, 0) / x.kw.length : null;
        return { inizio: x.inizio, fine: x.fine, ore, temp: x.temp, kwh: kw !== null ? kw * ore : null };
    }).filter(x => x.ore >= 0.1).reverse();
}

// ---------------------------------------------------------------------
// La settimana a Dolonne: riepilogo della settimana appena finita (da lunedì a domenica), per la home e la notifica del lunedì
// ---------------------------------------------------------------------
/// Lunedì (ore 0, ora locale) della settimana che contiene "giorno".
export function lunediDi(giorno = new Date()) {
    const d = new Date(giorno.getFullYear(), giorno.getMonth(), giorno.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
}

/// { da, a (Date, a escluso), pellet kg, sole kWh, spese €, fatte (n), elencoFatte, daFare (n, prossimi 7 giorni), testo }.
/// Le spese sono quelle con una data nella settimana (acquisti, interventi, bollette); i contratti annuali no.
export function riepilogoSettimana(oggi = new Date()) {
    const a = lunediDi(oggi), da = new Date(a); da.setDate(da.getDate() - 7);
    const isoDa = isoLocale(da), isoA = isoLocale(a);
    const nellaSettimana = d => !!d && d >= isoDa && d < isoA;
    const opPellet = db.operazioni.find(o => o.tipo === 'pellet');
    const pel = opPellet && prodottiOperazione(opPellet).find(p => p.categoria === 'pellet');
    const pellet = pel ? caloSilo(pel, da, a) : null;
    const giorniSole = (db.fotovoltaico_giorni ?? []).filter(g => nellaSettimana(String(g.giorno)));
    const sole = giorniSole.length ? giorniSole.reduce((t, g) => t + (Number(g.kwh) || 0), 0) : null;
    const anni = [...new Set([da.getFullYear(), new Date(a.getTime() - 1).getFullYear()])];
    const spese = anni.flatMap(anno => vociCosto(anno)).filter(v => v.tipo !== 'contratti' && nellaSettimana(v.data))
        .reduce((t, v) => t + (Number(v.importo) || 0), 0);
    // Cose fatte: interventi, movimenti (acquisti, consumi, carichi), misure del pH, svuotamenti della cenere.
    const elencoFatte = [
        ...db.interventi.filter(i => nellaSettimana(i.data)).map(i => i.titolo?.trim() || 'Intervento'),
        ...db.movimenti.filter(m => nellaSettimana(m.data)).map(m => {
            const p = db.prodotti.find(x => x.id === m.prodotto_id);
            return `${{ acquisto: 'Acquisto', consumo: 'Consumo', rettifica: 'Conteggio' }[m.tipo] ?? 'Movimento'} ${p?.nome ?? ''}`.trim();
        }),
        ...(db.misure_ph ?? []).filter(x => nellaSettimana(x.data)).map(() => 'Misura pH'),
        ...(db.svuotamenti_cenere ?? []).filter(x => nellaSettimana(x.data)).map(() => 'Cenere svuotata')
    ];
    const daFare = prossime(7).length;
    const n = v => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(v);
    const parti = [
        pellet != null ? `${n(pellet)} kg di pellet` : '',
        sole != null ? `${n(sole)} kWh di sole` : '',
        spese > 0 ? `${n(spese)} € di spese` : '',
        elencoFatte.length ? `${elencoFatte.length} ${elencoFatte.length === 1 ? 'cosa fatta' : 'cose fatte'}` : '',
        daFare ? `${daFare} in programma questa settimana` : 'niente in programma questa settimana'
    ].filter(Boolean);
    return { da, a, pellet, sole, spese, fatte: elencoFatte.length, elencoFatte, daFare, testo: maiuscolaIniziale(parti.join(' · ')) };
}
const maiuscolaIniziale = t => t.charAt(0).toUpperCase() + t.slice(1);
