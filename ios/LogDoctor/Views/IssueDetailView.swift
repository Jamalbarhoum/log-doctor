import Charts
import SwiftUI

struct IssueDetailView: View {
    @Environment(AppModel.self) private var model
    let id: String

    @State private var planning = false
    @State private var planError: String?

    var body: some View {
        if let issue = model.issues[id] {
            content(issue)
        } else {
            ContentUnavailableView { Text("المشكلة غير موجودة") } description: { Text("ربما اختفت من آخر فحص.") }
        }
    }

    private func content(_ issue: Issue) -> some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        Text(issue.severity.label).fontWeight(.bold).foregroundStyle(issue.severity.color)
                        Text("·").foregroundStyle(.tertiary)
                        Text(CategoryMeta.label(issue.category)).foregroundStyle(.secondary)
                        Text("·").foregroundStyle(.tertiary)
                        Text(issue.status.label).foregroundStyle(.secondary)
                    }
                    .font(.caption)
                    Text(issue.title)
                        .font(.headline)
                        .textSelection(.enabled)
                    if issue.regressed == true { Tag(text: "رجعت بعد الحل", color: Severity.critical.color) }
                }
                .padding(.vertical, 4)
            }

            Section { actions(issue) }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())

            Section("التفاصيل") {
                LabeledContent("في النافذة الحالية", value: "\(Format.number(issue.count)) مرة")
                LabeledContent("آخر ظهور", value: Format.ago(issue.lastSeenDate))
                LabeledContent("أول ظهور", value: Format.date(issue.firstSeenDate))
                LabeledContent("المستوى", value: issue.httpStatus.map { "\(issue.level) · \($0)" } ?? issue.level)
                LabeledContent("إجمالي المتابع", value: Format.number(issue.totalSeen))
                LabeledContent("الحاويات", value: issue.containers.joined(separator: ", "))
                if let endpoint = issue.endpoint {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Endpoint").foregroundStyle(.secondary)
                        Text(endpoint).font(.footnote.monospaced()).textSelection(.enabled)
                            .environment(\.layoutDirection, .leftToRight)
                    }
                }
                Sparkline(values: issue.timeline, color: issue.severity.color)
                    .frame(height: 60)
                    .padding(.vertical, 6)
                if let link = model.grafanaLink(for: issue) {
                    Link("افتح في Grafana", destination: link)
                }
            }

            Section("طريقة الحل السريعة") {
                Text(CategoryMeta.hint(issue.category))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }

            Section("الحل بالذكاء الاصطناعي") {
                Button {
                    Task { await plan(issue) }
                } label: {
                    HStack {
                        if planning { ProgressView().padding(.trailing, 4) }
                        Text(issue.aiPlan == nil ? "حلّل واقترح الحل" : "أعد التحليل")
                    }
                }
                .disabled(planning || model.status?.ai != true)

                if model.status?.ai != true {
                    Text("التحليل يتفعّل بعد إضافة ANTHROPIC_API_KEY على الخادم.").font(.footnote).foregroundStyle(.secondary)
                }
                if planning {
                    Text("Claude يقرأ اللوج ويكتب الخطة، قد يأخذ دقيقة…").font(.footnote).foregroundStyle(.secondary)
                }
                if let planError {
                    Text(planError).font(.footnote).foregroundStyle(Severity.critical.color)
                }
                if let plan = issue.aiPlan, !planning {
                    PlanView(plan: plan)
                }
                Text("الإصلاح وفتح PR متاح من النسخة المحلية على الكمبيوتر فقط.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            Section("نماذج من اللوج (\(issue.samples.count))") {
                ForEach(Array(issue.samples.enumerated()), id: \.offset) { _, sample in
                    ScrollView(.horizontal) {
                        Text(sample)
                            .font(.caption.monospaced())
                            .foregroundStyle(Color(hex: 0xE9E6E1))
                            .textSelection(.enabled)
                            .padding(12)
                    }
                    .environment(\.layoutDirection, .leftToRight)
                    .background(Color(hex: 0x1F1D1A), in: RoundedRectangle(cornerRadius: 10))
                    .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(issue.severity.label)
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.success, trigger: issue.status)
    }

    @ViewBuilder
    private func actions(_ issue: Issue) -> some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                if issue.status != .resolved {
                    Button { Task { await model.setStatus(issue, .resolved) } } label: {
                        Text("تم الحل").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                }
                if issue.status != .inProgress && issue.status != .resolved {
                    Button { Task { await model.setStatus(issue, .inProgress) } } label: {
                        Text("قيد الحل").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                }
                if issue.status != .open {
                    Button { Task { await model.setStatus(issue, .open) } } label: {
                        Text("إعادة فتح").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                }
            }
            if issue.status != .ignored {
                Button("تجاهل") { Task { await model.setStatus(issue, .ignored) } }
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 6)
            }
        }
    }

    private func plan(_ issue: Issue) async {
        planning = true
        planError = nil
        defer { planning = false }
        do {
            try await model.requestPlan(issue)
        } catch {
            planError = error.localizedDescription
        }
    }
}

struct PlanView: View {
    let plan: AiPlan

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            block("الملخص", plan.summary)
            block("السبب الجذري", plan.rootCause)
            block("الأثر", plan.impact)
            list("خطوات الحل", plan.steps)
            if !plan.codeChanges.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("تعديلات الكود").font(.subheadline.weight(.semibold))
                    ForEach(plan.codeChanges, id: \.self) { change in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(change.file).font(.caption.monospaced())
                            Text(change.change).font(.footnote).foregroundStyle(.secondary)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
            list("التحقق", plan.verification)
            Text("الثقة: \(plan.confidenceLabel) · \(plan.model)")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(.vertical, 6)
        .textSelection(.enabled)
    }

    private func block(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.subheadline.weight(.semibold))
            Text(text).font(.subheadline).foregroundStyle(.secondary)
        }
    }

    private func list(_ title: String, _ items: [String]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.subheadline.weight(.semibold))
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(index + 1).").font(.subheadline.monospacedDigit()).foregroundStyle(.tertiary)
                    Text(item).font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
    }
}

struct Sparkline: View {
    let values: [Int]
    let color: Color

    var body: some View {
        Chart(Array(values.enumerated()), id: \.offset) { index, value in
            AreaMark(x: .value("t", index), y: .value("n", value))
                .foregroundStyle(color.opacity(0.12))
                .interpolationMethod(.monotone)
            LineMark(x: .value("t", index), y: .value("n", value))
                .foregroundStyle(color)
                .lineStyle(StrokeStyle(lineWidth: 2))
                .interpolationMethod(.monotone)
        }
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartXScale(range: .plotDimension(padding: 0))
        .environment(\.layoutDirection, .leftToRight)
    }
}
