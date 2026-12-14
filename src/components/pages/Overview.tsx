"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CATEGORY_META, SEVERITY_META } from "@/lib/categories";
import { PageHead, mood, useApp, windowToMs } from "../AppShell";
import { Insights } from "../Insights";
import { Sparkline } from "../Sparkline";
import { SEV_COLOR, ago } from "../format";
import { haptic } from "../usePwa";

/** The first screen: how healthy is the system, what needs attention now, where to go next. */
export function Overview() {
  const { status, store, loaded, active, resolved, score, sevCounts, catCounts, totalEvents, openTask, scanning } = useApp();
  const router = useRouter();
  const m = mood(score);
  const tone = score >= 80 ? "good" : score >= 55 ? "ok" : "bad";
  const win = status?.window ?? "6h";
  const attention = [...active]
    .sort((a, b) => SEVERITY_META[b.severity].rank - SEVERITY_META[a.severity].rank || b.count - a.count)
    .slice(0, 6);
  const maxCat = Math.max(1, ...catCounts.map(([, n]) => n));

  return (
    <>
      <PageHead title="نظرة عامة" sub={`${status?.host ?? "booking-prod"} · آخر ${win} · ${scanning ? "جاري الفحص…" : `فحص ${ago(store.lastScan?.at)}`}`} />

      <section className="hero">
        <div className="hero-main">
          <div className={`gauge ${tone}`} aria-hidden>
            <svg viewBox="0 0 120 120">
              <circle className="g-track" cx="60" cy="60" r="52" />
              <circle className="g-val" cx="60" cy="60" r="52" pathLength={100} strokeDasharray={`${loaded ? score : 0} 100`} />
            </svg>
            <b>{loaded ? score : "—"}</b>
            <small>الصحة</small>
          </div>
          <div className="hero-txt">
            <div className="sum-num">{loaded ? active.length : "—"}</div>
            <div className="sum-label">مشكلة مفتوحة · {totalEvents.toLocaleString("en-US")} حدث</div>
            <p>{loaded ? `${m.title} — ${m.text}` : "نقرأ اللوجز…"}</p>
          </div>
        </div>
        <div className="hero-side">
          <div className="sevbar" aria-hidden>
            {active.length > 0 && sevCounts.map(({ s, n }) => (n ? <span key={s} className={s} style={{ flexGrow: n }} /> : null))}
          </div>
          <div className="kpis">
            {sevCounts.map(({ s, n }) => (
              <Link key={s} href={`/issues?sev=${s}`} className={`kpi ${s}`} onClick={() => haptic(8)}>
                <span className="value">{n}</span>
                <span className="label">{SEVERITY_META[s].label}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <Insights
        bare
        parts={["chart", "pulse"]}
        active={active}
        resolved={resolved}
        windowMs={windowToMs(win)}
        windowLabel={win}
        onPickEndpoint={(e) => router.push(`/issues?q=${encodeURIComponent(e)}`)}
        onPickCategory={(c) => router.push(`/issues?q=${encodeURIComponent(c)}`)}
      />

      <div className="two-col wide-left">
        <section className="panel">
          <div className="panel-head">
            <h3>تحتاج انتباهك الآن</h3>
            <Link href="/issues">كل المشاكل ({active.length}) ›</Link>
          </div>
          {loaded && attention.length === 0 && <p className="ins-empty">لا مشاكل مفتوحة — كل شيء هادئ.</p>}
          {!loaded && [0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 58, marginBottom: 8 }} />)}
          <div className="attn">
            {attention.map((t) => (
              <button key={t.id} className={`attn-row sev-${t.severity}`} onClick={() => openTask(t.id)}>
                <span className="sevdot" />
                <span className="attn-main">
                  <b dir="auto">{t.title}</b>
                  <small>
                    {SEVERITY_META[t.severity].label} · {CATEGORY_META[t.category].label} · {ago(t.lastSeen)}
                    {t.regressed ? " · رجعت بعد الحل" : ""}
                  </small>
                </span>
                <span className="attn-spark"><Sparkline data={t.timeline} color={SEV_COLOR[t.severity]} width={90} height={26} fluid /></span>
                <span className="attn-count">{t.count.toLocaleString("en-US")}<small>مرة</small></span>
              </button>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>حسب التصنيف</h3>
            <Link href="/insights">التحليلات ›</Link>
          </div>
          {catCounts.length === 0 && <p className="ins-empty">—</p>}
          {catCounts.map(([c, n]) => (
            <Link key={c} href={`/issues?cat=${c}`} className="ins-row">
              <span style={{ direction: "rtl", textAlign: "start" }}>{CATEGORY_META[c].label}</span>
              <i style={{ ["--w" as string]: `${(n / maxCat) * 100}%`, ["--c" as string]: "var(--brand)" }} />
              <b>{n}</b>
            </Link>
          ))}
          <div className="go-row">
            <Link className="btn sm" href="/status">الحالة والتنبيهات</Link>
            {status && <a className="btn sm" href={status.grafanaUrl} target="_blank" rel="noreferrer">Grafana ↗</a>}
          </div>
        </section>
      </div>
    </>
  );
}
