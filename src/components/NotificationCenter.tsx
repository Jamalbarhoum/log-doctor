"use client";

import { useCallback, useEffect, useState } from "react";
import type { PushPrefs, Severity } from "@/lib/types";
import type { AppStatus } from "./StatusSheet";
import { ago } from "./format";

const LEVELS: { key: Severity; label: string; hint: string }[] = [
  { key: "critical", label: "حرجة", hint: "تبقى على الشاشة لين تفتحها" },
  { key: "high", label: "عالية", hint: "" },
  { key: "medium", label: "متوسطة", hint: "" },
  { key: "low", label: "منخفضة", hint: "" },
];
const DEFAULT: PushPrefs = { severities: ["critical", "high"], serverDown: true };

const PREFS_KEY = "ld-push-prefs";
function readLocalPrefs(): PushPrefs {
  try {
    return { ...DEFAULT, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") ?? {}) };
  } catch {
    return DEFAULT;
  }
}

type State = "loading" | "unsupported" | "ios-browser" | "denied" | "off" | "on";

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration()) ?? navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
}

export function NotificationCenter({ status }: { status: AppStatus }) {
  const [state, setState] = useState<State>("loading");
  const [prefs, setPrefs] = useState<PushPrefs>(DEFAULT);
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!supported) {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = matchMedia("(display-mode: standalone)").matches;
      setState(ios && !standalone ? "ios-browser" : "unsupported");
      return;
    }
    if (Notification.permission === "denied") return setState("denied");
    const reg = await registration();
    const current = await reg.pushManager.getSubscription();
    if (!current) return setState("off");
    const res = await fetch(`/api/push/subscribe?endpoint=${encodeURIComponent(current.endpoint)}`).then((r) => r.json()).catch(() => null);
    setSub(current);
    if (res?.subscribed) {
      setPrefs(res.prefs);
      localStorage.setItem(PREFS_KEY, JSON.stringify(res.prefs));
      setState("on");
      return;
    }
    // Permission and subscription still exist on the phone but the server lost its copy: save it again.
    const local = readLocalPrefs();
    try {
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: current.toJSON(), prefs: local }),
      });
      setPrefs(local);
      setState("on");
    } catch {
      setState("off");
    }
  }, []);

  useEffect(() => {
    if (status.push) void load();
  }, [status.push, load]);

  async function save(next: PushPrefs, s: PushSubscription | null = sub) {
    if (!s) return;
    setPrefs(next);
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: s.toJSON(), prefs: next }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "تعذّر الحفظ");
  }

  async function enable() {
    setBusy(true);
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "denied" : "off");
        return;
      }
      const { key } = (await fetch("/api/push/key").then((r) => r.json())) as { key: string | null };
      if (!key) throw new Error("الإشعارات غير مفعّلة على الخادم");
      const reg = await registration();
      await navigator.serviceWorker.ready;
      const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
      setSub(s);
      await save(prefs, s);
      setState("on");
      setMsg({ ok: true, text: "تم التفعيل على هذا الجهاز" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMsg(null);
    try {
      if (sub) {
        await fetch("/api/push/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe().catch(() => undefined);
      }
      setSub(null);
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  async function update(next: PushPrefs) {
    const prev = prefs;
    try {
      await save(next);
    } catch (e) {
      setPrefs(prev);
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }

  async function test(delay = 0) {
    if (!sub) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/push/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON(), delay }) });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setMsg(
      !res.ok
        ? { ok: false, text: data.error ?? "فشل الإرسال" }
        : delay
          ? { ok: true, text: `سكّر التطبيق الحين، الإشعار بيوصلك بعد ${delay} ثانية` }
          : { ok: true, text: "انرسل، لازم يوصلك خلال ثواني" },
    );
    setBusy(false);
  }

  const toggleLevel = (k: Severity, on: boolean) =>
    void update({ ...prefs, severities: on ? [...prefs.severities, k] : prefs.severities.filter((x) => x !== k) });

  return (
    <>
      <h4 className="group-title">مركز الإشعارات</h4>
      {status.serverDown && (
        <div className="group alert-down">
          <b>السيرفر {status.host} متوقف</b>
          <span>{status.serverDown.reason ?? "ما في استجابة"}{status.serverDown.since ? ` · من ${ago(status.serverDown.since)}` : ""}</span>
        </div>
      )}
      <div className="group">
        {!status.push ? (
          <p className="hint">الإشعارات تتفعّل بعد إضافة مفاتيح VAPID على الخادم.</p>
        ) : state === "loading" ? (
          <div className="row"><span>جاري التحقق…</span></div>
        ) : state === "ios-browser" ? (
          <p className="hint">على الآيفون الإشعارات تشتغل بعد تثبيت التطبيق: زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»، وافتحه من الأيقونة.</p>
        ) : state === "unsupported" ? (
          <p className="hint">هذا المتصفح ما يدعم الإشعارات.</p>
        ) : state === "denied" ? (
          <p className="hint">الإشعارات مرفوضة لهذا الموقع. فعّلها من إعدادات الجوال ← الإشعارات ← Log Doctor، ثم ارجع هنا.</p>
        ) : (
          <>
            <label className="row toggle">
              <span>
                الإشعارات على هذا الجهاز
                <small>{state === "on" ? "يرن الجوال لما تصير مشكلة حسب اختياراتك" : "مطفأة"}</small>
              </span>
              <span className="switch">
                <input type="checkbox" checked={state === "on"} disabled={busy} onChange={(e) => void (e.target.checked ? enable() : disable())} />
                <span className="track" />
              </span>
            </label>
            {state === "on" && (
              <>
                <label className="row toggle">
                  <span>
                    توقف السيرفر
                    <small>لما {status.host} يوقف عن كتابة اللوجز أو Grafana ما يرد</small>
                  </span>
                  <span className="switch">
                    <input type="checkbox" checked={prefs.serverDown} onChange={(e) => void update({ ...prefs, serverDown: e.target.checked })} />
                    <span className="track" />
                  </span>
                </label>
                {LEVELS.map((l) => (
                  <label className="row toggle" key={l.key}>
                    <span>
                      مشاكل {l.label}
                      {l.hint && <small>{l.hint}</small>}
                    </span>
                    <span className="switch">
                      <input type="checkbox" checked={prefs.severities.includes(l.key)} onChange={(e) => toggleLevel(l.key, e.target.checked)} />
                      <span className="track" />
                    </span>
                  </label>
                ))}
                <button className="row link" onClick={() => void test()} disabled={busy}><span>أرسل إشعار تجريبي</span><b>›</b></button>
                <button className="row link" onClick={() => void test(30)} disabled={busy}>
                  <span>
                    تجربة والتطبيق مسكّر
                    <small>اضغط وسكّر التطبيق، يوصلك بعد 30 ثانية</small>
                  </span>
                  <b>›</b>
                </button>
              </>
            )}
          </>
        )}
        {msg && <p className={msg.ok ? "note pad-x" : "error-text pad-x"}>{msg.text}</p>}
      </div>
      {status.push && (
        <p className="group-foot">
          {status.cron
            ? `الفحص الدوري ${status.lastCheck ? `· آخر فحص ${ago(status.lastCheck)}` : "· ما اشتغل لسه"}`
            : "الفحص الدوري غير مفعّل (CRON_SECRET)، الإشعارات ما بتوصل والتطبيق مسكّر"}
        </p>
      )}
    </>
  );
}
