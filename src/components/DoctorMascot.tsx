"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DoctorLine, DoctorReport } from "@/lib/doctor-search";
import { DoctorFigure, type DoctorPose } from "./DoctorFigure";
import { ago, dateTime } from "./format";
import { haptic } from "./usePwa";

interface Props {
  /** 0–100 health score of the system. */
  score: number;
  critical: number;
  /** Things worth examining right now, e.g. the titles of the worst active issues. */
  suggestions: { label: string; query: string }[];
  /** Opens a tracked issue (its page has the analysis and the "fix it and open a PR" button). */
  onOpenIssue: (id: string) => void;
}

interface IssueChip {
  id: string;
  title: string;
  severity: string;
  hasPlan: boolean;
}

type Msg =
  | { id: number; role: "doc"; text: string }
  | { id: number; role: "user"; text: string }
  | { id: number; role: "report"; report: DoctorReport }
  | { id: number; role: "issue"; issue: IssueChip }
  | { id: number; role: "error"; text: string };

type NewMsg = Msg extends infer M ? (M extends { id: number } ? Omit<M, "id"> : never) : never;

type ChatEvent =
  | { t: "status"; text: string }
  | { t: "report"; report: DoctorReport }
  | { t: "issue"; id: string; title: string; severity: string; hasPlan: boolean }
  | { t: "text"; text: string }
  | { t: "error"; message: string };

const QUICK = ["ما حال النظام الآن؟", "ما أخطر مشكلة حالياً؟", "هل هناك أخطاء في الدفع؟"];

/** Reads a stream of JSON lines and hands every complete one to `on`. */
async function readLines(body: ReadableStream<Uint8Array>, on: (ev: ChatEvent) => void) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const rows = buf.split("\n");
    buf = rows.pop() ?? "";
    for (const row of rows) if (row.trim()) on(JSON.parse(row) as ChatEvent);
  }
}

/** The few bits of formatting the Doctor uses: "- " bullets, **bold** and `code`. Plain React nodes, no HTML injection. */
function Rich({ text }: { text: string }) {
  const inline = (t: string, k: string) =>
    t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={`${k}${i}`}>{part.slice(2, -2)}</strong>
      : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? <code key={`${k}${i}`} dir="ltr">{part.slice(1, -1)}</code>
      : part,
    );
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    out.push(<ul key={`u${out.length}`}>{list.map((l, i) => <li key={i} dir="auto">{inline(l, `l${i}`)}</li>)}</ul>);
    list = [];
  };
  text.split("\n").forEach((line, i) => {
    const m = /^\s*[-•*]\s+(.*)$/.exec(line);
    if (m) list.push(m[1]);
    else {
      flush();
      if (line.trim()) out.push(<p key={`p${i}`} dir="auto">{inline(line, `p${i}`)}</p>);
    }
  });
  flush();
  return <div className="dr-rich">{out}</div>;
}

const WINDOWS: { key: string; label: string }[] = [
  { key: "1h", label: "ساعة" },
  { key: "6h", label: "6 ساعات" },
  { key: "24h", label: "24 ساعة" },
  { key: "7d", label: "7 أيام" },
];

const IDLE_LINES = [
  "السلام عليكم، أنا الدكتور لوجي. يسعدني خدمتك.",
  "اضغط عليّ متى شئت، وسأفحص لك أي أثر في سجلات Grafana.",
  "الوقاية خير من العلاج؛ راجع الحالات الحرجة أولاً.",
  "هل لاحظتَ بطئاً في الخدمة؟ دعني أفحص الحالة.",
  "أبحث عن الأعراض في السجلات، وأكتب لك التشخيص بالتفصيل.",
];

const PHASES = ["أتصل بـ Grafana…", "أقرأ السجلات بعناية…", "أحلّل الأنماط المتكررة…", "أُعدّ التقرير…"];

