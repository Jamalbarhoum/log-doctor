import Foundation

enum APIError: LocalizedError {
    case unauthorized
    case server(String)
    case network(String)

    var errorDescription: String? {
        switch self {
        case .unauthorized: "انتهت الجلسة، سجّل دخول مرة ثانية."
        case .server(let message): message
        case .network(let message): "تعذّر الاتصال بالخادم: \(message)"
        }
    }
}

/// Talks to the Log Doctor web API with the session token as a Bearer header.
final class APIClient: @unchecked Sendable {
    static let defaultBaseURL = URL(string: "https://log-doctor-eight.vercel.app")!

    var baseURL: URL
    var token: String?
    private let session: URLSession
    private let decoder = JSONDecoder()

    init(baseURL: URL, token: String?) {
        self.baseURL = baseURL
        self.token = token
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false // auth is the Bearer token only
        config.httpCookieAcceptPolicy = .never
        config.timeoutIntervalForRequest = 60
        session = URLSession(configuration: config)
    }

    func url(_ path: String) -> URL {
        URL(string: path, relativeTo: baseURL)!.absoluteURL
    }

    func send<T: Decodable>(
        _ path: String,
        method: String = "GET",
        json: [String: String]? = nil,
        headers: [String: String] = [:],
        as type: T.Type = T.self
    ) async throws -> T {
        var request = URLRequest(url: url(path))
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        for (key, value) in headers { request.setValue(value, forHTTPHeaderField: key) }
        if let json {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: json)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw APIError.network(error.localizedDescription)
        }

        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { throw APIError.unauthorized }
        guard (200..<300).contains(code) else {
            let message = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw APIError.server(message ?? "خطأ من الخادم (\(code))")
        }
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            throw APIError.server("رد غير متوقع من الخادم")
        }
    }

    // MARK: - Endpoints

    func status() async throws -> AppStatus { try await send("/api/status") }
    func tasks() async throws -> StorePayload { try await send("/api/tasks") }
    func scan() async throws -> StorePayload { try await send("/api/scan", method: "POST") }
    func me() async throws -> Me? { try await send("/api/auth/me") }

    func setStatus(_ id: String, _ status: IssueStatus) async throws -> Issue {
        try await send("/api/tasks/\(id)", method: "PATCH", json: ["status": status.rawValue])
    }

    func requestPlan(_ id: String) async throws -> Issue {
        try await send("/api/tasks/\(id)/plan", method: "POST")
    }

    struct CodeLogin: Decodable { let ok: Bool; let session: String? }

    func signIn(code: String) async throws -> String {
        let result: CodeLogin = try await send(
            "/api/auth/code", method: "POST", json: ["code": code], headers: ["X-Log-Doctor-Client": "ios"]
        )
        guard let session = result.session else { throw APIError.server("الخادم لا يدعم دخول التطبيق، حدّث النسخة المرفوعة") }
        return session
    }

    func signOut() async {
        _ = try? await send("/api/auth/logout", method: "POST", as: [String: Bool].self)
    }
}
