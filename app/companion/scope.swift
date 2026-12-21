// One AX session, bound to the original process, window and control objects.
import AppKit
import ApplicationServices
import Foundation

let owner = pid_t(CommandLine.arguments.last!) ?? -1
typealias Element = AXUIElement
func attr(_ node: Element, _ key: String) -> AnyObject? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, key as CFString, &value) == .success else { return nil }
    return value
}
func children(_ node: Element, _ key: String) -> [Element] {
    var value: CFArray?
    guard AXUIElementCopyAttributeValues(node, key as CFString, 0, 128, &value) == .success else { return [] }
    return value as? [Element] ?? []
}
func string(_ node: Element, _ key: String) -> String {
    attr(node,key) as? String ?? ""
}
struct Window {
    let app: NSRunningApplication
    let window: Element
    let title: String
    var label: String { "\(app.localizedName ?? "App") (\(app.processIdentifier)) · \(title)" }
    func valid() -> Bool {
        guard !app.isTerminated, title == string(window,"AXTitle"),
              (attr(window,"AXMinimized") as? Bool) != true else { return false }
        return children(AXUIElementCreateApplication(app.processIdentifier),"AXWindows").contains { CFEqual($0,window) }
    }
}
struct Control: Equatable {
    let node: Element
    let label: String
    let action: String
    let value: String
    static func ==(a: Control,b: Control) -> Bool {
        CFEqual(a.node,b.node) && a.label == b.label && a.action == b.action && a.value == b.value
    }
}
func windows() -> [Window] {
    var choices: [Window] = []
    for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular && app.processIdentifier != owner {
        let root = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(root, 0.4)
        for node in children(root,"AXWindows") {
            let title = string(node,"AXTitle")
            guard !title.isEmpty, title.utf16.count <= 360, (attr(node,"AXMinimized") as? Bool) != true else { continue }
            choices.append(Window(app:app,window:node,title:title))
            if choices.count >= 120 { return choices }
        }
    }
    return choices
}
func control(_ node: Element, _ role: String) -> Control? {
    guard ["AXTextField","AXTextArea","AXButton","AXCheckBox","AXRadioButton","AXLink","AXPopUpButton","AXDisclosureTriangle"].contains(role),
          attr(node,"AXEnabled") as? Bool == true else { return nil }
    let label = ["AXTitle","AXDescription","AXPlaceholderValue"].lazy.map { string(node,$0) }.first { !$0.isEmpty } ?? ""
    guard !label.isEmpty, label.utf16.count <= 256 else { return nil }
    if role == "AXTextField" || role == "AXTextArea" {
        var settable = DarwinBoolean(false)
        guard AXUIElementIsAttributeSettable(node,kAXValueAttribute as CFString,&settable) == .success, settable.boolValue,
              let value = attr(node,"AXValue") as? String, value.utf16.count <= 4096 else { return nil }
        return Control(node:node,label:label,action:"replace",value:value)
    }
    var actions: CFArray?
    guard AXUIElementCopyActionNames(node,&actions) == .success, (actions as? [String])?.contains("AXPress") == true else { return nil }
    if role == "AXCheckBox", let old = attr(node,"AXValue") as? NSNumber {
        return Control(node:node,label:label,action:"toggle",value:old.stringValue)
    }
    return Control(node:node,label:label,action:"press",value:"")
}
func snapshot(_ target: Window) -> [Control]? {
    guard target.valid() else { return nil }
    var stack = [target.window], rows: [Control] = []
    for _ in 0..<900 {
        guard let node = stack.popLast(), rows.count < 120 else { break }
        let role = string(node,"AXRole")
        if (role == "AXWindow" && !CFEqual(node,target.window)) || string(node,"AXSubrole") == "AXSecureTextField" ||
            attr(node,"AXProtectedContent") as? Bool == true { continue }
        var pid: pid_t = -1
        guard AXUIElementGetPid(node,&pid) == .success, pid == target.app.processIdentifier else { continue }
        if let item = control(node,role) { rows.append(item) }
        stack.append(contentsOf:children(node,"AXChildren").reversed())
    }
    return rows
}
func dispatch(_ item: Control, _ text: String) -> Bool {
    if item.action == "replace" {
        guard AXUIElementSetAttributeValue(item.node,kAXValueAttribute as CFString,text as CFString) == .success else { return false }
    } else {
        guard AXUIElementPerformAction(item.node,kAXPressAction as CFString) == .success, item.action == "toggle" else { return false }
    }
    for _ in 0..<6 {
        Thread.sleep(forTimeInterval:0.05)
        if let current = control(item.node,string(item.node,"AXRole")),
           current.label == item.label, current.action == item.action,
           item.action == "replace" ? current.value == text : current.value != item.value { return true }
    }
    return false
}
func send(_ data: [String:Any]) {
    if let bytes = try? JSONSerialization.data(withJSONObject:data) {
        FileHandle.standardOutput.write(bytes + Data([10]))
    }
}
var choices: [Window] = [], selected: Window?, controls: [Control] = []
while let line = readLine(), let req = try? JSONSerialization.jsonObject(with:Data(line.utf8)) as? [String:Any] {
    guard AXIsProcessTrusted() else { send(["error":"permission"]); break }
    let index = req["index"] as? Int ?? -1
    let op = req["op"] as? String
    if op == "list" {
        choices = windows()
        send(["windows":choices.map { ["label":$0.label] }])
    } else if op == "select", choices.indices.contains(index), let rows = snapshot(choices[index]) {
        selected = choices[index]
        controls = rows
        send(["controls":rows.map { ["label":$0.label,"action":$0.action] }])
    } else if op == "apply", let window = selected, controls.indices.contains(index),
              let text = req["text"] as? String, let until = req["expires"] as? Double,
              let fresh = snapshot(window), fresh == controls, window.valid(),
              Date().timeIntervalSince1970*1000 < until {
        send(["verified":dispatch(fresh[index],text)])
        break
    } else { send(["error":"stale"]); break }
}
