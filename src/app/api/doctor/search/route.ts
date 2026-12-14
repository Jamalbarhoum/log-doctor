import type { NextRequest } from "next/server";
import { authEnabled } from "@/lib/auth";
import { GRAFANA_REQUIRED } from "@/lib/grafana-access";
import { DOCTOR_WINDOWS, examine, type DoctorReport } from "@/lib/doctor-search";
import { callerEmail, resolveCredential } from "@/lib/user-creds";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const cache = new Map<string, { at: number; data: DoctorReport }>();
const TTL = 30_000;

/** The doctor's examination: searches the Grafana logs for what was typed and returns a written report. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 120);
  const w = req.nextUrl.searchParams.get("w") ?? "6h";
  if (q.length < 2) return Response.json({ error: "اكتب كلمتين على الأقل ليتمكّن الدكتور من الفحص." }, { status: 400 });
  if (!DOCTOR_WINDOWS[w]) return Response.json({ error: "مدة غير معروفة" }, { status: 400 });

  const email = await callerEmail(req);
  const { token, source } = await resolveCredential(email, "grafana");
  if (!token && authEnabled()) return Response.json({ error: GRAFANA_REQUIRED }, { status: 403 });
  const key = `${source === "user" ? email : "team"}|${w}|${q.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Response.json(hit.data);
  try {
    const data = await examine(q, w, token ?? undefined);
    cache.set(key, { at: Date.now(), data });
    if (cache.size > 60) cache.delete(cache.keys().next().value as string);
    return Response.json(data);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
