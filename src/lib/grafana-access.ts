import type { NextRequest } from "next/server";
import { authEnabled } from "./auth";
import { config } from "./config";
import { callerEmail, resolveCredential } from "./user-creds";
import type { Store } from "./types";

/**
 * There is no shared Grafana token: every person connects their own and sees the logs through it.
 * (Only a local demo run with no sign-in at all may show synthetic data.)
 */
export const GRAFANA_REQUIRED = "اربط حسابك على Grafana من صفحة الحالة لتعرض بياناتك. لا يوجد مفتاح مشترك.";

export async function grafanaFor(req: NextRequest): Promise<{ email: string | null; token: string | null; blocked: boolean }> {
  const email = await callerEmail(req);
  const { token } = await resolveCredential(email, "grafana");
  return { email, token, blocked: authEnabled() && !token };
}

/** What a person with no Grafana connection gets instead of anyone else's data. */
export function noGrafanaStore(): Store {
  return {
    tasks: {},
    lastScan: { at: Date.now(), source: "grafana", query: "", linesRead: 0, problemLines: 0, issues: 0, windowMs: config.windowMs, error: GRAFANA_REQUIRED },
  };
}
