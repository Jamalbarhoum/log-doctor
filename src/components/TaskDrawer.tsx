"use client";

import { useCallback, useEffect, useState } from "react";
import { CATEGORY_META, SEVERITY_META, STATUS_META } from "@/lib/categories";
import type { FixSession, Task, TaskStatus } from "@/lib/types";
import { SEV_COLOR, ago, dateTime, grafanaIssueLink, prettySample } from "./format";
import { Sparkline } from "./Sparkline";
import { buildFixPrompt } from "./copyPrompt";

interface Props {
  task: Task;
  grafanaUrl: string;
  aiReady: boolean;
  repo: string | null;
  fixMode: "local" | "cloud" | null;
  baseBranch: string;
  github: string | null;
  repoName: string;
  host: string;
  scanWindow: string;
  onClose: () => void;
  onChanged: (t: Task, note?: string) => void;
}

const THINKING = ["يقرأ نماذج اللوج…", "يبحث عن الكود المرتبط في booking_api…", "يقرأ الملفات ويربطها بالخطأ…", "يحدد السبب الجذري…", "يكتب خطة الحل…"];
const CONF_LABEL = { low: "منخفضة", medium: "متوسطة", high: "عالية" } as const;

export function TaskDrawer({ task, grafanaUrl, aiReady, repo, fixMode, baseBranch, github, repoName, host, scanWindow, onClose, onChanged }: Props) {
  const [planning, setPlanning] = useState(false);
  const [phase, setPhase] = useState(0);
  const [planError, setPlanError] = useState("");
  const [fix, setFix] = useState<FixSession | null>(task.fix ?? null);
  const [fixLog, setFixLog] = useState<string[]>([]);
  const [fixError, setFixError] = useState("");
  const [starting, setStarting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState("");
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 300);
  }, [onClose]);
  const cat = CATEGORY_META[task.category];

  const loadFix = useCallback(async () => {
    const res = await fetch(`/api/tasks/${task.id}/fix`, { cache: "no-store" });
    const data = (await res.json()) as { fix: FixSession | null; log: string[] };
    setFix(data.fix);
    setFixLog(data.log);
  }, [task.id]);

  useEffect(() => {
    setFix(task.fix ?? null);
    setFixLog([]);
    setPlanError("");
    setFixError("");
    if (task.fix) void loadFix();
  }, [task.id, task.fix, loadFix]);

  useEffect(() => {
    if (fix?.state !== "running") return;
    // A cloud run streams its own progress while this tab is on it; polling is for a local run or a reopened drawer.
    if (starting) return;
    const t = setInterval(() => void loadFix(), 3000);
    return () => clearInterval(t);
  }, [fix?.state, loadFix, starting]);

  useEffect(() => {
    if (!planning) return;
    setPhase(0);
    const t = setInterval(() => setPhase((p) => Math.min(THINKING.length - 1, p + 1)), 9000);
    return () => clearInterval(t);
  }, [planning]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  async function requestPlan() {
    setPlanning(true);
    setPlanError("");
    try {
      const res = await fetch(`/api/tasks/${task.id}/plan`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "فشل التحليل");
      onChanged(data as Task, "خطة الحل جاهزة");
    } catch (e) {
      setPlanError(e instanceof Error ? e.message : String(e));
    } finally {
      setPlanning(false);
    }
  }

  /** Cloud mode: Claude reads the repo through GitHub, commits a branch and opens a draft PR; progress streams back. */
  async function startCloudFix() {
    if (!confirm(`سيقرأ الدكتور الكود في ${repoName}، ويجهّز التعديل، وينشئ فرعًا جديدًا ويفتح Draft PR باسم حسابك على GitHub للمراجعة. لا يدمج شيئًا.\nمتابعة؟`)) return;
    setStarting(true);
    setFixError("");
    setFixLog([]);
    setFix({ state: "running", mode: "cloud", branch: "", startedAt: Date.now() });
    try {
      const res = await fetch(`/api/tasks/${task.id}/pr`, { method: "POST" });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "تعذّر بدء الإصلاح");
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let final: { task?: Task; message?: string } | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const rows = buf.split("\n");
        buf = rows.pop() ?? "";
        for (const row of rows) {
          if (!row.trim()) continue;
          const ev = JSON.parse(row) as { t: string; text?: string; task?: Task; message?: string };
          if (ev.t === "log" && ev.text) setFixLog((l) => [...l, ev.text!]);
          else if (ev.t === "done" || ev.t === "error") final = ev;
        }
      }
      if (!final) throw new Error("انقطع الاتصال قبل انتهاء الإصلاح. افتح المشكلة مرة أخرى لترى النتيجة.");
      if (final.task) {
        setFix(final.task.fix ?? null);
        onChanged(final.task, final.task.fix?.prUrl ? `فتح الدكتور PR #${final.task.fix.prNumber}` : undefined);
      }
      if (final.message) throw new Error(final.message);
    } catch (e) {
      setFixError(e instanceof Error ? e.message : String(e));
      setFix((f) => (f?.state === "running" ? { ...f, state: "failed", finishedAt: Date.now() } : f));
    } finally {
      setStarting(false);
    }
  }

  async function startFix() {
    if (fixMode === "cloud") return startCloudFix();
    if (!confirm(`سيتم تشغيل Claude Code على ${repo} في فرع جديد من ${baseBranch}، ويفتح Draft PR إذا وجد حل.\nمتابعة؟`)) return;
    setStarting(true);
    setFixError("");
    try {
      const res = await fetch(`/api/tasks/${task.id}/fix`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "تعذّر بدء الجلسة");
      setFix(data.fix);
      onChanged({ ...task, fix: data.fix, status: "in_progress" }, "بدأ Claude Code العمل على الإصلاح");
    } catch (e) {
      setFixError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }

  async function copyForClaude() {
    const text = buildFixPrompt(task, { repo: repoName, branch: baseBranch, host, grafanaUrl, window: scanWindow });
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Older browsers / insecure contexts: fall back to a hidden textarea.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand("copy");
      ta.remove();
    }
    setCopied(ok ? "ok" : "fail");
    if (ok) navigator.vibrate?.(10);
    setTimeout(() => setCopied(""), 2200);
  }

  async function openIssue() {
    setIssuing(true);
    setIssueError("");
    try {
      const res = await fetch(`/api/tasks/${task.id}/issue`, { method: "POST" });
      const data = (await res.json()) as Task & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "فشل إنشاء الـ Issue");
      onChanged(data, `انفتح Issue #${data.githubIssue?.number} على GitHub`);
    } catch (e) {
      setIssueError(e instanceof Error ? e.message : String(e));
    } finally {
      setIssuing(false);
    }
  }

  async function setStatus(status: TaskStatus) {
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const notes: Record<TaskStatus, string> = {
      resolved: "تم تعليمها كمحلولة",
      in_progress: "صارت قيد الحل",
      ignored: "تم تجاهلها",
      open: "أعيد فتحها",
    };
    if (res.ok) onChanged((await res.json()) as Task, notes[status]);
  }

  const plan = task.aiPlan;
  const delay = (i: number) => ({ ["--i" as string]: i });

  return (
    <>
      <div className={`drawer-bg ${closing ? "closing" : ""}`} onClick={close} />
      <aside className={`drawer sev-${task.severity} ${closing ? "closing" : ""}`} role="dialog" aria-label={task.title}>
        <div className="grab" onClick={close} />
        <div className="drawer-head">
          <div className="drawer-bar">
            <div className="card-top">
              <span className="sev">{SEVERITY_META[task.severity].label}</span>
              <span className="cat">{cat.label}</span>
              <span className="time">{STATUS_META[task.status].label}</span>
            </div>
            <button className="close" onClick={close}>إغلاق</button>
          </div>
          <h2 dir="auto">{task.title}</h2>
          {task.regressed && <div className="meta"><span className="tag regressed">رجعت بعد الحل</span></div>}
        </div>

        <div className="drawer-body">
          <div className="actions-grid">
            {task.status !== "resolved" && <button className="btn primary" onClick={() => setStatus("resolved")}>تم الحل</button>}
            {task.status !== "in_progress" && task.status !== "resolved" && <button className="btn" onClick={() => setStatus("in_progress")}>قيد الحل</button>}
            {task.status !== "open" && <button className="btn" onClick={() => setStatus("open")}>إعادة فتح</button>}
            {task.status !== "ignored" && <button className="btn ghost" onClick={() => setStatus("ignored")}>تجاهل</button>}
          </div>

          <button className={`copy-claude ${copied}`} onClick={copyForClaude} aria-live="polite">
            <span>
              <b>{copied === "ok" ? "تم النسخ" : copied === "fail" ? "تعذّر النسخ" : "نسخ المشكلة لـ Claude"}</b>
              <small>{copied === "ok" ? "الصقه في Claude وهو يكمّل الحل" : `الخطأ والـ endpoint ونماذج اللوج، مع ${repoName}`}</small>
            </span>
            <em>{copied === "ok" ? "✓" : "نسخ"}</em>
          </button>

          <h4 className="group-title">التفاصيل</h4>
          <div className="group">
            <div className="row"><span>في النافذة الحالية</span><b>{task.count.toLocaleString("en-US")} مرة</b></div>
            <div className="row"><span>آخر ظهور</span><b>{ago(task.lastSeen)}</b></div>
            <div className="row"><span>أول ظهور</span><b>{dateTime(task.firstSeen)}</b></div>
            <div className="row"><span>المستوى</span><b>{task.level}{task.httpStatus ? ` · ${task.httpStatus}` : ""}</b></div>
            <div className="row"><span>إجمالي المتابع</span><b>{task.totalSeen.toLocaleString("en-US")}</b></div>
            <div className="row"><span>الحاويات</span><b className="mono">{task.containers.join(", ")}</b></div>
            {task.endpoint && <div className="row stack"><span>Endpoint</span><code>{task.endpoint}</code></div>}
            <div className="row chart"><Sparkline data={task.timeline} color={SEV_COLOR[task.severity]} width={640} height={56} fluid /></div>
            <a className="row link" href={grafanaIssueLink(grafanaUrl, task)} target="_blank" rel="noreferrer">
              <span>افتح في Grafana</span><b>›</b>
            </a>
          </div>

          <h4 className="group-title">GitHub</h4>
          <div className="group">
            {task.githubIssue ? (
              <a className="row link" href={task.githubIssue.url} target="_blank" rel="noreferrer">
                <span>Issue #{task.githubIssue.number} · {ago(task.githubIssue.createdAt)}</span><b>›</b>
              </a>
            ) : github ? (
              <button className="row link" onClick={openIssue} disabled={issuing}>
                <span>{issuing ? "جاري الإنشاء…" : `افتح Issue في ${github}`}</span><b>{issuing ? <span className="spin dark" /> : "›"}</b>
              </button>
            ) : (
              <p className="hint">لفتح Issues اربط حسابك على GitHub من <a className="inline-link" href="/status">صفحة الحالة</a>.</p>
            )}
            {issueError && <p className="error-text pad-x">{issueError}</p>}
          </div>

          <h4 className="group-title">طريقة الحل السريعة</h4>
          <div className="group"><p className="hint">{cat.hint}</p></div>

          <h4 className="group-title">الحل بالذكاء الاصطناعي</h4>
          <div className="group pad">
            <div className="btn-stack">
              <button className="btn primary" onClick={requestPlan} disabled={planning || !aiReady}>
                {planning ? <span className="spin" /> : null} {plan ? "أعد التحليل" : "حلّل واقترح الحل"}
              </button>
              <button className="btn" onClick={startFix} disabled={starting || fix?.state === "running" || !fixMode || !aiReady}>
                {starting || fix?.state === "running" ? <span className="spin dark" /> : null} صلّحها وافتح PR
              </button>
            </div>
            {!aiReady && <p className="note">التحليل يحتاج مفتاح Claude. <a className="inline-link" href="/status">اربط مفتاحك من صفحة الحالة</a>.</p>}
            {!fixMode && <p className="note">لفتح PR اربط حسابك على GitHub ومفتاح Claude من <a className="inline-link" href="/status">صفحة الحالة</a>. الدكتور يقرأ الكود من GitHub ويجهّز التعديل بنفسه.</p>}
            {fixMode === "cloud" && !fix && <p className="note">سيقرأ الدكتور الكود من {repoName}، ويجهّز التعديل، ويفتح <b>Draft PR</b> باسمك للمراجعة. لا يدمج شيئًا.</p>}
            {planError && <p className="error-text">{planError}</p>}
            {planning && <p className="thinking"><span className="spin dark" /> {THINKING[phase]}</p>}

            {plan && !planning && (
              <div className="plan">
                <div className="block"><b>الملخص</b><p>{plan.summary}</p></div>
                <div className="block"><b>السبب الجذري</b><p>{plan.rootCause}</p></div>
                <div className="block"><b>الأثر</b><p>{plan.impact}</p></div>
                <div className="block">
                  <b>خطوات الحل</b>
                  <ol className="steps">{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                </div>
                {plan.codeChanges.length > 0 && (
                  <div className="block">
                    <b>تعديلات الكود</b>
                    {plan.codeChanges.map((c, i) => (
                      <div className="change" key={i}><code>{c.file}</code><div>{c.change}</div></div>
                    ))}
                  </div>
                )}
                <div className="block">
                  <b>التحقق</b>
                  <ol className="steps">{plan.verification.map((s, i) => <li key={i}>{s}</li>)}</ol>
                </div>
                <p className="plan-foot">
                  الثقة: {CONF_LABEL[plan.confidence]} · {plan.model} · {dateTime(plan.createdAt)}
                  {plan.sources && plan.sources.length > 0 ? ` · اعتمد على ${plan.sources.length} ملفات من الكود` : " · من اللوج فقط (بدون قراءة الكود)"}
                </p>
                {plan.sources && plan.sources.length > 0 && <div className="meta">{plan.sources.map((f) => <span className="mono" key={f}>{f}</span>)}</div>}
              </div>
            )}
          </div>

          {(fix || fixError) && (
            <>
              <h4 className="group-title">جلسة الإصلاح</h4>
              <div className="group pad">
                {fixError && <p className="error-text">{fixError}</p>}
                {fix && (
                  <>
                    <div className="meta">
                      <span className={`tag ${fix.state === "succeeded" ? "ok" : fix.state === "failed" ? "regressed" : "live"}`}>
                        {fix.state === "running" ? "تعمل الآن" : fix.state === "succeeded" ? (fix.outcome ? "بلا تعديل" : "انتهت") : "فشلت"}
                      </span>
                      {fix.branch && <span className="mono">{fix.branch}</span>}
                    </div>
                    {fix.prUrl && <a className="btn primary wide" href={fix.prUrl} target="_blank" rel="noreferrer">افتح الـ PR{fix.prNumber ? ` #${fix.prNumber}` : ""} على GitHub</a>}
                    {fix.outcome && <div className="block"><b>رأي الدكتور: لا يوجد تعديل آمن</b><p>{fix.outcome}</p></div>}
                    {fix.error && <p className="error-text">{fix.error}</p>}
                    <div className="log">{fixLog.length === 0 ? <div>…</div> : fixLog.map((l, i) => <div key={i}>{l}</div>)}</div>
                  </>
                )}
              </div>
            </>
          )}

          <h4 className="group-title">نماذج من اللوج ({task.samples.length})</h4>
          {task.samples.map((s, i) => <pre className="sample" key={i}>{prettySample(s)}</pre>)}
        </div>
      </aside>
    </>
  );
}
