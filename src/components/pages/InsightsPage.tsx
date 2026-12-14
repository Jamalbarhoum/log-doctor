"use client";

import { useRouter } from "next/navigation";
import { CATEGORY_META } from "@/lib/categories";
import { PageHead, useApp, windowToMs } from "../AppShell";
import { Insights } from "../Insights";
import { dateTime, grafanaLink } from "../format";

/** Everything Grafana can tell a developer at a glance, plus the shortcuts to dig deeper there. */
export function InsightsPage() {
  const { status, store, active, resolved, catCounts, notify } = useApp();
  const router = useRouter();
  const scan = store.lastScan;
  const win = status?.window ?? "6h";
  const max = Math.max(1, ...catCounts.map(([, n]) => n));
  const copy = (text: string, msg: string) => navigator.clipboard.writeText(text).then(() => notify(msg), () => notify("تعذّر النسخ"));

  return (
    <>
      <PageHead title="التحليلات" sub={`أرقام لوجز ${status?.host ?? "booking-prod"} من Grafana · آخر ${win}`}>
        {status && <a className="btn sm" href={status.grafanaUrl} target="_blank" rel="noreferrer">افتح اللوحة في Grafana ↗</a>}
      </PageHead>

      <Insights
        bare
        limit={10}
        active={active}
        resolved={resolved}
        windowMs={windowToMs(win)}
        windowLabel={win}
        onPickEndpoint={(e) => router.push(`/issues?q=${encodeURIComponent(e)}`)}
        onPickCategory={(c) => router.push(`/issues?q=${encodeURIComponent(c)}`)}
      />

      <div className="two-col">
        <section className="panel">
          <h3>المشاكل حسب التصنيف</h3>
          {catCounts.length === 0 && <p className="ins-empty">لا مشاكل مفتوحة</p>}
          {catCounts.map(([c, n]) => (
            <button key={c} className="ins-row" onClick={() => router.push(`/issues?cat=${c}`)}>
              <span style={{ direction: "rtl", textAlign: "start" }}>{CATEGORY_META[c].label}</span>
              <i style={{ ["--w" as string]: `${(n / max) * 100}%`, ["--c" as string]: "var(--brand)" }} />
              <b>{n}</b>
            </button>
          ))}
        </section>

        <section className="panel">
          <h3>آخر فحص</h3>
          <div className="kv"><span>الوقت</span><b>{dateTime(scan?.at)}</b></div>
          <div className="kv"><span>أسطر مقروءة</span><b>{(scan?.linesRead ?? 0).toLocaleString("en-US")}</b></div>
          <div className="kv"><span>أسطر فيها مشاكل</span><b>{(scan?.problemLines ?? 0).toLocaleString("en-US")}</b></div>
          <div className="kv"><span>مجموعات مشاكل</span><b>{scan?.issues ?? 0}</b></div>
          <div className="kv"><span>المصدر</span><b>{scan?.source === "demo" ? "بيانات تجريبية" : "Grafana / Loki"}</b></div>
          {scan?.query && (
            <>
              <div className="kv stack"><span>استعلام Loki</span><code className="qbox">{scan.query}</code></div>
              <div className="btn-row">
                <button className="btn sm" onClick={() => copy(scan.query, "تم نسخ الاستعلام")}>نسخ الاستعلام</button>
                {status && <a className="btn sm" href={grafanaLink(status.grafanaUrl, "error")} target="_blank" rel="noreferrer">أخطاء فقط في Grafana ↗</a>}
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
