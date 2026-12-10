import Foundation
import Observation

enum ListFilter: String, CaseIterable, Identifiable {
    case active, resolved, all
    var id: String { rawValue }
    var label: String {
        switch self {
        case .active: "المفتوحة"
        case .resolved: "المحلولة"
        case .all: "الكل"
        }
    }
}

/// App-wide state: session, server data, filters and the actions the screens call.
@MainActor
@Observable
final class AppModel {
    private(set) var signedIn: Bool
    var serverURL: String {
        didSet { UserDefaults.standard.set(serverURL, forKey: "serverURL") }
    }
    var autoRefresh: Bool {
        didSet { UserDefaults.standard.set(autoRefresh, forKey: "autoRefresh") }
    }

    private(set) var status: AppStatus?
    private(set) var issues: [String: Issue] = [:]
    private(set) var lastScan: ScanInfo?
    private(set) var me: Me?
    private(set) var loaded = false
    private(set) var scanning = false
    var errorMessage: String?
    var toast: String?

    var filter: ListFilter = .active
    var severity: Severity?
    var category: String?
    var query = ""

    private let api: APIClient

    init() {
        let saved = UserDefaults.standard.string(forKey: "serverURL") ?? APIClient.defaultBaseURL.absoluteString
        serverURL = saved
        autoRefresh = UserDefaults.standard.object(forKey: "autoRefresh") as? Bool ?? true
        let token = Keychain.read()
        signedIn = token != nil
        api = APIClient(baseURL: URL(string: saved) ?? APIClient.defaultBaseURL, token: token)
    }

    // MARK: - Derived data

    var all: [Issue] { Array(issues.values) }
    var active: [Issue] { all.filter { $0.status.isActive } }
    var resolvedCount: Int { all.filter { $0.status == .resolved }.count }

    var healthScore: Int {
        let penalty = active.reduce(0.0) { sum, issue in
            switch issue.severity {
            case .critical: sum + 18
            case .high: sum + 7
            case .medium: sum + 2
            case .low: sum + 0.5
            }
        }
        return max(0, min(100, Int((100 - penalty).rounded())))
    }

    var mood: String {
        switch healthScore {
        case 80...: "النظام بصحة ممتازة"
        case 55...: "النظام بخير مع ملاحظات"
        case 30...: "النظام يحتاج انتباه"
        default: "النظام تحت ضغط، ابدأ بالأعلى خطورة"
        }
    }

    func count(_ severity: Severity) -> Int { active.filter { $0.severity == severity }.count }

    var categories: [(key: String, count: Int)] {
        Dictionary(grouping: active, by: \.category)
            .map { (key: $0.key, count: $0.value.count) }
            .sorted { $0.count > $1.count }
    }

    var visible: [Issue] {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        return all
            .filter { severity == nil || $0.severity == severity }
            .filter { category == nil || $0.category == category }
            .filter {
                switch filter {
                case .active: $0.status.isActive
                case .resolved: $0.status == .resolved
                case .all: true
                }
            }
            .filter { needle.isEmpty || $0.title.lowercased().contains(needle) || $0.samples.contains { $0.lowercased().contains(needle) } }
            .sorted {
                if $0.severity.rank != $1.severity.rank { return $0.severity.rank > $1.severity.rank }
                if $0.count != $1.count { return $0.count > $1.count }
                return $0.lastSeen > $1.lastSeen
            }
    }

    func grafanaLink(for issue: Issue) -> URL? {
        guard let base = status?.grafanaUrl, var parts = URLComponents(string: base) else { return nil }
        var items = (parts.queryItems ?? []).filter { $0.name != "var-search" }
        items.append(URLQueryItem(name: "var-search", value: issue.searchKey))
        parts.queryItems = items
        return parts.url
    }

    var baseURL: URL { api.baseURL }

    // MARK: - Session

    func applyServerURL() {
        let trimmed = serverURL.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if let url = URL(string: trimmed), url.scheme?.hasPrefix("http") == true {
            api.baseURL = url
            serverURL = trimmed
        }
    }

    func completeSignIn(token: String) {
        Keychain.save(token)
        api.token = token
        signedIn = true
        errorMessage = nil
    }

    func signIn(code: String) async {
        applyServerURL()
        do {
            completeSignIn(token: try await api.signIn(code: code))
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func signOut() async {
        await api.signOut()
        Keychain.delete()
        api.token = nil
        signedIn = false
        status = nil
        issues = [:]
        lastScan = nil
        me = nil
        loaded = false
    }

    // MARK: - Data

    /// Loads status and tasks; `scan` asks the server to read Grafana again first.
    func refresh(scan: Bool) async {
        guard signedIn else { return }
        if scan { scanning = true }
        defer { scanning = false }
        do {
            async let statusCall = api.status()
            let store = scan ? try await api.scan() : try await api.tasks()
            let previous = Set(issues.keys)
            apply(store)
            status = try await statusCall
            if loaded {
                let added = Set(store.tasks.keys).subtracting(previous).count
                if added > 0 { toast = "ظهرت \(added) مشكلة جديدة" }
            }
            loaded = true
            errorMessage = nil
            if me == nil { me = try? await api.me() }
        } catch APIError.unauthorized {
            await signOut()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func apply(_ store: StorePayload) {
        issues = store.tasks
        lastScan = store.lastScan
    }

    func setStatus(_ issue: Issue, _ next: IssueStatus) async {
        do {
            let updated = try await api.setStatus(issue.id, next)
            issues[updated.id] = updated
            toast = switch next {
            case .resolved: "تم تعليمها كمحلولة"
            case .inProgress: "صارت قيد الحل"
            case .ignored: "تم تجاهلها"
            case .open: "أعيد فتحها"
            }
        } catch APIError.unauthorized {
            await signOut()
        } catch {
            toast = error.localizedDescription
        }
    }

    func requestPlan(_ issue: Issue) async throws {
        do {
            let updated = try await api.requestPlan(issue.id)
            issues[updated.id] = updated
            toast = "خطة الحل جاهزة"
        } catch APIError.unauthorized {
            await signOut()
        }
    }
}
