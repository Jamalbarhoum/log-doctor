"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORY_META, SEVERITY_META, STATUS_META } from "@/lib/categories";
import type { Category, Severity, Store, Task, TaskStatus } from "@/lib/types";
import { SEV_COLOR, ago } from "./format";
import { Backdrop } from "./Backdrop";
import { Toast } from "./motion";
import { SlidingTabs } from "./SlidingTabs";
import { StatusSheet, type AppStatus } from "./StatusSheet";
import { haptic, usePwa } from "./usePwa";
import { usePullToRefresh } from "./usePullToRefresh";
import { Sparkline } from "./Sparkline";
import { TaskDrawer } from "./TaskDrawer";
import { useFlip } from "./useFlip";

type Status = AppStatus;

type StatusFilter = "active" | "all" | "resolved" | "ignored";

const REFRESH_MS = 60_000;
const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "active", label: "المفتوحة" },
  { key: "resolved", label: "المحلولة" },
  { key: "ignored", label: "المتجاهلة" },
  { key: "all", label: "الكل" },
];

function healthOf(active: Task[]): number {
  const w = { critical: 18, high: 7, medium: 2, low: 0.5 };
  const penalty = active.reduce((s, t) => s + w[t.severity], 0);
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

function mood(score: number): { title: string; text: string } {
  if (score >= 80) return { title: "النظام بصحة ممتازة", text: "لا توجد مشاكل تستدعي التدخل." };
  if (score >= 55) return { title: "النظام بخير مع ملاحظات", text: "في مشاكل تستاهل نظرة قبل ما تكبر." };
  if (score >= 30) return { title: "النظام يحتاج انتباه", text: "عدة مشاكل عالية الخطورة نشطة الآن." };
  return { title: "النظام تحت ضغط", text: "مشاكل حرجة نشطة — ابدأ بالأعلى خطورة." };
}

export function Dashboard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [store, setStore] = useState<Store>({ tasks: {} });
  const [loaded, setLoaded] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [auto, setAuto] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [sev, setSev] = useState<Severity | "all">("all");
  const [cat, setCat] = useState<Category | "all">("all");
  const [stat, setStat] = useState<StatusFilter>("active");
  const [q, setQ] = useState("");
  const [toast, setToast] = useState("");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const known = useRef<Set<string> | null>(null);
  const [sheet, setSheet] = useState(false);
  const [installHidden, setInstallHidden] = useState(true);
  const pwa = usePwa();
  const [, tick] = useState(0);

  const runScan = useCallback(async () => {
    setScanning(true);
    try {
      const res = await fetch("/api/scan", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as Store & { error?: string };
      if (!res.ok || !body.tasks) {
        setToast(res.status === 503 ? "تعذّر التحديث: قاعدة التخزين وصلت حدّها" : "تعذّر التحديث");
        return;
      }
      const next = body;
      const ids = Object.keys(next.tasks);
      if (known.current) {
        const added = ids.filter((id) => !known.current!.has(id));
        setFresh(new Set(added));
        if (added.length) setToast(`ظهرت ${added.length} مشكلة جديدة`);
      }
      known.current = new Set(ids);
      setStore(next);
      setLoaded(true);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void fetch("/api/status").then((r) => r.json()).then(setStatus);
    void runScan();
  }, [runScan]);

  useEffect(() => {
    if (!auto) return;
    // A hidden tab or a backgrounded app polls nothing; coming back refreshes once.
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void runScan();
    }, REFRESH_MS);
    const onShow = () => {
      if (document.visibilityState === "visible") void runScan();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [auto, runScan]);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, []);

  // A tapped notification opens /?task=<id>: show that task once it is loaded.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("task");
    if (!id || !store.tasks[id]) return;
    setSelected(id);
    history.replaceState(null, "", "/");
  }, [store.tasks]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const url = (e.data as { open?: string } | null)?.open;
      const id = url ? new URL(url, location.origin).searchParams.get("task") : null;
      if (id) setSelected(id);
    };
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => navigator.serviceWorker?.removeEventListener("message", onMsg);
  }, []);

  useEffect(() => {
    setInstallHidden(localStorage.getItem("ld-install-dismissed") === "1");
  }, []);

  const { pull, ready } = usePullToRefresh(() => {
    haptic(15);
    void runScan();
  }, Boolean(selected) || sheet);

  const tasks = useMemo(() => Object.values(store.tasks), [store]);
  const active = useMemo(() => tasks.filter((t) => t.status === "open" || t.status === "in_progress"), [tasks]);
  const score = healthOf(active);
  const m = mood(score);

  const catCounts = useMemo(() => {
    const c = new Map<Category, number>();
    for (const t of active) c.set(t.category, (c.get(t.category) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [active]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tasks
      .filter((t) => sev === "all" || t.severity === sev)
      .filter((t) => cat === "all" || t.category === cat)
      .filter((t) => (stat === "all" ? true : stat === "active" ? t.status === "open" || t.status === "in_progress" : t.status === stat))
      .filter((t) => !needle || t.title.toLowerCase().includes(needle) || t.samples.some((s) => s.toLowerCase().includes(needle)))
      .sort((a, b) => SEVERITY_META[b.severity].rank - SEVERITY_META[a.severity].rank || b.count - a.count || b.lastSeen - a.lastSeen);
  }, [tasks, sev, cat, stat, q]);

  const filterKey = `${sev}|${cat}|${stat}`;
  const flipRef = useFlip(filtered.map((t) => t.id).join(","));
  const listRef = useRef<HTMLDivElement>(null);
  const firstFilter = useRef(true);

  // When a filter changes and the list top is hidden under the sticky bar, glide back to it.
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    const el = listRef.current;
    if (!el) return;
    const bar = document.querySelector(".topbar")?.getBoundingClientRect().height ?? 0;
    const top = el.getBoundingClientRect().top;
    if (top < bar + 8) window.scrollTo({ top: window.scrollY + top - bar - 150, behavior: "smooth" });
  }, [filterKey]);

  const scanInfo = store.lastScan;
  const selectedTask = selected ? store.tasks[selected] : undefined;
  const totalEvents = active.reduce((s, t) => s + t.count, 0);

  const onChanged = useCallback((t: Task, note?: string) => {
    setStore((s) => ({ ...s, tasks: { ...s.tasks, [t.id]: t } }));
    if (note) setToast(note);
  }, []);
  const clearToast = useCallback(() => setToast(""), []);

  const sevCounts = SEVERITIES.map((s) => ({ s, n: active.filter((t) => t.severity === s).length }));
  const resolvedCount = tasks.filter((t) => t.status === "resolved").length;
  const NAV: { key: StatusFilter; label: string; badge?: number }[] = [
    { key: "active", label: "المفتوحة", badge: active.length },
    { key: "resolved", label: "المحلولة" },
    { key: "all", label: "الكل" },
  ];

  return (
    <>
      <Backdrop score={score} counts={{ critical: sevCounts[0].n, high: sevCounts[1].n, medium: sevCounts[2].n, low: sevCounts[3].n }} />
      <div className="wrap">
        <header className="topbar">
          <div className="topbar-in">
            <div className="brand">
              <h1>Log Doctor</h1>
              <p>{status?.host ?? "booking-prod"} · آخر {status?.window ?? "6h"} · {scanning ? "جاري الفحص…" : `فحص ${ago(scanInfo?.at)}`}</p>
            </div>
            <div className="m-actions">
              <button className="btn sm primary" onClick={() => { haptic(); void runScan(); }} disabled={scanning}>
                {scanning ? <span className="spin" /> : "تحديث"}
              </button>
            </div>
            <div className="actions">
              <span className="conn"><span className={`dot ${status?.grafana ? "on" : "warn"}`} />Grafana</span>
              <span className="conn"><span className={`dot ${status?.ai ? "on" : "off"}`} />Claude</span>
              <label className="switch">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                <span className="track" />
                تحديث تلقائي
              </label>
              <button className="btn" onClick={() => setSheet(true)}>الحالة</button>
              {status && <a className="btn" href={status.grafanaUrl} target="_blank" rel="noreferrer">Grafana</a>}
              <button className="btn primary" onClick={runScan} disabled={scanning}>
                {scanning ? <span className="spin" /> : null} افحص الآن
              </button>
            </div>
          </div>
        </header>

        <div className="ptr" style={{ height: pull }}>
          <span className={`ptr-spin ${ready ? "ready" : ""}`} style={{ transform: `rotate(${pull * 4}deg)` }} />
          <span>{ready ? "اترك للتحديث" : "اسحب للتحديث"}</span>
        </div>

        {!pwa.standalone && !installHidden && (pwa.canInstall || pwa.ios) && (
          <div className="install">
            <div className="install-txt">
              <b>ثبّت التطبيق على جوالك</b>
              <span>{pwa.canInstall ? "يفتح كتطبيق مستقل بدون متصفح." : "من زر المشاركة اختر «إضافة إلى الشاشة الرئيسية»."}</span>
            </div>
            <div className="install-act">
              {pwa.canInstall && <button className="btn sm primary" onClick={() => void pwa.install()}>تثبيت</button>}
              <button className="btn sm ghost" onClick={() => { localStorage.setItem("ld-install-dismissed", "1"); setInstallHidden(true); }}>لاحقاً</button>
            </div>
          </div>
        )}

        {scanInfo?.source === "demo" && (
          <div className="banner demo"><b>وضع تجريبي</b> البيانات مولّدة للتجربة لحين ربط Grafana.</div>
        )}
        {scanInfo?.error && (
          <div className="banner err"><b>فشل آخر فحص</b> {scanInfo.error}</div>
        )}

        <div className="layout">
        <aside className="rail">
        <section className="summary">
          <div className="sum-head">
            <div>
              <div className="sum-num">{loaded ? active.length : "—"}</div>
              <div className="sum-label">مشكلة مفتوحة</div>
            </div>
            <div className="sum-score">
              <span>مؤشر الصحة</span>
              <b className={score >= 80 ? "good" : score >= 55 ? "ok" : "bad"}>{loaded ? score : "—"}</b>
            </div>
            <div className={`gauge ${score >= 80 ? "good" : score >= 55 ? "ok" : "bad"}`} aria-hidden>
              <svg viewBox="0 0 120 120">
                <circle className="g-track" cx="60" cy="60" r="52" />
                <circle className="g-val" cx="60" cy="60" r="52" pathLength={100} strokeDasharray={`${loaded ? score : 0} 100`} />
              </svg>
              <b>{loaded ? score : "—"}</b>
              <small>الصحة</small>
            </div>
          </div>
          <p className="sum-text">{loaded ? m.title + " — " + m.text : "نقرأ اللوجز…"}</p>
          <div className="sevbar" aria-hidden>
            {active.length > 0 && sevCounts.map(({ s, n }) => (n ? <span key={s} className={s} style={{ flexGrow: n }} /> : null))}
          </div>
          <div className="kpis">
            {sevCounts.map(({ s, n }) => (
              <button key={s} className={`kpi ${s} ${sev === s ? "active" : ""}`} onClick={() => { haptic(8); setSev(sev === s ? "all" : s); }}>
                <span className="value">{n}</span>
                <span className="label">{SEVERITY_META[s].label}</span>
              </button>
            ))}
          </div>
          <div className="stats">
            <div className="stat"><span>أحداث في النافذة</span><b>{totalEvents.toLocaleString("en-US")}</b></div>
            <div className="stat"><span>أسطر مقروءة</span><b>{(scanInfo?.linesRead ?? 0).toLocaleString("en-US")}</b></div>
            <div className="stat"><span>محلولة</span><b>{resolvedCount}</b></div>
          </div>
        </section>

        {catCounts.length > 0 && (
          <div className="catlist">
            <h4>التصنيفات</h4>
            {[{ key: "all" as const, label: "الكل", n: active.length }, ...catCounts.map(([c, n]) => ({ key: c, label: CATEGORY_META[c].label, n }))].map((c) => (
              <button key={c.key} className={cat === c.key ? "on" : ""} onClick={() => { haptic(8); setCat(c.key); }}>
                <span>{c.label}</span>
                <b>{c.n}</b>
                <i style={{ width: `${active.length ? (c.n / active.length) * 100 : 0}%` }} />
              </button>
            ))}
          </div>
        )}
        </aside>

        <main className="stage">
        {catCounts.length > 0 && (
          <SlidingTabs<Category | "all">
            className="chipbar mob-only"
            value={cat}
            onChange={setCat}
            items={[
              { key: "all", label: "الكل", count: active.length },
              ...catCounts.map(([c, n]) => ({ key: c, label: CATEGORY_META[c].label, count: n })),
            ]}
          />
        )}

        <div className="toolbar">
          <div className="search">
            <input type="search" placeholder="ابحث في المشاكل واللوجز" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <SlidingTabs<StatusFilter> className="desk-only" skin="seg" value={stat} onChange={setStat} items={STATUS_TABS} />
        </div>
        {sev !== "all" && (
          <div className="filter-note">
            يعرض المستوى <b>{SEVERITY_META[sev].label}</b> فقط
            <button onClick={() => setSev("all")}>إلغاء الفلتر</button>
          </div>
        )}

        <div className="list" ref={listRef}>
          {!loaded && [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}
          {loaded && filtered.length === 0 && (
            <div className="empty">
              <h3>لا توجد مشاكل هنا</h3>
              <p>لا توجد تاسكات تطابق الفلاتر الحالية.</p>
            </div>
          )}
          {filtered.map((t, i) => {
            const c = CATEGORY_META[t.category];
            const live = t.count > 0 && Date.now() - t.lastSeen < 5 * 60_000;
            return (
              <button
                key={t.id}
                ref={flipRef(t.id)}
                className={`card sev-${t.severity} ${fresh.has(t.id) ? "fresh" : ""} ${selected === t.id ? "selected" : ""}`}
                onClick={() => setSelected(t.id)}
              >
                <div className="card-main">
                  <div className="card-top">
                    <span className="sev">{SEVERITY_META[t.severity].label}</span>
                    <span className="cat">{c.label}</span>
                    <span className="time">{ago(t.lastSeen)}</span>
                  </div>
                  <h3 dir="auto">{t.title}</h3>
                  {(t.status !== "open" || live || t.regressed || t.aiPlan || t.fix) && (
                    <div className="meta">
                      {t.status !== "open" && (
                        <span className={`tag ${t.status === "resolved" ? "ok" : t.status === "in_progress" ? "work" : ""}`}>{STATUS_META[t.status].label}</span>
                      )}
                      {live && <span className="tag live">نشطة الآن</span>}
                      {t.regressed && <span className="tag regressed">رجعت بعد الحل</span>}
                      {t.aiPlan && <span className="tag work">خطة جاهزة</span>}
                      {t.fix?.state === "running" && <span className="tag work">جاري الإصلاح</span>}
                      {t.fix?.prUrl && <span className="tag ok">PR مفتوح</span>}
                    </div>
                  )}
                </div>
                <div className="side">
                  <div className="count">{t.count.toLocaleString("en-US")}<small>مرة</small></div>
                  <Sparkline data={t.timeline} color={SEV_COLOR[t.severity]} index={Math.min(i, 12)} />
                </div>
              </button>
            );
          })}
        </div>
        </main>
        </div>
      </div>

      {selectedTask && status && (
        <TaskDrawer
          task={selectedTask}
          grafanaUrl={status.grafanaUrl}
          aiReady={status.ai}
          repo={status.repo}
          baseBranch={status.baseBranch}
          github={status.github}
          repoName={status.repoName}
          host={status.host}
          scanWindow={status.window}
          onClose={() => setSelected(null)}
          onChanged={onChanged}
        />
      )}
      <nav
        className="bottom-nav"
        style={{ "--n": NAV.length + 1, "--i": sheet ? NAV.length : Math.max(0, NAV.findIndex((n) => n.key === stat)) } as React.CSSProperties}
      >
        <span className="nav-ind" aria-hidden />
        {NAV.map((n) => (
          <button
            key={n.key}
            className={stat === n.key && !sheet ? "on" : ""}
            aria-current={stat === n.key && !sheet ? "page" : undefined}
            onClick={() => { haptic(8); setStat(n.key); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          >
            <span className="nav-label">{n.label}</span>
            {n.badge ? <i key={n.badge}>{n.badge}</i> : null}
          </button>
        ))}
        <button className={sheet ? "on" : ""} aria-current={sheet ? "page" : undefined} onClick={() => { haptic(8); setSheet(true); }}>
          <span className="nav-label">الحالة</span>
          {status?.serverDown ? <i className="dot-alert" /> : null}
        </button>
      </nav>

      {sheet && status && (
        <StatusSheet status={status} scan={scanInfo} auto={auto} onAuto={setAuto} pwa={pwa} onClose={() => setSheet(false)} />
      )}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </>
  );
}
