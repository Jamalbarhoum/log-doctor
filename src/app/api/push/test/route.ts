import { after, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { DEFAULT_PREFS, pushEnabled, sendPush, subId } from "@/lib/push";
import type { PushSub } from "@/lib/types";
import { getStore } from "@/lib/store";

export const maxDuration = 60;

/** Sends a test notification to this device only; with `delay`, after the app has been closed. */
export async function POST(req: NextRequest) {
  if (!pushEnabled()) return Response.json({ error: "الإشعارات غير مفعّلة على الخادم" }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as {
    endpoint?: string;
    delay?: number;
    subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  };
  const endpoint = body.subscription?.endpoint ?? body.endpoint;
  const saved = endpoint ? (await getStore()).push?.[subId(endpoint)] : undefined;
  // The device sends its own subscription, so the test works even if the server lost its copy.
  const s = body.subscription;
  const sub: PushSub | undefined =
    saved ??
    (s?.endpoint?.startsWith("https://") && s.keys?.p256dh && s.keys.auth
      ? { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, prefs: DEFAULT_PREFS, createdAt: Date.now(), updatedAt: Date.now() }
      : undefined);
  if (!sub) return Response.json({ error: "هذا الجهاز غير مشترك" }, { status: 404 });
  const delay = Math.min(Math.max(Number(body.delay) || 0, 0), 40);
  if (delay > 0) {
    after(async () => {
      await new Promise((r) => setTimeout(r, delay * 1000));
      await sendPush([sub], {
        title: "تجربة والتطبيق مسكّر — Log Doctor",
        body: `وصلك هذا الإشعار بعد ${delay} ثانية والتطبيق مسكّر، يعني التنبيهات شغّالة`,
        url: "/",
        tag: "test-closed",
        urgent: true,
      });
    });
    return Response.json({ ok: true, delay });
  }
  const sent = await sendPush([sub], {
    title: "إشعار تجريبي — Log Doctor",
    body: `الإشعارات شغّالة على هذا الجهاز لمراقبة ${config.host}`,
    url: "/",
    tag: "test",
    urgent: true,
  });
  return sent ? Response.json({ ok: true }) : Response.json({ error: "ما وصل الإشعار، جرّب تعيد التفعيل" }, { status: 502 });
}
