import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, accessCode, cookieOptions, safeEqual, signSession } from "@/lib/auth";

/** Fallback sign-in with the shared ACCESS_CODE. */
export async function POST(req: NextRequest) {
  const code = accessCode();
  if (!code) return NextResponse.json({ error: "الدخول بالرمز غير مفعّل" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { code?: string };
  const given = String(body.code ?? "").trim();
  // Compare digests so the comparison time doesn't depend on the code's length.
  const digest = async (s: string) =>
    Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("hex");
  if (!given || !safeEqual(await digest(given), await digest(code))) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return NextResponse.json({ error: "الرمز غير صحيح" }, { status: 401 });
  }
  const session = await signSession({ via: "code" });
  // The iOS app keeps the token in the Keychain and sends it as a Bearer header.
  const native = req.headers.get("x-log-doctor-client") === "ios";
  const res = NextResponse.json(native ? { ok: true, session } : { ok: true });
  res.cookies.set(SESSION_COOKIE, session, cookieOptions(SESSION_MAX_AGE));
  return res;
}
