// Holon — the deck in a window of its own, on a Mac.
//
// One window holding the deck's page (WebKit), under the deck's own icon in
// the Dock and the app switcher. It is what Holon.app (in /Applications, or
// the home folder's Applications) runs when app/install-app.sh could compile it (the Xcode command line tools are
// installed); without them the app is a script that opens the page in a
// browser window instead.
//
//   holon [--fullscreen | --window | --kiosk | --tab] [--theme <name>]
//   holon --where              say where this app looks for the deck, and exit
//   holon --bring-up           bring the deck up as the app does before it shows
//                              the page, saying what holon says, and exit (tests)
//   holon --probe <file>       load the page with no window to see, write what
//                              the page can do here as JSON, and exit (tests)
//         --url <page>           the page to load (default: this deck's)
//         --size <W>x<H>         the size of that unseen window (1180x820)
//         --door                 click the page's way to PRE's connections, report where
//                                the window sends it, and load it as the app does: in a
//                                second window, here an unseen one (nothing goes to a browser)
//         --eval-engine <js>     … and report what this says in that second window
//         --shot-engine <png>    … and save a picture of it
//         --full                 press the page's full-screen control twice, and report what
//                                the page asked of the window (no window changes size)
//         --fixed                … as a kiosk's window answers: it stays as it is
//         --eval <js>            report what this says in the page
//         --talk                 hold the talk key as a keyboard would, and report
//         --hold <seconds>       … for this long (1.6)
//         --native-fixture <wav> test the Mac recorder with a file instead of a mic
//         --shot <png>           save a picture of the page
//
// The app brings the deck up when it is down (`holon start`), shows what
// holon says while it does, and puts a failure in front of the person who
// clicked. Closing the window quits the app; the deck keeps running.
//
// The window handles native push-to-talk for the local deck, as well as
// filling the screen (the page asks through `webkit.messageHandlers.holon`,
// and is told the window's state as a `holon:window` event), and showing
// PRE's own page — connections, memory, the schedule — which opens in a
// second window of this app instead of the person's browser.
//
// Compile: swiftc -swift-version 5 -O -o holon holon-window.swift -framework Cocoa -framework WebKit

import Cocoa
import WebKit
import AVFoundation
#if canImport(ScreenCaptureKit)
import ScreenCaptureKit
#endif

// ── where things are ───────────────────────────────────────────────────────

let env = ProcessInfo.processInfo.environment
let fm = FileManager.default
let args = Array(CommandLine.arguments.dropFirst())

/** The value that follows a switch. */
func given(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}

func firstLine(of path: String) -> String? {
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { return nil }
    let line = text.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? ""
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    return trimmed.isEmpty ? nil : trimmed
}

let holonHome = env["HOLON_HOME"] ?? (NSHomeDirectory() + "/.holon")
let logFile = holonHome + "/logs/app.log"

// The app is copied into an Applications folder, so it cannot find holon from
// where it is: the installer writes holon's folder into it (Resources/holon-home).
let holonRoot: String = {
    if let given = env["HOLON_ROOT"], !given.isEmpty { return given }
    if let res = Bundle.main.resourcePath, let marked = firstLine(of: res + "/holon-home") { return marked }
    return ""
}()
let launcher = holonRoot.isEmpty ? "" : holonRoot + "/holon"
let classDir = env["HOLON_CLASS_DIR"] ?? (holonRoot + "/image/classes/deck-container")

// The dashboard's port, as the deck's installer wrote it down.
let deckPort: String = {
    var port = env["AMBIENT_PORT"] ?? "7750"
    if let text = try? String(contentsOfFile: classDir + "/.build/.env", encoding: .utf8) {
        for line in text.split(separator: "\n") where line.hasPrefix("AMBIENT_PORT=") {
            port = String(line.dropFirst("AMBIENT_PORT=".count))
        }
    }
    return (!port.isEmpty && port.allSatisfy({ $0.isNumber })) ? port : "7750"
}()
let deckBase = "http://127.0.0.1:" + deckPort

enum Opening: String { case fullscreen, window, kiosk, tab }
// Asked for now, or as `holon app --window` (…) left it, or full-screen.
let opening: Opening = {
    for how in [Opening.fullscreen, .window, .kiosk, .tab] where args.contains("--" + how.rawValue) { return how }
    if let kept = firstLine(of: holonHome + "/app-mode"), let how = Opening(rawValue: kept) { return how }
    return .fullscreen
}()

// A look for this one opening. Its name goes into an address: letters, digits, hyphens.
let look: String? = {
    guard let name = given("--theme"), let first = name.unicodeScalars.first else { return nil }
    let ok = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-")
    guard CharacterSet.lowercaseLetters.contains(first), name.unicodeScalars.allSatisfy({ ok.contains($0) }) else { return nil }
    return name
}()

let pageURL: URL = {
    if let given = given("--url"), let url = URL(string: given) { return url }
    return URL(string: deckBase + "/" + (look.map { "?theme=" + $0 } ?? ""))!
}()

/** Is this address the deck's own page? Anything else is opened in the person's browser. */
func isDeck(scheme: String?, host: String?, port: Int?) -> Bool {
    return scheme == pageURL.scheme && host == pageURL.host && (port ?? 80) == (pageURL.port ?? 80)
}

// PRE's own page, as the deck's page names it (its way to the connections).
// Learned from the page each time it loads; nil until then.
var engineBase: URL? = nil

func port(of url: URL) -> Int { return url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80) }
func sameSite(_ a: URL, _ b: URL) -> Bool {
    guard let scheme = a.scheme?.lowercased(), ["http", "https"].contains(scheme) else { return false }
    return scheme == b.scheme?.lowercased() && a.host == b.host && port(of: a) == port(of: b)
}

// Where a link goes. The window is for the deck's own page. PRE's own page —
// where the deck's connections are kept — opens beside it, in a second
// window of this app. Any other web or mail address belongs to the person's
// browser; anything else goes nowhere.
enum Way { case here, beside, outside, nowhere }
// Only the dashboard may open PRE and other app handlers. A new window
// from the embedded player is a web link, never a navigation in Holon.
func allowedLink(_ action: WKNavigationAction) -> Bool {
    if action.sourceFrame.isMainFrame { return true }
    let origin = action.sourceFrame.securityOrigin
    guard origin.protocol == "https", origin.host == "www.youtube-nocookie.com",
          action.targetFrame == nil, let u = action.request.url, u.scheme == "https",
          u.user == nil, u.password == nil, port(of: u) == 443 else { return false }
    return ["www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"].contains(u.host ?? "")
}

// Subframes are limited to the deck's isolated views and embedded player.
func playerNavigation(_ action: WKNavigationAction) -> WKNavigationActionPolicy? {
    guard action.targetFrame?.isMainFrame == false else { return nil }
    guard let u = action.request.url else { return .cancel }
    if u.absoluteString == "about:blank" { return .allow }
    if sameSite(u, pageURL), u.user == nil, u.password == nil, u.query == nil,
       u.path.range(of: #"^/interactive/[a-f0-9]{64}/[a-z0-9_-]{1,120}\.html$"#, options: .regularExpression) != nil {
        return .allow
    }
    guard u.scheme == "https", u.host == "www.youtube-nocookie.com", port(of: u) == 443,
          u.user == nil, u.password == nil,
          u.path.range(of: "^/embed/[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil else { return .cancel }
    return .allow
}
func way(for url: URL) -> Way {
    if url.scheme == "about" || isDeck(scheme: url.scheme, host: url.host, port: url.port) { return .here }
    if let engine = engineBase, sameSite(url, engine) { return .beside }
    if let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) { return .outside }
    return .nowhere
}

