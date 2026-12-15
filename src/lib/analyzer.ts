import { createHash } from "node:crypto";
import type { Category, Issue, LogLine, ParsedLine, Severity } from "./types";

const TIMELINE_BUCKETS = 24;
const MAX_SAMPLES = 3;
const SAMPLE_CHARS = 2000;

type Json = Record<string, unknown>;

function str(v: unknown): string | undefined {
  if (v == null) return undefined;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") {
    const o = v as Json;
    if (typeof o.message === "string") return o.message;
    try {
      return JSON.stringify(v);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function normLevel(raw?: string): string {
  const l = (raw ?? "").toLowerCase();
  if (/^(fatal|crit|critical|emerg|alert|panic)/.test(l)) return "critical";
  if (/^(err|error)/.test(l)) return "error";
  if (/^(warn|warning)/.test(l)) return "warn";
  if (/^(info|log|notice)/.test(l)) return "info";
  if (/^(debug|verbose|trace)/.test(l)) return "debug";
  return "";
}

/** Turns one Loki line (winston JSON, Nest text, or plain text) into structured fields. */
export function parseLine(l: LogLine): ParsedLine {
  const container = l.labels.container ?? l.labels.container_name ?? l.labels.service_name ?? l.labels.job ?? "unknown";
  let level = normLevel(l.labels.level ?? l.labels.detected_level);
  const trimmed = l.line.trim();

  if (trimmed.startsWith("{")) {
    try {
      const j = JSON.parse(trimmed) as Json;
      const response = (j.response ?? {}) as Json;
      const err = j.error ?? j.err ?? j.exception;
      const statusRaw = j.status ?? j.statusCode ?? response.statusCode;
      return {
        ts: l.ts,
        level: normLevel(str(j.level ?? j.severity ?? j.lvl)) || level,
        message: str(j.message ?? j.msg) ?? "",
        container,
        method: str(j.method),
        url: str(j.url ?? j.path ?? j.originalUrl),
        status: statusRaw != null && !Number.isNaN(Number(statusRaw)) ? Number(statusRaw) : undefined,
        error: str(err) ?? str(response.message),
        stack: str(j.stack ?? (err as Json | undefined)?.stack),
        raw: trimmed,
      };
    } catch {
      /* fall through to text parsing */
    }
  }

  const lvl = /\b(FATAL|CRITICAL|ERROR|WARN(?:ING)?|INFO|DEBUG|VERBOSE)\b/i.exec(trimmed);
  if (!level && lvl) level = normLevel(lvl[1]);
  const message = trimmed
    .replace(/^\[Nest\]\s+\d+\s+-\s+.*?\s{2,}(?=(FATAL|ERROR|WARN|LOG|INFO|DEBUG|VERBOSE)\b)/, "")
    .replace(/^\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?\s*/, "")
    .replace(/^(FATAL|CRITICAL|ERROR|WARN(?:ING)?|INFO|DEBUG|VERBOSE)\s*/i, "");
  const status = /\b(?:status(?:Code)?[=: ]+)([1-5]\d\d)\b/i.exec(trimmed)?.[1];
  return {
    ts: l.ts,
    level,
    message: message.split("\n")[0],
    container,
    status: status ? Number(status) : undefined,
    stack: trimmed.includes("\n    at ") ? trimmed : undefined,
    raw: trimmed,
  };
}

export function isProblem(p: ParsedLine): boolean {
  if (p.level === "critical" || p.level === "error" || p.level === "warn") return true;
  if (p.status && p.status >= 500) return true;
  if (!p.level && /\b(exception|error|fatal|unhandled)\b/i.test(p.raw)) return true;
  return false;
}

/** Strips the parts of a message that change between occurrences (ids, numbers, dates). */
export function normalize(s: string): string {
  return s
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "<email>")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "<ip>")
    .replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?/g, "<date>")
    .replace(/\b[0-9a-f]{16,}\b/gi, "<hex>")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "<phone>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

function normUrl(url: string): string {
  return url
    .split("?")[0]
    .split("/")
    .map((seg) => (/^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^[0-9a-f]{16,}$/i.test(seg) ? ":id" : seg))
    .join("/");
}

