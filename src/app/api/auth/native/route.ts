import { NextResponse, type NextRequest } from "next/server";
import { NATIVE_SCHEME, SESSION_COOKIE, verifySession } from "@/lib/auth";

/**
 * Last hop of Google sign-in for the iOS app: the browser sheet lands here with the fresh
 * session cookie, and the token is handed to the app through its URL scheme.
 * ASWebAuthenticationSession delivers that URL only to the app that opened the sheet.
 */
export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const out = new URL(`${NATIVE_SCHEME}://auth`);
  if (token && (await verifySession(token))) out.searchParams.set("session", token);
  else out.searchParams.set("error", "state");
  const res = NextResponse.redirect(out);
  // The browser sheet doesn't need to stay signed in.
  res.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
