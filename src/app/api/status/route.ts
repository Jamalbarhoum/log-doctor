import { authEnabled, googleEnabled } from "@/lib/auth";
import { config, grafanaDashboardLink } from "@/lib/config";
import { canCheckMembership } from "@/lib/grafana";
import { githubEnabled } from "@/lib/github";
import { pushEnabled } from "@/lib/push";
import { BANDWIDTH_LIMIT, bandwidthUsed, getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const alerts = pushEnabled() ? (await getStore().catch(() => undefined))?.alerts : undefined;
  return Response.json({
    grafana: Boolean(config.grafanaToken),
    grafanaUrl: grafanaDashboardLink(),
    host: config.host,
    window: config.windowRaw,
    ai: config.hasAnthropic,
    repo: config.canFix ? config.repoPath : null,
    persistent: Boolean(config.redisUrl && config.redisToken) || !process.env.VERCEL,
    protected: authEnabled(),
    google: googleEnabled(),
    membership: googleEnabled() ? await canCheckMembership() : null,
    baseBranch: config.baseBranch,
    push: pushEnabled(),
    cron: Boolean(config.cronSecret),
    lastCheck: alerts?.lastCheck ?? null,
    serverDown: alerts?.downNotified ? { since: alerts.downSince ?? null, reason: alerts.downReason ?? null } : null,
    github: githubEnabled() ? config.githubRepo : null,
    repoName: config.githubRepo,
    bandwidth: await bandwidthUsed()
      .then((used) => (used === null ? null : { used, limit: BANDWIDTH_LIMIT }))
      .catch(() => null),
  });
}
