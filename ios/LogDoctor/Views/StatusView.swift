import SwiftUI

struct StatusView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            List {
                if let me = model.me {
                    Section {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(me.name ?? (me.via == "code" ? "دخول بالرمز" : me.email ?? "")).font(.headline)
                            Text(me.via == "google" ? (me.email ?? "") : "جلسة بالرمز المشترك")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 2)
                    }
                }

                if let status = model.status {
                    Section("الاتصالات") {
                        StatusRow(title: "Grafana", detail: status.grafana ? "يقرأ لوجز \(status.host)" : "وضع تجريبي، يحتاج GRAFANA_TOKEN", on: status.grafana)
                        StatusRow(title: "تحليل Claude", detail: status.ai ? "زر التحليل جاهز" : "يحتاج ANTHROPIC_API_KEY", on: status.ai)
                        StatusRow(title: "حفظ التاسكات", detail: status.persistent ? "الحالات محفوظة بشكل دائم" : "مؤقت، أضف Upstash Redis", on: status.persistent)
                        if status.google == true {
                            StatusRow(
                                title: "فحص عضوية Grafana",
                                detail: status.membership == true ? "كل دخول يتأكد إن الشخص عضو في Grafana" : "حالياً أي إيميل من الشركة يدخل",
                                on: status.membership == true
                            )
                        }
                        StatusRow(title: "الحماية", detail: status.protected ? (status.google == true ? "الدخول بـ Google" : "الدخول برمز") : "مفتوح", on: status.protected)
                    }
                }

                Section("التحديث") {
                    Toggle("تحديث تلقائي كل 30 ثانية", isOn: $model.autoRefresh)
                    if let scan = model.lastScan {
                        LabeledContent("آخر فحص", value: Format.ago(scan.date))
                        LabeledContent("أسطر مقروءة", value: Format.number(scan.linesRead))
                    }
                    if let window = model.status?.window {
                        LabeledContent("النافذة الزمنية", value: window)
                    }
                }

                Section("التطبيق") {
                    LabeledContent("الخادم") {
                        Text(model.baseURL.host() ?? model.baseURL.absoluteString)
                            .environment(\.layoutDirection, .leftToRight)
                    }
                    if let url = model.status.flatMap({ URL(string: $0.grafanaUrl) }) {
                        Link("افتح Grafana", destination: url)
                    }
                    LabeledContent("الإصدار", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0")
                }

                Section {
                    Button("تسجيل الخروج", role: .destructive) {
                        dismiss()
                        Task { await model.signOut() }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("الحالة")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("إغلاق") { dismiss() }
                }
            }
        }
        .presentationDragIndicator(.visible)
    }
}

struct StatusRow: View {
    let title: String
    let detail: String
    let on: Bool

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
            Text(on ? "مفعّل" : "غير مفعّل")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(on ? Color.ok : Color.warn)
        }
    }
}
