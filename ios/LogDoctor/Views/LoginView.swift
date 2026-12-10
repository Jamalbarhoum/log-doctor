import AuthenticationServices
import SwiftUI

struct LoginView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.webAuthenticationSession) private var webAuth

    @State private var code = ""
    @State private var busy = false
    @State private var showCode = false
    @State private var showServer = false

    var body: some View {
        @Bindable var model = model
        ScrollView {
            VStack(spacing: 0) {
                Spacer(minLength: 80)

                Text("Log Doctor")
                    .font(.largeTitle.bold())
                Text("مراقبة لوجز booking-prod")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .padding(.top, 4)

                VStack(spacing: 12) {
                    Button {
                        Task { await signInWithGoogle() }
                    } label: {
                        HStack {
                            if busy { ProgressView() }
                            Text("سجّل دخول بـ Google")
                        }
                        .frame(maxWidth: .infinity, minHeight: 50)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(busy)

                    Text("بإيميل الشركة، ولازم يكون عندك حساب في Grafana")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)

                    if let error = model.errorMessage {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(Severity.critical.color)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .padding(12)
                            .background(Severity.critical.color.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
                    }

                    if showCode {
                        VStack(spacing: 10) {
                            SecureField("رمز الدخول", text: $code)
                                .textContentType(.password)
                                .multilineTextAlignment(.center)
                                .padding(14)
                                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
                            Button {
                                Task { await signInWithCode() }
                            } label: {
                                Text("دخول").frame(maxWidth: .infinity, minHeight: 46)
                            }
                            .buttonStyle(.bordered)
                            .disabled(busy || code.isEmpty)
                        }
                        .padding(.top, 8)
                    } else {
                        Button("الدخول برمز بدلاً من ذلك") { withAnimation { showCode = true } }
                            .font(.footnote)
                            .padding(.top, 8)
                    }
                }
                .padding(.top, 36)

                DisclosureGroup("الخادم", isExpanded: $showServer) {
                    TextField("https://…", text: $model.serverURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .environment(\.layoutDirection, .leftToRight)
                        .padding(10)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                        .padding(.top, 8)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.top, 40)
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: 420)
            .frame(maxWidth: .infinity)
        }
        .background(Color(.systemGroupedBackground))
    }

    private func signInWithGoogle() async {
        model.applyServerURL()
        busy = true
        defer { busy = false }
        var parts = URLComponents(url: model.baseURL.appendingPathComponent("api/auth/google"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "client", value: "ios")]
        do {
            let callback = try await webAuth.authenticate(
                using: parts.url!,
                callbackURLScheme: "logdoctor",
                preferredBrowserSession: .ephemeral
            )
            let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
            if let token = items.first(where: { $0.name == "session" })?.value {
                model.completeSignIn(token: token)
            } else {
                let error = items.first(where: { $0.name == "error" })?.value ?? ""
                let email = items.first(where: { $0.name == "email" })?.value ?? ""
                model.errorMessage = Self.message(for: error, email: email)
            }
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
            // The user closed the sheet: nothing to show.
        } catch {
            model.errorMessage = error.localizedDescription
        }
    }

    private func signInWithCode() async {
        busy = true
        defer { busy = false }
        await model.signIn(code: code)
    }

    static func message(for error: String, email: String) -> String {
        switch error {
        case "not_member": "الحساب \(email) مو عضو في Grafana. اطلب من مسؤول Grafana يضيفك."
        case "domain": "سجّل بإيميل الشركة. الحساب \(email) غير مسموح."
        case "unverified": "إيميل Google هذا غير موثّق."
        case "cancelled": "تم إلغاء تسجيل الدخول."
        case "google_off": "الدخول بـ Google غير مفعّل على الخادم."
        default: "تعذّر تسجيل الدخول، جرّب مرة ثانية."
        }
    }
}
