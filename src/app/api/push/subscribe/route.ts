import type { NextRequest } from "next/server";
import { sessionToken, verifySession } from "@/lib/auth";
import { cleanPrefs, pushEnabled, subId } from "@/lib/push";
import { getStore, mutate } from "@/lib/store";

interface Body {
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  prefs?: unknown;
}

/** Saves (or updates the preferences of) this device's push subscription. */
export async function POST(req: NextRequest) {
  if (!pushEnabled()) return Response.json({ error: "الإشعارات غير مفعّلة على الخادم" }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as Body;
  const s = body.subscription;
  if (!s?.endpoint?.startsWith("https://") || !s.keys?.p256dh || !s.keys.auth) {
    return Response.json({ error: "Invalid subscription" }, { status: 400 });
  }
  const session = await verifySession(sessionToken(req));
  const id = subId(s.endpoint);
  const prefs = cleanPrefs(body.prefs);
  await mutate((store) => {
    store.push ??= {};
    const prev = store.push[id];
    store.push[id] = {
      endpoint: s.endpoint!,
      keys: { p256dh: s.keys!.p256dh!, auth: s.keys!.auth! },
      prefs,
      email: session?.email ?? prev?.email,
      createdAt: prev?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
  });
  return Response.json({ ok: true, prefs });
}

/** This device's saved preferences, if it is subscribed. */
export async function GET(req: NextRequest) {
  const endpoint = req.nextUrl.searchParams.get("endpoint");
  if (!endpoint) return Response.json({ subscribed: false });
  const sub = (await getStore()).push?.[subId(endpoint)];
  return Response.json(sub ? { subscribed: true, prefs: sub.prefs } : { subscribed: false });
}
