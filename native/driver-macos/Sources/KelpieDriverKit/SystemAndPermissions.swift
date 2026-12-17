import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import IOKit.hid

// MARK: system.info

enum SystemInfo {
    static func sysctlString(_ name: String) -> String? {
        var size = 0
        guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return nil }
        var buf = [CChar](repeating: 0, count: size)
        guard sysctlbyname(name, &buf, &size, nil, 0) == 0 else { return nil }
        return String(cString: buf)
    }

    static func sysctlInt(_ name: String) -> Int? {
        var value: Int64 = 0
        var size = MemoryLayout<Int64>.size
        guard sysctlbyname(name, &value, &size, nil, 0) == 0 else {
            var v32: Int32 = 0
            var s32 = MemoryLayout<Int32>.size
            guard sysctlbyname(name, &v32, &s32, nil, 0) == 0 else { return nil }
            return Int(v32)
        }
        if size == MemoryLayout<Int32>.size { return Int(Int32(truncatingIfNeeded: value)) }
        return Int(value)
    }

    static func osVersionString() -> String {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        return v.patchVersion > 0 ? "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)" : "\(v.majorVersion).\(v.minorVersion)"
    }

    static func info() -> [String: Any] {
        var out: [String: Any] = [
            "chip": sysctlString("machdep.cpu.brand_string") ?? "Unknown",
            "memBytes": sysctlInt("hw.memsize") ?? Int(ProcessInfo.processInfo.physicalMemory),
            "osVersion": osVersionString(),
            "cpuCores": sysctlInt("hw.physicalcpu") ?? ProcessInfo.processInfo.processorCount,
        ]
        if let p = sysctlInt("hw.perflevel0.physicalcpu"), p > 0 { out["pCores"] = p }
        return out
    }
}

// MARK: permissions.*

enum Permissions {
    static func accessibility() -> Bool { AXIsProcessTrusted() }
    static func screenRecording() -> Bool { CGPreflightScreenCaptureAccess() }
    static func inputMonitoring() -> Bool { IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) == kIOHIDAccessTypeGranted }

    static func status() -> [String: Any] {
        ["accessibility": accessibility(), "screenRecording": screenRecording(), "inputMonitoring": inputMonitoring()]
    }

    static let kinds = ["accessibility", "screenRecording", "inputMonitoring", "automation", "microphone"]

    static func settingsURL(_ kind: String) -> URL? {
        let anchor: String
        switch kind {
        case "accessibility": anchor = "Privacy_Accessibility"
        case "screenRecording": anchor = "Privacy_ScreenCapture"
        case "inputMonitoring": anchor = "Privacy_ListenEvent"
        case "automation": anchor = "Privacy_Automation"
        case "microphone": anchor = "Privacy_Microphone"
        default: return nil
        }
        return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)")
    }

    static func open(_ kind: String) -> Bool {
        guard let url = settingsURL(kind) else { return false }
        return onMain { NSWorkspace.shared.open(url) }
    }

    /// Triggers the system prompt where macOS has one; otherwise opens Settings.
    static func request(_ kind: String) -> Bool {
        switch kind {
        case "accessibility":
            if accessibility() { return true }
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(opts)
            return true
        case "screenRecording":
            if screenRecording() { return true }
            // Shows the prompt the first time; afterwards macOS only lists the app in Settings.
            if !CGRequestScreenCaptureAccess() { _ = open(kind) }
            return true
        case "inputMonitoring":
            if inputMonitoring() { return true }
            if !IOHIDRequestAccess(kIOHIDRequestTypeListenEvent) { _ = open(kind) }
            return true
        case "automation":
            // Ask for System Events (used by the vetted dark-mode script). Runs off-queue: it can block on the prompt.
            DispatchQueue.global(qos: .userInitiated).async {
                let status = Automation.requestSystemEvents(ask: true)
                if status != noErr { _ = open("automation") }
            }
            return true
        default:
            return open(kind)
        }
    }
}

enum Automation {
    /// AEDeterminePermissionToAutomateTarget against System Events. Launches it if needed.
    static func requestSystemEvents(ask: Bool) -> OSStatus {
        let bundle = "com.apple.systemevents"
        if NSRunningApplication.runningApplications(withBundleIdentifier: bundle).isEmpty,
           let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) {
            let cfg = NSWorkspace.OpenConfiguration()
            cfg.activates = false
            let sem = DispatchSemaphore(value: 0)
            NSWorkspace.shared.openApplication(at: url, configuration: cfg) { _, _ in sem.signal() }
            _ = sem.wait(timeout: .now() + 5)
        }
        var addr = AEAddressDesc()
        let bytes = Array(bundle.utf8)
        let created = bytes.withUnsafeBufferPointer { buf in
            AECreateDesc(DescType(typeApplicationBundleID), buf.baseAddress, buf.count, &addr)
        }
        guard created == noErr else { return OSStatus(created) }
        defer { AEDisposeDesc(&addr) }
        return AEDeterminePermissionToAutomateTarget(&addr, AEEventClass(typeWildCard), AEEventID(typeWildCard), ask)
    }
}
