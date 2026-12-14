import { NextResponse, type NextRequest } from "next/server";
import { cookieOptions, safeEqual, signValue, verifyValue } from "@/lib/auth";
import { saveCredential } from "@/lib/credentials";
import { githubOAuthEnabled, validate } from "@/lib/integrations";
import { callerEmail } from "@/lib/user-creds";
import { appOrigin } from "@/app/api/auth/origin";

export const dynamic = "force-dynamic";

const COOKIE = "ld_gh_oauth";
const back = (req: NextRequest, q: Record<string, string>) => {
  const u = new URL("/status", appOrigin(req));
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const res = NextResponse.redirect(u);
  res.cookies.set(COOKIE, "", { path: "/", maxAge: 0 });
  return res;
};

/**
 * "Sign in with GitHub": no token is pasted. The first hit sends the person to GitHub to log in and approve;
 * GitHub returns here with a one-time code that is exchanged (server to server) for their token.
 */
export async function GET(req: NextRequest) {
  const email = await callerEmail(req);
  if (!email) return NextResponse.redirect(new URL("/login", appOrigin(req)));
  if (!githubOAuthEnabled()) return back(req, { linked_error: "تسجيل الدخول بـ GitHub غير مفعّل على الخادم." });

  const clientId = (process.env.GITHUB_OAUTH_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.GITHUB_OAUTH_CLIENT_SECRET ?? "").trim();
  const redirectUri = `${appOrigin(req)}/api/integrations/github/oauth`;
  const params = req.nextUrl.searchParams;
  const code = params.get("code");

  if (!code) {
    if (params.get("error")) return back(req, { linked_error: "أُلغي تسجيل الدخول في GitHub." });
    const state = crypto.randomUUID();
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "repo"); // read code, push a fix branch and open pull requests/issues in the private backend repo
    url.searchParams.set("state", state);
    url.searchParams.set("allow_signup", "false");
    const res = NextResponse.redirect(url);
    res.cookies.set(COOKIE, await signValue(JSON.stringify({ state, email })), cookieOptions(600));
    return res;
  }

  const saved = await verifyValue(req.cookies.get(COOKIE)?.value);
  const parsed = saved ? (JSON.parse(saved) as { state: string; email: string }) : null;
  // The state must match, and the callback must belong to the same signed-in person who started it.
  if (!parsed || parsed.email !== email || !safeEqual(parsed.state, params.get("state") ?? "")) {
    return back(req, { linked_error: "انتهت الجلسة أو الطلب غير صالح. أعد المحاولة." });
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const data = (await tokenRes?.json().catch(() => null)) as { access_token?: string; error?: string } | null;
  if (!data?.access_token) return back(req, { linked_error: "GitHub لم يُكمل تسجيل الدخول. أعد المحاولة." });

  const v = await validate("github", data.access_token);
  if (!v.ok) return back(req, { linked_error: v.error ?? "تعذّر التحقق من حساب GitHub." });
  await saveCredential(email, "github", data.access_token, { ...v.meta, via: "oauth" });
  return back(req, { linked: "github" });
}
