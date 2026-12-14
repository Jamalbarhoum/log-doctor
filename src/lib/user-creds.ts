import type { NextRequest } from "next/server";
import { authEnabled, sessionToken, verifySession } from "./auth";
import { config } from "./config";
import { getCredential, type Service } from "./credentials";

/** Who is calling: the signed-in email, or a fixed local identity when sign-in is off (demo mode). */
export async function callerEmail(req: NextRequest): Promise<string | null> {
  if (!authEnabled()) return "demo@local";
  const s = await verifySession(sessionToken(req));
  return s?.email ?? null;
}

export interface Resolved {
  token: string | null;
  source: "user" | "team" | null;
}

const TEAM: Record<Service, () => string> = {
  anthropic: () => (process.env.ANTHROPIC_API_KEY ?? "").trim(),
  github: () => config.githubToken,
  grafana: () => config.grafanaToken,
};

/** The caller's own credential wins; the team one set on the server is the fallback. */
export async function resolveCredential(email: string | null, service: Service): Promise<Resolved> {
  if (email) {
    const own = await getCredential(email, service).catch(() => null);
    if (own) return { token: own, source: "user" };
  }
  const team = TEAM[service]();
  return team ? { token: team, source: "team" } : { token: null, source: null };
}

const LABEL: Record<Service, string> = { anthropic: "Claude", github: "GitHub", grafana: "Grafana" };

/**
 * A key pasted with an Arabic keyboard layout (or with a stray space) breaks every request with a cryptic
 * "ByteString" error. Say what is wrong and where to fix it instead.
 */
export function badKey(r: Resolved, service: Service): string | null {
  if (!r.token || !/[^\x21-\x7e]/.test(r.token)) return null;
  return r.source === "team"
    ? `مفتاح ${LABEL[service]} المشترك على الخادم يحتوي حروفًا غير إنجليزية أو مسافات (غالبًا لُصق بلوحة مفاتيح عربية). أعد ضبطه في إعدادات Vercel (Environment Variables) بالإنجليزية فقط.`
    : `مفتاح ${LABEL[service]} الذي ربطته يحتوي حروفًا غير إنجليزية أو مسافات (غالبًا لُصق بلوحة مفاتيح عربية). افصله من صفحة الحالة ثم الصقه من جديد.`;
}

/** True for same-site requests only; blocks other websites from driving the credential endpoints. */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

const hits = new Map<string, number[]>();
/** At most `max` attempts per minute per person, so the endpoint cannot be used to test stolen keys in bulk. */
export function allow(email: string, max = 12): boolean {
  const now = Date.now();
  const recent = (hits.get(email) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= max) return false;
  recent.push(now);
  hits.set(email, recent);
  return true;
}
