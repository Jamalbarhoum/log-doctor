import { categorize, normalize, parseLine } from "./analyzer";
import { CATEGORY_META } from "./categories";
import { config, grafanaDashboardLink } from "./config";
import { demoLogs } from "./demo";
import { grafana, resolveQuery } from "./grafana";
import type { Category, LogLine, ParsedLine } from "./types";

/** What the doctor hands back after examining Grafana for one search. */
export interface DoctorReport {
  query: string;
  source: "grafana" | "demo";
  window: string;
  windowLabel: string;
  at: number;
  /** Occurrences of the search in the window (exact, from Loki's own count when available). */
  total: number;
  /** Lines actually read to build the groups below (capped). */
  sampled: number;
  errors: number;
  warnings: number;
  firstAt: number | null;
  lastAt: number | null;
  trend: "rising" | "falling" | "steady" | "none";
  /** Occurrences per time bucket, oldest first. */
  timeline: number[];
  containers: { name: string; count: number }[];
  statuses: { code: number; count: number }[];
  endpoints: { name: string; count: number }[];
  groups: DoctorGroup[];
  latest: DoctorLine[];
  /** The doctor's written assessment, in order: summary, findings, recommendation. */
  summary: string;
  findings: string[];
  recommendation: string;
  category: Category | null;
  grafanaLink: string;
  latencyMs: number;
}

export interface DoctorGroup {
  title: string;
  count: number;
  level: string;
  container: string;
  firstAt: number;
  lastAt: number;
  status?: number;
  sample: string;
}

export interface DoctorLine {
  ts: number;
  level: string;
  container: string;
  message: string;
  raw: string;
}

export const DOCTOR_WINDOWS: Record<string, { ms: number; label: string }> = {
  "1h": { ms: 3600_000, label: "الساعة الماضية" },
  "6h": { ms: 6 * 3600_000, label: "آخر 6 ساعات" },
  "24h": { ms: 24 * 3600_000, label: "آخر 24 ساعة" },
  "7d": { ms: 7 * 86400_000, label: "آخر 7 أيام" },
};

const BUCKETS = 24;
const LINE_LIMIT = 500;

/** Words that mean "show me what is going wrong" rather than text to look for in the logs. */
const TROUBLE_WORDS = new Set(["error", "errors", "خطأ", "خطا", "أخطاء", "اخطاء", "مشكلة", "مشاكل", "مشكله", "problem", "problems", "issue", "issues", "fail", "failed", "failure"]);

const PROBLEM_FILTER = '|~ "(?i)(error|fatal|critical|exception|warn|fail|timeout|refused|denied|\\\\b5[0-9]{2}\\\\b)"';

