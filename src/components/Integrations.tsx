"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "./AppShell";
import { haptic } from "./usePwa";

type Svc = "anthropic" | "github" | "grafana";

interface Item {
  service: Svc;
  mine: { hint: string; meta: Record<string, string | boolean>; at: number } | null;
  team: boolean;
}
interface Data {
  email: string;
  repo: string;
  grafanaHost: string;
  oauth: { github: boolean };
  account: { grafana: boolean };
  services: Item[];
}

const INFO: Record<Svc, { name: string; tag: string; what: string; placeholder: string; url: string; urlLabel: string; steps: string[]; glyph: React.ReactNode }> = {
  anthropic: {
    name: "Claude",
    tag: "تحليل المشاكل واقتراح الحل",
    what: "يحلل المشكلة ويكتب السبب الجذري وخطوات الإصلاح. Claude لا يوفّر «تسجيل دخول» لهذا الغرض، لذلك يعمل بمفتاح الفريق تلقائياً، ويمكنك إضافة مفتاحك لتُحتسب الكلفة عليك.",
    placeholder: "sk-ant-api03-…",
    url: "https://console.anthropic.com/settings/keys",
    urlLabel: "افتح مفاتيح Anthropic",
    steps: ["ادخل console.anthropic.com ثم Settings ← API Keys", "اضغط Create Key وسمّه Log Doctor", "انسخ المفتاح (يظهر مرة واحدة) والصقه هنا"],
    glyph: <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6 6 18" />,
  },
  github: {
    name: "GitHub",
    tag: "فتح Issues وPR باسمك",
    what: "سجّل الدخول بحساب GitHub ليفتح الدكتور الـ Issues والـ Pull Requests باسمك، دون نسخ أي توكن.",
    placeholder: "github_pat_…",
    url: "https://github.com/settings/personal-access-tokens/new",
    urlLabel: "أنشئ توكن في GitHub",
    steps: ["ادخل Settings ← Developer settings ← Fine-grained tokens", "اختر المستودع المطلوب فقط ومنح Issues: Read and write", "انسخ التوكن والصقه هنا"],
    glyph: <><circle cx="7" cy="6" r="2.2" /><circle cx="7" cy="18" r="2.2" /><circle cx="17" cy="9" r="2.2" /><path d="M7 8.2v7.6M17 11.2c0 3.6-5 2.6-10 5.2" /></>,
  },
  grafana: {
    name: "Grafana",
    tag: "قراءة اللوجز بصلاحياتك",
    what: "اربط توكن Grafana الخاص بك لتُعرض السجلات بصلاحياتك أنت. لا يوجد مفتاح مشترك، ومن لم يربط لا يرى بيانات.",
    placeholder: "glsa_…",
    url: "https://grafana.cleanlife.tech/org/serviceaccounts",
    urlLabel: "افتح Service Accounts",
    steps: ["Administration ← Users and access ← Service accounts", "أنشئ حساباً بدور Viewer ثم Add service account token", "انسخ التوكن (يبدأ بـ glsa_) والصقه هنا"],
    glyph: <><rect x="4" y="11" width="3.6" height="8" rx="1" /><rect x="10.2" y="5" width="3.6" height="14" rx="1" /><rect x="16.4" y="8" width="3.6" height="11" rx="1" /></>,
  },
};

const ORDER: Svc[] = ["anthropic", "github", "grafana"];