const SPEED = 40; // px per second while strolling
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const rand = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export function DoctorMascot({ score, critical, suggestions, onOpenIssue }: Props) {
  const [x, setX] = useState(0);
  const [dur, setDur] = useState(0);
  const [pose, setPose] = useState<DoctorPose>("idle");
  const [facing, setFacing] = useState<1 | -1>(1);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [say, setSay] = useState<{ text: string; key: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [win, setWin] = useState("6h");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState(0);
  const [work, setWork] = useState("");

  const walkerRef = useRef<HTMLDivElement>(null);
  const figRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const xRef = useRef(0);
  const idRef = useRef(1);
  const sayKey = useRef(0);
  const lastMove = useRef(0);
  const lastHover = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const ctx = useRef({ score, critical });
  ctx.current = { score, critical };
  const msgsRef = useRef<Msg[]>([]);
  msgsRef.current = msgs;

  const speak = useCallback((text: string, ms = 4600) => {
    const key = ++sayKey.current;
    setSay({ text, key });
    window.setTimeout(() => setSay((s) => (s?.key === key ? null : s)), ms);
  }, []);

  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);

  /* ── the stroll: stand a while, straighten the glasses, say something, walk somewhere else ── */
  useEffect(() => {
    if (open || opening || reduced) return;
    let alive = true;
    let timer = 0;
    let n = 0;
    const range = () => Math.max(60, Math.min(window.innerWidth / 2 - 72, 360));

    const stand = () => {
      if (!alive) return;
      setPose("idle");
      n++;
      const wait = 2400 + Math.random() * 2600;
      if (n % 2 === 1) {
        timer = window.setTimeout(() => {
          if (!alive) return;
          const { score: s, critical: c } = ctx.current;
          const line = c > 0 && Math.random() < 0.6
            ? `أرى ${c === 1 ? "حالة حرجة نشطة" : `${c} حالات حرجة نشطة`}؛ أنصح بالبدء بها. اضغط عليّ لأفحصها.`
            : s < 55 && Math.random() < 0.5
              ? "أرى مؤشرات تستدعي الانتباه في النظام. اسمح لي بفحصها."
              : rand(IDLE_LINES);
          speak(line);
        }, 600);
      }
      if (n % 3 === 0) {
        timer = window.setTimeout(() => {
          if (!alive) return;
          setPose("adjust");
          timer = window.setTimeout(() => alive && setPose("idle"), 1900);
        }, 900);
      }
      timer = window.setTimeout(walk, wait + 1700);
    };

    const walk = () => {
      if (!alive) return;
      const r = range();
      let target = (Math.random() * 2 - 1) * r;
      if (Math.abs(target - xRef.current) < 90) target = clamp(xRef.current + (xRef.current > 0 ? -1 : 1) * 140, -r, r);
      const dist = Math.abs(target - xRef.current);
      const d = dist / SPEED;
      setFacing(target > xRef.current ? 1 : -1);
      setDur(d);
      setX(target);
      setPose("walk");
      xRef.current = target;
      timer = window.setTimeout(stand, d * 1000 + 80);
    };

    timer = window.setTimeout(stand, 1200);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, opening, reduced, speak]);

  /* ── the eyes: follow the cursor while it moves, otherwise wander or look where he is heading ── */
  useEffect(() => {
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      lastMove.current = Date.now();
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = figRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height * 0.34);
        setGaze((g) => {
          const nx = clamp(dx / 55, -1, 1) * 3.6;
          const ny = clamp(dy / 55, -1, 1) * 2.8;
          return Math.abs(nx - g.x) + Math.abs(ny - g.y) < 0.35 ? g : { x: nx, y: ny };
        });
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setGaze({ x: 0, y: 2.4 });
      return;
    }
    const t = window.setInterval(() => {
      if (Date.now() - lastMove.current < 2800) return;
      setGaze(pose === "walk" ? { x: facing * 3.2, y: 0.4 } : rand([{ x: -3, y: 0 }, { x: 3, y: 0 }, { x: 0, y: -1.8 }, { x: -2, y: 1.6 }, { x: 2, y: 1.4 }, { x: 0, y: 0 }]));
    }, 1900);
    return () => window.clearInterval(t);
  }, [open, pose, facing]);

  /* ── opening: walk to the middle, then the consultation starts ── */
  const readX = () => {
    const el = walkerRef.current;
    if (!el) return xRef.current;
    const m = new DOMMatrix(getComputedStyle(el).transform);
    return m.m41;
  };

  const begin = useCallback(() => {
    setSay(null);
    setOpen(true);
    setPose("idle");
    setMsgs((m) => {
      if (m.length) return m;
      const out: Msg[] = [
        { id: idRef.current++, role: "doc", text: "السلام عليكم ورحمة الله، أنا الدكتور لوجي. حدّثني بما يقلقك بكلماتك أنت — «ليش الحجوزات تفشل؟»، «شو صار الساعة الماضية؟» — وأنا أبحث لك في سجلات Grafana، وأحلّل ما أجده، وأقترح العلاج. وإن شئتَ أطّلع على الكود وأجهّز الإصلاح." },
      ];
      const { critical: c, score: s } = ctx.current;
      if (c > 0) out.push({ id: idRef.current++, role: "doc", text: `وللعلم، ألاحظ حالياً ${c === 1 ? "حالة حرجة نشطة" : `${c} حالات حرجة نشطة`} في النظام. إن شئتَ فابدأ بإحدى الحالات المقترحة أدناه.` });
      else if (s < 55) out.push({ id: idRef.current++, role: "doc", text: "مؤشرات النظام تستدعي شيئاً من الانتباه. يمكنك اختيار إحدى الحالات المقترحة أدناه لأبدأ بفحصها." });
      return out;
    });
  }, []);

  const toggle = useCallback(() => {
    haptic(10);
    if (open) {
      abort.current?.abort();
      setOpen(false);
      return;
    }
    if (opening) return;
    const cur = readX();
    xRef.current = cur;
    if (reduced || Math.abs(cur) < 6) {
      setDur(0);
      setX(0);
      xRef.current = 0;
      begin();
      return;
    }
    // Freeze where he is, then hurry to the centre.
    setOpening(true);
    setDur(0);
    setX(cur);
    setPose("idle");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const d = clamp(Math.abs(cur) / 240, 0.45, 1.4);
        setFacing(cur > 0 ? -1 : 1);
        setDur(d);
        setX(0);
        setPose("walk");
        xRef.current = 0;
        window.setTimeout(() => {
          setOpening(false);
          begin();
        }, d * 1000 + 40);
      }),
    );
  }, [open, opening, reduced, begin]);

  const close = useCallback(() => {
    abort.current?.abort();
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 260);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const last = list.querySelector<HTMLElement>(".dr-msg:last-of-type");
    // A fresh report or answer is read from its top (unless it is short); the rest follows the conversation down.
    const readFromTop = !busy && (last?.classList.contains("report") || last?.classList.contains("doc"));
    const top = readFromTop && last && last.offsetHeight > 0 ? last.offsetTop - 10 : list.scrollHeight;
    list.scrollTo({ top, behavior: "smooth" });
  }, [msgs, busy]);

  useEffect(() => {
    if (!busy) return;
    setPhase(0);
    const t = window.setInterval(() => setPhase((p) => Math.min(PHASES.length - 1, p + 1)), 1300);
    return () => window.clearInterval(t);
  }, [busy]);

  useEffect(() => () => abort.current?.abort(), []);

  const ask = useCallback(
    async (raw: string, windowKey = win) => {
      const q = raw.trim();
      if (q.length < 2 || busy) return;
      haptic(10);
      setInput("");
      const history: { role: "user" | "assistant"; content: string }[] = [
        ...msgsRef.current.flatMap((m): { role: "user" | "assistant"; content: string }[] =>
          m.role === "user" ? [{ role: "user", content: m.text }] : m.role === "doc" ? [{ role: "assistant", content: m.text }] : [],
        ),
        { role: "user", content: q },
      ];
      const push = (m: NewMsg) => setMsgs((list) => [...list, { ...m, id: idRef.current++ } as Msg]);
      push({ role: "user", text: q });
      setBusy(true);
      setWork("");
      const ac = new AbortController();
      abort.current = ac;
      const fail = (why: string) => push({ role: "error", text: `أعتذر، لم أتمكّن من إتمام ذلك. ${why}` });
      try {
        const res = await fetch("/api/doctor/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history, window: windowKey }),
          signal: ac.signal,
        });
        if (res.status === 503) {
          // No Claude key connected: fall back to the plain Grafana search so the Doctor is still useful.
          const r = await fetch(`/api/doctor/search?${new URLSearchParams({ q: q.slice(0, 120), w: windowKey })}`, { signal: ac.signal });
          const body = (await r.json().catch(() => ({}))) as DoctorReport & { error?: string };
          if (!r.ok || body.error) fail(r.status === 401 ? "انتهت جلستك، أعد تسجيل الدخول." : body.error ?? "تعذّر الفحص.");
          else {
            push({ role: "doc", text: "الذكاء الاصطناعي غير مربوط الآن، فأكتفي بالبحث المباشر في السجلات. اربط مفتاح Claude من صفحة الحالة لأحادثك وأحلّل لك ما أجده." });
            push({ role: "report", report: body });
          }
          return;
        }
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          fail(res.status === 401 ? "انتهت جلستك، أعد تسجيل الدخول ثم جرّب مجدداً." : body.error ?? "حدث خطأ غير متوقع.");
          return;
        }
        await readLines(res.body, (ev) => {
          if (ev.t === "status") setWork(ev.text);
          else if (ev.t === "report") push({ role: "report", report: ev.report });
          else if (ev.t === "issue") {
            setMsgs((list) => (list.some((m) => m.role === "issue" && m.issue.id === ev.id) ? list : [...list, { id: idRef.current++, role: "issue", issue: ev }]));
          } else if (ev.t === "text") push({ role: "doc", text: ev.text });
          else if (ev.t === "error") fail(ev.message);
        });
      } catch (e) {
        if ((e as Error).name !== "AbortError") fail("انقطع الاتصال أثناء الفحص. يُرجى المحاولة مرة أخرى.");
      } finally {
        setBusy(false);
        setWork("");
        inputRef.current?.focus({ preventScroll: true });
      }
    },
    [busy, win],
  );

  const onHover = () => {
    if (open || opening || Date.now() - lastHover.current < 20_000) return;
    lastHover.current = Date.now();
    speak("تفضّل، كيف يمكنني مساعدتك؟", 3200);
  };

  const talking = (Boolean(say) && !open) || (open && !busy && msgs.length <= 2);
  const shownPose: DoctorPose = open ? "idle" : pose;

  return (
    <>
      {open && <div className="dr-scrim" onPointerDown={close} aria-hidden />}
      <div className={`dr-root ${open ? "is-open" : ""}`}>
        <div
          ref={walkerRef}
          className="dr-walker"
          style={{ transform: `translateX(${x}px)`, transitionDuration: `${dur}s` }}
        >
          {open && (
            <section className="dr-panel" role="dialog" aria-label="الدكتور لوجي — فحص السجلات">
              <header className="dr-head">
                <div className="dr-avatar" aria-hidden>
                  <DoctorFigure pose="idle" facing={1} gaze={{ x: 0, y: 1 }} className="mini" />
                </div>
                <div className="dr-id">
                  <b>الدكتور لوجي</b>
                  <span><i className={`dr-live ${busy ? "busy" : ""}`} />{busy ? "يعمل على سؤالك…" : "استشاري تشخيص السجلات · Claude + Grafana"}</span>
                </div>
                <button className="dr-x" onClick={close} aria-label="إغلاق">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
              </header>

              <div className="dr-list" ref={listRef} aria-live="polite">
                {msgs.map((m) => (
                  <div key={m.id} className={`dr-msg ${m.role}`}>
                    {m.role === "report" ? (
                      <Report r={m.report} onDeeper={m.report.window === "7d" ? undefined : () => { setWin("7d"); void ask(`افحص «${m.report.query}» لمدة 7 أيام وقارنها بما سبق`, "7d"); }} />
                    ) : m.role === "issue" ? (
                      <button className="dr-issue" onClick={() => { close(); onOpenIssue(m.issue.id); }}>
                        <span className={`dr-lv ${m.issue.severity === "critical" ? "critical" : m.issue.severity === "high" ? "error" : "warn"}`}>{m.issue.severity === "critical" ? "حرج" : m.issue.severity === "high" ? "عالٍ" : m.issue.severity === "medium" ? "متوسط" : "منخفض"}</span>
                        <span className="t" dir="auto">{m.issue.title}</span>
                        <em>{m.issue.hasPlan ? "افتح التحليل والإصلاح ›" : "افتح الحالة ›"}</em>
                      </button>
                    ) : m.role === "doc" ? (
                      <Rich text={m.text} />
                    ) : (
                      <p>{m.text}</p>
                    )}
                  </div>
                ))}
                {busy && (
                  <div className="dr-msg doc busy">
                    <p>
                      <svg className="dr-ecg" viewBox="0 0 80 22" aria-hidden><path d="M0 11h18l4-8 6 16 5-12 4 4h43" /></svg>
                      {work || PHASES[phase]}
                    </p>
                  </div>
                )}
                {!busy && msgs.length <= 2 && (
                  <div className="dr-sugg">
                    <span>جرّب أن تسألني</span>
                    <div>
                      {suggestions.map((s) => (
                        <button key={s.query} dir="auto" onClick={() => void ask(`افحص «${s.query}» وأخبرني ما السبب وماذا أفعل`)} title={s.query}>{s.label}</button>
                      ))}
                      {QUICK.map((q) => (
                        <button key={q} onClick={() => void ask(q)}>{q}</button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <form className="dr-form" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
                <div className="dr-wins" role="radiogroup" aria-label="مدة البحث في السجلات">
                  {WINDOWS.map((w) => (
                    <button type="button" key={w.key} role="radio" aria-checked={win === w.key} className={win === w.key ? "on" : ""} onClick={() => setWin(w.key)}>
                      {w.label}
                    </button>
                  ))}
                </div>
                <div className="dr-search">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
                  <input
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="اسأل الدكتور أو اطلب منه فحصًا وتحليلاً…"
                    maxLength={600}
                    enterKeyHint="send"
                    autoComplete="off"
                    aria-label="اكتب للدكتور"
                  />
                  <button className="dr-go" type="submit" disabled={busy || input.trim().length < 2}>{busy ? <span className="spin" /> : "أرسل"}</button>
                </div>
              </form>
            </section>
          )}

          {say && !open && (
            <div className="dr-say" key={say.key} role="status">
              {say.text}
            </div>
          )}

          <button
            ref={figRef}
            className="dr-btn"
            onClick={toggle}
            onPointerEnter={onHover}
            aria-expanded={open}
            aria-label="الدكتور لوجي — اضغط للفحص في سجلات Grafana"
          >
            <DoctorFigure pose={shownPose} facing={facing} gaze={gaze} talking={talking} thinking={busy} />
            {!open && <span className="dr-ring" aria-hidden />}
          </button>
        </div>
      </div>
    </>
  );
}

/* ───────────── the written report ───────────── */

const LEVEL_LABEL: Record<string, string> = { critical: "حرج", error: "خطأ", warn: "تحذير", info: "معلومة", debug: "تفصيل" };
const TREND: Record<DoctorReport["trend"], { label: string; cls: string }> = {
  rising: { label: "في ازدياد", cls: "up" },
  falling: { label: "في تراجع", cls: "down" },
  steady: { label: "مستقر", cls: "flat" },
  none: { label: "—", cls: "flat" },
};

function reportText(r: DoctorReport): string {
  return [
    `تقرير الدكتور لوجي — ${r.query} (${r.windowLabel})`,
    r.summary,
    ...r.findings.map((f) => `• ${f}`),
    r.recommendation,
    ...r.groups.slice(0, 3).map((g) => `— ${g.count}× ${g.title}`),
    r.grafanaLink,
  ].join("\n");
}

function Report({ r, onDeeper }: { r: DoctorReport; onDeeper?: () => void }) {
  const [copied, setCopied] = useState(false);
  const peak = Math.max(1, ...r.timeline);
  const trend = TREND[r.trend];
  const bad = r.errors + r.warnings;

  const copy = () => {
    void navigator.clipboard?.writeText(reportText(r)).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <article className="dr-report">
      <header>
        <div>
          <small>تقرير الفحص</small>
          <h4>«{r.query}»</h4>
        </div>
        <span className="dr-chip">{r.windowLabel}</span>
      </header>

      {r.source === "demo" && <p className="dr-demo">بيانات تجريبية — اربط Grafana لنتائج حقيقية.</p>}

      <p className="dr-summary">{r.summary}</p>

      {r.sampled > 0 && (
        <>
          <div className="dr-vitals">
            <div><b>{r.total.toLocaleString("en-US")}</b><span>عدد الأسطر</span></div>
            <div className={bad ? "warn" : "ok"}><b>{r.sampled ? Math.round((bad / r.sampled) * 100) : 0}%</b><span>أخطاء وتحذيرات</span></div>
            <div className={trend.cls}><b>{trend.label}</b><span>الاتجاه</span></div>
            <div><b>{r.lastAt && Date.now() - r.lastAt < 60_000 ? "الآن" : ago(r.lastAt ?? undefined).replace("قبل ", "")}</b><span>آخر ظهور</span></div>
          </div>

          <div className="dr-timeline" aria-label="توزيع الحدوث على الفترة">
            {r.timeline.map((v, i) => (
              <i key={i} style={{ height: `${Math.max(v ? 8 : 3, (v / peak) * 100)}%`, opacity: v ? 1 : 0.35 }} title={`${v}`} />
            ))}
          </div>
          <div className="dr-axis"><span>بداية الفترة</span><span>الآن</span></div>
        </>
      )}

      <section className="dr-sec">
        <h5>التشخيص</h5>
        <ul>{r.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
        <p className="dr-rec"><b>توصية الدكتور:</b> {r.recommendation}</p>
      </section>

      {(r.containers.length > 0 || r.statuses.length > 0 || r.endpoints.length > 0) && (
        <section className="dr-sec">
          <h5>أين ظهرت الحالة</h5>
          <div className="dr-tags">
            {r.containers.map((c) => <span key={c.name} className="dr-tag"><b>{c.count}</b>{c.name}</span>)}
            {r.statuses.map((s) => <span key={s.code} className={`dr-tag code c${String(s.code)[0]}`}><b>{s.count}</b>HTTP {s.code}</span>)}
            {r.endpoints.slice(0, 3).map((e) => <span key={e.name} className="dr-tag mono"><b>{e.count}</b>{e.name}</span>)}
          </div>
        </section>
      )}

      {r.groups.length > 0 && (
        <section className="dr-sec">
          <h5>الأنماط المتكررة</h5>
          <div className="dr-groups">
            {r.groups.map((g, i) => (
              <details key={i}>
                <summary>
                  <span className={`dr-lv ${g.level}`}>{LEVEL_LABEL[g.level] ?? g.level}</span>
                  <span className="t" dir="auto">{g.title}</span>
                  <em>{g.count}×</em>
                </summary>
                <div className="dr-detail">
                  <div className="dr-meta"><span>{g.container}</span><span>أول ظهور {dateTime(g.firstAt)}</span><span>آخر ظهور {dateTime(g.lastAt)}</span></div>
                  <pre>{pretty(g.sample)}</pre>
                </div>
              </details>
            ))}
          </div>
        </section>
      )}

      {r.latest.length > 0 && (
        <section className="dr-sec">
          <h5>أحدث الأسطر</h5>
          <div className="dr-lines">
            {r.latest.slice(0, 5).map((l, i) => <LineRow key={i} l={l} />)}
          </div>
        </section>
      )}

      <footer>
        <a className="btn primary sm" href={r.grafanaLink} target="_blank" rel="noreferrer">افتح في Grafana ↗</a>
        <button className="btn sm" onClick={copy}>{copied ? "تم النسخ ✓" : "انسخ التقرير"}</button>
        {onDeeper && <button className="btn sm ghost" onClick={onDeeper}>فحص أعمق (7 أيام)</button>}
        <small>{r.source === "grafana" ? `استغرق الفحص ${(r.latencyMs / 1000).toFixed(1)} ث` : "تجريبي"}</small>
      </footer>
    </article>
  );
}

function pretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function LineRow({ l }: { l: DoctorLine }) {
  return (
    <details>
      <summary>
        <span className={`dr-lv ${l.level}`}>{LEVEL_LABEL[l.level] ?? l.level}</span>
        <time>{new Date(l.ts).toLocaleTimeString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
        <span className="t" dir="auto">{l.message}</span>
      </summary>
      <div className="dr-detail">
        <div className="dr-meta"><span>{l.container}</span><span>{dateTime(l.ts)}</span></div>
        <pre>{pretty(l.raw)}</pre>
      </div>
    </details>
  );
}
