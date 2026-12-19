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
//         --talk                 hold the talk key as a keyboard would, and report
//         --hold <seconds>       … for this long (1.6)
//         --shot <png>           save a picture of the page
//
// The app brings the deck up when it is down (`holon start`), shows what
// holon says while it does, and puts a failure in front of the person who
// clicked. Closing the window quits the app; the deck keeps running.
//
// Compile: swiftc -swift-version 5 -O -o holon holon-window.swift -framework Cocoa -framework WebKit

import Cocoa
import WebKit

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

// ── the app ────────────────────────────────────────────────────────────────

final class HolonApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var cover: Cover!
    var misses = 0
    var stopping = false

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
        log("the page's process ended; loading it again")
        bringUp()
    }

    // The window is for the deck. A link in a reply opens in the person's browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "about" || isDeck(scheme: url.scheme, host: url.host, port: url.port) { decisionHandler(.allow); return }
        if action.targetFrame?.isMainFrame ?? true { openOutside(url) }
        decisionHandler(.cancel)
    }

    func openOutside(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) else { return }
        NSWorkspace.shared.open(url)
    }

    // ── WKUIDelegate ──

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    // The microphone is for the deck's page alone. macOS asks the person once, for this app;
    // the page is not asked about again each time the talk key goes down.
    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let ours = isDeck(scheme: origin.protocol, host: origin.host, port: origin.port == 0 ? nil : origin.port)
        decisionHandler(ours && type == .microphone ? .grant : .deny)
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

    init(out: String) {
        self.out = out
        // Nothing to see and nothing to click: the window is fully transparent
        // and lets the pointer through. It is on a screen all the same —
        // WebKit opens no microphone, not even a mock one, for a page that is
        // not showing.
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 900)
        window = NSWindow(contentRect: NSRect(x: screen.minX, y: screen.minY, width: 1180, height: 820),
                          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true
        window.alphaValue = 0
        window.hasShadow = false
        window.backgroundColor = night
        web = deckWebView(frame: window.contentView!.bounds, probing: true)
        super.init()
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
             size: [innerWidth, innerHeight],
           })
           """) { result in
            if let text = result as? String, let data = text.data(using: .utf8),
               let page = try? JSONSerialization.jsonObject(with: data) { self.report["page"] = page }
            if args.contains("--talk") { self.talk() } else { self.picture() }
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
                    self.picture()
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