const ADVICE: Record<Category, string> = {
  database: "أنصح بمراجعة الاستعلام المذكور في الخطأ، والتحقق من القيود والفهارس وحجم مجمّع الاتصالات (connection pool)، والتأكد من تطبيق الـ migrations على بيئة الإنتاج.",
  external_api: "أنصح بالتحقق من توفّر الخدمة الخارجية وصحة عنوانها ومفاتيحها، وإضافة إعادة محاولة مع تأخير تدريجي (retry with backoff) حتى لا يفشل الطلب بأكمله.",
  timeout: "أنصح بتحديد العملية البطيئة (استعلام أو استدعاء خارجي) ومعالجة سبب البطء أولاً، ثم النظر في رفع المهلة عند الحاجة فقط.",
  auth: "أنصح بالتأكد مما إذا كان الرفض سلوكاً صحيحاً لمستخدم بلا صلاحية، أم أن الرمز يُرفض أو ينتهي بالخطأ، ثم مراجعة إعدادات JWT والحمايات (guards) على المسار.",
  validation: "أنصح بتحديد العميل الذي يرسل البيانات غير الصالحة (تطبيق أو لوحة تحكم) وتصحيح الطلب أو تعريف الـ DTO، وعدم تسجيل الحالات المتوقعة كأخطاء.",
  not_found: "أنصح بمراجعة الروابط المستخدمة في الواجهات والسجلات المحذوفة، وإرجاع استجابة 404 واضحة بدل رفع استثناء.",
  resource: "أنصح بمراقبة استهلاك الذاكرة والقرص للحاوية، والبحث عن تسريب في الذاكرة أو تحميل لبيانات ضخمة، مع رفع الحدود مؤقتاً ريثما يُعالج السبب.",
  payment: "أنصح بمراجعة حالة العمليات المالية المتأثرة مع بوابة الدفع بشكل عاجل، والتأكد من عدم وجود مبالغ معلّقة أو عمليات مكرّرة.",
  integration: "أنصح بفحص إعدادات التكامل مع الخدمة المعنية وصلاحية مفاتيحها، ومراجعة سجلات الطرف الآخر إن توفّرت.",
  scheduler: "أنصح بمراجعة المهام المجدولة والطوابير المتأثرة، والتأكد من أنها تُنفَّذ في مواعيدها ولا تتراكم.",
  application: "أنصح بمراجعة تتبّع الاستدعاءات (stack trace) في السجلات الأحدث لتحديد الموضع الدقيق في الشيفرة، ثم تحديد ما إذا كان الخطأ مستمراً أم عابراً.",
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits what the user typed into the words every returned line must contain. */
export function parseQuery(raw: string): { terms: string[]; troubleOnly: boolean } {
  const words = raw.replace(/[`"\n\r]/g, " ").split(/\s+/).map((w) => w.trim()).filter(Boolean).slice(0, 5);
  const trouble = words.filter((w) => TROUBLE_WORDS.has(w.toLowerCase()));
  const terms = words.filter((w) => !TROUBLE_WORDS.has(w.toLowerCase()));
  return { terms, troubleOnly: trouble.length > 0 };
}

function lineMatches(l: ParsedLine, terms: string[], troubleOnly: boolean): boolean {
  const hay = l.raw.toLowerCase();
  if (!terms.every((t) => hay.includes(t.toLowerCase()))) return false;
  if (!troubleOnly) return true;
  return l.level === "critical" || l.level === "error" || l.level === "warn" || (l.status ?? 0) >= 500 || /\b(exception|error|fail)/i.test(l.raw);
}

function filterChain(terms: string[], troubleOnly: boolean): string {
  const parts = terms.map((t) => `|~ \`(?i)${escapeRe(t)}\``);
  if (troubleOnly) parts.push(PROBLEM_FILTER);
  return parts.join(" ");
}

interface Fetched {
  lines: LogLine[];
  /** Exact per-bucket counts from Loki when the metric query worked. */
  counts: number[] | null;
  source: "grafana" | "demo";
}

async function fromGrafana(terms: string[], troubleOnly: boolean, windowMs: number, token?: string): Promise<Fetched> {
  const { uid, expr } = await resolveQuery(token);
  const selector = expr.match(/\{[^}]*\}/)?.[0] ?? `{host="${config.host}"}`;
  const chain = filterChain(terms, troubleOnly);
  const end = Date.now();
  const start = end - windowMs;
  const ns = (ms: number) => (BigInt(ms) * 1_000_000n).toString();
  const base = `/api/datasources/proxy/uid/${uid}/loki/api/v1/query_range`;
  const stepSec = Math.max(60, Math.round(windowMs / BUCKETS / 1000));

  const logsQs = new URLSearchParams({
    query: `${selector} ${chain}`.trim(),
    start: ns(start),
    end: ns(end),
    limit: String(LINE_LIMIT),
    direction: "backward",
  });
  const countQs = new URLSearchParams({
    query: `sum(count_over_time(${selector} ${chain} [${stepSec}s]))`,
    start: ns(start),
    end: ns(end),
    step: String(stepSec),
  });

  type Stream = { stream: Record<string, string>; values: [string, string][] };
  const [logs, count] = await Promise.all([
    grafana<{ data: { result: Stream[] } }>(`${base}?${logsQs}`, token),
    grafana<{ data: { result: { values: [number, string][] }[] } }>(`${base}?${countQs}`, token).catch(() => null),
  ]);

  const lines: LogLine[] = [];
  for (const s of logs.data.result) {
    for (const [t, line] of s.values) lines.push({ ts: Number(BigInt(t) / 1_000_000n), line, labels: s.stream });
  }
  lines.sort((a, b) => b.ts - a.ts);

  let counts: number[] | null = null;
  const series = count?.data.result[0];
  if (series) {
    counts = new Array<number>(BUCKETS).fill(0);
    for (const [ts, v] of series.values) {
      const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor(((ts * 1000 - start) / windowMs) * BUCKETS)));
      counts[b] += Number(v);
    }
    counts = counts.map(Math.round);
  }
  return { lines, counts, source: "grafana" };
}

