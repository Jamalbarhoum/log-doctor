"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORY_META, SEVERITY_META, STATUS_META } from "@/lib/categories";
import type { Category, Severity } from "@/lib/types";
import { PageHead, SEVERITIES, mood, useApp } from "../AppShell";
import { Dropdown } from "../Dropdown";
import { SEV_COLOR, ago, grafanaIssueLink } from "../format";
import { SlidingTabs } from "../SlidingTabs";
import { Sparkline } from "../Sparkline";
import { useFlip } from "../useFlip";
import { haptic } from "../usePwa";

type StatusFilter = "active" | "all" | "resolved" | "ignored";
type SortKey = "severity" | "count" | "recent" | "new";
type Quick = "none" | "live" | "regressed" | "fresh";

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "active", label: "المفتوحة" },
  { key: "resolved", label: "المحلولة" },
  { key: "ignored", label: "المتجاهلة" },
  { key: "all", label: "الكل" },
];
const SORTS: { key: SortKey; label: string }[] = [
  { key: "severity", label: "الأخطر أولاً" },
  { key: "count", label: "الأكثر تكراراً" },
  { key: "recent", label: "الأحدث ظهوراً" },
  { key: "new", label: "الأحدث اكتشافاً" },
];
const QUICKS: { key: Exclude<Quick, "none">; label: string }[] = [
  { key: "live", label: "نشطة الآن" },
  { key: "fresh", label: "جديدة (ساعة)" },
  { key: "regressed", label: "رجعت" },
];

