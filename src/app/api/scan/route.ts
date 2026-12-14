import type { NextRequest } from "next/server";
import { scan } from "@/lib/scan";
import { callerEmail, resolveCredential } from "@/lib/user-creds";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    // Without a team Grafana token, a person who connected their own one can still run the scan.
    const own = await resolveCredential(await callerEmail(req), "grafana");
    return Response.json(await scan(own.source === "user" ? own.token ?? undefined : undefined));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("scan failed:", error);
    return Response.json({ error }, { status: 503 });
  }
}
