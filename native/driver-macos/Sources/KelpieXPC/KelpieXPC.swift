import Foundation
import Security

/// Identity constants shared by the driver and the bridge.
public enum KelpieIdentity {
    public static let machService = "com.kelpie.driver"
    public static let driverBundleId = "com.kelpie.driver"
    public static let appBundleId = "com.kelpie.app"
    public static let bridgeIdentifier = "com.kelpie.bridge"
    public static let teamID = "9JX6P6RFB6"
    /// Both ends of the XPC connection require the peer to be signed by Kelpie's team.
    public static let peerRequirement = "anchor apple generic and certificate leaf[subject.OU] = \"9JX6P6RFB6\""
    public static let version = "0.1.0"
    public static let protocolVersion = 1
    /// Debug override: skip peer pinning. Only honoured when the running binary is ad-hoc signed.
    public static let insecureDevEnv = "KELPIE_DRIVER_INSECURE_DEV"
    /// Tag placed in `eventSourceUserData` of every event the driver posts ("KELP").
    public static let eventTag: Int64 = 0x4B45_4C50
}

/// Driver side: core → driver requests. JSON in, JSON out.
@objc public protocol KelpieDriverXPCProtocol {
    func call(_ request: Data, reply: @escaping (Data) -> Void)
}

/// Client side: driver → core events, exported by each client connection.
@objc public protocol KelpieClientXPCProtocol {
    func event(_ data: Data)
}

public enum CodeSigning {
    public struct SelfInfo {
        public var teamID: String?
        public var identifier: String?
        public var isAdhoc: Bool
    }

    /// Reads this process's own code signature.
    public static func selfInfo() -> SelfInfo {
        var code: SecCode?
        guard SecCodeCopySelf(SecCSFlags(), &code) == errSecSuccess, let code else {
            return SelfInfo(teamID: nil, identifier: nil, isAdhoc: true)
        }
        var staticCode: SecStaticCode?
        guard SecCodeCopyStaticCode(code, SecCSFlags(), &staticCode) == errSecSuccess, let staticCode else {
            return SelfInfo(teamID: nil, identifier: nil, isAdhoc: true)
        }
        var info: CFDictionary?
        let flags = SecCSFlags(rawValue: kSecCSSigningInformation)
        guard SecCodeCopySigningInformation(staticCode, flags, &info) == errSecSuccess,
              let dict = info as? [String: Any]
        else {
            return SelfInfo(teamID: nil, identifier: nil, isAdhoc: true)
        }
        let team = dict[kSecCodeInfoTeamIdentifier as String] as? String
        let ident = dict[kSecCodeInfoIdentifier as String] as? String
        let csFlags = (dict[kSecCodeInfoFlags as String] as? NSNumber)?.uint32Value ?? 0
        let adhocFlag: UInt32 = 0x0002 // kSecCodeSignatureAdhoc
        let adhoc = (csFlags & adhocFlag) != 0 || team == nil
        return SelfInfo(teamID: team, identifier: ident, isAdhoc: adhoc)
    }

    /// Whether peers must be pinned to Kelpie's team. Pinning is skipped only when
    /// KELPIE_DRIVER_INSECURE_DEV=1 *and* this binary is ad-hoc signed.
    public static func shouldPinPeer(environment: [String: String] = ProcessInfo.processInfo.environment) -> (pin: Bool, reason: String) {
        let wantsInsecure = environment[KelpieIdentity.insecureDevEnv] == "1"
        let me = selfInfo()
        if wantsInsecure {
            if me.isAdhoc { return (false, "insecure dev override active (ad-hoc signed build)") }
            return (true, "\(KelpieIdentity.insecureDevEnv) ignored: binary is signed by team \(me.teamID ?? "?")")
        }
        return (true, "peer pinned to team \(KelpieIdentity.teamID)")
    }
}

/// Small helper shared by the driver's stdio mode and the bridge: serialized line output.
public final class LineWriter {
    private let lock = NSLock()
    private let handle: FileHandle

    public init(handle: FileHandle = .standardOutput) {
        self.handle = handle
    }

    public func write(_ data: Data) {
        var line = data
        // Never let an embedded newline break framing.
        if line.contains(0x0A) { line = Data(line.filter { $0 != 0x0A }) }
        line.append(0x0A)
        lock.lock()
        defer { lock.unlock() }
        do {
            try handle.write(contentsOf: line)
        } catch {
            // Reader went away (EPIPE). Nothing sensible to do but stop.
            exit(0)
        }
    }

    public func write(json: Any) {
        if let d = try? JSONSerialization.data(withJSONObject: json, options: [.withoutEscapingSlashes]) { write(d) }
    }
}
