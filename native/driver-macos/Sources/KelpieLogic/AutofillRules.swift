import Foundation

/// input.autofill (PLAN §5.2): the one keystroke Kelpie may send while a password field holds secure
/// input. It presses a password manager's own fill shortcut in a browser; the manager fills the page
/// itself, so nothing is typed and the driver never sees the password. Pure: the runtime decides with it.
public enum AutofillRules {
    /// The managers and their default browser fill shortcuts. Fixed: core cannot pass a combo.
    public static let combos: [String: String] = [
        "1password": "cmd+backslash", // 1Password's Autofill (Universal Autofill, desktop app)
        "bitwarden": "cmd+shift+l", // Bitwarden extension: autofill the last used login
    ]

    /// Browsers the shortcut may be pressed in (the front app). Prefix matches cover channels (Chrome Canary, Edge Beta).
    public static let browserBundlePrefixes: [String] = [
        "com.apple.safari", "com.apple.safaritechnologypreview", "com.google.chrome", "org.chromium.chromium",
        "org.mozilla.firefox", "org.mozilla.nightly", "com.microsoft.edgemac", "com.brave.browser",
        "company.thebrowser.browser", "company.thebrowser.dia", "com.vivaldi.vivaldi", "com.operasoftware.opera",
        "app.zen-browser.zen", "com.kagi.kagimacos",
    ]

    public static func isBrowser(bundleId: String?) -> Bool {
        guard let b = bundleId?.lowercased() else { return false }
        return browserBundlePrefixes.contains { b == $0 || b.hasPrefix($0 + ".") }
    }

    /// Why autofill may not run now, or nil. `secureOwnerIsFront`: secure input is held by the front app
    /// (its own password field), which is the case autofill exists for; any other holder is refused.
    public static func refusal(frontBundleId: String?, secureInputHeld: Bool, secureOwnerIsFront: Bool) -> String? {
        guard isBrowser(bundleId: frontBundleId) else { return "autofill works only with a web browser in front" }
        if secureInputHeld && !secureOwnerIsFront { return "another app holds secure input" }
        return nil
    }
}
