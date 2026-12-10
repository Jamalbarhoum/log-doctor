import type { NextRequest } from "next/server";
import { subId } from "@/lib/push";
import { mutate } from "@/lib/store";

export async function POST(req: NextRequest) {
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: string };
  if (endpoint) {
    await mutate((s) => {
      delete s.push?.[subId(endpoint)];
    });
  }
  return Response.json({ ok: true });
}