type Classifiable = Pick<ParsedLine, "message" | "error" | "stack" | "url" | "status">;

function textOf(p: Classifiable): string {
  return [p.message, p.error, p.stack?.slice(0, 1500), p.url].filter(Boolean).join(" ");
}

/** NestJS HttpException subclasses thrown on purpose to answer the client with a 4xx. */
const CLIENT_EXCEPTION = /\b(BadRequest|NotFound|Conflict|Forbidden|Unauthorized|UnprocessableEntity|NotAcceptable|PayloadTooLarge)Exception\b/;

/** Final payment-gateway outcomes that mean "the customer's payment did not go through", not "our system broke". */
const PAYMENT_REJECTION = /Charge failed\.?\s*Status:\s*(DECLINED|CANCELL?ED|ABANDONED|TIMEDOUT|RESTRICTED|VOID)\b/i;

/**
 * True when the line records the system correctly refusing something (a declined card, a request the
 * business rules reject). These are logged at `error` but are not faults, so they must not rank as high.
 * A 5xx status always means a real fault, whatever the message says.
 */
export function isExpectedOutcome(p: Classifiable): boolean {
  if (p.status && p.status >= 500) return false;
  const text = textOf(p);
  return CLIENT_EXCEPTION.test(text) || PAYMENT_REJECTION.test(text);
}

export function categorize(p: Classifiable): Category {
  const text = textOf(p);
  if (p.status === 401 || p.status === 403) return "auth";
  // A deliberate 4xx exception is classified by what it says, not by the framework frames in its stack
  // (a BadRequestException thrown inside a typeorm transaction is not a database problem).
  const client = CLIENT_EXCEPTION.exec(text)?.[1];
  if (client && !(p.status && p.status >= 500)) {
    if (client === "NotFound") return "not_found";
    if (client === "Unauthorized" || client === "Forbidden") return "auth";
    return "validation";
  }
  if (/out of memory|heap limit|ENOMEM|EMFILE|too many open files|no space left|OOMKilled|SIGKILL/i.test(text)) return "resource";
  if (/typeorm|prisma|sequelize|QueryFailedError|postgres|mysql|\bsql\b|SQLSTATE|deadlock|duplicate key|violates|relation .* does not exist|ER_[A-Z_]+|connection pool|mongo/i.test(text)) return "database";
  if (/timeout|timed out|ETIMEDOUT|ESOCKETTIMEDOUT|deadline exceeded/i.test(text)) return "timeout";
  if (/payment|\btap\b|hyperpay|moyasar|checkout|refund|charge/i.test(text)) return "payment";
  if (/zoho|whatsapp|firebase|\bfcm\b|twilio|sendgrid|unifonic|webhook|google/i.test(text)) return "integration";
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|axios|request failed with status|fetch failed|bad gateway/i.test(text) || p.status === 502 || p.status === 503 || p.status === 504) return "external_api";
  if (/unauthori[sz]ed|forbidden|jwt|token expired|invalid token|permission denied/i.test(text)) return "auth";
  if (/\bcron\b|scheduler|\bjob\b|queue|bull|sync failed/i.test(text)) return "scheduler";
  if (p.status === 404 || /not found|cannot (get|post|put|patch|delete) \//i.test(text)) return "not_found";
  if (p.status === 400 || p.status === 422 || /validation|bad request|must be|isArray|invalid/i.test(text)) return "validation";
  return "application";
}

export function score(level: string, status: number | undefined, category: Category, count: number, lastSeen: number, expected = false): Severity {
  let s = level === "critical" ? 4 : level === "error" ? 3 : level === "warn" ? 1 : 2;
  if (status && status >= 500) s = Math.max(s, 3);
  // Expected refusals are logged at `error`, but they are the system working: start at the bottom and
  // skip the category bonus, so only sheer volume (e.g. a gateway declining everything) can raise them.
  if (expected) s = 1;
  else s += ({ resource: 2, database: 1, payment: 2, timeout: 1, validation: -1, not_found: -1 } as Partial<Record<Category, number>>)[category] ?? 0;
  if (count >= 500) s += 2;
  else if (count >= 50) s += 1;
  if (count >= 5 && Date.now() - lastSeen < 15 * 60_000) s += 1;
  // Client-side errors (bad payloads, missing records) never outrank real server faults.
  if (category === "validation" || category === "not_found") s = Math.min(s, 3);
  // Expected outcomes never reach high/critical, however often they repeat.
  if (expected) s = Math.min(s, 3);
  if (s >= 6) return "critical";
  if (s >= 4) return "high";
  if (s >= 2) return "medium";
  return "low";
}

