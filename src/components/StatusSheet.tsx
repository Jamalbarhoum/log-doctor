"use client";

import { useEffect, useState } from "react";

interface Me { via: "google"; email: string | null; name: string | null; picture: string | null }
import type { ScanInfo } from "@/lib/types";
import { ago } from "./format";
import { NotificationCenter } from "./NotificationCenter";
import { Integrations } from "./Integrations";
import { setPref, usePref, useTheme } from "./prefs";
import { ThemeSwitch } from "./ThemeToggle";

export interface AppStatus {
  grafana: boolean;
  grafanaUrl: string;
  host: string;
  window: string;
  ai: boolean;
  repo: string | null;
  fixMode: "local" | "cloud" | null;
  baseBranch: string;
  persistent: boolean;
  protected: boolean;
  google: boolean;
  push: boolean;
  cron: boolean;
  lastCheck: number | null;
  serverDown: { since: number | null; reason: string | null } | null;
  github: string | null;
  repoName: string;
  bandwidth: { used: number; limit: number } | null;
  allowedCount: number;
  /** Where each credential comes from for the signed-in person: their own, the team's, or nothing. */
  mine?: Record<"anthropic" | "github" | "grafana", "user" | "team" | null>;
}

interface Props {
  status: AppStatus;
  scan?: ScanInfo;
  auto: boolean;
  onAuto: (v: boolean) => void;
  pwa: { canInstall: boolean; install: () => Promise<boolean>; standalone: boolean; ios: boolean };
}

const gb = (n: number) => (n / 1024 ** 3).toFixed(n < 1024 ** 3 ? 2 : 1);

/** Redis traffic this month as a meter; scans slow down past 60% and 85% so the plan is never suspended. */
function Usage({ used, limit }: { used: number; limit: number }) {
  const share = Math.min(1, used / limit);
  const level = share >= 0.85 ? "bad" : share >= 0.6 ? "warn" : "ok";
  const note = level === "bad" ? "الفحص صار كل 15 دقيقة لحماية الحد" : level === "warn" ? "الفحص صار كل 5 دقايق لحماية الحد" : "ضمن الحد المجاني بأمان";
  return (
    <div className="meter">
      <div className="meter-top">
        <span>استهلاك التخزين هذا الشهر</span>
        <b>{gb(used)} <small>/ {gb(limit)} GB</small></b>
      </div>
      <div className={`meter-track ${level}`}><i style={{ width: `${Math.max(2, share * 100)}%` }} /></div>
      <small className="meter-note">{note}</small>
    </div>
  );
}

function Row({ ok, title, good, bad }: { ok: boolean; title: string; good: string; bad: string }) {
  return (
    <div className="srow">
      <div>
        <b>{title}</b>
        <span>{ok ? good : bad}</span>
      </div>
      <em className={`pill ${ok ? "ok" : "warn"}`}><i />{ok ? "متصل" : "غير مفعّل"}</em>
    </div>
  );
}

export function StatusView({ status, scan, auto, onAuto, pwa }: Props) {
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    void fetch("/api/auth/me").then((r) => r.json()).then(setMe).catch(() => undefined);
  }, []);
  const theme = useTheme();
  const doctorOn = usePref("ld-doctor", "1") !== "0";
  const down = Boolean(status.serverDown);
  const scanError = Boolean(scan?.error);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    location.replace("/login");
  }

  return (
    <div className="status-body">
      <Integrations />
      <div className="status-cols">
        <div className="col">
          {me && (
            <div className="profile">
              {me.picture ? <img src={me.picture} alt="" referrerPolicy="no-referrer" /> : <span className="me-av">{(me.name ?? me.email ?? "؟").slice(0, 1)}</span>}
              <div>
                <b>{me.name ?? me.email?.split("@")[0]}</b>
                <span>{me.email}</span>
              </div>
              <em className="pill ok"><i />مصرّح</em>
            </div>
          )}

          <section className={`health ${down ? "down" : scanError ? "warn" : ""}`}>
            <div className="health-head">
              <span className="pulse" />
              <div>
                <b>{down ? "السيرفر متوقف" : scanError ? "الفحص متعثّر" : "كل شي يشتغل"}</b>
                <span>{down ? status.serverDown?.reason ?? "ما في استجابة من booking-prod" : scanError ? scan?.error : `مراقبة ${status.host} مباشرة`}</span>
              </div>
            </div>
            <div className="tiles">
              <div><small>آخر فحص</small><b>{ago(scan?.at)}</b></div>
              <div><small>مشاكل في النافذة</small><b>{(scan?.issues ?? 0).toLocaleString("en-US")}</b></div>
              <div><small>أسطر مقروءة</small><b>{(scan?.linesRead ?? 0).toLocaleString("en-US")}</b></div>
            </div>
            {status.bandwidth && <Usage used={status.bandwidth.used} limit={status.bandwidth.limit} />}
          </section>

          <h4 className="group-title">الاتصالات</h4>
          <div className="group">
            <Row ok={status.grafana} title="Grafana" good={`يقرأ لوجز ${status.host}`} bad="اربط توكن Grafana الخاص بك" />
            <Row ok={status.ai} title="تحليل Claude" good="زر «حلّل واقترح الحل» جاهز" bad="اربط مفتاح Claude الخاص بك" />
            <Row ok={Boolean(status.github)} title="GitHub" good={`يفتح Issues في ${status.github}`} bad="يحتاج GITHUB_TOKEN" />
            <Row ok={status.persistent} title="التخزين" good="الحالات محفوظة بشكل دائم" bad="مؤقت، أضف Upstash Redis" />
            <Row
              ok={status.protected}
              title="الدخول"
              good={status.allowedCount > 0 ? `Google فقط، لـ ${status.allowedCount} حسابات محددة` : "Google: أي حساب، والبيانات حسب حساباتك المربوطة"}
              bad="مفتوح (الوضع التجريبي فقط)"
            />
            {status.repo && <Row ok title="الإصلاح التلقائي" good={`يفتح PR على ${status.baseBranch}`} bad="" />}
          </div>

        </div>
        <div className="col">
          <h4 className="group-title">المظهر والمساعد</h4>
          <div className="group">
            <div className="row toggle">
              <span>
                الوضع الداكن
                <small>{theme === "dark" ? "داكن دافئ بلمسات برتقالية" : "فاتح · يتبع جهازك عند أول زيارة"}</small>
              </span>
              <ThemeSwitch />
            </div>
            <label className="row toggle">
              <span>
                الدكتور لوجي
                <small>{doctorOn ? "المساعد يتجول في الصفحة ويفحص لك السجلات" : "مخفي · لن يظهر في أي صفحة"}</small>
              </span>
              <span className="switch">
                <input type="checkbox" checked={doctorOn} onChange={(e) => setPref("ld-doctor", e.target.checked ? "1" : "0")} />
                <span className="track" />
              </span>
            </label>
          </div>

          <NotificationCenter status={status} />

          <h4 className="group-title">التحديث</h4>
          <div className="group">
            <label className="row toggle">
              <span>
                تحديث تلقائي
                <small>كل دقيقة والتطبيق مفتوح، ويتوقف وهو بالخلفية</small>
              </span>
              <span className="switch">
                <input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} />
                <span className="track" />
              </span>
            </label>
            <div className="row"><span>النافذة الزمنية</span><b>آخر {status.window}</b></div>
            {scan?.query && (
              <details className="row stack query">
                <summary>استعلام Loki</summary>
                <code>{scan.query}</code>
              </details>
            )}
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
            <button className="logout" onClick={logout}>تسجيل الخروج</button>
          )}
        </div>
      </div>
    </div>
  );
}
