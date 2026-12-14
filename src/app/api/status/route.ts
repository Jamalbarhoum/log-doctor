import { allowedEmails, authEnabled, googleEnabled } from "@/lib/auth";
import { config, grafanaDashboardLink } from "@/lib/config";
import type { NextRequest } from "next/server";
import { githubEnabled } from "@/lib/github";
import { callerEmail, resolveCredential } from "@/lib/user-creds";
import { pushEnabled } from "@/lib/push";
import { BANDWIDTH_LIMIT, bandwidthUsed, getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const email = await callerEmail(req);
  const [ai, gh, gf] = await Promise.all([
    resolveCredential(email, "anthropic"),
    resolveCredential(email, "github"),
    resolveCredential(email, "grafana"),
  ]);
  const alerts = pushEnabled() ? (await getStore().catch(() => undefined))?.alerts : undefined;
  return Response.json({
    grafana: Boolean(gf.token),
    grafanaUrl: grafanaDashboardLink(),
    host: config.host,
    window: config.windowRaw,
    ai: Boolean(ai.token) || config.hasAnthropic,
    mine: { anthropic: ai.source, github: gh.source, grafana: gf.source },
    repo: config.canFix ? config.repoPath : null,
    // local: Claude Code on this machine. cloud: edits and the PR go through the GitHub API (needs GitHub + Claude).
    fixMode: config.canFix ? "local" : githubEnabled(gh.token) && (ai.token || config.hasAnthropic) ? "cloud" : null,
    persistent: Boolean(config.redisUrl && config.redisToken) || !process.env.VERCEL,
    protected: authEnabled(),
    google: googleEnabled(),
    baseBranch: config.baseBranch,
    push: pushEnabled(),
    cron: Boolean(config.cronSecret),
    lastCheck: alerts?.lastCheck ?? null,
    serverDown: alerts?.downNotified ? { since: alerts.downSince ?? null, reason: alerts.downReason ?? null } : null,
    github: githubEnabled(gh.token) ? config.githubRepo : null,
    repoName: config.githubRepo,
    allowedCount: allowedEmails().length,
    bandwidth: await bandwidthUsed()
      .then((used) => (used === null ? null : { used, limit: BANDWIDTH_LIMIT }))
      .catch(() => null),
  });
}
