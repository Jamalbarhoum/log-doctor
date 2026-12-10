import Foundation

/// Mirrors the JSON returned by the Log Doctor web API (src/lib/types.ts).

enum Severity: String, Codable, CaseIterable, Hashable {
    case critical, high, medium, low

    var label: String {
        switch self {
        case .critical: "حرج"
        case .high: "عالي"
        case .medium: "متوسط"
        case .low: "منخفض"
        }
    }

    var rank: Int {
        switch self {
        case .critical: 4
        case .high: 3
        case .medium: 2
        case .low: 1
        }
    }
}

enum IssueStatus: String, Codable, CaseIterable, Hashable {
    case open
    case inProgress = "in_progress"
    case resolved
    case ignored

    var label: String {
        switch self {
        case .open: "جديد"
        case .inProgress: "قيد الحل"
        case .resolved: "محلول"
        case .ignored: "متجاهل"
        }
    }

    var isActive: Bool { self == .open || self == .inProgress }
}

struct CodeChange: Codable, Hashable {
    let file: String
    let change: String
}

struct AiPlan: Codable, Hashable {
    let summary: String
    let rootCause: String
    let impact: String
    let steps: [String]
    let codeChanges: [CodeChange]
    let verification: [String]
    let confidence: String
    let model: String
    let createdAt: Double

    var confidenceLabel: String {
        switch confidence {
        case "high": "عالية"
        case "medium": "متوسطة"
        default: "منخفضة"
        }
    }
}

struct FixSession: Codable, Hashable {
    let state: String
    let branch: String
    let prUrl: String?
    let error: String?
}

/// A tracked problem ("task" on the web side; renamed to avoid clashing with Swift's `Task`).
struct Issue: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let category: String
    let severity: Severity
    let level: String
    let count: Int
    let firstSeen: Double
    let lastSeen: Double
    let containers: [String]
    let endpoint: String?
    let httpStatus: Int?
    let searchKey: String
    let samples: [String]
    let timeline: [Int]
    var status: IssueStatus
    let totalSeen: Int
    let regressed: Bool?
    let aiPlan: AiPlan?
    let fix: FixSession?

    var lastSeenDate: Date { Date(timeIntervalSince1970: lastSeen / 1000) }
    var firstSeenDate: Date { Date(timeIntervalSince1970: firstSeen / 1000) }
    var isLive: Bool { count > 0 && Date().timeIntervalSince(lastSeenDate) < 5 * 60 }
}

struct ScanInfo: Codable, Hashable {
    let at: Double
    let source: String
    let query: String
    let linesRead: Int
    let error: String?

    var date: Date { Date(timeIntervalSince1970: at / 1000) }
    var isDemo: Bool { source == "demo" }
}

struct StorePayload: Codable {
    let tasks: [String: Issue]
    let lastScan: ScanInfo?
}

struct AppStatus: Codable, Hashable {
    let grafana: Bool
    let grafanaUrl: String
    let host: String
    let window: String
    let ai: Bool
    let repo: String?
    let baseBranch: String
    let persistent: Bool
    let `protected`: Bool
    let google: Bool?
    let membership: Bool?
}

struct Me: Codable, Hashable {
    let via: String
    let email: String?
    let name: String?
    let picture: String?
}
