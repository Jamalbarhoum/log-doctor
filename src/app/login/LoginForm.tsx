"use client";

import { useEffect, useState } from "react";
import { haptic } from "@/components/usePwa";

interface Props {
  google: boolean;
  misconfigured: boolean;
}

function errorText(error: string, email: string): string {
  switch (error) {
    case "not_allowed":
      return `الحساب ${email} غير مصرّح له بالدخول. التطبيق مقفول على حسابات محددة فقط.`;
    case "unverified":
      return "إيميل Google هذا غير موثّق.";
    case "cancelled":
      return "تم إلغاء تسجيل الدخول.";
    case "state":
      return "انتهت صلاحية محاولة الدخول، جرّب مرة ثانية.";
    case "google":
      return "تعذّر التحقق من Google، جرّب مرة ثانية.";
    case "google_off":
      return "الدخول بـ Google غير مفعّل على الخادم.";
    default:
      return "";
  }
}

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function LoginForm({ google, misconfigured }: Props) {
  const [error, setError] = useState("");
  const [going, setGoing] = useState(false);
  const [shake, setShake] = useState(0);
  const [next, setNext] = useState("/");

  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const n = p.get("next");
    if (n && n.startsWith("/") && !n.startsWith("//")) setNext(n);
    const e = errorText(p.get("error") ?? "", p.get("email") ?? "");
    if (e) {
      setError(e);
      setShake(1);
    }
  }, []);

  return (
    <main className="login">
      <div className="login-card rise" key={shake} data-shake={shake > 0 || undefined}>
        <h1>Log Doctor</h1>
        <p>مراقبة لوجز booking-prod</p>

        {misconfigured && (
          <div className="login-error">
            الدخول بـ Google غير مفعّل. أضف <code>GOOGLE_CLIENT_ID</code> و<code>GOOGLE_CLIENT_SECRET</code> في إعدادات البيئة.
          </div>
        )}

        {google && (
          <>
            <a
              className={`google-btn ${going ? "busy" : ""}`}
              href={`/api/auth/google?next=${encodeURIComponent(next)}`}
              onClick={() => { setGoing(true); haptic(12); }}
            >
              {going ? <span className="spin dark" /> : <GoogleMark />}
              سجّل دخول بـ Google
            </a>
            <div className="login-hint">الدخول متاح لحسابات الفريق المعتمدة فقط</div>
          </>
        )}

        {error && <div className="login-error">{error}</div>}
      </div>
    </main>
  );
}
