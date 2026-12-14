"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Category, Severity, Store, Task } from "@/lib/types";
import { Backdrop } from "./Backdrop";
import { DoctorMascot } from "./DoctorMascot";
import { usePref } from "./prefs";
import { ThemeButton } from "./ThemeToggle";
import { ago } from "./format";
import { Toast } from "./motion";
import type { AppStatus } from "./StatusSheet";
import { TaskDrawer } from "./TaskDrawer";
import { haptic, usePwa } from "./usePwa";
import { usePullToRefresh } from "./usePullToRefresh";

const REFRESH_MS = 60_000;
export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

export function healthOf(active: Task[]): number {
  const w = { critical: 18, high: 7, medium: 2, low: 0.5 };
  const penalty = active.reduce((s, t) => s + w[t.severity], 0);
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

export function mood(score: number): { title: string; text: string } {
  if (score >= 80) return { title: "النظام بصحة ممتازة", text: "لا توجد مشاكل تستدعي التدخل." };
  if (score >= 55) return { title: "النظام بخير مع ملاحظات", text: "في مشاكل تستاهل نظرة قبل ما تكبر." };
  if (score >= 30) return { title: "النظام يحتاج انتباه", text: "عدة مشاكل عالية الخطورة نشطة الآن." };
  return { title: "النظام تحت ضغط", text: "مشاكل حرجة نشطة — ابدأ بالأعلى خطورة." };
}

export function windowToMs(w: string): number {
  const m = /^(\d+)\s*([mhd])$/.exec(w);
  if (!m) return 6 * 3600_000;
  return Number(m[1]) * { m: 60_000, h: 3600_000, d: 86400_000 }[m[2] as "m" | "h" | "d"];
}

interface AppCtx {
  status: AppStatus | null;
  store: Store;
  loaded: boolean;
  scanning: boolean;
  runScan: () => Promise<void>;
  /** Re-read /api/status, e.g. after connecting or disconnecting a credential. */
  refreshStatus: () => Promise<void>;
  auto: boolean;
  setAuto: (v: boolean) => void;
  tasks: Task[];
  active: Task[];
  resolved: Task[];
  score: number;
  sevCounts: { s: Severity; n: number }[];
  catCounts: [Category, number][];
  totalEvents: number;
  fresh: Set<string>;
  openTask: (id: string | null) => void;
  selected: string | null;
  notify: (msg: string) => void;
  pwa: ReturnType<typeof usePwa>;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppShell");
  return v;
}

const Icon = {
  home: <path d="M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10" />,
  bug: <path d="M12 8.5c-2.8 0-4.5 1.8-4.5 4.5s1.7 6 4.5 6 4.5-3.3 4.5-6-1.7-4.5-4.5-4.5ZM9 7.5 7.5 5.5M15 7.5l1.5-2M7.6 13H4M16.4 13H20M8 17l-2.5 2M16 17l2.5 2M10 8.5a2 2 0 0 1 4 0" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  gear: <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2Z" />,
};

function NavIcon({ k }: { k: keyof typeof Icon }) {
  return (
    <svg className="ni" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {Icon[k]}
    </svg>
  );
}

/** A plain-words search for one issue, so the doctor can look it up in the logs. */
function doctorTerm(t: Task): string {
  const words = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 4).join(" ");
  if (t.endpoint) {
    const path = t.endpoint.split(/\s+/).slice(1).join(" ") || t.endpoint;
    return path.split("/:id")[0] || path;
  }
  const clean = (t.searchKey || t.title).replace(/<[a-z]+>/gi, " ").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, " ").split(/["'`\\]+/).map((r) => r.trim()).sort((a, b) => b.length - a.length)[0] ?? "";
  return words(clean) || words(t.title);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [store, setStore] = useState<Store>({ tasks: {} });
  const [loaded, setLoaded] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [auto, setAuto] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const known = useRef<Set<string> | null>(null);
  const [installHidden, setInstallHidden] = useState(true);
  const pwa = usePwa();
  const doctorOn = usePref("ld-doctor", "1") !== "0";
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
      const ids = Object.keys(body.tasks);
      if (known.current) {
        const added = ids.filter((id) => !known.current!.has(id));
        setFresh(new Set(added));
        if (added.length) setToast(`ظهرت ${added.length} مشكلة جديدة`);
      }
      known.current = new Set(ids);
      setStore(body);
      setLoaded(true);
    } finally {
      setScanning(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    const s = (await fetch("/api/status").then((r) => r.json()).catch(() => null)) as AppStatus | null;
    if (s) setStatus(s);
  }, []);

  useEffect(() => {
    void refreshStatus();
    void runScan();
  }, [runScan, refreshStatus]);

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
    history.replaceState(null, "", location.pathname);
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

  // Each page starts at the top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);

  const { pull, ready } = usePullToRefresh(() => {
    haptic(15);
    void runScan();
  }, Boolean(selected));

  const tasks = useMemo(() => Object.values(store.tasks), [store]);
  const active = useMemo(() => tasks.filter((t) => t.status === "open" || t.status === "in_progress"), [tasks]);
  const resolved = useMemo(() => tasks.filter((t) => t.status === "resolved"), [tasks]);
  const score = healthOf(active);
  const sevCounts = useMemo(() => SEVERITIES.map((s) => ({ s, n: active.filter((t) => t.severity === s).length })), [active]);
  const catCounts = useMemo(() => {
    const c = new Map<Category, number>();
    for (const t of active) c.set(t.category, (c.get(t.category) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [active]);
  const totalEvents = useMemo(() => active.reduce((s, t) => s + t.count, 0), [active]);

  const onChanged = useCallback((t: Task, note?: string) => {
    setStore((s) => ({ ...s, tasks: { ...s.tasks, [t.id]: t } }));
    if (note) setToast(note);
  }, []);
  const notify = useCallback((m: string) => setToast(m), []);
  const clearToast = useCallback(() => setToast(""), []);
  const selectedTask = selected ? store.tasks[selected] : undefined;
  const scanInfo = store.lastScan;
  const doctorSuggestions = useMemo(
    () =>
      [...active]
        .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || b.count - a.count)
        .slice(0, 3)
        .map((t) => ({ label: t.title.length > 46 ? `${t.title.slice(0, 44)}…` : t.title, query: doctorTerm(t) }))
        .filter((s) => s.query.length >= 2),
    [active],
  );

  const value: AppCtx = {
    status, store, loaded, scanning, runScan, refreshStatus, auto, setAuto, tasks, active, resolved, score, sevCounts, catCounts,
    totalEvents, fresh, openTask: setSelected, selected, notify, pwa,
  };

  const NAV: { href: string; label: string; icon: keyof typeof Icon; badge?: number; alert?: boolean }[] = [
    { href: "/", label: "نظرة عامة", icon: "home" },
    { href: "/issues", label: "المشاكل", icon: "bug", badge: active.length },
    { href: "/insights", label: "التحليلات", icon: "chart" },
    { href: "/status", label: "الحالة", icon: "gear", alert: Boolean(status?.serverDown) },
  ];
  const idx = Math.max(0, NAV.findIndex((n) => (n.href === "/" ? pathname === "/" : pathname.startsWith(n.href))));

  return (
    <Ctx.Provider value={value}>
      <Backdrop
        score={score}
        counts={{ critical: sevCounts[0].n, high: sevCounts[1].n, medium: sevCounts[2].n, low: sevCounts[3].n }}
      />
      <div className="app">
        {/* Desktop: one slim command bar — brand, pages, live controls. */}
        <header className="top-nav">
          <Link href="/" className="logo">
            <span className="logo-mark"><i /></span>
            <span>
              <b>Log Doctor</b>
              <small>{status?.host ?? "booking-prod"}</small>
            </span>
          </Link>
          <nav className="top-links" aria-label="التنقل">
            {NAV.map((n, i) => (
              <Link key={n.href} href={n.href} className={i === idx ? "on" : ""} aria-current={i === idx ? "page" : undefined}>
                <NavIcon k={n.icon} />
                <span>{n.label}</span>
                {n.badge ? <i className="badge">{n.badge}</i> : null}
                {n.alert ? <i className="dot-alert" /> : null}
              </Link>
            ))}
          </nav>
          <div className="top-end">
            <span className="conn"><span className={`dot ${status?.grafana ? "on" : "warn"}`} />Grafana</span>
            <span className="conn"><span className={`dot ${status?.ai ? "on" : "off"}`} />Claude</span>
            <span className="scan-note">{scanInfo?.at ? `فحص ${ago(scanInfo.at)} · آخر ${status?.window ?? "6h"}` : "نقرأ اللوجز…"}</span>
            <label className="switch">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
              <span className="track" />
              تلقائي
            </label>
            <ThemeButton />
            {status && <a className="btn" href={status.grafanaUrl} target="_blank" rel="noreferrer">Grafana ↗</a>}
            <button className="btn primary" onClick={() => { haptic(); void runScan(); }} disabled={scanning}>
              {scanning ? <span className="spin" /> : null} {scanning ? "جاري الفحص" : "افحص الآن"}
            </button>
          </div>
        </header>

        <div className="app-main">
          {/* Phone & tablet: a compact top bar; the tab bar sits at the bottom. */}
          <header className="topbar">
            <div className="topbar-in">
              <div className="brand">
                <h1>Log Doctor</h1>
                <p>{status?.host ?? "booking-prod"} · آخر {status?.window ?? "6h"} · {scanning ? "جاري الفحص…" : `فحص ${ago(scanInfo?.at)}`}</p>
              </div>
              <div className="m-actions">
                <ThemeButton />
                <button className="btn sm primary" onClick={() => { haptic(); void runScan(); }} disabled={scanning}>
                  {scanning ? <span className="spin" /> : "تحديث"}
                </button>
              </div>
            </div>
          </header>

          <div className="ptr" style={{ height: pull }}>
            <span className={`ptr-spin ${ready ? "ready" : ""}`} style={{ transform: `rotate(${pull * 4}deg)` }} />
            <span>{ready ? "اترك للتحديث" : "اسحب للتحديث"}</span>
          </div>

          <div className="page" key={pathname}>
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
            {scanInfo?.source === "demo" && <div className="banner demo"><b>وضع تجريبي</b> البيانات مولّدة للتجربة لحين ربط Grafana.</div>}
            {scanInfo?.error && <div className="banner err"><b>فشل آخر فحص</b> {scanInfo.error}</div>}
            {children}
          </div>
        </div>
      </div>

      {selectedTask && status && (
        <TaskDrawer
          task={selectedTask}
          grafanaUrl={status.grafanaUrl}
          aiReady={status.ai}
          repo={status.repo}
          fixMode={status.fixMode}
          baseBranch={status.baseBranch}
          github={status.github}
          repoName={status.repoName}
          host={status.host}
          scanWindow={status.window}
          onClose={() => setSelected(null)}
          onChanged={onChanged}
        />
      )}

      <nav className="bottom-nav" style={{ "--n": NAV.length, "--i": idx } as React.CSSProperties} aria-label="التنقل">
        <span className="nav-ind" aria-hidden />
        {NAV.map((n, i) => (
          <Link key={n.href} href={n.href} className={i === idx ? "on" : ""} aria-current={i === idx ? "page" : undefined} onClick={() => haptic(8)}>
            <span className="nav-label">{n.label}</span>
            {n.badge ? <i key={n.badge}>{n.badge}</i> : null}
            {n.alert ? <i className="dot-alert" /> : null}
          </Link>
        ))}
      </nav>
      {doctorOn && <DoctorMascot score={score} critical={sevCounts[0].n} suggestions={doctorSuggestions} onOpenIssue={setSelected} />}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </Ctx.Provider>
  );
}

/** Shared page header: title, one-line context and optional actions. */
export function PageHead({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}
