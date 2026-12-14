"use client";

import { useEffect, useMemo, useState } from "react";
import type { Task } from "@/lib/types";
import { SEV_COLOR, ago } from "./format";

interface Data {
  at: number;
  source: "grafana" | "demo";
  buckets: number;
  volume: number[];
  errors: number[];
  byContainer: { name: string; total: number; errors: number }[];
  lastLogAt: number | null;
  latencyMs: number;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n));

function Chart({ volume, errors, windowMs }: { volume: number[]; errors: number[]; windowMs: number }) {
  const W = 640, H = 150, pad = 4;
  const n = volume.length;
  const maxV = Math.max(1, ...volume);
  const maxE = Math.max(1, ...errors);
  // RTL: oldest bucket on the right, matching the sparklines.
  const x = (i: number) => W - pad - (i / Math.max(1, n - 1)) * (W - pad * 2);
  const yV = (v: number) => H - 18 - (v / maxV) * (H - 34);
  const yE = (v: number) => H - 18 - (v / maxE) * (H - 34);
  const path = (arr: number[], y: (v: number) => number) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${path(volume, yV)} L${x(n - 1)},${H - 18} L${x(0)},${H - 18} Z`;
  const peak = errors.indexOf(Math.max(...errors));
  const bucketMs = windowMs / n;
  const peakAt = new Date(Date.now() - windowMs + (peak + 0.5) * bucketMs).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Riyadh" });
  return (
    <svg className="ins-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="insV" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8d8378" stopOpacity=".28" />
          <stop offset="1" stopColor="#8d8378" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={(H - 18) * f} y2={(H - 18) * f} stroke="currentColor" strokeOpacity=".08" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={area} fill="url(#insV)" />
      <path d={path(volume, yV)} fill="none" stroke="#8d8378" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <path d={path(errors, yE)} fill="none" stroke={SEV_COLOR.critical} strokeWidth="2.2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      {errors[peak] > 0 && <circle cx={x(peak)} cy={yE(errors[peak])} r="4" fill={SEV_COLOR.critical} stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      <title>{`ذروة الأخطاء ${peakAt}`}</title>
    </svg>
  );
}

/** Developer overview: whole-log health from Grafana plus what the open issues say about where to look. */
export type InsightPart = "chart" | "pulse" | "services" | "endpoints" | "codes";
const ALL: InsightPart[] = ["chart", "pulse", "services", "endpoints", "codes"];

export function Insights({ active, resolved, windowMs, windowLabel, onPickEndpoint, onPickCategory, parts = ALL, limit = 5, bare = false }: {
  parts?: InsightPart[];
  limit?: number;
  /** No collapsible header: the page itself provides the title. */
  bare?: boolean;
  active: Task[];
  resolved: Task[];
  windowMs: number;
  windowLabel: string;
  onPickEndpoint: (endpoint: string) => void;
  onPickCategory: (container: string) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(true);
  const [, tick] = useState(0);

  useEffect(() => {
    const saved = localStorage.getItem("ld-insights");
    setOpen(saved ? saved === "1" : window.innerWidth > 720);
  }, []);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/insights")
        .then((r) => (r.ok ? (r.json() as Promise<Data>) : Promise.reject()))
        .then((d) => alive && (setData(d), setFailed(false)))
        .catch(() => alive && setFailed(true));
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 120_000);
    const k = setInterval(() => tick((n) => n + 1), 5_000);
    return () => {
      alive = false;
      clearInterval(t);
      clearInterval(k);
    };
  }, []);

  const derived = useMemo(() => {
    const ep = new Map<string, { n: number; sev: Task["severity"] }>();
    const codes = new Map<number, number>();
    const now = Date.now();
    for (const t of active) {
      if (t.endpoint) {
        const cur = ep.get(t.endpoint);
        ep.set(t.endpoint, { n: (cur?.n ?? 0) + t.count, sev: cur && cur.sev !== t.severity && ["critical", "high"].includes(cur.sev) ? cur.sev : t.severity });
      }
      if (t.httpStatus) codes.set(t.httpStatus, (codes.get(t.httpStatus) ?? 0) + t.count);
    }
    const fresh = active.filter((t) => now - t.firstSeen < 3600_000).length;
    const live = active.filter((t) => t.count > 0 && now - t.lastSeen < 5 * 60_000).length;
    const regressed = active.filter((t) => t.regressed).length;
    const day = resolved.filter((t) => t.resolvedAt && now - t.resolvedAt < 86_400_000);
    const mttr = day.length ? day.reduce((s, t) => s + ((t.resolvedAt ?? 0) - t.createdAt), 0) / day.length : 0;
    // Same buckets as the issue sparklines: sum every open issue per bucket.
    const nb = active[0]?.timeline.length ?? 24;
    const stack = new Array<number>(nb).fill(0);
    for (const t of active) t.timeline.forEach((v, i) => (stack[i] += v));
    return {
      endpoints: [...ep.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, limit),
      codes: [...codes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
      fresh, live, regressed, resolvedDay: day.length, mttr, stack,
    };
  }, [active, resolved, limit]);

  const totals = data ? { v: data.volume.reduce((s, x) => s + x, 0), e: data.errors.reduce((s, x) => s + x, 0) } : null;
  const rate = totals && totals.v ? (totals.e / totals.v) * 100 : 0;
  const half = data ? Math.floor(data.errors.length / 2) : 0;
  const prev = data ? data.errors.slice(0, half).reduce((s, x) => s + x, 0) : 0;
  const last = data ? data.errors.slice(half).reduce((s, x) => s + x, 0) : 0;
  const trend = prev ? Math.round(((last - prev) / prev) * 100) : 0;
  const silent = data?.lastLogAt ? Date.now() - data.lastLogAt > 5 * 60_000 : false;
  const maxEp = Math.max(1, ...derived.endpoints.map(([, v]) => v.n));
  const maxCode = Math.max(1, ...derived.codes.map(([, n]) => n));
  const mttrTxt = derived.mttr ? (derived.mttr < 3600_000 ? `${Math.round(derived.mttr / 60_000)} د` : `${(derived.mttr / 3600_000).toFixed(1)} س`) : "—";

  return (
    <section className={`insights ${bare ? "bare" : ""}`}>
      {!bare && <button className="ins-head" onClick={() => { setOpen(!open); localStorage.setItem("ld-insights", open ? "0" : "1"); }} aria-expanded={open}>
        <span><b>نظرة المطوّر</b><small>من Grafana · آخر {windowLabel}</small></span>
        <i>{open ? "إخفاء" : "عرض"}</i>
      </button>}
      {(bare || open) && (
        <div className="ins-grid">
          {parts.includes("chart") && <div className="ins-tile wide">
            <div className="ins-top">
              <div>
                <small>معدل الأخطاء من كل اللوجز</small>
                <b className={rate > 5 ? "bad" : rate > 2 ? "ok" : "good"}>{data ? rate.toFixed(1) + "%" : "—"}</b>
                {data && prev > 0 && <em className={trend > 10 ? "up" : trend < -10 ? "down" : ""}>{trend > 0 ? "▲" : trend < 0 ? "▼" : "■"} {Math.abs(trend)}% عن النصف الأول</em>}
              </div>
              <div className="ins-legend"><span><i className="g" />كل اللوجز {totals ? compact(totals.v) : ""}</span><span><i className="r" />أخطاء {totals ? compact(totals.e) : ""}</span></div>
            </div>
            {data ? <Chart volume={data.volume} errors={data.errors} windowMs={windowMs} /> : <div className="ins-chart skel">{failed ? "تعذّر جلب أرقام Grafana" : ""}</div>}
            <div className="ins-foot">
              <span className={silent ? "warn" : "live"}><i />{data?.lastLogAt ? `آخر لوج وصل ${ago(data.lastLogAt)}` : "لا لوجز حديثة"}</span>
              {data && <span>استجابة Grafana {data.latencyMs}ms</span>}
              {data?.source === "demo" && <span>تجريبي</span>}
            </div>
          </div>}

          {parts.includes("pulse") && <div className="ins-tile pulse-tile">
            <small>نبض الفريق</small>
            <div className="ins-stats">
              <div><b>{derived.live}</b><span>نشطة الآن</span></div>
              <div><b>{derived.fresh}</b><span>جديدة آخر ساعة</span></div>
              <div><b className={derived.regressed ? "bad" : ""}>{derived.regressed}</b><span>رجعت بعد الحل</span></div>
              <div><b>{derived.resolvedDay}</b><span>حُلّت اليوم</span></div>
              <div><b>{mttrTxt}</b><span>متوسط زمن الحل</span></div>
            </div>
          </div>}
          {parts.includes("services") && <div className="ins-tile">
            <small>الخدمات الأكثر ضجيجاً</small>
            {(data?.byContainer ?? []).slice(0, limit).map((c) => {
              const r = c.total ? (c.errors / c.total) * 100 : 0;
              return (
                <button key={c.name} className="ins-row" onClick={() => onPickCategory(c.name)} title="ابحث بهذه الخدمة">
                  <span className="mono">{c.name}</span>
                  <i style={{ ["--w" as string]: `${Math.min(100, r * 8)}%` }} className={r > 5 ? "bad" : ""} />
                  <b>{r.toFixed(1)}%</b>
                </button>
              );
            })}
            {!data && <p className="ins-empty">—</p>}
          </div>}

          {parts.includes("endpoints") && <div className="ins-tile">
            <small>أكثر الـ endpoints فشلاً</small>
            {derived.endpoints.map(([ep, v]) => (
              <button key={ep} className="ins-row" onClick={() => onPickEndpoint(ep)} title={ep}>
                <span className="mono">{ep}</span>
                <i style={{ ["--w" as string]: `${(v.n / maxEp) * 100}%`, ["--c" as string]: SEV_COLOR[v.sev] }} />
                <b>{fmt(v.n)}</b>
              </button>
            ))}
            {derived.endpoints.length === 0 && <p className="ins-empty">لا endpoints متأثرة</p>}
          </div>}

          {parts.includes("codes") && <div className="ins-tile">
            <small>رموز HTTP</small>
            <div className="ins-codes">
              {derived.codes.map(([c, n]) => (
                <div key={c} title={`${fmt(n)} مرة`}>
                  <i style={{ height: `${Math.max(8, (n / maxCode) * 100)}%`, background: c >= 500 ? SEV_COLOR.critical : c >= 400 ? SEV_COLOR.high : SEV_COLOR.medium }} />
                  <b>{c}</b>
                </div>
              ))}
              {derived.codes.length === 0 && <p className="ins-empty">—</p>}
            </div>
          </div>}

        </div>
      )}
    </section>
  );
}
