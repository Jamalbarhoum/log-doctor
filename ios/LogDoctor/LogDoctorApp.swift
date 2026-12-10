import SwiftUI

@main
struct LogDoctorApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(\.layoutDirection, .rightToLeft)
                .environment(\.locale, Locale(identifier: "ar"))
                .tint(.brand)
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            if model.signedIn {
                IssuesView()
            } else {
                LoginView()
            }
        }
        .animation(.easeInOut(duration: 0.25), value: model.signedIn)
        .overlay(alignment: .bottom) { ToastView() }
    }
}

/// Short confirmation message at the bottom of the screen.
struct ToastView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let text = model.toast {
            Text(text)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.white)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color(hex: 0x1F1D1A), in: Capsule())
                .padding(.bottom, 24)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: text) {
                    try? await Task.sleep(for: .seconds(2.4))
                    withAnimation { model.toast = nil }
                }
        }
    }
}
