import type { NextRequest } from "next/server";
import { authEnabled } from "@/lib/auth";
import { GRAFANA_REQUIRED } from "@/lib/grafana-access";
import { callerEmail, resolveCredential } from "@/lib/user-creds";
import { fetchInsights, type Insights } from "@/lib/grafana";

export const dynamic = "force-dynamic";

const cache = new Map<string, { at: number; data: Insights }>();
const inflight = new Map<string, Promise<Insights>>();
const TTL = 90_000;

function demo(): Insights {
  const n = 24;
  const volume = Array.from({ length: n }, (_, i) => Math.round(900 + 500 * Math.sin(i / 3) + ((i * 37) % 11) * 40));
  const errors = volume.map((v, i) => Math.round(v * (0.03 + 0.05 * Math.max(0, Math.sin(i / 2.2)) + (i > 18 ? 0.04 : 0))));
  const names = ["booking-api", "appointment-scheduler", "payments-worker", "notifications"];
  return {
    at: Date.now(),
    source: "demo",
    buckets: n,
    volume,
    errors,
    byContainer: names.map((name, i) => {
      const total = Math.round(volume.reduce((s, v) => s + v, 0) / (i + 1.4));
      return { name, total, errors: Math.round(total * (0.02 + i * 0.015)) };
    }),
    lastLogAt: Date.now() - 4000,
    latencyMs: 120,
  };
}

/** Whole-log numbers from Grafana for the developer panel. Cached so open screens do not each hit Loki. */
export async function GET(req: NextRequest) {
  const email = await callerEmail(req);
  const { token, source } = await resolveCredential(email, "grafana");
  if (!token) return authEnabled() ? Response.json({ error: GRAFANA_REQUIRED }, { status: 403 }) : Response.json(demo());
  // Team numbers are shared; a person's own token gets its own cache so nobody sees another's view.
  const k = source === "user" ? `u:${email}` : "team";
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return Response.json(hit.data);
  try {
    if (!inflight.has(k)) inflight.set(k, fetchInsights(token).finally(() => inflight.delete(k)));
    const data = await inflight.get(k)!;
    cache.set(k, { at: Date.now(), data });
    return Response.json(data);
  } catch (e) {
    if (hit) return Response.json(hit.data);
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
