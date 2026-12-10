/**
 * Signed session cookies shared by proxy.ts and the auth routes. Web Crypto only, so it
 * runs in any runtime. Two ways in: Google (checked against Grafana) or the ACCESS_CODE fallback.
 */
export const SESSION_COOKIE = "ld_session";
export const STATE_COOKIE = "ld_oauth";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 14; // 14 days

export interface Session {
  via: "google" | "code";
  email?: string;
  name?: string;
  picture?: string;
  exp: number; // unix seconds
}

const env = (k: string) => (process.env[k] ?? "").trim();

export const accessCode = () => env("ACCESS_CODE");
export const googleClientId = () => env("GOOGLE_CLIENT_ID");
export const googleClientSecret = () => env("GOOGLE_CLIENT_SECRET");
export const googleEnabled = () => Boolean(googleClientId() && googleClientSecret());
/** Comma-separated email domains allowed to sign in with Google. */
export const allowedDomains = () =>
  (env("ALLOWED_EMAIL_DOMAINS") || "cleanlife.sa").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);

export function authEnabled(): boolean {
  return googleEnabled() || Boolean(accessCode());
}

/** True when real credentials are configured, so the app must not run unprotected. */
export function hasSecrets(): boolean {
  return Boolean(env("GRAFANA_TOKEN") || env("ANTHROPIC_API_KEY"));
}

function secret(): string {
  return env("AUTH_SECRET") || googleClientSecret() || accessCode();
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signSession(s: Omit<Session, "exp">): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ ...s, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE })));
  return `${body}.${await hmac(body)}`;
}

export async function verifySession(token: string | undefined): Promise<Session | null> {
  if (!token || !secret()) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, await hmac(body))) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
    if (s.exp < Date.now() / 1000) return null;
    if (s.via === "google" && !googleEnabled()) return null;
    if (s.via === "code" && !accessCode()) return null;
    return s;
  } catch {
    return null;
  }
}

/** Short-lived signed value for the OAuth state cookie. */
export async function signValue(value: string): Promise<string> {
  const body = b64url(enc.encode(value));
  return `${body}.${await hmac(`state:${body}`)}`;
}

export async function verifyValue(token: string | undefined): Promise<string | null> {
  if (!token || !secret()) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, await hmac(`state:${body}`))) return null;
  return new TextDecoder().decode(fromB64url(body));
}

export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

/** Only same-site relative paths are allowed as post-login destinations. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

/** Session token from the cookie (web) or an `Authorization: Bearer` header (iOS app). */
export function sessionToken(req: { headers: Headers; cookies: { get(name: string): { value: string } | undefined } }): string | undefined {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return req.cookies.get(SESSION_COOKIE)?.value;
}

/** Where the native app is sent back after Google sign-in. */
export const NATIVE_NEXT = "/api/auth/native";
export const NATIVE_SCHEME = "logdoctor";