let ink = NSColor(red: 0.851, green: 0.894, blue: 1.0, alpha: 1)        // the 夜光 look's colours
let dim = NSColor(red: 0.42, green: 0.48, blue: 0.64, alpha: 1)
let cyan = NSColor(red: 0.212, green: 0.902, blue: 1.0, alpha: 1)
let night = NSColor(red: 0.020, green: 0.024, blue: 0.047, alpha: 1)

func log(_ line: String) {
    let stamp = DateFormatter()
    stamp.dateFormat = "yyyy-MM-dd HH:mm:ss"
    let text = stamp.string(from: Date()) + " " + line + "\n"
    try? fm.createDirectory(atPath: holonHome + "/logs", withIntermediateDirectories: true)
    if let handle = FileHandle(forWritingAtPath: logFile) {
        handle.seekToEndOfFile()
        handle.write(text.data(using: .utf8)!)
        handle.closeFile()
    } else {
        try? text.write(toFile: logFile, atomically: true, encoding: .utf8)
    }
}

// ── the deck: is it up, and bringing it up ─────────────────────────────────

enum Deck {
    // Asking whether the deck is up keeps nothing on disk.
    static let session = URLSession(configuration: .ephemeral)

    static func answers(_ done: @escaping (Bool) -> Void) {
        guard let url = URL(string: "/identity", relativeTo: pageURL) else { done(false); return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
        request.httpMethod = "GET"
        session.dataTask(with: request) { _, response, error in
            let ok = error == nil && (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async { done(ok) }
        }.resume()
    }

    /** Run `holon <words>`: what it says goes to `say` a line at a time; `done` gets how it ended. */
    static func run(_ words: [String], say: @escaping (String) -> Void, done: @escaping (Bool, String) -> Void) {
        guard !launcher.isEmpty, fm.isExecutableFile(atPath: launcher) else {
            let where_ = holonRoot.isEmpty ? "where this app expects it" : holonRoot
            log("holon is not at \(launcher)")
            done(false, "Holon is no longer at \(where_). Run its installer again from where it is now.")
            return
        }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/bash")
        task.arguments = [launcher] + words
        // An app opened from the Dock gets a short PATH: add the usual homes of Docker.
        var environment = env
        let home = NSHomeDirectory()
        let more = ["/usr/local/bin", "/opt/homebrew/bin", home + "/.docker/bin", home + "/.local/bin", home + "/bin", "/usr/bin", "/bin"]
        var path = (env["PATH"] ?? "").split(separator: ":").map(String.init)
        for dir in more where !path.contains(dir) && fm.fileExists(atPath: dir) { path.append(dir) }
        environment["PATH"] = path.joined(separator: ":")
        task.environment = environment
        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = pipe
        task.standardInput = FileHandle.nullDevice

        var said: [String] = []
        var pending = Data()
        let lock = NSLock()
        func take(_ data: Data) {
            lock.lock(); defer { lock.unlock() }
            pending.append(data)
            while let nl = pending.firstIndex(of: 0x0a) {
                let raw = String(data: pending.subdata(in: pending.startIndex..<nl), encoding: .utf8) ?? ""
                pending.removeSubrange(pending.startIndex...nl)
                var line = raw.trimmingCharacters(in: .whitespaces)
                if line.hasPrefix("[holon]") { line = String(line.dropFirst("[holon]".count)).trimmingCharacters(in: .whitespaces) }
                guard !line.isEmpty else { continue }
                said.append(line)
                log("holon: " + line)
                DispatchQueue.main.async { say(line) }
            }
        }
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if !data.isEmpty { take(data) }
        }
        task.terminationHandler = { finished in
            pipe.fileHandleForReading.readabilityHandler = nil
            take(pipe.fileHandleForReading.readDataToEndOfFile() + Data([0x0a]))
            lock.lock()
            let why = said.suffix(6).joined(separator: "\n")
            lock.unlock()
            let ok = finished.terminationStatus == 0
            log("holon \(words.joined(separator: " ")) ended with status \(finished.terminationStatus)")
            DispatchQueue.main.async { done(ok, why) }
        }
        log("holon " + words.joined(separator: " "))
        do { try task.run() } catch {
            pipe.fileHandleForReading.readabilityHandler = nil
            done(false, "holon could not be run: \(error.localizedDescription)")
        }
    }
}

// ── what is shown until the page is ───────────────────────────────────────

final class Cover: NSView {
    private let mark = NSImageView()
    private let name = NSTextField(labelWithString: "HOLON")
    private let status = NSTextField(wrappingLabelWithString: "")

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.backgroundColor = night.cgColor

        mark.image = NSApp.applicationIconImage
        mark.imageScaling = .scaleProportionallyUpOrDown
        name.font = NSFont.monospacedSystemFont(ofSize: 22, weight: .semibold)
        name.textColor = cyan
        name.alignment = .center
        status.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
        status.textColor = dim
        status.alignment = .center
        status.maximumNumberOfLines = 8
        status.isSelectable = true
        for view in [mark, name, status] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        NSLayoutConstraint.activate([
            mark.centerXAnchor.constraint(equalTo: centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -70),
            mark.widthAnchor.constraint(equalToConstant: 112),
            mark.heightAnchor.constraint(equalToConstant: 112),
            name.centerXAnchor.constraint(equalTo: centerXAnchor),
            name.topAnchor.constraint(equalTo: mark.bottomAnchor, constant: 14),
            status.centerXAnchor.constraint(equalTo: centerXAnchor),
            status.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 12),
            status.widthAnchor.constraint(lessThanOrEqualToConstant: 620),
            status.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -48),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not from a nib") }

    func say(_ text: String) { status.stringValue = text }
}

/**
 * A web view for the deck's page. For the probe: a microphone that needs no
 * hardware and asks nobody, and nothing kept on disk afterwards.
 */
func deckWebView(frame: NSRect, probing: Bool = false) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = probing ? .nonPersistent() : .default()
    config.applicationNameForUserAgent = "Holon/1.0"
    config.defaultWebpagePreferences.allowsContentJavaScript = true
    config.mediaTypesRequiringUserActionForPlayback = []
    let prefs = config.preferences
    prefs.javaScriptCanOpenWindowsAutomatically = false
    // Right-click > Inspect Element, for whoever works on the page.
    if prefs.responds(to: Selector(("_setDeveloperExtrasEnabled:"))) { prefs.setValue(true, forKey: "developerExtrasEnabled") }
    if probing && prefs.responds(to: Selector(("_setMockCaptureDevicesEnabled:"))) {
        prefs.setValue(true, forKey: "mockCaptureDevicesEnabled")
    }
    let web = WKWebView(frame: frame, configuration: config)
    web.autoresizingMask = [.width, .height]
    web.allowsBackForwardNavigationGestures = false
    web.allowsMagnification = false
    web.setValue(false, forKey: "drawsBackground")          // the window's own dark shows until the page paints
    return web
}

