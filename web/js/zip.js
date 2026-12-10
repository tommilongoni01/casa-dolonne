// Archivi ZIP senza librerie: scrittura "senza compressione" (PDF e foto sono già compressi)
// e lettura anche di ZIP compressi (es. un backup ricompresso dal Finder).

const TABELLA_CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(byte, crc = 0) {
    crc = ~crc >>> 0;
    for (let i = 0; i < byte.length; i++) crc = TABELLA_CRC[(crc ^ byte[i]) & 0xFF] ^ (crc >>> 8);
    return ~crc >>> 0;
}

/// Data e ora nel formato MS-DOS usato dagli ZIP.
function dataDos(d) {
    return {
        ora: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
        giorno: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    };
}

/// Crea uno ZIP. voci: [{ nome: 'cartella/file.pdf', dati: Blob | string }].
/// Il risultato è un Blob composto dai pezzi, così i file grandi non vengono copiati in un unico blocco di memoria.
export async function creaZip(voci, avanzamento = () => {}) {
    const codifica = new TextEncoder();
    const pezzi = [], centrale = [];
    const { ora, giorno } = dataDos(new Date());
    let posizione = 0;
    for (const [i, voce] of voci.entries()) {
        const blob = typeof voce.dati === 'string' ? new Blob([voce.dati]) : voce.dati;
        const byte = new Uint8Array(await blob.arrayBuffer());
        const crc = crc32(byte), dimensione = byte.length;
        const nome = codifica.encode(voce.nome);

        const locale = new DataView(new ArrayBuffer(30));
        locale.setUint32(0, 0x04034b50, true);
        locale.setUint16(4, 20, true);
        locale.setUint16(6, 0x0800, true);          // nomi in UTF-8
        locale.setUint16(8, 0, true);               // nessuna compressione
        locale.setUint16(10, ora, true);
        locale.setUint16(12, giorno, true);
        locale.setUint32(14, crc, true);
        locale.setUint32(18, dimensione, true);
        locale.setUint32(22, dimensione, true);
        locale.setUint16(26, nome.length, true);
        pezzi.push(locale.buffer, nome, blob);

        const voceCentrale = new DataView(new ArrayBuffer(46));
        voceCentrale.setUint32(0, 0x02014b50, true);
        voceCentrale.setUint16(4, 20, true);
        voceCentrale.setUint16(6, 20, true);
        voceCentrale.setUint16(8, 0x0800, true);
        voceCentrale.setUint16(10, 0, true);
        voceCentrale.setUint16(12, ora, true);
        voceCentrale.setUint16(14, giorno, true);
        voceCentrale.setUint32(16, crc, true);
        voceCentrale.setUint32(20, dimensione, true);
        voceCentrale.setUint32(24, dimensione, true);
        voceCentrale.setUint16(28, nome.length, true);
        voceCentrale.setUint32(42, posizione, true);
        centrale.push(voceCentrale.buffer, nome);

        posizione += 30 + nome.length + dimensione;
        avanzamento(i + 1, voci.length);
    }
    const dimensioneCentrale = centrale.reduce((t, p) => t + p.byteLength, 0);
    const fine = new DataView(new ArrayBuffer(22));
    fine.setUint32(0, 0x06054b50, true);
    fine.setUint16(8, voci.length, true);
    fine.setUint16(10, voci.length, true);
    fine.setUint32(12, dimensioneCentrale, true);
    fine.setUint32(16, posizione, true);
    return new Blob([...pezzi, ...centrale, fine.buffer], { type: 'application/zip' });
}

/// Legge l'indice di uno ZIP. Restituisce una Map nome → { blob(), testo() }; i file si estraggono solo quando servono.
export async function leggiZip(file) {
    // L'indice sta in fondo: cerca la firma di fine archivio negli ultimi 64 KB.
    const coda = new Uint8Array(await file.slice(Math.max(0, file.size - 65_557)).arrayBuffer());
    let fine = -1;
    for (let i = coda.length - 22; i >= 0; i--) {
        if (coda[i] === 0x50 && coda[i + 1] === 0x4b && coda[i + 2] === 0x05 && coda[i + 3] === 0x06) { fine = i; break; }
    }
    if (fine < 0) throw new Error('Il file non è un archivio ZIP valido.');
    const vf = new DataView(coda.buffer, fine);
    const numero = vf.getUint16(10, true), dimensione = vf.getUint32(12, true), inizio = vf.getUint32(16, true);
    const indice = new DataView(await file.slice(inizio, inizio + dimensione).arrayBuffer());
    const decodifica = new TextDecoder();
    const voci = new Map();
    let p = 0;
    for (let n = 0; n < numero; n++) {
        if (indice.getUint32(p, true) !== 0x02014b50) throw new Error("L'indice dell'archivio è danneggiato.");
        const metodo = indice.getUint16(p + 10, true);
        const compressa = indice.getUint32(p + 20, true);
        const lunghezzaNome = indice.getUint16(p + 28, true), extra = indice.getUint16(p + 30, true), commento = indice.getUint16(p + 32, true);
        const locale = indice.getUint32(p + 42, true);
        const nome = decodifica.decode(new Uint8Array(indice.buffer, indice.byteOffset + p + 46, lunghezzaNome));
        p += 46 + lunghezzaNome + extra + commento;
        if (nome.endsWith('/')) continue;
        voci.set(nome, {
            async blob() {
                const testa = new DataView(await file.slice(locale, locale + 30).arrayBuffer());
                const dati = locale + 30 + testa.getUint16(26, true) + testa.getUint16(28, true);
                const pezzo = file.slice(dati, dati + compressa);
                if (metodo === 0) return pezzo;
                if (metodo !== 8) throw new Error(`Compressione non supportata in ${nome}`);
                return new Response(pezzo.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
            },
            async testo() { return (await this.blob()).text(); }
        });
    }
    return voci;
}
