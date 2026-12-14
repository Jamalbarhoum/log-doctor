import type { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { publicCredentials, SERVICES } from "@/lib/credentials";
import { callerEmail } from "@/lib/user-creds";

export const dynamic = "force-dynamic";

/** What this person has connected (hints only, never the secrets) and what the team already provides. */
export async function GET(req: NextRequest) {
  const email = await callerEmail(req);
  if (!email) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const mine = await publicCredentials(email).catch(() => ({}));
  const team = {
    anthropic: config.hasAnthropic,
    github: Boolean(config.githubToken),
    grafana: Boolean(config.grafanaToken),
  };
  return Response.json({
    email,
    repo: config.githubRepo,
    grafanaHost: new URL(config.grafanaUrl).host,
    services: SERVICES.map((s) => ({ service: s, mine: (mine as Record<string, unknown>)[s] ?? null, team: team[s] })),
  });
}
