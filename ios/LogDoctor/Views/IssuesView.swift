import SwiftUI

/// Home screen: summary, filters and the list of problems.
struct IssuesView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var showStatus = false

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            List {
                if let scan = model.lastScan, scan.isDemo {
                    Section { Notice(title: "وضع تجريبي", text: "البيانات مولّدة للتجربة لحين ربط Grafana.", color: .warn) }
                }
                if let error = model.lastScan?.error ?? model.errorMessage {
                    Section { Notice(title: "فشل آخر فحص", text: error, color: Severity.critical.color) }
                }

                Section { SummaryView() }

                Section {
                    Picker("العرض", selection: $model.filter) {
                        ForEach(ListFilter.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())

                    if !model.categories.isEmpty {
                        CategoryChips()
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets())
                    }
                }

                Section {
                    if !model.loaded {
                        ForEach(0..<4, id: \.self) { _ in IssueRowPlaceholder() }
                    } else if model.visible.isEmpty {
                        ContentUnavailableView { Text("لا توجد مشاكل هنا") } description: { Text("لا توجد تاسكات تطابق الفلاتر الحالية.") }
                            .listRowBackground(Color.clear)
                    } else {
                        ForEach(model.visible) { issue in
                            NavigationLink(value: issue.id) { IssueRow(issue: issue) }
                        }
                    }
                } header: {
                    if let severity = model.severity {
                        HStack {
                            Text("المستوى \(severity.label) فقط")
                            Spacer()
                            Button("إلغاء الفلتر") { model.severity = nil }
                                .font(.footnote.weight(.semibold))
                        }
                        .textCase(nil)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(12)
            .searchable(text: $model.query, prompt: "ابحث في المشاكل واللوجز")
            .refreshable { await model.refresh(scan: true) }
            .navigationTitle("Log Doctor")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("الحالة") { showStatus = true }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if model.scanning {
                        ProgressView()
                    } else {
                        Button("تحديث") { Task { await model.refresh(scan: true) } }
                            .fontWeight(.semibold)
                    }
                }
            }
            .navigationDestination(for: String.self) { id in IssueDetailView(id: id) }
            .sheet(isPresented: $showStatus) { StatusView() }
            .sensoryFeedback(.selection, trigger: model.filter)
            .sensoryFeedback(.selection, trigger: model.severity)
            .sensoryFeedback(.selection, trigger: model.category)
        }
        .task { await model.refresh(scan: true) }
        .task(id: scenePhase) {
            // Re-scan every 30s while the app is in front.
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                if model.autoRefresh && !Task.isCancelled { await model.refresh(scan: true) }
            }
        }
    }
}

struct Notice: View {
    let title: String
    let text: String
    let color: Color

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 3)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(text).font(.footnote).foregroundStyle(.secondary)
            }
        }
    }
}

/// Open-issue count, health score, severity bar and severity filters.
struct SummaryView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .lastTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.loaded ? "\(model.active.count)" : "—")
                        .font(.system(size: 40, weight: .bold))
                        .monospacedDigit()
                        .contentTransition(.numericText())
                    Text("مشكلة مفتوحة").font(.footnote).foregroundStyle(.secondary)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text("مؤشر الصحة").font(.caption).foregroundStyle(.secondary)
                    Text(model.loaded ? "\(model.healthScore)" : "—")
                        .font(.title2.bold())
                        .monospacedDigit()
                        .foregroundStyle(scoreColor)
                }
            }

            Text(model.loaded ? model.mood : "نقرأ اللوجز…")
                .font(.footnote)
                .foregroundStyle(.secondary)

            SeverityBar()

            HStack(spacing: 8) {
                ForEach(Severity.allCases, id: \.self) { severity in
                    let selected = model.severity == severity
                    Button {
                        model.severity = selected ? nil : severity
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(model.count(severity))")
                                .font(.title3.bold())
                                .monospacedDigit()
                                .foregroundStyle(.primary)
                            Text(severity.label)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(severity.color)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected ? Color.primary : .clear, lineWidth: 1.5))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.vertical, 6)
    }

    private var scoreColor: Color {
        switch model.healthScore {
        case 80...: .ok
        case 55...: .warn
        default: Severity.critical.color
        }
    }
}

struct SeverityBar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        GeometryReader { geo in
            let total = max(1, model.active.count)
            HStack(spacing: 2) {
                ForEach(Severity.allCases, id: \.self) { severity in
                    let n = model.count(severity)
                    if n > 0 {
                        severity.color.frame(width: max(6, (geo.size.width - 6) * CGFloat(n) / CGFloat(total)))
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .frame(height: 6)
        .background(Color(.systemFill))
        .clipShape(Capsule())
        .animation(.easeOut(duration: 0.4), value: model.active.count)
    }
}

struct CategoryChips: View {
    @Environment(AppModel.self) private var model
    @Namespace private var ns

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                chip(label: "الكل", count: model.active.count, key: nil)
                ForEach(model.categories, id: \.key) { item in
                    chip(label: CategoryMeta.label(item.key), count: item.count, key: item.key)
                }
            }
            .padding(.vertical, 4)
        }
    }

    private func chip(label: String, count: Int, key: String?) -> some View {
        let selected = model.category == key
        return Button {
            withAnimation(.snappy(duration: 0.3)) { model.category = key }
        } label: {
            HStack(spacing: 6) {
                Text(label)
                Text("\(count)").font(.caption.weight(.semibold)).opacity(0.7).monospacedDigit()
            }
            .font(.subheadline.weight(selected ? .semibold : .regular))
            .foregroundStyle(selected ? Color.white : .primary)
            .padding(.horizontal, 14)
            .frame(height: 34)
            .background {
                if selected {
                    Capsule().fill(Color.primary).matchedGeometryEffect(id: "chip", in: ns)
                } else {
                    Capsule().fill(Color(.secondarySystemGroupedBackground))
                }
            }
        }
        .buttonStyle(.plain)
    }
}

struct IssueRow: View {
    let issue: Issue

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text(issue.severity.label).fontWeight(.bold).foregroundStyle(issue.severity.color)
                    Text("·").foregroundStyle(.tertiary)
                    Text(CategoryMeta.label(issue.category)).foregroundStyle(.secondary).lineLimit(1)
                }
                .font(.caption)

                Text(issue.title)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)

                let tags = tagList
                if !tags.isEmpty {
                    HStack(spacing: 6) { ForEach(tags, id: \.0) { Tag(text: $0.0, color: $0.1) } }
                }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 4) {
                Text(Format.number(issue.count)).font(.headline).monospacedDigit()
                Text(Format.ago(issue.lastSeenDate)).font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    private var tagList: [(String, Color)] {
        var out: [(String, Color)] = []
        if issue.status != .open {
            out.append((issue.status.label, issue.status == .resolved ? .ok : issue.status == .inProgress ? .brand : .secondary))
        }
        if issue.isLive { out.append(("نشطة الآن", Severity.critical.color)) }
        if issue.regressed == true { out.append(("رجعت بعد الحل", Severity.critical.color)) }
        if issue.aiPlan != nil { out.append(("خطة جاهزة", .brand)) }
        return out
    }
}

struct IssueRowPlaceholder: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RoundedRectangle(cornerRadius: 4).fill(Color(.systemFill)).frame(width: 90, height: 10)
            RoundedRectangle(cornerRadius: 4).fill(Color(.systemFill)).frame(height: 12)
            RoundedRectangle(cornerRadius: 4).fill(Color(.systemFill)).frame(width: 180, height: 12)
        }
        .padding(.vertical, 6)
        .redacted(reason: .placeholder)
    }
}