function keyOf(p: ParsedLine): { key: string; title: string; endpoint?: string; searchKey: string } {
  const detail = normalize(p.error || "");
  const msg = normalize(p.message || "");
  if (p.url) {
    const endpoint = `${(p.method ?? "").toUpperCase()} ${normUrl(p.url)}`.trim();
    const why = detail || (msg === "<id>" ? "" : msg);
    return {
      key: `http|${endpoint}|${p.status ?? ""}|${why}`,
      title: `${p.status ?? ""} ${endpoint}${why ? ` — ${why.slice(0, 90)}` : ""}`.trim(),
      endpoint,
      searchKey: p.url.split("?")[0],
    };
  }
  const title = msg && msg !== "<id>" ? msg : detail || normalize(p.raw);
  return {
    key: `msg|${p.container}|${msg}|${detail}`,
    title: detail && msg ? `${msg.slice(0, 90)} — ${detail.slice(0, 80)}` : title.slice(0, 160),
    searchKey: (p.message || p.raw).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "").slice(0, 60).trim(),
  };
}

/** Groups problem lines into issues and ranks them. */
export function analyze(lines: LogLine[], windowMs: number): { issues: Issue[]; problemLines: number } {
  const now = Date.now();
  const start = now - windowMs;
  const bucketMs = windowMs / TIMELINE_BUCKETS;
  const groups = new Map<string, { meta: ReturnType<typeof keyOf>; items: ParsedLine[] }>();
  let problemLines = 0;

  for (const l of lines) {
    const p = parseLine(l);
    if (!isProblem(p)) continue;
    problemLines++;
    const meta = keyOf(p);
    const g = groups.get(meta.key) ?? { meta, items: [] };
    g.items.push(p);
    groups.set(meta.key, g);
  }

  const issues: Issue[] = [];
  for (const [key, { meta, items }] of groups) {
    items.sort((a, b) => b.ts - a.ts);
    const first = items[0];
    const levelRank = (l: string) => ({ critical: 4, error: 3, warn: 2 } as Record<string, number>)[l] ?? 1;
    const level = items.reduce((m, i) => (levelRank(i.level) > levelRank(m) ? i.level : m), first.level || "error");
    const category = categorize(first);
    const lastSeen = first.ts;
    const firstSeen = items[items.length - 1].ts;
    const timeline = new Array<number>(TIMELINE_BUCKETS).fill(0);
    for (const i of items) {
      const b = Math.min(TIMELINE_BUCKETS - 1, Math.max(0, Math.floor((i.ts - start) / bucketMs)));
      timeline[b]++;
    }
    const samples: string[] = [];
    for (const i of items) {
      if (samples.length >= MAX_SAMPLES) break;
      if (!samples.includes(i.raw)) samples.push(i.raw.slice(0, SAMPLE_CHARS));
    }
    issues.push({
      fingerprint: createHash("sha1").update(key).digest("hex").slice(0, 12),
      title: meta.title || "Unknown error",
      category,
      severity: score(level, first.status, category, items.length, lastSeen, isExpectedOutcome(first)),
      level: level || "error",
      count: items.length,
      firstSeen,
      lastSeen,
      containers: [...new Set(items.map((i) => i.container))],
      endpoint: meta.endpoint,
      httpStatus: first.status,
      searchKey: meta.searchKey,
      samples,
      timeline,
    });
  }

  const rank = { critical: 4, high: 3, medium: 2, low: 1 };
  issues.sort((a, b) => rank[b.severity] - rank[a.severity] || b.count - a.count);
  return { issues, problemLines };
}