function Card({ item, data, onChanged }: { item: Item; data: Data; onChanged: () => void }) {
  const info = INFO[item.service];
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const { notify, refreshStatus } = useApp();

  const state: "mine" | "team" | "none" = item.mine ? "mine" : item.team ? "team" : "none";
  const via = (item.mine?.meta.via as string | undefined) ?? (item.mine ? "key" : "");
  const canOAuth = item.service === "github" && data.oauth.github;
  const canAccount = item.service === "grafana" && data.account.grafana;
  const oauthOnly = item.service === "github"; // GitHub is linked by signing in, never by a pasted token
  const keyOptional = canOAuth || canAccount || item.service === "anthropic";

  async function linkAccount() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/integrations/${item.service}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "account" }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "تعذّر الربط");
        haptic(30);
        return;
      }
      setDone(true);
      setTimeout(() => setDone(false), 1100);
      notify(`تم ربط ${info.name} بحسابك`);
      haptic(15);
      onChanged();
      void refreshStatus();
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/integrations/${item.service}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "تعذّر الربط");
        haptic(30);
        return;
      }
      setToken("");
      setShow(false);
      setDone(true);
      setTimeout(() => {
        setDone(false);
        setOpen(false);
      }, 1100);
      notify(`تم ربط ${info.name} بحسابك`);
      haptic(15);
      onChanged();
      void refreshStatus();
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm(`فصل ${info.name}؟ سيُحذف مفتاحك المحفوظ.`)) return;
    setBusy(true);
    await fetch(`/api/integrations/${item.service}`, { method: "DELETE" }).catch(() => undefined);
    setBusy(false);
    notify(`تم فصل ${info.name}`);
    onChanged();
    void refreshStatus();
  }

  const meta = item.mine?.meta ?? {};
  const detail =
    via === "account"
      ? `حسابك عضو في ${data.grafanaHost}`
      : item.service === "github" && meta.login
      ? `@${meta.login}${meta.repoOk === false ? " · لا يصل إلى " + data.repo : ` · يصل إلى ${data.repo}`}`
      : item.service === "grafana" && meta.org
        ? `${meta.org} · ${data.grafanaHost}`
        : item.service === "anthropic" && item.mine
          ? "المفتاح صالح"
          : "";
  const warn = item.service === "github" && meta.repoOk === false;

  return (
    <article className={`int-card ${state} ${open ? "open" : ""} ${done ? "done" : ""}`}>
      <header>
        <span className={`int-ico ${item.service}`}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{info.glyph}</svg>
        </span>
        <div className="int-title">
          <b>{info.name}</b>
          <small>{info.tag}</small>
        </div>
        <em className={`pill ${state === "mine" ? (warn ? "warn" : "ok") : state === "team" ? "team" : "off"}`}>
          <i />
          {state === "mine" ? (warn ? "يحتاج صلاحية" : via === "key" ? "متصل بمفتاحك" : "مرتبط بحسابك") : state === "team" ? "مفتاح الفريق" : "غير متصل"}
        </em>
      </header>

      <p className="int-what">{info.what}</p>

      {state === "mine" && (
        <div className="int-key">
          {via === "account" ? <code>حساب</code> : via === "oauth" ? <code>GitHub</code> : <code>••••••••{item.mine!.hint}</code>}
          {detail && <span className={warn ? "warn" : ""}>{detail}</span>}
        </div>
      )}
      {state === "team" && <p className="int-note">يعمل الآن بمفتاح مشترك للفريق. اربط مفتاحك لتعمل باسمك وصلاحياتك.</p>}

      {!open && (
        <>
          <div className="int-actions">
            {canOAuth && state !== "mine" && (
              <a className="btn sm primary" href="/api/integrations/github/oauth" onClick={() => haptic(10)}>سجّل الدخول بـ GitHub</a>
            )}
            {canAccount && state !== "mine" && (
              <button className="btn sm primary" onClick={() => void linkAccount()} disabled={busy}>
                {busy ? <span className="spin" /> : done ? "✓" : null} {busy ? "جاري التحقق…" : "اربطه بحسابي"}
              </button>
            )}
            {state === "mine" && (via === "account" || via === "oauth" || oauthOnly) && canOAuth && (
              <a className="btn sm" href="/api/integrations/github/oauth">أعد تسجيل الدخول</a>
            )}
            {!keyOptional && !oauthOnly && (
              <button className={`btn sm ${state === "mine" ? "" : "primary"}`} onClick={() => setOpen(true)}>
                {state === "mine" ? "تحديث المفتاح" : state === "team" ? "استخدم مفتاحي" : "ربط الآن"}
              </button>
            )}
            {state === "mine" && <button className="btn sm ghost danger" onClick={() => void disconnect()} disabled={busy}>فصل</button>}
          </div>
          {keyOptional && !oauthOnly && (
            <button className="int-alt" onClick={() => setOpen(true)}>
              {item.service === "anthropic" ? "أضف مفتاح Claude الخاص بي (اختياري)" : "أو استخدم مفتاحاً شخصياً بدلاً من ذلك"}
            </button>
          )}
          {error && <p className="int-error" role="alert">{error}</p>}
          {item.service === "github" && !data.oauth.github && state !== "mine" && (
            <p className="int-note">
              تسجيل الدخول بـ GitHub غير مفعّل على الخادم بعد. على المسؤول إنشاء OAuth App في GitHub (Settings ← Developer settings ← OAuth Apps) وجعل الـ Callback URL
              {" "}<code>{"<APP_URL>"}/api/integrations/github/oauth</code>{" "}ثم إضافة GITHUB_OAUTH_CLIENT_ID وGITHUB_OAUTH_CLIENT_SECRET في Vercel وإعادة النشر.
            </p>
          )}
        </>
      )}

      {open && (
        <form className="int-form" onSubmit={(e) => { e.preventDefault(); if (token.trim()) void connect(); }} autoComplete="off">
          <label>
            <span>{item.service === "github" ? "Personal access token" : item.service === "grafana" ? "Service account token" : "API key"}</span>
            <div className="int-input">
              <input
                type={show ? "text" : "password"}
                value={token}
                onChange={(e) => { setToken(e.target.value); setError(""); }}
                placeholder={info.placeholder}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                dir="ltr"
                autoFocus
                name={`ld-${item.service}-token`}
              />
              <button type="button" className="int-eye" onClick={() => setShow(!show)} aria-label={show ? "إخفاء" : "إظهار"}>{show ? "إخفاء" : "إظهار"}</button>
            </div>
          </label>
          {error && <p className="int-error" role="alert">{error}</p>}
          <div className="int-actions">
            <button className="btn sm primary" type="submit" disabled={busy || !token.trim()}>
              {busy ? <span className="spin" /> : done ? "✓" : null} {busy ? "جاري التحقق…" : done ? "تم الربط" : "تحقق واربط"}
            </button>
            <button className="btn sm ghost" type="button" onClick={() => { setOpen(false); setToken(""); setError(""); }}>إلغاء</button>
          </div>
          <details className="int-help">
            <summary>كيف أحصل على المفتاح؟</summary>
            <ol>{info.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            <a href={info.url} target="_blank" rel="noreferrer">{info.urlLabel} ↗</a>
          </details>
        </form>
      )}
    </article>
  );
}

