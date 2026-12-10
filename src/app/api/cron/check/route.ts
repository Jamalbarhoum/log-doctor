import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { runCheck } from "@/lib/alerts";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest): boolean {
  if (!config.cronSecret) return false;
  const got = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(config.cronSecret);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Called every few minutes by the scheduled GitHub Action (and Vercel Cron, if enabled). */
async function handle(req: NextRequest) {
  if (!config.cronSecret) return Response.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await runCheck({ simulate: req.nextUrl.searchParams.get("simulate") === "1" }));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
