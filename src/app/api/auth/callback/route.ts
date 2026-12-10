import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  allowedDomains,
  cookieOptions,
  googleClientId,
  googleClientSecret,
  googleEnabled,
  safeEqual,
  SESSION_MAX_AGE,
  signSession,
  verifyValue,
  NATIVE_NEXT,
  NATIVE_SCHEME,
} from "@/lib/auth";
import { grafanaMembership } from "@/lib/grafana";
import { appOrigin } from "../origin";

interface IdToken {
  iss: string;
  aud: string;
  exp: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

function fail(req: NextRequest, error: string, email?: string, next?: string) {
  if (next === NATIVE_NEXT) {
    // The iOS app opened this flow: hand the error back to it instead of the web login page.
    const n = new URL(`${NATIVE_SCHEME}://auth`);
    n.searchParams.set("error", error);
    if (email) n.searchParams.set("email", email);
    const res = NextResponse.redirect(n);
    res.cookies.set(STATE_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  }
  const u = new URL("/login", appOrigin(req));
  u.searchParams.set("error", error);
  if (email) u.searchParams.set("email", email);
  const res = NextResponse.redirect(u);
  res.cookies.set(STATE_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}

export async function GET(req: NextRequest) {
  if (!googleEnabled()) return fail(req, "google_off");
  const params = req.nextUrl.searchParams;
  const saved = await verifyValue(req.cookies.get(STATE_COOKIE)?.value);
  const { state, next } = saved ? (JSON.parse(saved) as { state: string; next: string }) : { state: "", next: "/" };
  if (params.get("error")) return fail(req, "cancelled", undefined, next);

  const code = params.get("code");
  if (!state || !code || !safeEqual(state, params.get("state") ?? "")) return fail(req, "state", undefined, next);

  // Exchange the code directly with Google over TLS using our client secret.
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: googleClientId(),
      client_secret: googleClientSecret(),
      redirect_uri: `${appOrigin(req)}/api/auth/callback`,
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });
  if (!tokenRes.ok) return fail(req, "google", undefined, next);
  const { id_token } = (await tokenRes.json()) as { id_token?: string };
  if (!id_token) return fail(req, "google", undefined, next);

  // The token came straight from Google's token endpoint, so its claims can be read directly.
  const claims = JSON.parse(Buffer.from(id_token.split(".")[1], "base64url").toString("utf8")) as IdToken;
  const issuerOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!issuerOk || claims.aud !== googleClientId() || claims.exp < Date.now() / 1000) return fail(req, "google", undefined, next);

  const email = claims.email?.toLowerCase();
  if (!email || claims.email_verified !== true) return fail(req, "unverified", undefined, next);
  if (!allowedDomains().includes(email.split("@")[1] ?? "")) return fail(req, "domain", email, next);

  const membership = await grafanaMembership(email);
  if (membership.result === "not_member") return fail(req, "not_member", email, next);
  if (membership.result === "unknown" && membership.reason) console.warn(`[auth] membership unknown for ${email}: ${membership.reason}`);

  const res = NextResponse.redirect(new URL(next || "/", appOrigin(req)));
  res.cookies.set(STATE_COOKIE, "", { path: "/", maxAge: 0 });
  res.cookies.set(
    SESSION_COOKIE,
    await signSession({ via: "google", email, name: claims.name, picture: claims.picture }),
    cookieOptions(SESSION_MAX_AGE),
  );
  return res;
}