/**
 * What the deck's page says to its window (`webkit.messageHandlers.holon`):
 * { ask: "window" } to be told the window's state, { do: "fullscreen" } to
 * have it fill the screen or stop. Heard from the deck's own page only.
 */
final class PageWords: NSObject, WKScriptMessageHandler {
    let heard: ([String: Any]) -> Void
    init(_ heard: @escaping ([String: Any]) -> Void) { self.heard = heard }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let from = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              isDeck(scheme: from.protocol, host: from.host, port: from.port == 0 ? nil : from.port),
              let words = message.body as? [String: Any] else { return }
        heard(words)
    }
}

#if canImport(ScreenCaptureKit) && compiler(>=5.9)
// A page can request a chooser. Only a local native selection creates a
// handle. Neither a window title nor an OS window number is accepted from JS.
@available(macOS 14.0, *)
final class WindowShare: NSObject, WKScriptMessageHandlerWithReply {
    private var current: SCWindow?
    private var id = ""
    private var until = 0.0
    private var busy = false
    private var last = 0.0

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              isDeck(scheme: origin.protocol, host: origin.host, port: origin.port),
              let data = message.body as? [String: String], let op = data["op"] else {
            reply(nil, "Invalid window request."); return
        }
        if op == "close", id == data["id"] {
            current = nil; id = ""; reply(true, nil); return
        }
        guard !busy, message.webView?.window?.isVisible == true else {
            reply(nil, "Bring the deck into view."); return
        }
        busy = true
        Task { @MainActor in
            defer { busy = false }
            do {
                if op == "select", NSApp.isActive {
                    current = nil; id = ""
                    let list = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
                    let windows = list.windows.filter {
                        $0.windowLayer == 0 && $0.frame.width >= 100 && $0.frame.height >= 80 &&
                        $0.owningApplication != nil && $0.owningApplication?.processID != ProcessInfo.processInfo.processIdentifier
                    }
                    guard !windows.isEmpty else { reply(nil,"Open a window to share first."); return }
                    let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 340, height: 28), pullsDown: false)
                    for (i, w) in windows.enumerated() {
                        picker.addItem(withTitle: "\(i+1). \(w.owningApplication?.applicationName ?? "App") · \(w.title ?? "")")
                    }
                    let ask = NSAlert()
                    ask.messageText = "Share this window for one turn?"
                    ask.informativeText = "The configured model can receive images and changes for up to two minutes. Check for private information."
                    ask.accessoryView = picker
                    ask.addButton(withTitle: "Cancel")
                    ask.addButton(withTitle: "Share window")
                    guard ask.runModal() == .alertSecondButtonReturn, windows.indices.contains(picker.indexOfSelectedItem) else { reply("", nil); return }
                    current = windows[picker.indexOfSelectedItem]
                    id = UUID().uuidString
                    until = ProcessInfo.processInfo.systemUptime + 120
                    reply(id, nil); return
                }
                let now = ProcessInfo.processInfo.systemUptime
                guard op == "frame", let window = current, id == data["id"], now < until, now-last > 0.45,
                      NSWorkspace.shared.frontmostApplication != nil,
                      CGSessionCopyCurrentDictionary().flatMap({ ($0 as NSDictionary)["CGSSessionScreenIsLocked"] as? Bool }) != true else {
                    reply(nil, "Window sharing ended."); return
                }
                last = now
                let filter = SCContentFilter(desktopIndependentWindow: window)
                let settings = SCStreamConfiguration()
                let rect = filter.contentRect
                let scale = min(1,1024/max(1,rect.width,rect.height))
                settings.width = max(1, Int(rect.width * scale))
                settings.height = max(1, Int(rect.height * scale))
                settings.showsCursor = false
                let snapshot = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings)
                guard id == data["id"], ProcessInfo.processInfo.systemUptime < until,
                      let jpeg = NSBitmapImageRep(cgImage: snapshot).representation(using: .jpeg, properties: [.compressionFactor: 0.82]) else {
                    reply(nil,"Window sharing ended."); return
                }
                reply(jpeg.base64EncodedString(), nil)
            } catch { reply(nil, "Cannot read this window. Check Screen Recording access in System Settings.") }
        }
    }
}
#endif

// WebKit can return silent recordings. Keep up to one minute in RAM,
// with the last five seconds available for tentative local transcripts.
final class MicSamples {
    private let lock = NSLock()
    private let limit: Int
    private var samples = [Float]()
    private var peak: Float = 0
    private let rate: Double

    init?(rate: Double) {
        guard (8000...192000).contains(rate) else { return nil }
        self.rate = rate
        limit = Int(rate * 60)
        samples.reserveCapacity(limit)
    }

    func append(_ input: AVAudioPCMBuffer) {
        guard let channels = input.floatChannelData, input.format.sampleRate == rate else { return }
        lock.lock()
        defer { lock.unlock() }
        let count = min(Int(input.frameLength), limit - samples.count)
        for i in 0..<count {
            let value = channels[0][i * input.stride]
            samples.append(value)
            peak = max(peak, abs(value))
        }
    }

    func level() -> Float {
        lock.lock()
        defer { lock.unlock() }
        let result = peak
        peak = 0
        return result
    }

    func encoded(preview: Bool = false) -> String? {
        lock.lock()
        let frames = preview ? Array(samples.suffix(Int(rate * 5))) : samples
        lock.unlock()
        guard !frames.isEmpty,
              let source = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
              let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: source, to: target),
              let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(frames.count)),
              let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(frames.count) * 16000 / rate) + 256)
              else { return nil }
        input.frameLength = input.frameCapacity
        frames.withUnsafeBufferPointer { data in
            input.floatChannelData![0].update(from: data.baseAddress!, count: data.count)
        }
        var sent = false
        let status = converter.convert(to: output, error: nil) { _, state in
            if sent { state.pointee = .endOfStream; return nil }
            sent = true
            state.pointee = .haveData
            return input
        }
        guard status != .error, output.frameLength > 0, let pcm = output.int16ChannelData else { return nil }
        return Data(bytes: pcm[0], count: Int(output.frameLength) * 2).base64EncodedString()
    }
}

@available(macOS 11.0, *)
final class MacMicrophone: NSObject, WKScriptMessageHandlerWithReply {
    private let fixture: URL?
    private var gesture: TimeInterval = 0
    private var monitor: Any?
    private var engine: AVAudioEngine?
    private var samples: MicSamples?
    private var active: String?
    private var timeout: Timer?

