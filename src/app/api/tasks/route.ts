import type { NextRequest } from "next/server";
import { grafanaFor, noGrafanaStore } from "@/lib/grafana-access";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if ((await grafanaFor(req)).blocked) return Response.json(noGrafanaStore());
  return Response.json(await getStore());
}