function fromDemo(terms: string[], troubleOnly: boolean, windowMs: number): Fetched {
  const lines = demoLogs(windowMs).filter((l) => lineMatches(parseLine(l), terms, troubleOnly));
  return { lines: lines.slice(0, LINE_LIMIT), counts: null, source: "demo" };
}

function trendOf(timeline: number[]): DoctorReport["trend"] {
  const total = timeline.reduce((s, v) => s + v, 0);
  if (!total) return "none";
  const third = Math.floor(timeline.length / 3);
  const early = timeline.slice(0, third).reduce((s, v) => s + v, 0);
  const late = timeline.slice(-third).reduce((s, v) => s + v, 0);
  if (late > early * 1.4 + 2) return "rising";
  if (early > late * 1.4 + 2) return "falling";
  return "steady";
}

const num = (n: number) => n.toLocaleString("en-US");

function top<T extends string | number>(map: Map<T, number>, n: number) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

export function reportLink(terms: string[], windowKey: string, container?: string): string {
  const u = new URL(grafanaDashboardLink(terms.length ? terms.map(escapeRe).join(".*") : ""));
  u.searchParams.set("from", `now-${windowKey}`);
  if (container) u.searchParams.set("var-container", container);
  return u.toString();
}

/** Searches the Grafana logs for what the user described and writes the report. */
export async function examine(rawQuery: string, windowKey: string, token?: string): Promise<DoctorReport> {
  const t0 = Date.now();
  const w = DOCTOR_WINDOWS[windowKey] ?? DOCTOR_WINDOWS["6h"];
  const key = DOCTOR_WINDOWS[windowKey] ? windowKey : "6h";
  const { terms, troubleOnly } = parseQuery(rawQuery);
  const shown = rawQuery.trim();

  const data = token || config.grafanaToken ? await fromGrafana(terms, troubleOnly, w.ms, token) : fromDemo(terms, troubleOnly, w.ms);
  const start = Date.now() - w.ms;

  const parsed = data.lines.map(parseLine);
  const timeline = data.counts ?? (() => {
    const b = new Array<number>(BUCKETS).fill(0);
    for (const p of parsed) b[Math.min(BUCKETS - 1, Math.max(0, Math.floor(((p.ts - start) / w.ms) * BUCKETS)))]++;
    return b;
  })();
  const total = data.counts ? timeline.reduce((s, v) => s + v, 0) : parsed.length;

  const containers = new Map<string, number>();
  const statuses = new Map<number, number>();
  const endpoints = new Map<string, number>();
  const groups = new Map<string, DoctorGroup & { cat: ParsedLine }>();
  let errors = 0;
  let warnings = 0;

  for (const p of parsed) {
    containers.set(p.container, (containers.get(p.container) ?? 0) + 1);
    if (p.status) statuses.set(p.status, (statuses.get(p.status) ?? 0) + 1);
    if (p.url) {
      const ep = `${(p.method ?? "").toUpperCase()} ${p.url.split("?")[0]}`.trim();
      endpoints.set(ep, (endpoints.get(ep) ?? 0) + 1);
    }
    if (p.level === "critical" || p.level === "error" || (p.status ?? 0) >= 500) errors++;
    else if (p.level === "warn") warnings++;

    const text = p.error || p.message || p.raw;
    const sig = normalize(`${p.url ? `${p.method ?? ""} ${p.url.split("?")[0]} ${p.status ?? ""} ` : ""}${text}`);
    const g = groups.get(sig);
    if (g) {
      g.count++;
      g.firstAt = Math.min(g.firstAt, p.ts);
      g.lastAt = Math.max(g.lastAt, p.ts);
    } else {
      groups.set(sig, {
        title: (p.url ? `${p.status ?? ""} ${(p.method ?? "").toUpperCase()} ${p.url.split("?")[0]} — ` : "") + normalize(text).slice(0, 140),
        count: 1,
        level: p.level || "info",
        container: p.container,
        firstAt: p.ts,
        lastAt: p.ts,
        status: p.status,
        sample: p.raw.slice(0, 1800),
        cat: p,
      });
    }
  }

  const ranked = [...groups.values()].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  const lead = ranked[0];
  const category = lead ? categorize(lead.cat) : null;
  const topContainers = top(containers, 5).map(([name, count]) => ({ name, count }));
  const firstAt = parsed.length ? Math.min(...parsed.map((p) => p.ts)) : null;
  const lastAt = parsed.length ? Math.max(...parsed.map((p) => p.ts)) : null;
  const trend = trendOf(timeline);
  const share = parsed.length ? Math.round(((errors + warnings) / parsed.length) * 100) : 0;
  const what = shown ? `«${shown}»` : "طلبك";

  const findings: string[] = [];
  let summary: string;
  let recommendation: string;

  if (!parsed.length) {
    summary = `أجريتُ الفحص في سجلات ${w.label} ولم أجد ما يطابق ${what}.`;
    findings.push("لا توجد أسطر مطابقة في هذه المدة، وهذا بحدّ ذاته مؤشر مطمئن إن كنتَ تبحث عن خطأ بعينه.");
    recommendation = windowKey === "7d"
      ? "أقترح تجربة صياغة أخرى (جزء من الرسالة، أو اسم الحاوية، أو المسار) فقد تختلف الكلمات المسجَّلة عمّا كتبتَه."
      : "أقترح توسيع مدة الفحص أو تجربة كلمة أخرى؛ فقد يكون الحدث وقع خارج النافذة الزمنية المحددة.";
  } else {
    summary = `وجدتُ ${num(total)} سطراً يخص ${what} خلال ${w.label}${topContainers[0] ? `، وأكثرها صدوراً من الحاوية ${topContainers[0].name}` : ""}.`;
    if (errors + warnings > 0) findings.push(`نسبة الأسطر التي تحمل خطأً أو تحذيراً ${share}% من العيّنة المفحوصة (${num(errors)} خطأ، ${num(warnings)} تحذير).`);
    else findings.push("لم تظهر في العيّنة المفحوصة أخطاء أو تحذيرات صريحة؛ الأسطر أقرب إلى سجلات تشغيل عادية.");
    if (lead) findings.push(`أبرز نمط متكرر ظهر ${num(lead.count)} مرة${lead.status ? ` بالحالة ${lead.status}` : ""}، وأحدث ظهور له ${new Date(lead.lastAt).toLocaleTimeString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit" })}.`);
    if (trend === "rising") findings.push("الحدوث في ازدياد خلال الفترة الأخيرة؛ ما يستدعي المتابعة القريبة.");
    else if (trend === "falling") findings.push("الحدوث في تراجع خلال الفترة الأخيرة، وقد تكون الحالة في طريقها إلى الاستقرار.");
    else if (trend === "steady") findings.push("معدّل الحدوث مستقر نسبياً على امتداد الفترة.");
    const code = top(statuses, 1)[0];
    if (code) findings.push(`رمز الاستجابة الأكثر تكراراً هو ${code[0]} (${num(code[1])} مرة).`);
    if (data.counts && total > parsed.length) findings.push(`اطّلعتُ على أحدث ${num(parsed.length)} سطراً من أصل ${num(total)} لإبقاء الفحص سريعاً.`);
    recommendation = category && errors + warnings > 0
      ? `التشخيص المبدئي: ${CATEGORY_META[category].label}. ${ADVICE[category]}`
      : "لا أرى ما يستدعي تدخلاً عاجلاً. إن كنتَ تتتبّع طلباً محدداً فبإمكانك فتح السجلات الكاملة في Grafana لمزيد من التفاصيل.";
  }

  return {
    query: shown,
    source: data.source,
    window: key,
    windowLabel: w.label,
    at: Date.now(),
    total,
    sampled: parsed.length,
    errors,
    warnings,
    firstAt,
    lastAt,
    trend,
    timeline,
    containers: topContainers,
    statuses: top(statuses, 5).map(([code, count]) => ({ code, count })),
    endpoints: top(endpoints, 5).map(([name, count]) => ({ name, count })),
    groups: ranked.slice(0, 6).map(({ cat: _cat, ...g }) => g),
    latest: parsed.slice(0, 8).map((p) => ({ ts: p.ts, level: p.level || "info", container: p.container, message: (p.error || p.message || p.raw).slice(0, 220), raw: p.raw.slice(0, 1800) })),
    summary,
    findings,
    recommendation,
    category,
    grafanaLink: reportLink(terms, key, topContainers.length === 1 ? topContainers[0].name : undefined),
    latencyMs: Date.now() - t0,
  };
}
