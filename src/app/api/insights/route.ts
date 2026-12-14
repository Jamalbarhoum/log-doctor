import { config } from "@/lib/config";
import { fetchInsights, type Insights } from "@/lib/grafana";

export const dynamic = "force-dynamic";

let cache: { at: number; data: Insights } | null = null;
let inflight: Promise<Insights> | null = null;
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
export async function GET() {
  if (!config.grafanaToken) return Response.json(demo());
  if (cache && Date.now() - cache.at < TTL) return Response.json(cache.data);
  try {
    inflight ??= fetchInsights().finally(() => {
      inflight = null;
    });
    const data = await inflight;
    cache = { at: Date.now(), data };
    return Response.json(data);
  } catch (e) {
    if (cache) return Response.json(cache.data);
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
