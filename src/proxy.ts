import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, hasSecrets, sessionToken, verifySession } from "@/lib/auth";

/**
 * Every page and API route needs a Google session from an allow-listed email. Demo mode with no secrets
 * and no sign-in method stays open; once real keys exist the app refuses to run unprotected.
 */
export async function proxy(req: NextRequest) {
  const isApi = req.nextUrl.pathname.startsWith("/api/");

  if (!authEnabled()) {
    if (!hasSecrets()) return NextResponse.next();
    if (isApi) return NextResponse.json({ error: "No sign-in method configured" }, { status: 503 });
    return NextResponse.redirect(new URL("/login", req.url));
  }

  if (await verifySession(sessionToken(req))) return NextResponse.next();

  if (isApi) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const login = new URL("/login", req.url);
  const path = req.nextUrl.pathname + req.nextUrl.search;
  if (path !== "/") login.searchParams.set("next", path);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: [
    "/((?!login|api/auth/|api/cron/|_next/static|_next/image|icons/|icon|apple-icon|manifest.webmanifest|sw.js|offline.html|favicon.ico).*)",
  ],
};
