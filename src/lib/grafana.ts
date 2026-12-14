import { config } from "./config";
import type { LogLine } from "./types";

/** Only lines that look like a problem are pulled from Loki. */
const PROBLEM_FILTER = '|~ "(?i)(error|fatal|critical|exception|warn|fail|timeout|refused|denied|\\\\b5[0-9]{2}\\\\b)"';

interface GrafanaPanel {
  type?: string;
  title?: string;
  datasource?: { type?: string; uid?: string } | string | null;
  targets?: { expr?: string; datasource?: { type?: string; uid?: string } | string | null }[];
  panels?: GrafanaPanel[];
}

interface TemplateVar {
  name: string;
  type: string;
  allValue?: string | null;
  query?: unknown;
  current?: { value?: string | string[] };
}

interface DashboardResponse {
  dashboard: { panels?: GrafanaPanel[]; templating?: { list?: TemplateVar[] } };
}

interface LokiStream {
  stream: Record<string, string>;
  values: [string, string][];
}

export class GrafanaError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

export async function grafana<T>(pathname: string, token: string = config.grafanaToken): Promise<T> {
  // HTTP headers only carry Latin-1; a token typed on an Arabic keyboard or pasted with
  // extra text otherwise fails with an unreadable ByteString error.
  if (/[^\x21-\x7e]/.test(token)) {
    throw new GrafanaError(
      "توكن Grafana فيه حروف غير صحيحة (عربي أو مسافات). التوكن الصحيح يبدأ بـ glsa_ وكله حروف إنجليزية وأرقام — افصله من صفحة الحالة والصقه من جديد.",
    );
  }
  const res = await fetch(`${config.grafanaUrl}${pathname}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Grafana-Org-Id": config.grafanaOrgId,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const hint =
      res.status === 401 || res.status === 403
        ? " — your Grafana token was refused or cannot read org " + config.grafanaOrgId
        : "";
    throw new GrafanaError(`Grafana ${res.status} on ${pathname}${hint}. ${body.slice(0, 200)}`, res.status);
  }
  return (await res.json()) as T;
}

function walkPanels(panels: GrafanaPanel[] = []): GrafanaPanel[] {
  return panels.flatMap((p) => [p, ...walkPanels(p.panels)]);
}

function dsUid(ds: GrafanaPanel["datasource"]): string | undefined {
  if (!ds || typeof ds === "string") return undefined;
  return ds.uid && !ds.uid.startsWith("$") ? ds.uid : undefined;
}

/** Replaces Grafana template variables in a LogQL expression. */
function interpolate(expr: string, vars: TemplateVar[]): string {
  const value = (name: string): string => {
    if (name === "host") return config.host;
    if (name === "search") return "";
    const v = vars.find((x) => x.name === name);
    return v?.allValue || ".*";
  };
  return expr
    .replace(/\$\{(\w+)(?::\w+)?\}/g, (_, n: string) => value(n))
    .replace(/\$(\w+)/g, (_, n: string) => value(n))
    .replace(/\|[=~]\s*"(\(\?i\))?"/g, ""); // drop now-empty search filters
}

async function findLokiUid(token?: string): Promise<string> {
  const list = await grafana<{ uid: string; type: string; isDefault?: boolean }[]>("/api/datasources", token);
  const loki = list.filter((d) => d.type === "loki");
  const pick = loki.find((d) => d.isDefault) ?? loki[0];
  if (!pick) throw new GrafanaError("No Loki datasource found in Grafana");
  return pick.uid;
}

/** Reads the logs dashboard and works out which Loki datasource and query it uses. */
export async function resolveQuery(token?: string): Promise<{ uid: string; expr: string }> {
  const fallbackExpr = config.lokiQuery || `{host="${config.host}"}`;
  let uid: string | undefined;
  let expr: string | undefined;
  try {
    const { dashboard } = await grafana<DashboardResponse>(`/api/dashboards/uid/${config.dashboardUid}`, token);
    const vars = dashboard.templating?.list ?? [];
    const panels = walkPanels(dashboard.panels);
    const logsPanel = panels.find((p) => p.type === "logs" && p.targets?.some((t) => t.expr)) ??
      panels.find((p) => p.targets?.some((t) => t.expr?.includes("{")));
    const target = logsPanel?.targets?.find((t) => t.expr);
    if (target?.expr && !config.lokiQuery) expr = interpolate(target.expr, vars);
    uid = dsUid(target?.datasource) ?? dsUid(logsPanel?.datasource);
    if (!uid) {
      const dsVar = vars.find((v) => v.type === "datasource");
      const cur = dsVar?.current?.value;
      if (typeof cur === "string" && cur && !cur.startsWith("$")) uid = cur;
    }
  } catch (e) {
    if (e instanceof GrafanaError && (e.status === 401 || e.status === 403)) throw e;
  }
  return { uid: uid ?? (await findLokiUid(token)), expr: expr ?? fallbackExpr };
}

/** Pulls problem lines for the scan window, newest first, paging until maxLines. */
export async function fetchLogs(token?: string): Promise<{ lines: LogLine[]; query: string }> {
  const { uid, expr } = await resolveQuery(token);
  const query = `${expr} ${PROBLEM_FILTER}`;
  const startNs = BigInt(Date.now() - config.windowMs) * 1_000_000n;
  let endNs = BigInt(Date.now()) * 1_000_000n;
  const lines: LogLine[] = [];

  while (lines.length < config.maxLines) {
    const limit = Math.min(5000, config.maxLines - lines.length);
    const qs = new URLSearchParams({
      query,
      start: startNs.toString(),
      end: endNs.toString(),
      limit: String(limit),
      direction: "backward",
    });
    const data = await grafana<{ data: { result: LokiStream[] } }>(
      `/api/datasources/proxy/uid/${uid}/loki/api/v1/query_range?${qs}`,
      token,
    );
    const page: { ns: bigint; line: LogLine }[] = [];
    for (const s of data.data.result) {
      for (const [ns, line] of s.values) {
        page.push({ ns: BigInt(ns), line: { ts: Number(BigInt(ns) / 1_000_000n), line, labels: s.stream } });
      }
    }
    if (page.length === 0) break;
    lines.push(...page.map((p) => p.line));
    if (page.length < limit) break;
    const oldest = page.reduce((m, p) => (p.ns < m ? p.ns : m), page[0].ns);
    endNs = oldest - 1n;
    if (endNs <= startNs) break;
  }
  return { lines, query };
}

export type Membership = "member" | "not_member" | "unknown";

/**
 * Is this email a user of the Grafana org? "unknown" when the service account may not list
 * org users (403) or no token is configured, so the caller can fall back to the domain rule.
 */
export async function grafanaMembership(email: string): Promise<{ result: Membership; reason?: string }> {
  if (!config.grafanaToken) return { result: "unknown", reason: "no shared Grafana token" };
  const want = email.toLowerCase();
  try {
    const data = await grafana<{ orgUsers?: { email?: string; login?: string }[] }>(
      `/api/org/users/search?query=${encodeURIComponent(want)}&perpage=20&page=1`,
    );
    const hit = (data.orgUsers ?? []).some((u) => u.email?.toLowerCase() === want || u.login?.toLowerCase() === want);
    return { result: hit ? "member" : "not_member" };
  } catch (e) {
    const status = e instanceof GrafanaError ? e.status : undefined;
    if (status === 401 || status === 403) return { result: "unknown", reason: `Grafana ${status}: token cannot list org users` };
    return { result: "unknown", reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Can the service account list org users? null when there is no token to ask with. */
export async function canCheckMembership(): Promise<boolean | null> {
  if (!config.grafanaToken) return null;
  try {
    await grafana(`/api/org/users/search?perpage=1&page=1`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Has the host written any log line in the last `minutes`? Uses only the stream selector of
 * the dashboard query (no problem filter), so a healthy but quiet server still counts as alive.
 */
export async function hostIsLogging(minutes: number): Promise<boolean> {
  const { uid, expr } = await resolveQuery();
  const selector = expr.match(/\{[^}]*\}/)?.[0] ?? `{host="${config.host}"}`;
  const qs = new URLSearchParams({
    query: selector,
    start: (BigInt(Date.now() - minutes * 60_000) * 1_000_000n).toString(),
    end: (BigInt(Date.now()) * 1_000_000n).toString(),
    limit: "1",
    direction: "backward",
  });
  const data = await grafana<{ data: { result: LokiStream[] } }>(`/api/datasources/proxy/uid/${uid}/loki/api/v1/query_range?${qs}`);
  return data.data.result.some((s) => s.values.length > 0);
}

export interface Insights {
  at: number;
  source: "grafana" | "demo";
  buckets: number;
  /** All log lines per time bucket (oldest first) and the share that look like problems. */
  volume: number[];
  errors: number[];
  byContainer: { name: string; total: number; errors: number }[];
  /** When the host last wrote any line, and how long Grafana took to answer. */
  lastLogAt: number | null;
  latencyMs: number;
}

const INSIGHT_BUCKETS = 24;

interface MatrixSeries {
  metric: Record<string, string>;
  values: [number, string][];
}

/**
 * Whole-volume numbers straight from Loki (not just problem lines): how much the host logs, how much of it
 * is trouble, and which container is noisiest. Two metric queries plus one freshness probe.
 */
export async function fetchInsights(token?: string): Promise<Insights> {
  const t0 = Date.now();
  const { uid, expr } = await resolveQuery(token);
  const selector = expr.match(/\{[^}]*\}/)?.[0] ?? `{host="${config.host}"}`;
  const stepSec = Math.max(60, Math.round(config.windowMs / INSIGHT_BUCKETS / 1000));
  const end = Date.now();
  const start = end - config.windowMs;
  const run = async (q: string) => {
    const qs = new URLSearchParams({
      query: q,
      start: (BigInt(start) * 1_000_000n).toString(),
      end: (BigInt(end) * 1_000_000n).toString(),
      step: String(stepSec),
    });
    const d = await grafana<{ data: { result: MatrixSeries[] } }>(`/api/datasources/proxy/uid/${uid}/loki/api/v1/query_range?${qs}`, token);
    return d.data.result;
  };
  const range = `${stepSec}s`;
  const [all, bad, last] = await Promise.all([
    run(`sum by (container) (count_over_time(${selector}[${range}]))`),
    run(`sum by (container) (count_over_time(${selector} ${PROBLEM_FILTER} [${range}]))`),
    (async () => {
      const qs = new URLSearchParams({
        query: selector,
        start: (BigInt(end - 60 * 60_000) * 1_000_000n).toString(),
        end: (BigInt(end) * 1_000_000n).toString(),
        limit: "1",
        direction: "backward",
      });
      const d = await grafana<{ data: { result: LokiStream[] } }>(`/api/datasources/proxy/uid/${uid}/loki/api/v1/query_range?${qs}`, token);
      const ns = d.data.result.flatMap((s) => s.values.map((v) => BigInt(v[0]))).sort((a, b) => (a < b ? 1 : -1))[0];
      return ns ? Number(ns / 1_000_000n) : null;
    })(),
  ]);
  const fold = (series: MatrixSeries[]) => {
    const out = new Array<number>(INSIGHT_BUCKETS).fill(0);
    const per = new Map<string, number>();
    for (const s of series) {
      const name = s.metric.container || "—";
      for (const [ts, v] of s.values) {
        const b = Math.min(INSIGHT_BUCKETS - 1, Math.max(0, Math.floor(((ts * 1000 - start) / config.windowMs) * INSIGHT_BUCKETS)));
        out[b] += Number(v);
        per.set(name, (per.get(name) ?? 0) + Number(v));
      }
    }
    return { out, per };
  };
  const a = fold(all);
  const b = fold(bad);
  const byContainer = [...a.per.entries()]
    .map(([name, total]) => ({ name, total: Math.round(total), errors: Math.round(b.per.get(name) ?? 0) }))
    .sort((x, y) => y.total - x.total)
    .slice(0, 8);
  return {
    at: Date.now(),
    source: "grafana",
    buckets: INSIGHT_BUCKETS,
    volume: a.out.map(Math.round),
    errors: b.out.map(Math.round),
    byContainer,
    lastLogAt: last,
    latencyMs: Date.now() - t0,
  };
}
