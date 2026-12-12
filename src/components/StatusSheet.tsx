"use client";

import { useCallback, useEffect, useState } from "react";

interface Me { via: "google" | "code"; email: string | null; name: string | null; picture: string | null }
import type { ScanInfo } from "@/lib/types";
import { ago } from "./format";
import { NotificationCenter } from "./NotificationCenter";

export interface AppStatus {
  grafana: boolean;
  grafanaUrl: string;
  host: string;
  window: string;
  ai: boolean;
  repo: string | null;
  baseBranch: string;
  persistent: boolean;
  protected: boolean;
  google: boolean;
  membership: boolean | null;
  push: boolean;
  cron: boolean;
  lastCheck: number | null;
  serverDown: { since: number | null; reason: string | null } | null;
  github: string | null;
  repoName: string;
  bandwidth: { used: number; limit: number } | null;
}

/** Redis traffic this month, as "1.2 / 10 GB"; scans slow down past 60% and 85%. */
function usage(b: { used: number; limit: number }) {
  const gb = (n: number) => (n / 1024 ** 3).toFixed(n < 1024 ** 3 ? 2 : 1);
  const share = b.used / b.limit;
  const note = share >= 0.85 ? " — الفحص كل 15 دقيقة" : share >= 0.6 ? " — الفحص كل 5 دقايق" : "";
  return `${gb(b.used)} / ${gb(b.limit)} GB${note}`;
}

interface Props {
  status: AppStatus;
  scan?: ScanInfo;
  auto: boolean;
  onAuto: (v: boolean) => void;
  pwa: { canInstall: boolean; install: () => Promise<boolean>; standalone: boolean; ios: boolean };
  onClose: () => void;
}

function Row({ ok, title, good, bad }: { ok: boolean; title: string; good: string; bad: string }) {
  return (
    <div className="srow">
      <div>
        <b>{title}</b>
        <span>{ok ? good : bad}</span>
      </div>
      <em className={ok ? "ok" : "warn"}>{ok ? "مفعّل" : "غير مفعّل"}</em>
    </div>
  );
}

export function StatusSheet({ status, scan, auto, onAuto, pwa, onClose }: Props) {
  const [closing, setClosing] = useState(false);
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    void fetch("/api/auth/me").then((r) => r.json()).then(setMe).catch(() => undefined);
  }, []);
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 300);
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    location.replace("/login");
  }

  return (
    <>
      <div className={`drawer-bg ${closing ? "closing" : ""}`} onClick={close} />
      <aside className={`drawer sheet-narrow ${closing ? "closing" : ""}`} role="dialog" aria-label="الحالة والإعدادات">
        <div className="grab" onClick={close} />
        <div className="drawer-head">
          <div className="drawer-bar">
            <h2>الحالة والإعدادات</h2>
            <button className="close" onClick={close}>إغلاق</button>
          </div>
        </div>
        <div className="drawer-body">
          {me && (
            <div className="group me-card">
              {me.picture ? <img src={me.picture} alt="" referrerPolicy="no-referrer" /> : <span className="me-av">{(me.name ?? me.email ?? "؟").slice(0, 1)}</span>}
              <div>
                <b>{me.name ?? (me.via === "code" ? "دخول بالرمز" : me.email)}</b>
                <span>{me.via === "google" ? me.email : "جلسة بالرمز المشترك"}</span>
              </div>
            </div>
          )}

          <h4 className="group-title">الاتصالات</h4>
          <div className="group">
            <Row ok={status.grafana} title="Grafana" good={`يقرأ لوجز ${status.host}`} bad="وضع تجريبي، يحتاج GRAFANA_TOKEN" />
            <Row ok={status.ai} title="تحليل Claude" good="زر «حلّل واقترح الحل» جاهز" bad="يحتاج ANTHROPIC_API_KEY" />
            <Row ok={Boolean(status.repo)} title="الإصلاح التلقائي" good={`يفتح PR على ${status.baseBranch}`} bad="متاح على النسخة المحلية فقط" />
            <Row ok={Boolean(status.github)} title="GitHub" good={`يفتح Issues في ${status.github}`} bad="يحتاج GITHUB_TOKEN" />
            <Row ok={status.persistent} title="حفظ التاسكات" good="الحالات محفوظة بشكل دائم" bad="مؤقت، أضف Upstash Redis" />
            {status.google && (
              <Row
                ok={status.membership === true}
                title="فحص عضوية Grafana"
                good="كل دخول يتأكد إن الشخص عضو في Grafana"
                bad={status.membership === null ? "يحتاج GRAFANA_TOKEN، حالياً أي إيميل من الشركة يدخل" : "التوكن ما يقدر يقرأ الأعضاء، حالياً أي إيميل من الشركة يدخل"}
              />
            )}
            <Row ok={status.protected} title="الحماية" good={status.google ? "الدخول بـ Google" : "الدخول برمز"} bad="مفتوح (الوضع التجريبي فقط)" />
          </div>

          <NotificationCenter status={status} />

          <h4 className="group-title">التحديث</h4>
          <div className="group">
            <label className="row toggle">
              <span>تحديث تلقائي كل 30 ثانية</span>
              <span className="switch">
                <input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} />
                <span className="track" />
              </span>
            </label>
            <div className="row"><span>آخر فحص</span><b>{ago(scan?.at)}</b></div>
            <div className="row"><span>أسطر مقروءة</span><b>{(scan?.linesRead ?? 0).toLocaleString("en-US")}</b></div>
            <div className="row"><span>النافذة الزمنية</span><b>{status.window}</b></div>
            {status.bandwidth && <div className="row"><span>استهلاك التخزين هذا الشهر</span><b>{usage(status.bandwidth)}</b></div>}
            {scan?.query && <div className="row stack"><span>الاستعلام</span><code>{scan.query}</code></div>}
          </div>

          <h4 className="group-title">التطبيق</h4>
          <div className="group">
            {pwa.standalone ? (
              <div className="row"><span>التثبيت</span><b>مثبّت على جهازك</b></div>
            ) : pwa.canInstall ? (
              <button className="row link" onClick={() => void pwa.install()}><span>ثبّت التطبيق على الجوال</span><b>›</b></button>
            ) : (
              <p className="hint">
                {pwa.ios ? "على الآيفون: اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»." : "من قائمة المتصفح اختر «تثبيت التطبيق»."}
              </p>
            )}
            <a className="row link" href={status.grafanaUrl} target="_blank" rel="noreferrer"><span>افتح Grafana</span><b>›</b></a>
          </div>

          {status.protected && (
            <div className="group">
              <button className="row link danger" onClick={logout}><span>تسجيل الخروج</span></button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