export function IssuesPage() {
  const { status, store, tasks, active, resolved, loaded, fresh, selected, openTask, notify, sevCounts, catCounts, totalEvents, score } = useApp();
  const [sev, setSev] = useState<Severity | "all">("all");
  const [cat, setCat] = useState<Category | "all">("all");
  const [stat, setStat] = useState<StatusFilter>("active");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("severity");
  const [quick, setQuick] = useState<Quick>("none");
  const [dense, setDense] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const searchRef = useRef<HTMLInputElement>(null);

  // Links from other pages arrive as /issues?sev=critical&cat=payment&q=… — read them once on mount.
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const s = p.get("sev");
    const c = p.get("cat");
    const st = p.get("stat");
    if (s && (SEVERITIES as string[]).includes(s)) setSev(s as Severity);
    if (c && c in CATEGORY_META) setCat(c as Category);
    if (st && STATUS_TABS.some((t) => t.key === st)) setStat(st as StatusFilter);
    if (p.get("q")) setQ(p.get("q") ?? "");
    setDense(localStorage.getItem("ld-dense") === "1");
  }, []);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const now = Date.now();
    return tasks
      .filter((t) => sev === "all" || t.severity === sev)
      .filter((t) => cat === "all" || t.category === cat)
      .filter((t) => (stat === "all" ? true : stat === "active" ? t.status === "open" || t.status === "in_progress" : t.status === stat))
      .filter((t) => !needle || t.title.toLowerCase().includes(needle) || (t.endpoint ?? "").toLowerCase().includes(needle) || t.containers.some((c) => c.toLowerCase().includes(needle)) || t.samples.some((s) => s.toLowerCase().includes(needle)))
      .filter((t) => quick === "none" || (quick === "live" ? t.count > 0 && now - t.lastSeen < 5 * 60_000 : quick === "fresh" ? now - t.firstSeen < 3600_000 : Boolean(t.regressed)))
      .sort((a, b) => {
        const bySev = SEVERITY_META[b.severity].rank - SEVERITY_META[a.severity].rank;
        if (sort === "count") return b.count - a.count || bySev;
        if (sort === "recent") return b.lastSeen - a.lastSeen || bySev;
        if (sort === "new") return b.firstSeen - a.firstSeen || bySev;
        return bySev || b.count - a.count || b.lastSeen - a.lastSeen;
      });
  }, [tasks, sev, cat, stat, q, sort, quick]);

  const filterKey = `${sev}|${cat}|${stat}|${quick}|${sort}`;
  const flipRef = useFlip(filtered.map((t) => t.id).join(","));
  const listRef = useRef<HTMLDivElement>(null);
  const firstFilter = useRef(true);

  useEffect(() => {
    setCursor(-1);
  }, [filterKey, q]);

  // When a filter changes and the list top is hidden under the sticky bar, glide back to it.
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    const el = listRef.current;
    if (!el) return;
    const bar = (document.querySelector(".topbar") as HTMLElement | null)?.getBoundingClientRect().height ?? 0;
    const top = el.getBoundingClientRect().top;
    if (top < bar + 8) window.scrollTo({ top: window.scrollY + top - bar - 150, behavior: "smooth" });
  }, [filterKey]);

  // Keyboard: / search · j k move · Enter open · Esc leave the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
      if (e.key === "Escape" && typing) {
        el.blur();
        return;
      }
      if (typing || selected) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(filtered.length - 1, c + 1)); }
      else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
      else if (e.key === "Enter" && cursor >= 0 && filtered[cursor]) openTask(filtered[cursor].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filtered, cursor, selected, openTask]);

  useEffect(() => {
    if (cursor >= 0) document.querySelector<HTMLElement>(`[data-i="${cursor}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [cursor]);

  const copySummary = useCallback(async () => {
    const top = [...active].sort((a, b) => SEVERITY_META[b.severity].rank - SEVERITY_META[a.severity].rank || b.count - a.count).slice(0, 8);
    const text = [
      `*Log Doctor · ${status?.host ?? "booking-prod"}* — صحة النظام ${score}/100`,
      `${active.length} مشكلة مفتوحة (حرج ${sevCounts[0].n} · عالي ${sevCounts[1].n} · متوسط ${sevCounts[2].n}) · ${totalEvents.toLocaleString("en-US")} حدث في آخر ${status?.window ?? "6h"}`,
      "",
      ...top.map((t, i) => `${i + 1}. [${SEVERITY_META[t.severity].label}] ${t.title} — ${t.count.toLocaleString("en-US")} مرة${t.endpoint ? ` · ${t.endpoint}` : ""}`),
      status ? `\n${status.grafanaUrl}` : "",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      notify("تم نسخ ملخص الحالة — الصقه في واتساب أو سلاك");
    } catch {
      notify("تعذّر النسخ");
    }
  }, [active, score, status, totalEvents, sevCounts, notify]);

  const sevAll = sevCounts.reduce((s, c) => s + c.n, 0);
  const anyFilter = sev !== "all" || cat !== "all" || quick !== "none" || q !== "" || stat !== "active";

  return (
    <>
      <PageHead title="المشاكل" sub={loaded ? `${filtered.length} من ${tasks.length} · آخر فحص ${ago(store.lastScan?.at)}` : "نقرأ اللوجز…"}>
        {anyFilter && (
          <button className="btn sm ghost" onClick={() => { setSev("all"); setCat("all"); setStat("active"); setQuick("none"); setQ(""); }}>مسح الفلاتر</button>
        )}
        <button className="btn sm" onClick={() => void copySummary()}>نسخ ملخص للمشاركة</button>
      </PageHead>

      <div className="layout">
        <aside className="rail">
          <section className="summary">
            <div className="sum-head">
              <div>
                <div className="sum-num">{loaded ? active.length : "—"}</div>
                <div className="sum-label">مشكلة مفتوحة</div>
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
            <p className="sum-text">{loaded ? `${mood(score).title} — ${mood(score).text}` : "نقرأ اللوجز…"}</p>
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
              <div className="stat"><span>أسطر مقروءة</span><b>{(store.lastScan?.linesRead ?? 0).toLocaleString("en-US")}</b></div>
              <div className="stat"><span>محلولة</span><b>{resolved.length}</b></div>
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

        <div className="stage">

      <div className="sevchips mob-only" role="group" aria-label="الخطورة">
        <button className={sev === "all" ? "on" : ""} onClick={() => setSev("all")}>الكل <b>{sevAll}</b></button>
        {sevCounts.map(({ s, n }) => (
          <button key={s} className={`${s} ${sev === s ? "on" : ""}`} onClick={() => { haptic(8); setSev(sev === s ? "all" : s); }}>
            <i />{SEVERITY_META[s].label} <b>{n}</b>
          </button>
        ))}
      </div>

      {catCounts.length > 0 && (
        <SlidingTabs<Category | "all">
          className="chipbar mob-only"
          value={cat}
          onChange={setCat}
          items={[
            { key: "all", label: "كل التصنيفات", count: active.length },
            ...catCounts.map(([c, n]) => ({ key: c, label: CATEGORY_META[c].label, count: n })),
          ]}
        />
      )}

      <div className="toolbar">
        <div className="search">
          <input ref={searchRef} type="search" placeholder="ابحث في المشاكل واللوجز والـ endpoints" value={q} onChange={(e) => setQ(e.target.value)} />
          <kbd className="kbd desk-only">/</kbd>
        </div>
        <SlidingTabs<StatusFilter> className="status-seg" skin="seg" value={stat} onChange={setStat} items={STATUS_TABS} />
      </div>

      <div className="tools">
        <div className="quick">
          {QUICKS.map((x) => (
            <button key={x.key} className={quick === x.key ? "on" : ""} onClick={() => { haptic(8); setQuick(quick === x.key ? "none" : x.key); }}>{x.label}</button>
          ))}
        </div>
        <div className="tools-end">
          <Dropdown<SortKey> caption="ترتيب" value={sort} onChange={setSort} options={SORTS} />
          <button className={`icon-btn desk-only ${dense ? "on" : ""}`} title="عرض مضغوط" aria-pressed={dense} onClick={() => { setDense(!dense); localStorage.setItem("ld-dense", dense ? "0" : "1"); }}>مضغوط</button>
        </div>
      </div>

      <div className={`list ${dense ? "dense" : ""}`} ref={listRef}>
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
              data-i={i}
              className={`card sev-${t.severity} ${fresh.has(t.id) ? "fresh" : ""} ${selected === t.id ? "selected" : ""} ${cursor === i ? "kb" : ""}`}
              onClick={() => openTask(t.id)}
            >
              <div className="card-main">
                <div className="card-top">
                  <span className="sev">{SEVERITY_META[t.severity].label}</span>
                  <span className="cat">{c.label}</span>
                  <span className="time">{ago(t.lastSeen)}</span>
                </div>
                <h3 dir="auto">{t.title}</h3>
                {(t.endpoint || t.containers.length > 0) && (
                  <div className="where">
                    {t.endpoint && <code>{t.endpoint}</code>}
                    {t.httpStatus ? <code className={t.httpStatus >= 500 ? "s5" : "s4"}>{t.httpStatus}</code> : null}
                    {t.containers.slice(0, 2).map((x) => <code key={x} className="svc">{x}</code>)}
                  </div>
                )}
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
              {status && (
                <div className="quick-act desk-only">
                  <span role="link" tabIndex={0} onClick={(e) => { e.stopPropagation(); window.open(grafanaIssueLink(status.grafanaUrl, t), "_blank", "noopener"); }}>Grafana ↗</span>
                  <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(t.title).then(() => notify("تم نسخ العنوان")); }}>نسخ</span>
                </div>
              )}
            </button>
          );
        })}
      </div>
        </div>
      </div>
    </>
  );
}
