// Casa Dolonne – foto e lettura dello schermo del pannello della pompa di calore (Weintek MT8071iE). Sola lettura.
//
// Si collega allo schermo remoto (VNC) del pannello, chiede un'immagine dello schermo, la salva
// sulla Scrivania, legge i valori della pagina "PANORAMICA" (riconoscimento testo di macOS) e si scollega.
//
// Sicurezza:
//  - nessun tasto: il messaggio VNC "KeyEvent" non è scritto da nessuna parte;
//  - un solo tipo di tocco, per togliere il salvaschermo: solo se c'è il salvaschermo,
//    al massimo 2 volte per collegamento (nero → logo → pagina), sempre nello stesso punto vuoto in basso a sinistra
//    (vedi "Risveglio dal salvaschermo" più sotto);
//  - la connessione è "condivisa": non butta fuori chi sta già guardando il pannello;
//  - la password VNC si digita ogni volta, non viene salvata né scritta su file.
//
// Uso: pdc_schermo <indirizzo del pannello> [valori.json]
//      pdc_schermo <foto.png> [valori.json]     (rilegge una foto già salvata, senza collegarsi)

import Foundation
import CommonCrypto
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Vision

func esci(_ testo: String) -> Never {
    print(testo)
    exit(1)
}

/// Salvaschermo: logo Templari su fondo nero. Vero solo se almeno il 95% dello schermo è nero
/// (le pagine normali hanno lo sfondo chiaro) e l'angolo in basso a sinistra, dove si tocca,
/// è completamente nero (quindi il tocco non può cadere sul logo né su altro).
func salvaschermo(_ pixel: [UInt8], _ larghezza: Int, _ altezza: Int) -> Bool {
    func acceso(_ i: Int) -> Bool { max(pixel[i], pixel[i + 1], pixel[i + 2]) > 24 }
    var accesi = 0
    for i in stride(from: 0, to: pixel.count, by: 4) where acceso(i) { accesi += 1 }
    guard accesi * 20 < larghezza * altezza else { return false }
    for y in (altezza - 40)..<altezza {
        for x in 0..<40 where acceso((y * larghezza + x) * 4) { return false }
    }
    return true
}

// MARK: - Foto dallo schermo remoto (protocollo RFB 3.8, solo richieste di immagine)

