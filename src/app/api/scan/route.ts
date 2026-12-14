import type { NextRequest } from "next/server";
import { grafanaFor, noGrafanaStore } from "@/lib/grafana-access";
import { scan } from "@/lib/scan";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    // Logs are read with the caller's own Grafana token; nobody gets another person's connection.
    const g = await grafanaFor(req);
    if (g.blocked) return Response.json(noGrafanaStore());
    return Response.json(await scan(g.token ?? undefined));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("scan failed:", error);
    return Response.json({ error }, { status: 503 });
  }
}
