import { NextResponse, type NextRequest } from "next/server";
import { NATIVE_NEXT, STATE_COOKIE, allowedDomains, cookieOptions, googleClientId, googleEnabled, safeNext, signValue } from "@/lib/auth";
import { appOrigin } from "../origin";

/** Starts Google sign-in: remembers a random state + destination, then redirects to Google. */
export async function GET(req: NextRequest) {
  if (!googleEnabled()) return NextResponse.redirect(new URL("/login?error=google_off", req.url));
  const state = crypto.randomUUID();
  const next = req.nextUrl.searchParams.get("client") === "ios" ? NATIVE_NEXT : safeNext(req.nextUrl.searchParams.get("next"));
  const origin = appOrigin(req);

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", googleClientId());
  url.searchParams.set("redirect_uri", `${origin}/api/auth/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "select_account");
  const domains = allowedDomains();
  if (domains.length === 1) url.searchParams.set("hd", domains[0]); // pre-filters the account picker

  const res = NextResponse.redirect(url);
  res.cookies.set(STATE_COOKIE, await signValue(JSON.stringify({ state, next })), cookieOptions(600));
  return res;
}