/** "My connections": each person links their own Claude, GitHub and Grafana credentials. */
export function Integrations() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/integrations", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData((await res.json()) as Data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  const { notify } = useApp();
  useEffect(() => {
    void load();
    // Back from GitHub sign-in: show the result once, then tidy the URL.
    const p = new URLSearchParams(location.search);
    const ok = p.get("linked");
    const bad = p.get("linked_error");
    if (ok || bad) {
      notify(ok ? "تم ربط GitHub بحسابك" : bad ?? "تعذّر الربط");
      history.replaceState(null, "", location.pathname);
    }
  }, [load, notify]);

  const items = data ? ORDER.map((s) => data.services.find((x) => x.service === s)!).filter(Boolean) : [];
  return (
    <section className="integrations">
      <div className="int-head">
        <div>
          <h3>ربطي الشخصي</h3>
          <p>اربط مفاتيحك أنت ليعمل Log Doctor باسمك وصلاحياتك{data ? ` (${data.email})` : ""}.</p>
        </div>
        <span className="int-lock" title="تُشفَّر المفاتيح على الخادم ولا تظهر مرة أخرى">
          <svg viewBox="0 0 20 20" aria-hidden><rect x="4" y="9" width="12" height="8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          مشفّرة ومخفية
        </span>
      </div>
      {failed && <p className="int-error">تعذّر تحميل حالة الربط. أعد تحميل الصفحة.</p>}
      <div className="int-grid">
        {!data && !failed && [0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 190 }} />)}
        {data && items.map((it) => <Card key={it.service} item={it} data={data} onChanged={load} />)}
      </div>
    </section>
  );
}