func fotoDalPannello(_ host: String) -> CGImage {
    var indirizzo = sockaddr_in()
    indirizzo.sin_family = sa_family_t(AF_INET)
    indirizzo.sin_port = UInt16(5900).bigEndian
    guard inet_pton(AF_INET, host, &indirizzo.sin_addr) == 1 else { esci("Indirizzo non valido: \(host)") }

    let presa = socket(AF_INET, SOCK_STREAM, 0)
    var attesa = timeval(tv_sec: 10, tv_usec: 0)
    setsockopt(presa, SOL_SOCKET, SO_RCVTIMEO, &attesa, socklen_t(MemoryLayout<timeval>.size))
    setsockopt(presa, SOL_SOCKET, SO_SNDTIMEO, &attesa, socklen_t(MemoryLayout<timeval>.size))
    let esito = withUnsafePointer(to: &indirizzo) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            connect(presa, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    guard esito == 0 else { esci("Il pannello (\(host)) non risponde sulla porta dello schermo remoto.") }
    defer { close(presa) }

    func leggi(_ n: Int) -> [UInt8] {
        var dati = [UInt8](repeating: 0, count: n)
        var letti = 0
        while letti < n {
            let r = dati.withUnsafeMutableBytes { recv(presa, $0.baseAddress! + letti, n - letti, 0) }
            if r <= 0 { esci("Il pannello ha chiuso la connessione (o non ha risposto in tempo).") }
            letti += r
        }
        return dati
    }
    func manda(_ dati: [UInt8]) {
        let r = dati.withUnsafeBytes { send(presa, $0.baseAddress!, dati.count, 0) }
        if r != dati.count { esci("Invio non riuscito.") }
    }
    func u16(_ b: [UInt8], _ i: Int) -> Int { Int(b[i]) << 8 | Int(b[i + 1]) }
    func u32(_ b: [UInt8], _ i: Int) -> Int { Int(b[i]) << 24 | Int(b[i + 1]) << 16 | Int(b[i + 2]) << 8 | Int(b[i + 3]) }
    func be16(_ v: Int) -> [UInt8] { [UInt8(v >> 8 & 0xFF), UInt8(v & 0xFF)] }

    // Saluto e password
    _ = leggi(12)                   // "RFB 003.008\n"
    manda(Array("RFB 003.008\n".utf8))
    let tipi = leggi(Int(leggi(1)[0]))
    guard tipi.contains(2) else { esci("Il pannello non chiede la password VNC classica: tipi \(tipi).") }
    manda([2])
    let sfida = leggi(16)

    // La password si digita qui e resta solo in memoria per questo collegamento.
    var bufferPassword = [CChar](repeating: 0, count: 64)
    guard readpassphrase("Password dello schermo remoto (VNC) del pannello: ", &bufferPassword, bufferPassword.count, 0) != nil else {
        esci("Password non letta.")
    }
    var chiave = [UInt8](repeating: 0, count: 8)
    for (i, c) in String(cString: bufferPassword).utf8.prefix(8).enumerated() {
        // Il VNC usa la password come chiave DES con i bit di ogni byte al contrario.
        var b = c, r: UInt8 = 0
        for _ in 0..<8 { r = (r << 1) | (b & 1); b >>= 1 }
        chiave[i] = r
    }
    bufferPassword = [CChar](repeating: 0, count: 64)

    var risposta = [UInt8](repeating: 0, count: 16)
    var scritti = 0
    let cifra = CCCrypt(CCOperation(kCCEncrypt), CCAlgorithm(kCCAlgorithmDES), CCOptions(kCCOptionECBMode),
                        chiave, 8, nil, sfida, 16, &risposta, 16, &scritti)
    guard cifra == kCCSuccess else { esci("Errore nel cifrare la risposta.") }
    manda(risposta)
    if u32(leggi(4), 0) != 0 { esci("Password VNC non accettata.") }

    // Richiesta dell'immagine
    manda([1])                      // ClientInit: connessione condivisa, non scollega gli altri
    let iniziale = leggi(24)
    let larghezza = u16(iniziale, 0), altezza = u16(iniziale, 2)
    let nome = String(decoding: leggi(u32(iniziale, 20)), as: UTF8.self)
    print("Collegato a «\(nome)», schermo \(larghezza)×\(altezza).")

    // SetPixelFormat: 32 bit per pixel, colori veri (blu, verde, rosso, vuoto)
    manda([0, 0, 0, 0, 32, 24, 0, 1] + be16(255) + be16(255) + be16(255) + [16, 8, 0, 0, 0, 0])
    // SetEncodings: solo "Raw" (l'immagine così com'è)
    manda([2, 0] + be16(1) + [0, 0, 0, 0])
    /// Chiede e riceve un'immagine completa dello schermo.
    func chiediFoto() -> [UInt8] {
        // FramebufferUpdateRequest: tutto lo schermo, non incrementale
        manda([3, 0] + be16(0) + be16(0) + be16(larghezza) + be16(altezza))
        var pixel = [UInt8](repeating: 0, count: larghezza * altezza * 4)
        while true {
            switch leggi(1)[0] {
            case 0:                 // FramebufferUpdate
                let testa = leggi(3)
                for _ in 0..<u16(testa, 1) {
                    let r = leggi(12)
                    let x = u16(r, 0), y = u16(r, 2), w = u16(r, 4), h = u16(r, 6)
                    guard u32(r, 8) == 0 else { esci("Il pannello ha risposto in un formato inatteso.") }
                    let righe = leggi(w * h * 4)
                    let utili = min(w, larghezza - x) * 4
                    for riga in 0..<h where y + riga < altezza && utili > 0 {
                        let da = riga * w * 4, a = ((y + riga) * larghezza + x) * 4
                        pixel.replaceSubrange(a..<a + utili, with: righe[da..<da + utili])
                    }
                }
                return pixel
            case 2:                 // Bell
                continue
            case 3:                 // ServerCutText
                _ = leggi(u32(leggi(7), 3))
            default:
                esci("Messaggio inatteso dal pannello.")
            }
        }
    }

    var pixel = chiediFoto()

    // Risveglio dal salvaschermo (scelte della famiglia, dicembre 2026):
    // il salvaschermo ha due livelli: schermo nero → logo Templari su fondo nero → pagina di prima.
    // Ogni tocco serve solo a passare al livello successivo. Regole: AL MASSIMO 2 tocchi per collegamento,
    // ciascuno solo se subito prima (foto appena chiesta) c'è ancora il salvaschermo — mai sulla pagina del
    // pannello —, sempre nello stesso punto fisso nell'angolo in basso a sinistra, fuori da qualsiasi riquadro
    // o pulsante. Non esistono altri tocchi né tasti.
    let x = 6, y = altezza - 6
    if salvaschermo(pixel, larghezza, altezza) {
        print("Salvaschermo attivo: ricontrollo…")
        pixel = chiediFoto()
        for tocco in 1...2 {
            guard salvaschermo(pixel, larghezza, altezza) else { break }
            print("Tocco di risveglio \(tocco) di 2 al massimo, nell'angolo in basso a sinistra (\(x), \(y)).")
            // Il dito resta appoggiato 0,2 s: dalla rete locale i due messaggi arriverebbero nello stesso istante
            // e il pannello non vedrebbe il tocco (via EasyAccess li distanziava il ritardo di internet).
            manda([5, 1] + be16(x) + be16(y))   // PointerEvent: dito appoggiato
            Thread.sleep(forTimeInterval: 0.2)
            manda([5, 0] + be16(x) + be16(y))   // PointerEvent: dito sollevato
            Thread.sleep(forTimeInterval: 2.5)
            pixel = chiediFoto()                // foto nuova: decide se serve il secondo tocco
        }
        // Lo schermo può metterci qualche secondo a mostrare la pagina: si aspetta ancora, SENZA altri tocchi.
        for _ in 0..<2 where salvaschermo(pixel, larghezza, altezza) {
            print("Schermo ancora sul salvaschermo, aspetto…")
            Thread.sleep(forTimeInterval: 3)
            pixel = chiediFoto()
        }
    }
    print("Immagine ricevuta, scollegato.")

    // L'immagine ha una sua copia dei pixel (niente puntatori a memoria temporanea).
    guard let fornitore = CGDataProvider(data: Data(pixel) as CFData),
          let immagine = CGImage(width: larghezza, height: altezza, bitsPerComponent: 8, bitsPerPixel: 32,
                                 bytesPerRow: larghezza * 4, space: CGColorSpaceCreateDeviceRGB(),
                                 bitmapInfo: CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue),
                                 provider: fornitore, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    else { esci("Impossibile creare l'immagine.") }
    return immagine
}

// MARK: - Lettura del testo

func testi(_ immagine: CGImage) -> [String] {
    let richiesta = VNRecognizeTextRequest()
    richiesta.recognitionLevel = .accurate
    richiesta.recognitionLanguages = ["it-IT", "en-US"]
    richiesta.usesLanguageCorrection = false
    try? VNImageRequestHandler(cgImage: immagine).perform([richiesta])
    return (richiesta.results ?? []).compactMap { $0.topCandidates(1).first?.string }
}

/// Primo numero nel testo (le "O" lette al posto degli zeri vengono corrette).
func numero(_ testo: String) -> Double? {
    let pulito = testo.replacingOccurrences(of: "O", with: "0").replacingOccurrences(of: ",", with: ".")
    guard let r = pulito.range(of: #"-?\d+(\.\d+)?"#, options: .regularExpression) else { return nil }
    return Double(pulito[r])
}

// Posizione dei valori nella pagina PANORAMICA (pixel su schermo 800×480): chiave, nome, unità, zona.
let campi: [(String, String, String, CGRect)] = [
    ("mandata",        "T. mandata impianto (B7)", "°C",    CGRect(x: 180, y: 106, width: 80, height: 34)),
    ("ritorno",        "T. ritorno impianto (B4)", "°C",    CGRect(x: 180, y: 157, width: 80, height: 34)),
    ("impianto",       "T. impianto (B2)",         "°C",    CGRect(x: 180, y: 198, width: 80, height: 34)),
    ("acs",            "T. ACS",                   "°C",    CGRect(x: 180, y: 245, width: 80, height: 34)),
    ("b10",            "B10",                      "°C",    CGRect(x: 180, y: 292, width: 80, height: 34)),
    ("testa_comp",     "T. testa compressore",     "°C",    CGRect(x: 180, y: 335, width: 80, height: 34)),
    ("esterna",        "T. esterna",               "°C",    CGRect(x: 420, y: 70,  width: 95, height: 32)),
    ("scarico",        "Scarico",                  "°C",    CGRect(x: 420, y: 108, width: 95, height: 32)),
    ("bassa_press",    "Bassa pressione",          "bar",   CGRect(x: 420, y: 146, width: 95, height: 32)),
    ("alta_press",     "Alta pressione",           "bar",   CGRect(x: 420, y: 184, width: 95, height: 32)),
    ("evaporazione",   "Evaporazione",             "°C",    CGRect(x: 420, y: 222, width: 95, height: 32)),
    ("condensazione",  "Condensazione",            "°C",    CGRect(x: 420, y: 260, width: 95, height: 32)),
    ("subcooling",     "Subcooling",               "°C",    CGRect(x: 420, y: 298, width: 95, height: 32)),
    ("delta_avvio",    "Δ to start",               "s",     CGRect(x: 420, y: 336, width: 95, height: 32)),
    ("ventola_w",      "Potenza ventola",          "W",     CGRect(x: 660, y: 70,  width: 112, height: 30)),
    ("portata",        "Portata",                  "l/min", CGRect(x: 660, y: 103, width: 112, height: 30)),
    ("eev",            "EEV",                      "%",     CGRect(x: 660, y: 137, width: 112, height: 30)),
    ("sh",             "SH (surriscaldamento)",    "°C",    CGRect(x: 660, y: 170, width: 112, height: 30)),
    ("inj",            "Inj.",                     "%",     CGRect(x: 660, y: 203, width: 112, height: 30)),
    ("tj",             "TJ",                       "°C",    CGRect(x: 660, y: 236, width: 112, height: 30)),
    ("kw_in",          "Potenza elettrica (in)",   "kW",    CGRect(x: 660, y: 270, width: 112, height: 32)),
    ("kw_out",         "Potenza termica (out)",    "kW",    CGRect(x: 660, y: 303, width: 112, height: 32)),
    ("cop",            "COP",                      "",      CGRect(x: 660, y: 337, width: 112, height: 30)),
    ("percentuale",    "Percentuale macchina",     "%",     CGRect(x: 265, y: 410, width: 85, height: 42)),
    ("giri_comp",      "Giri compressore",         "rps",   CGRect(x: 540, y: 410, width: 100, height: 42)),
]

// MARK: - Programma

let argomento = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "192.168.1.12"
let immagine: CGImage
if argomento.lowercased().hasSuffix(".png") {
    guard let sorgente = CGImageSourceCreateWithURL(URL(fileURLWithPath: argomento) as CFURL, nil),
          let foto = CGImageSourceCreateImageAtIndex(sorgente, 0, nil) else { esci("Foto non leggibile.") }
    immagine = foto
} else {
    immagine = fotoDalPannello(argomento)
    let scrivania = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop/pdc-schermo.png")
    if let dest = CGImageDestinationCreateWithURL(scrivania as CFURL, UTType.png.identifier as CFString, 1, nil) {
        CGImageDestinationAddImage(dest, immagine, nil)
        CGImageDestinationFinalize(dest)
        print("Salvata sulla Scrivania: pdc-schermo.png")
    }
}

// Ancora il salvaschermo? (per esempio se il tocco non l'ha tolto)
var controllo = [UInt8](repeating: 0, count: immagine.width * immagine.height * 4)
if let contesto = CGContext(data: &controllo, width: immagine.width, height: immagine.height, bitsPerComponent: 8,
                            bytesPerRow: immagine.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) {
    contesto.draw(immagine, in: CGRect(x: 0, y: 0, width: immagine.width, height: immagine.height))
}
if salvaschermo(controllo, immagine.width, immagine.height) {
    print("\nSul pannello c'è ancora il salvaschermo: nessun valore letto.")
    exit(0)
}

// È davvero la pagina PANORAMICA? Altrimenti i numeri sarebbero quelli sbagliati.
guard immagine.width == 800, immagine.height == 480,
      let titolo = immagine.cropping(to: CGRect(x: 250, y: 0, width: 300, height: 55)),
      testi(titolo).joined().uppercased().contains("PANORAMICA") else {
    print("\nSul pannello non è aperta la pagina PANORAMICA: nessun valore letto.")
    exit(0)
}

print("\nPagina PANORAMICA, valori letti:")
var letti: [String: Double] = [:]
for (chiave, nome, unita, zona) in campi {
    let testo = immagine.cropping(to: zona).map { testi($0).joined(separator: " ") } ?? ""
    let valore = numero(testo)
    let mostrato = valore.map { String(format: chiave == "kw_in" ? "%.3f" : "%.1f", $0) } ?? "—"
    print("  " + nome.padding(toLength: 28, withPad: " ", startingAt: 0) + mostrato + " " + unita
          + (valore == nil && !testo.isEmpty ? "   (letto: «\(testo)»)" : ""))
    if let valore { letti[chiave] = valore }
}

// Se richiesto, i valori vanno in un file JSON (lo legge chi li invia a Supabase).
if CommandLine.arguments.count > 2, let json = try? JSONSerialization.data(withJSONObject: letti, options: [.sortedKeys]) {
    try? json.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
}
