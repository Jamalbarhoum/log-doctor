import type { NextRequest } from "next/server";
import { removeCredential, saveCredential, SERVICES, type Service } from "@/lib/credentials";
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

  const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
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