    init(web: WKWebView, fixture: URL? = nil) {
        self.fixture = fixture
        super.init()
        guard pageURL.scheme == "http", pageURL.host == "127.0.0.1",
              fixture != nil || pageURL.port == Int(deckPort) else { return }
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "holonMicrophone")
        if fixture == nil {
            monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp, .keyDown, .flagsChanged]) { [weak self, weak web] event in
                if let window = web?.window, window.isKeyWindow,
                   event.window === window || (event.type == .flagsChanged && event.window == nil) {
                    self?.gesture = event.timestamp
                }
                return event
            }
        }
    }

    deinit { if let monitor = monitor { NSEvent.removeMonitor(monitor) } }

    func cancel() {
        timeout?.invalidate()
        timeout = nil
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        active = nil
        samples = nil
        gesture = 0
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        let from = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              isDeck(scheme: from.protocol, host: from.host, port: from.port),
              let body = message.body as? [String: String], let id = body["id"], !id.isEmpty,
              let op = body["op"] else { reply(nil, "Invalid microphone request."); return }
        if op != "start" {
            guard active == id, let audio = samples else { reply(nil, "Recording ended. Hold again to retry."); return }
            if op == "preview" { reply(audio.encoded(preview: true), nil); return }
            if op == "level" { reply(audio.level(), nil); return }
            cancel()
            if op == "cancel" { reply(true, nil); return }
            guard op == "stop", let pcm = audio.encoded() else {
                reply(nil, "No audio arrived from the Mac. Check Sound → Input in System Settings."); return
            }
            reply(pcm, nil)
            return
        }
        guard active == nil else { reply(nil, "A recording is already active."); return }
        do {
            if let url = fixture {
                // Probe mode uses only its explicit test file, never a physical input.
                let file = try AVAudioFile(forReading: url)
                guard let audio = MicSamples(rate: file.processingFormat.sampleRate),
                      let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) else {
                    reply(nil, "Unsupported test recording."); return
                }
                while file.framePosition < min(file.length, Int64(file.processingFormat.sampleRate * 60)) {
                    try file.read(into: buffer)
                    if buffer.frameLength == 0 { break }
                    audio.append(buffer)
                }
                samples = audio
            } else {
                guard NSApp.isActive, message.webView?.window?.isKeyWindow == true,
                      gesture > 0, ProcessInfo.processInfo.systemUptime - gesture < 1.5 else {
                    reply(nil, "Focus Holon and hold the microphone again."); return
                }
                gesture = 0
                let blocked = "Allow Holon in System Settings → Privacy & Security → Microphone, then hold again."
                switch AVCaptureDevice.authorizationStatus(for: .audio) {
                case .authorized: break
                case .notDetermined:
                    AVCaptureDevice.requestAccess(for: .audio) { granted in
                        DispatchQueue.main.async {
                            reply(nil, granted ? "Microphone allowed. Hold again to speak." : blocked)
                        }
                    }
                    return
                default: reply(nil, blocked); return
                }
                let capture = AVAudioEngine()
                let node = capture.inputNode
                let format = node.outputFormat(forBus: 0)
                guard format.channelCount > 0, format.commonFormat == .pcmFormatFloat32,
                      let audio = MicSamples(rate: format.sampleRate) else {
                    reply(nil, "No Mac microphone available. Check System Settings → Sound → Input."); return
                }
                node.installTap(onBus: 0, bufferSize: 1024, format: nil) { buffer, _ in audio.append(buffer) }
                engine = capture
                samples = audio
                try capture.start()
            }
            active = id
            timeout = Timer.scheduledTimer(withTimeInterval: 61, repeats: false) { [weak self] _ in self?.cancel() }
            reply(true, nil)
        } catch {
            cancel()
            reply(nil, "The Mac microphone could not start. Check Sound → Input or try the browser recorder in Work → Voice.")
        }
    }
}

/** The window's state, said to the page. */
func tell(_ web: WKWebView, fullscreen: Bool, fixed: Bool) {
    web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('holon:window', { detail: { fullscreen: \(fullscreen), fixed: \(fixed) } }))",
                           completionHandler: nil)
}

/** The page's way to PRE's own page, as an address. */
let engineAsk = "(function(){var a=document.getElementById('doorpre');if(!a||!a.getAttribute('href'))a=document.getElementById('door');return a&&a.getAttribute('href')?a.href:''})()"
func engineAddress(from answer: Any?) -> URL? {
    guard let text = answer as? String, let url = URL(string: text),
          ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
    return url
}

// ── PRE's own page, in a window beside the deck ────────────────────────────
//
// The deck's page keeps no connections of its own: the harness — PRE — has a
// page for those, for memory and the schedule, and the deck's page links to
// it. In this app that page opens in a second window, so adding a connection
// never leaves Holon. The window holds PRE's page and nothing else: any other
// address, and anything PRE's page opens in a new tab, goes to the person's
// browser.

