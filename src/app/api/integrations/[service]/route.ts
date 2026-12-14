import type { NextRequest } from "next/server";
import { config } from "@/lib/config";
import { removeCredential, saveCredential, saveLink, SERVICES, type Service } from "@/lib/credentials";
import { grafanaMembership } from "@/lib/grafana";
import { validate } from "@/lib/integrations";
import { allow, callerEmail, sameOrigin } from "@/lib/user-creds";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const isService = (s: string): s is Service => (SERVICES as string[]).includes(s);

/** Verifies the token with its provider, then stores it encrypted for the signed-in person. */
export async function PUT(req: NextRequest, ctx: RouteContext<"/api/integrations/[service]">) {
  const { service } = await ctx.params;
  if (!isService(service)) return Response.json({ error: "خدمة غير معروفة" }, { status: 404 });
  if (!sameOrigin(req)) return Response.json({ error: "طلب غير مسموح" }, { status: 403 });
  const email = await callerEmail(req);
  if (!email) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!allow(email)) return Response.json({ error: "محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة." }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { token?: unknown; mode?: unknown } | null;

  // Connect by account, no key: Grafana is linked when the signed-in email is a member of the Grafana org.
  if (body?.mode === "account") {
    if (service !== "grafana") return Response.json({ error: "هذه الخدمة لا تدعم الربط بالحساب. استخدم تسجيل الدخول أو مفتاحاً." }, { status: 400 });
    if (email === "demo@local") return Response.json({ error: "الربط بالحساب يحتاج تسجيل دخول Google." }, { status: 400 });
    const m = await grafanaMembership(email);
    if (m.result === "not_member") {
      return Response.json({ error: `إيميلك (${email}) غير مضاف في Grafana. اطلب من مدير Grafana إضافتك ثم أعد المحاولة.` }, { status: 403 });
    }
    if (m.result === "unknown") {
      return Response.json({ error: "تعذّر التحقق من عضويتك: توكن الفريق على الخادم لا يملك صلاحية عرض مستخدمي Grafana. اطلب من المسؤول ذلك، أو استخدم توكنك الشخصي." }, { status: 422 });
    }
    await saveLink(email, "grafana", { host: new URL(config.grafanaUrl).host });
    return Response.json({ ok: true, meta: { via: "account" } });
  }

  // GitHub connects only through "Sign in with GitHub": no token is ever pasted or stored from this form.
  if (service === "github") return Response.json({ error: "اربط GitHub بتسجيل الدخول بحساب GitHub (بدون توكن)." }, { status: 400 });

  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!token) return Response.json({ error: "الصق المفتاح أولاً." }, { status: 400 });
  if (token.length > 600) return Response.json({ error: "المفتاح طويل جداً، تأكد أنك نسخته كاملاً وحده." }, { status: 400 });

  const result = await validate(service, token);
  if (!result.ok) return Response.json({ error: result.error }, { status: 422 });
  try {
    await saveCredential(email, service, token, result.meta);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "تعذّر الحفظ" }, { status: 503 });
  }
  return Response.json({ ok: true, hint: token.slice(-4), meta: result.meta ?? {} });
}

/** Disconnects: deletes the stored credential. Falls back to the team's key if the server has one. */
export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/integrations/[service]">) {
  const { service } = await ctx.params;
  if (!isService(service)) return Response.json({ error: "خدمة غير معروفة" }, { status: 404 });
  if (!sameOrigin(req)) return Response.json({ error: "طلب غير مسموح" }, { status: 403 });
  const email = await callerEmail(req);
  if (!email) return Response.json({ error: "Unauthorized" }, { status: 401 });
  await removeCredential(email, service);
  return Response.json({ ok: true });
}
