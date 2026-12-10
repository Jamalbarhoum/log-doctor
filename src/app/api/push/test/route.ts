import type { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { pushEnabled, sendPush, subId } from "@/lib/push";
import { getStore } from "@/lib/store";

/** Sends a test notification to this device only. */
export async function POST(req: NextRequest) {
  if (!pushEnabled()) return Response.json({ error: "الإشعارات غير مفعّلة على الخادم" }, { status: 503 });
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: string };
  const sub = endpoint ? (await getStore()).push?.[subId(endpoint)] : undefined;
  if (!sub) return Response.json({ error: "هذا الجهاز غير مشترك" }, { status: 404 });
  const sent = await sendPush([sub], {
    title: "إشعار تجريبي — Log Doctor",
    body: `الإشعارات شغّالة على هذا الجهاز لمراقبة ${config.host}`,
    url: "/",
    tag: "test",
    urgent: true,
  });
  return sent ? Response.json({ ok: true }) : Response.json({ error: "ما وصل الإشعار، جرّب تعيد التفعيل" }, { status: 502 });
}