final class EngineWindow: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let window: NSWindow
    let web: WKWebView
    let home: URL                         // PRE's address: what this window is for
    let unseen: Bool                      // the probe's: on no screen, and nothing handed to a browser
    private var asked: String? = nil      // which of PRE's pages was asked for last
    var sentOut: [String] = []
    var closed: (() -> Void)?
    var settled: ((String?) -> Void)?     // when the page has loaded (nil), or why it did not

    /** Settings alone are asked for with ?open=…: narrow enough, PRE's page shows that panel and nothing beside it. */
    static func part(of url: URL) -> String {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let part = items.first(where: { $0.name == "open" })?.value ?? ""
        return part.allSatisfy({ $0.isLetter }) ? part : ""
    }
    static func size(for url: URL) -> NSSize {
        let want = part(of: url).isEmpty ? NSSize(width: 1180, height: 820) : NSSize(width: 760, height: 860)
        let room = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        return NSSize(width: min(want.width, room.width - 40), height: min(want.height, room.height - 60))
    }
    static func title(for url: URL) -> String {
        let part = part(of: url)
        return part.isEmpty ? "PRE" : "PRE — " + part
    }

    init(_ url: URL, unseen: Bool = false) {
        home = url
        self.unseen = unseen
        window = NSWindow(contentRect: NSRect(origin: .zero, size: EngineWindow.size(for: url)),
                          styleMask: unseen ? [.borderless] : [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = night
        window.minSize = NSSize(width: 420, height: 480)
        // Beside the deck even when the deck fills the screen: not sent off to another desktop.
        window.collectionBehavior = [.fullScreenAuxiliary]
        if unseen {
            window.ignoresMouseEvents = true
            window.alphaValue = 0
            window.hasShadow = false
        }

        let config = WKWebViewConfiguration()
        config.websiteDataStore = unseen ? .nonPersistent() : .default()
        config.applicationNameForUserAgent = "Holon/1.0"
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let prefs = config.preferences
        if prefs.responds(to: Selector(("_setDeveloperExtrasEnabled:"))) { prefs.setValue(true, forKey: "developerExtrasEnabled") }
        web = WKWebView(frame: window.contentView!.bounds, configuration: config)
        web.autoresizingMask = [.width, .height]
        web.setValue(false, forKey: "drawsBackground")
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        window.delegate = self
        window.contentView!.addSubview(web)
        window.center()
    }

    /** Show this page of PRE's. Asked for again, the window comes forward as it is: what is half typed there stays. */
    func show(_ url: URL) {
        let part = EngineWindow.part(of: url)
        if asked != part || web.url == nil {
            if asked != nil { window.setContentSize(EngineWindow.size(for: url)) }
            asked = part
            window.title = EngineWindow.title(for: url)
            web.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
        } else if !part.isEmpty {
            // Apply a new deck palette in place. Rebuilding an open Connections
            // form here would discard any edits that have not been saved.
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let look = items.first(where: { $0.name == "holonLook" })?.value ?? ""
            let theme = look.range(of: "^[a-z][a-z0-9-]{0,31}$", options: .regularExpression) == nil ? "" : look
            web.evaluateJavaScript("""
                (() => {
                    if ('\(part)' === 'connections' && window.holonConnectionLook) {
                        window.holonConnectionLook('\(theme)');
                        const panel = document.getElementById('right-panel');
                        if (panel && !panel.classList.contains('hidden') && panel.querySelector('#settings-connections')) return true;
                    }
                    return window.Settings && typeof Settings.open === 'function' && (Settings.open('\(part)'), true);
                })()
                """, completionHandler: nil)
        }
        if unseen { window.orderFrontRegardless() } else { window.makeKeyAndOrderFront(nil) }
    }

    func outside(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) else { return }
        if unseen { sentOut.append(url.absoluteString) } else { NSWorkspace.shared.open(url) }
    }

    func windowWillClose(_ notification: Notification) {
        web.stopLoading()
        closed?()
    }

    // ── WKNavigationDelegate ──

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        // What the page puts in a frame of its own (an artifact, a preview) is the page's business.
        if let frame = action.targetFrame, !frame.isMainFrame { decisionHandler(.allow); return }
        let ours = url.scheme == "about" || sameSite(url, home)
        if ours && action.targetFrame != nil { decisionHandler(.allow); return }
        outside(url)                                  // another site, or a new tab of PRE's own
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        settled?(nil)
    }

    func failed(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        log("PRE's page did not load: \(error.localizedDescription)")
        settled?(error.localizedDescription)
        if unseen { return }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "PRE's page did not load"
        alert.informativeText = error.localizedDescription + "\n\nThe deck's page says whether its harness is up."
        alert.addButton(withTitle: "Close")
        alert.beginSheetModal(for: window) { _ in self.window.close() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // ── WKUIDelegate ──

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { outside(url) }      // signing in to a service happens in the person's browser
        return nil
    }

    // PRE's page has a microphone button of its own; nothing else there is given the microphone, and nothing the camera.
    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let asking = origin.port == 0 ? (origin.protocol == "https" ? 443 : 80) : origin.port
        let ours = frame.isMainFrame && origin.protocol == home.scheme && origin.host == home.host && asking == port(of: home)
        decisionHandler(ours && type == .microphone && !unseen ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        if unseen { completionHandler(); return }
        let alert = NSAlert()
        alert.messageText = "PRE"
        alert.informativeText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        if unseen { completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = "PRE"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        if unseen { completionHandler(nil); return }
        let alert = NSAlert()
        alert.messageText = "PRE"
        alert.informativeText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    // A file chosen for PRE's page (a document to attach, a key file to import).
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        if unseen { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
}

// ── the app ────────────────────────────────────────────────────────────────

final class HolonApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var cover: Cover!
    var cancelMic: (() -> Void)?
    var misses = 0
    var stopping = false
    var engine: EngineWindow?                      // PRE's own page, while its window is open
    lazy var words = PageWords { [weak self] said in self?.heard(said) }

    func applicationDidFinishLaunching(_ notification: Notification) {
        log("opened (\(opening.rawValue)) for \(pageURL.absoluteString)")
        buildMenus()
        buildWindow()
        bringUp()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { return true }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    // ── the window ──

    func buildWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Holon"
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = night
        window.minSize = NSSize(width: 720, height: 520)
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("HolonDeckWindow")

        let bounds = window.contentView!.bounds
        web = deckWebView(frame: bounds)
        web.configuration.userContentController.add(words, name: "holon")
        if #available(macOS 11.0, *) {
            #if canImport(ScreenCaptureKit) && compiler(>=5.9)
            if #available(macOS 14.0, *) {
                web.configuration.userContentController.addScriptMessageHandler(WindowShare(), contentWorld: .page, name: "holonWindowShare")
            }
            #endif
            let mic = MacMicrophone(web: web)
            cancelMic = { mic.cancel() }
        }
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isHidden = true
        window.contentView!.addSubview(web)
        cover = Cover(frame: bounds)
        cover.autoresizingMask = [.width, .height]
        window.contentView!.addSubview(cover)

        window.makeKeyAndOrderFront(nil)
        if !args.contains("--no-activate") { NSApp.activate(ignoringOtherApps: true) }
        if opening == .fullscreen || opening == .kiosk {
            DispatchQueue.main.async { self.window.toggleFullScreen(nil) }
        }
    }

    // A kiosk keeps the menu bar and the Dock away for good; full-screen lets them come when the pointer asks.
    func window(_ window: NSWindow, willUseFullScreenPresentationOptions proposed: NSApplication.PresentationOptions = []) -> NSApplication.PresentationOptions {
        return opening == .kiosk ? [.fullScreen, .hideDock, .hideMenuBar] : proposed
    }

    // ── what the page asks of its window ──

    // The page's full-screen control: a page in this web view cannot fill the
    // screen itself, so it asks, and is told how the window stands. A kiosk stays
    // a kiosk (the page is told the window is fixed, and offers nothing).
    func heard(_ said: [String: Any]) {
        if said["ask"] as? String == "window" { tellPage() }
        if said["do"] as? String == "fullscreen", opening != .kiosk { window.toggleFullScreen(nil) }
        if said["do"] as? String == "saveDeckFile", opening != .kiosk,
           web.url?.path == "/", let name = said["name"] as? String,
           let encoded = said["data"] as? String, encoded.utf8.count <= 35_000_000,
           let data = Data(base64Encoded: encoded), !data.isEmpty, data.count <= 25*1024*1024 {
            // Never accept a path from the renderer, replace an existing file,
            // or launch a download. The deck has already checked the digest.
            let save = NSSavePanel()
            save.title = "Save a verified Holon file"
            save.nameFieldStringValue = String((name as NSString).lastPathComponent.prefix(150))
            save.beginSheetModal(for: window) { outcome in
                guard outcome == .OK, let target = save.url else { return }
                do {
                    try data.write(to: target, options: .withoutOverwriting)
                    guard try Data(contentsOf: target) == data else { throw CocoaError(.fileWriteUnknown) }
                    NSWorkspace.shared.activateFileViewerSelecting([target])
                } catch {
                    let warning = NSAlert(error: error)
                    warning.messageText = "Could not verify a new copy. Check the destination and choose an unused name."
                    warning.runModal()
                }
            }
        }
        if said["do"] as? String == "webWindow", opening != .kiosk {
            let confirm = NSAlert()
            confirm.messageText = "Open Holon Web?"
            confirm.informativeText = "Open a separate deck window with an isolated browser. The first launch may install the Electron companion runtime."
            confirm.addButton(withTitle: "Open")
            confirm.addButton(withTitle: "Cancel")
            guard confirm.runModal() == .alertFirstButtonReturn else { return }
            Deck.run(["web"], say: { _ in }, done: { ok, _ in
                if !ok {
                    let alert = NSAlert()
                    alert.messageText = "Holon Web could not start"
                    alert.informativeText = "Check Node.js and npm, then run ./holon web from the checkout."
                    alert.runModal()
                }
            })
        }
    }

    func tellPage() {
        tell(web, fullscreen: window.styleMask.contains(.fullScreen), fixed: opening == .kiosk)
    }

    func windowDidEnterFullScreen(_ notification: Notification) { tellPage() }
    func windowDidExitFullScreen(_ notification: Notification) { tellPage() }

    func windowDidResignKey(_ notification: Notification) { cancelMic?() }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { cancelMic?() }

    // Closing the deck's window quits the app: PRE's page does not stay behind on its own.
    func windowWillClose(_ notification: Notification) {
        cancelMic?()
        engine?.window.close()
    }

    /** PRE's own page, in its window beside the deck: one window, brought forward when it is already open. */
    func showEngine(_ url: URL) {
        if engine == nil {
            let made = EngineWindow(url)
            made.closed = { [weak self] in self?.engine = nil }
            engine = made
            log("PRE's page opened in a window beside the deck")
        }
        engine?.show(url)
    }

    /** Send an address where it belongs: PRE's page beside the deck, the rest of the web to the person's browser. */
    func go(_ url: URL) {
        switch way(for: url) {
        case .beside: showEngine(url)
        case .outside: NSWorkspace.shared.open(url)
        case .here, .nowhere: break
        }
    }

    // ── the deck up, then its page ──

    func bringUp() {
        showCover("Looking for the deck…")
        Deck.answers { up in
            if up { self.load(); return }
            self.cover.say("Starting the deck…")
            Deck.run(["start"], say: { self.cover.say($0) }, done: { ok, why in
                if ok { self.load() } else { self.couldNot(why) }
            })
        }
    }

    func load() {
        if opening == .tab {                       // "in your usual browser": the deck is up, hand over
            NSWorkspace.shared.open(pageURL)
            NSApp.terminate(nil)
            return
        }
        web.load(URLRequest(url: pageURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
    }

    func showCover(_ text: String) {
        cover.say(text)
        cover.isHidden = false
        web.isHidden = true
    }

    func couldNot(_ why: String) {
        let reason = why.isEmpty ? "The deck could not be opened." : why
        showCover(reason)
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "The deck could not be opened"
        alert.informativeText = reason + "\n\nMore in " + logFile
        alert.addButton(withTitle: "Try Again")
        alert.addButton(withTitle: "Quit")
        alert.beginSheetModal(for: window) { answer in
            if answer == .alertFirstButtonReturn { self.misses = 0; self.bringUp() } else { NSApp.terminate(nil) }
        }
    }

    // ── WKNavigationDelegate ──

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        misses = 0
        web.isHidden = false
        cover.isHidden = true
        window.makeFirstResponder(web)             // the talk key works without a click first
        log("the page is showing")
        tellPage()
        web.evaluateJavaScript(engineAsk) { answer, _ in engineBase = engineAddress(from: answer) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        retry(after: error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        retry(after: error)
    }

    // The deck went away under the page (stopped, restarted, rebuilt): look for it again.
    func retry(after error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        misses += 1
        log("the page did not load (\(error.localizedDescription)); attempt \(misses)")
        if misses > 3 { couldNot("The deck's page did not load: \(error.localizedDescription)"); return }
        showCover("The deck is not answering — looking again…")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.bringUp() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        cancelMic?()
        log("the page's process ended; loading it again")
        bringUp()
    }

    // The window is for the deck. PRE's page opens beside it; a link in a reply opens in the person's browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if let policy = playerNavigation(action) { decisionHandler(policy); return }
        guard allowedLink(action) else { decisionHandler(.cancel); return }
        if way(for: url) == .here { decisionHandler(.allow); return }
        if action.targetFrame?.isMainFrame ?? true { go(url) }
        decisionHandler(.cancel)
    }

    // ── WKUIDelegate ──

    // A window the page opens itself (window.open) arrives here without passing the policy above.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if allowedLink(action), let url = action.request.url { go(url) }
        return nil
    }

    // Only a picker in our main dashboard may request a local attachment.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, let url = frame.request.url, way(for: url) == .here,
              let host = webView.window, host.isKeyWindow else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.beginSheetModal(for: host) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    // The microphone is for the deck's page alone. macOS asks the person once, for this app;
    // the page is not asked about again each time the talk key goes down.
    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let ours = isDeck(scheme: origin.protocol, host: origin.host, port: origin.port == 0 ? nil : origin.port)
        let camera = type == .camera && NSApp.isActive && webView.window?.isKeyWindow == true
        decisionHandler(ours && frame.isMainFrame && (type == .microphone || camera) ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "Holon"
        alert.informativeText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "Holon"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    // ── menus ──

    func buildMenus() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let sub = NSMenu(title: title)
            for item in items { sub.addItem(item) }
            let holder = NSMenuItem()
            holder.submenu = sub
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, mine: Bool = false) -> NSMenuItem {
            let it = NSMenuItem(title: title, action: action, keyEquivalent: key)
            it.keyEquivalentModifierMask = mods
            if mine { it.target = self }
            return it
        }

        menu("Holon", [
            item("About Holon", #selector(about), mine: true),
            .separator(),
            item("Hide Holon", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit Holon", #selector(NSApplication.terminate(_:)), "q"),
        ])
        // Without an Edit menu, ⌘C ⌘V ⌘X ⌘A do nothing in a web view.
        menu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        var view = [
            item("Reload", #selector(reload), "r", mine: true),
            .separator(),
            item("Actual Size", #selector(zoomReset), "0", mine: true),
            item("Zoom In", #selector(zoomIn), "+", mine: true),
            item("Zoom Out", #selector(zoomOut), "-", mine: true),
        ]
        if opening != .kiosk {
            view += [.separator(), item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])]
        }
        menu("View", view)
        menu("Deck", [
            item("New Conversation", #selector(newConversation), "n", mine: true),
            item("Connections…", #selector(openConnections), ",", mine: true),
            item("PRE’s Own Page…", #selector(openEngine), mine: true),
            .separator(),
            item("Open in Browser", #selector(openInBrowser), mine: true),
            .separator(),
            item("Stop the Deck and Quit…", #selector(stopDeck), mine: true),
        ])
        menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
        ])
        NSApp.mainMenu = main
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        let stop = NSMenuItem(title: "Stop the Deck and Quit…", action: #selector(stopDeck), keyEquivalent: "")
        stop.target = self
        menu.addItem(stop)
        return menu
    }

    @objc func reload() { if web.url == nil { bringUp() } else { web.reload() } }
    @objc func zoomReset() { web.pageZoom = 1 }
    @objc func zoomIn() { web.pageZoom = min(web.pageZoom + 0.1, 3) }
    @objc func zoomOut() { web.pageZoom = max(web.pageZoom - 0.1, 0.5) }
    @objc func openInBrowser() { NSWorkspace.shared.open(pageURL) }

    // Both are the page's own controls, reached from the menu bar: the page knows
    // which conversation it is in and where PRE keeps the connections.
    @objc func newConversation() {
        web.evaluateJavaScript("(function(){var b=document.getElementById('fresh');if(!b||b.disabled)return false;b.click();return true})()") { did, _ in
            if (did as? Bool) != true { NSSound.beep() }
        }
    }
    @objc func openConnections() { follow("door") }
    @objc func openEngine() { follow("doorpre") }
    /** One of the page's ways to PRE's page, by its name there. */
    func follow(_ link: String) {
        web.evaluateJavaScript("(function(){var a=document.getElementById('\(link)');return a&&a.getAttribute('href')?a.href:''})()") { href, _ in
            if let text = href as? String, !text.isEmpty, let url = URL(string: text) { self.go(url) } else { NSSound.beep() }
        }
    }

    @objc func about() {
        let alert = NSAlert()
        alert.messageText = "Holon"
        alert.informativeText = "The deck, in a window of its own.\n\n\(pageURL.absoluteString)\n\(holonRoot.isEmpty ? "(holon's folder is not known to this app)" : holonRoot)"
        alert.runModal()
    }

    @objc func stopDeck() {
        if stopping { return }
        let alert = NSAlert()
        alert.messageText = "Stop the deck?"
        alert.informativeText = "Its containers stop, and whatever it is doing with them. Opening Holon starts it again."
        alert.addButton(withTitle: "Stop and Quit")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        stopping = true
        showCover("Stopping the deck…")
        Deck.run(["stop"], say: { self.cover.say($0) }, done: { ok, why in
            self.stopping = false
            if ok { NSApp.terminate(nil) } else { self.couldNot(why) }
        })
    }
}

// ── the probe: the page in this app's web view, with no window to see ─────
//
// For the tests and for whoever changes the page: the deck's page had only
// ever been run in Chromium. This loads it in the same web view the app
// uses, off every screen, and reports what works there.

final class Probe: NSObject, WKNavigationDelegate, WKUIDelegate {
    let out: String
    let window: NSWindow
    let web: WKWebView
    var report: [String: Any] = [:]
    var deadline = Date().addingTimeInterval(40)
    var steps: [() -> Void] = []                   // what was asked for, in turn, after the first look
    var engine: EngineWindow?
    var filled = false                             // the window the page believes it is in: full-screen or not
    lazy var words = PageWords { [weak self] said in self?.heard(said) }

    init(out: String) {
        self.out = out
        // Nothing to see and nothing to click: the window is fully transparent
        // and lets the pointer through. It is on a screen all the same —
        // WebKit opens no microphone, not even a mock one, for a page that is
        // not showing.
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 900)
        let asked = (given("--size") ?? "").split(separator: "x").compactMap { Double($0) }
        let size = asked.count == 2 && asked[0] >= 200 && asked[1] >= 200 ? NSSize(width: asked[0], height: asked[1]) : NSSize(width: 1180, height: 820)
        window = NSWindow(contentRect: NSRect(origin: NSPoint(x: screen.minX, y: screen.minY), size: size),
                          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true
        window.alphaValue = 0
        window.hasShadow = false
        window.backgroundColor = night
        web = deckWebView(frame: window.contentView!.bounds, probing: true)
        super.init()
        web.configuration.userContentController.add(words, name: "holon")
        if #available(macOS 11.0, *), let path = given("--native-fixture") {
            _ = MacMicrophone(web: web, fixture: URL(fileURLWithPath: path))
        }
        web.navigationDelegate = self
        web.uiDelegate = self
        window.contentView!.addSubview(web)
        window.orderFrontRegardless()                 // shown, never made the key window
        report["url"] = pageURL.absoluteString
        web.load(URLRequest(url: pageURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { self.finish("the probe ran out of time") }
    }

    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        report["microphoneAskedOf"] = "\(origin.protocol)://\(origin.host):\(origin.port)"
        decisionHandler(type == .microphone ? .grant : .deny)
    }

    // What the page asks of its window is written down, and answered as a window
    // would answer — but no window changes: the probe only says it did.
    func heard(_ said: [String: Any]) {
        var line = ""
        if let ask = said["ask"] as? String { line = "ask " + ask }
        if let what = said["do"] as? String {
            line = "do " + what
            if what == "fullscreen" { filled = !filled }
        }
        report["window"] = (report["window"] as? [String] ?? []) + [line]
        tell(web, fullscreen: filled, fixed: args.contains("--fixed"))
    }

    // Where the app would send an address is written down here: nothing goes to a browser.
    func note(_ url: URL) {
        let key: String
        switch way(for: url) {
        case .beside: key = "beside"
        case .outside: key = "outside"
        case .here, .nowhere: return
        }
        report[key] = (report[key] as? [String] ?? []) + [url.absoluteString]
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if let policy = playerNavigation(action) { decisionHandler(policy); return }
        guard allowedLink(action) else { decisionHandler(.cancel); return }
        if way(for: url) == .here { decisionHandler(.allow); return }
        if action.targetFrame?.isMainFrame ?? true { note(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if allowedLink(action), let url = action.request.url { note(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish("the page did not load: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish("the page did not load: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // What goes wrong on the page, kept for the report.
        js("""
           window.__probe = { errors: [], keys: [], hints: [] };
           addEventListener("error", (e) => __probe.errors.push(String(e.message)));
           addEventListener("unhandledrejection", (e) => __probe.errors.push("rejection: " + String(e.reason)));
           document.addEventListener("securitypolicyviolation", (e) => __probe.errors.push("policy: " + e.violatedDirective + " " + e.blockedURI));
           for (const type of ["keydown", "keyup"]) addEventListener(type, (e) => __probe.keys.push(type + " " + e.code + (e.altKey ? " alt" : "")), true);
           setInterval(() => { const h = document.getElementById("talkhint"); const t = h ? h.textContent : ""; if (__probe.hints[__probe.hints.length - 1] !== t) __probe.hints.push(t); }, 60);
           true
           """) { _ in self.settle() }
    }

    func js(_ source: String, _ then: @escaping (Any?) -> Void) {
        web.evaluateJavaScript(source) { result, error in
            if let error = error { self.report["scriptError"] = error.localizedDescription }
            then(result)
        }
    }

    /** Wait until the page has reached the harness (or given up), then look. */
    func settle() {
        js("document.body && document.body.dataset.presence || ''") { result in
            let presence = result as? String ?? ""
            if presence == "listening" || Date() > self.deadline.addingTimeInterval(-25) { self.look(); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.settle() }
        }
    }

    func look() {
        js("""
           JSON.stringify({
             title: document.title,
             presence: document.body.dataset.presence || "",
             look: document.body.dataset.theme || "plain",
             hint: (document.getElementById("talkhint") || {}).textContent || "",
             platform: navigator.platform,
             agent: navigator.userAgent,
             secure: window.isSecureContext,
             mediaDevices: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
             recorder: typeof MediaRecorder === "function",
             audioContext: typeof (window.AudioContext || window.webkitAudioContext) === "function",
             icon: (document.querySelector('link[rel="icon"]') || {}).href || "",
             ears: window.holon ? window.holon.state().ears : null,
             session: window.holon ? window.holon.state().session : null,
             fresh: !!document.getElementById("fresh"),
             door: (document.getElementById("door") || {}).href || "",
             size: [innerWidth, innerHeight],
           })
           """) { result in
            if let text = result as? String, let data = text.data(using: .utf8),
               let page = try? JSONSerialization.jsonObject(with: data) { self.report["page"] = page }
            if args.contains("--door") { self.steps.append(self.door) }
            if args.contains("--full") { self.steps.append(self.full) }
            if given("--eval") != nil { self.steps.append(self.eval) }
            if args.contains("--talk") { self.steps.append(self.talk) }
            self.next()
        }
    }

    func next() {
        if steps.isEmpty { picture() } else { steps.removeFirst()() }
    }

    func plain(_ value: Any?) -> Any {
        guard let value = value else { return NSNull() }
        return JSONSerialization.isValidJSONObject([value]) ? value : String(describing: value)
    }

    /**
     * The way to PRE's connections, clicked as the page's own link: where does
     * the window send it? When that is beside the deck, PRE's page is loaded
     * as the app loads it — in its own window, here one nobody sees.
     */
    func door() {
        js(engineAsk) { answer in
            engineBase = engineAddress(from: answer)                // as the app learns it when the page has loaded
            self.js("(function(){var a=document.getElementById('door');if(!a||a.hidden)return false;a.click();return true})()") { did in
                self.report["doorClicked"] = (did as? Bool) ?? false
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                    guard let first = (self.report["beside"] as? [String])?.first, let url = URL(string: first) else { self.next(); return }
                    self.beside(url)
                }
            }
        }
    }

    func beside(_ url: URL) {
        let made = EngineWindow(url, unseen: true)
        engine = made
        var over = false
        let look: (String?) -> Void = { why in
            if over { return }
            over = true
            // A moment for the page to do what its address asked (open its settings).
            DispatchQueue.main.asyncAfter(deadline: .now() + (Double(given("--settle") ?? "") ?? 0.5)) {
                made.web.evaluateJavaScript("document.title") { title, _ in
                    var seen: [String: Any] = ["loaded": why == nil, "window": made.window.title, "title": title as? String ?? "",
                                               "size": [Int(made.web.bounds.width), Int(made.web.bounds.height)],
                                               "address": made.web.url?.absoluteString ?? "", "sentOut": made.sentOut]
                    if let why = why { seen["why"] = why }
                    let shoot = {
                        guard let shot = given("--shot-engine") else { self.report["engine"] = seen; self.next(); return }
                        made.web.takeSnapshot(with: nil) { image, _ in
                            if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                               let png = rep.representation(using: .png, properties: [:]) {
                                try? png.write(to: URL(fileURLWithPath: shot))
                                seen["shot"] = [rep.pixelsWide, rep.pixelsHigh]
                            }
                            self.report["engine"] = seen
                            self.next()
                        }
                    }
                    guard let source = given("--eval-engine") else { shoot(); return }
                    made.web.evaluateJavaScript(source) { said, error in
                        seen["eval"] = error == nil ? self.plain(said) : "error: " + error!.localizedDescription
                        shoot()
                    }
                }
            }
        }
        made.settled = look
        made.show(url)
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { look("PRE's page did not finish loading") }
    }

    /** The page's full-screen control, pressed twice: what it reads before, between and after. */
    func full() {
        let label = "(function(){var b=document.getElementById('yk-full');return b?(b.hidden?'(hidden) ':'')+b.textContent:null})()"
        let press = "(function(){var b=document.getElementById('yk-full');if(!b||b.hidden)return false;b.click();return true})()"
        var seen: [String: Any] = [:]
        js(label) { before in
            seen["before"] = self.plain(before)
            self.js(press) { did in
                seen["pressed"] = (did as? Bool) ?? false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    self.js(label) { after in
                        seen["after"] = self.plain(after)
                        self.js(press) { _ in
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                                self.js(label) { again in
                                    seen["again"] = self.plain(again)
                                    self.report["full"] = seen
                                    self.next()
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    func eval() {
        js(given("--eval") ?? "null") { said in
            self.report["eval"] = self.plain(said)
            self.next()
        }
    }

    /** The right-hand Option key, as a keyboard sends it: a change of modifiers, down or up. */
    func option(down: Bool) {
        let flags: NSEvent.ModifierFlags = down ? [.option, NSEvent.ModifierFlags(rawValue: 0x40)] : []
        guard let event = NSEvent.keyEvent(with: .flagsChanged, location: .zero, modifierFlags: flags,
                                           timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                           context: nil, characters: "", charactersIgnoringModifiers: "",
                                           isARepeat: false, keyCode: 61) else { return }
        web.flagsChanged(with: event)
    }

    func talk() {
        window.makeFirstResponder(web)
        option(down: true)
        let hold = Double(given("--hold") ?? "") ?? 1.6
        DispatchQueue.main.asyncAfter(deadline: .now() + hold) {
            self.option(down: false)
            self.heard(until: Date().addingTimeInterval(15))
        }
    }

    /** Wait for the page to finish with what was said. */
    func heard(until: Date) {
        js("""
           JSON.stringify({ state: window.holon ? window.holon.state().talk : "", box: document.getElementById("box").value,
                            keys: __probe.keys, hints: __probe.hints })
           """) { result in
            var talk: [String: Any] = [:]
            if let text = result as? String, let data = text.data(using: .utf8),
               let got = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { talk = got }
            let busy = (talk["state"] as? String ?? "") != "idle"
            let hints = talk["hints"] as? [String] ?? []
            let started = hints.contains { $0.contains("hearing") || $0.contains("opening") }
            if (busy || !started) && Date() < until {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.heard(until: until) }
                return
            }
            // A moment more: the words land (or are sent) just after the state goes idle.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                self.js("JSON.stringify({ box: document.getElementById('box').value, hints: __probe.hints, keys: __probe.keys })") { again in
                    if let text = again as? String, let data = text.data(using: .utf8),
                       let got = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { talk.merge(got) { _, new in new } }
                    self.report["talk"] = talk
                    self.next()
                }
            }
        }
    }

    func picture() {
        guard let shot = given("--shot") else { finish(nil); return }
        web.takeSnapshot(with: nil) { image, error in
            if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
               let png = rep.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: shot))
                self.report["shot"] = [rep.pixelsWide, rep.pixelsHigh]
            } else {
                self.report["shotError"] = error?.localizedDescription ?? "no picture"
            }
            self.finish(nil)
        }
    }

    var finished = false
    func finish(_ failure: String?) {
        if finished { return }
        finished = true
        js("JSON.stringify(window.__probe ? __probe.errors : [])") { result in
            if let text = result as? String, let data = text.data(using: .utf8),
               let errors = try? JSONSerialization.jsonObject(with: data) { self.report["errors"] = errors }
            if let failure = failure { self.report["failure"] = failure }
            let data = (try? JSONSerialization.data(withJSONObject: self.report, options: [.prettyPrinted, .sortedKeys])) ?? Data("{}".utf8)
            if self.out == "-" { FileHandle.standardOutput.write(data + Data([0x0a])) } else { try? data.write(to: URL(fileURLWithPath: self.out)) }
            exit(failure == nil ? 0 : 1)
        }
    }
}

// ── main ───────────────────────────────────────────────────────────────────

if args.contains("--where") {
    let found = !launcher.isEmpty && fm.isExecutableFile(atPath: launcher)
    print("holon: \(holonRoot.isEmpty ? "(not known)" : holonRoot)")
    print("launcher: \(launcher.isEmpty ? "(none)" : launcher) (\(found ? "found" : "missing"))")
    print("page: \(pageURL.absoluteString)")
    print("opens: \(opening.rawValue)")
    print("log: \(logFile)")
    exit(found ? 0 : 1)
}

if args.contains("--bring-up") {
    Deck.answers { up in
        if up { print("the deck is up"); exit(0) }
        Deck.run(["start"], say: { print($0) }, done: { ok, why in
            if !ok { print("could not: " + why) }
            exit(ok ? 0 : 1)
        })
    }
    RunLoop.main.run()
}

let app = NSApplication.shared
if let out = given("--probe") {
    app.setActivationPolicy(.accessory)          // no Dock icon, nothing brought to the front
    let probe = Probe(out: out)
    withExtendedLifetime(probe) { app.run() }
} else {
    app.setActivationPolicy(.regular)
    let delegate = HolonApp()
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
