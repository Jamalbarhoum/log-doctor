import path from "node:path";

function env(name: string, fallback = ""): string {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : fallback;
}

function parseWindow(raw: string): number {
  const m = /^(\d+)\s*([mhd])$/.exec(raw);
  if (!m) return 6 * 3600_000;
  const n = Number(m[1]);
  return n * { m: 60_000, h: 3600_000, d: 86400_000 }[m[2] as "m" | "h" | "d"];
}

export const config = {
  grafanaUrl: env("GRAFANA_URL", "https://grafana.cleanlife.tech").replace(/\/$/, ""),
  /** Deliberately empty: there is no shared Grafana token. Each person connects their own (see grafana-access.ts). */
  grafanaToken: "",
  grafanaOrgId: env("GRAFANA_ORG_ID", "2"),
  dashboardUid: env("GRAFANA_DASHBOARD_UID", "cleanlife-logs"),
  host: env("GRAFANA_HOST", "booking-prod"),
  lokiQuery: env("LOKI_QUERY"),
  windowRaw: env("SCAN_WINDOW", "6h"),
  windowMs: parseWindow(env("SCAN_WINDOW", "6h")),
  maxLines: Number(env("SCAN_MAX_LINES", "5000")) || 5000,
  hasAnthropic: Boolean(env("ANTHROPIC_API_KEY") || env("ANTHROPIC_AUTH_TOKEN")),
  repoPath: env("BACKEND_REPO_PATH"),
  baseBranch: env("BACKEND_BASE_BRANCH", "clean-os"),
  claudeBin: env("CLAUDE_BIN", "claude"),
  // Serverless hosts only allow writing to /tmp.
  dataDir: process.env.VERCEL ? "/tmp/log-doctor" : path.join(process.cwd(), "data"),
  /** Optional Upstash Redis (REST) so tasks survive cold starts on serverless hosts. */
  redisUrl: env("KV_REST_API_URL", env("UPSTASH_REDIS_REST_URL")),
  redisToken: env("KV_REST_API_TOKEN", env("UPSTASH_REDIS_REST_TOKEN")),
  /** Claude Code fix sessions need the repo and the claude CLI on the same machine. */
  canFix: !process.env.VERCEL && Boolean(env("BACKEND_REPO_PATH")),
  /** Web Push (VAPID) keys: `npx web-push generate-vapid-keys`. */
  vapidPublic: env("VAPID_PUBLIC_KEY"),
  vapidPrivate: env("VAPID_PRIVATE_KEY"),
  vapidSubject: env("VAPID_SUBJECT", env("APP_URL", "mailto:alerts@example.com")),
  /** Shared secret the scheduled checker (GitHub Actions) sends to /api/cron/check. */
  cronSecret: env("CRON_SECRET"),
  /** Optional URL of the backend's own health endpoint; a failing response counts as "down". */
  healthUrl: env("HEALTHCHECK_URL"),
  /** No log line at all from the host for this long means the server stopped. */
  silenceMinutes: Number(env("SILENCE_MINUTES", "10")) || 10,
  githubToken: env("GITHUB_TOKEN"),
  githubRepo: env("GITHUB_REPO", "CleanLifeCom/booking_api"),
  appUrl: env("APP_URL"),
};

export function grafanaDashboardLink(search = ""): string {
  const u = new URL(`${config.grafanaUrl}/d/${config.dashboardUid}/logs`);
  u.searchParams.set("orgId", config.grafanaOrgId);
  u.searchParams.set("from", `now-${config.windowRaw}`);
  u.searchParams.set("to", "now");
  u.searchParams.set("timezone", "Asia/Riyadh");
  u.searchParams.set("var-host", config.host);
  u.searchParams.set("var-container", "$__all");
  u.searchParams.set("var-level", "$__all");
  u.searchParams.set("var-search", search);
  return u.toString();
}
