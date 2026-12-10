import type { NextRequest } from "next/server";

/** Public origin of the app; APP_URL wins so the Google redirect URI stays stable. */
export function appOrigin(req: NextRequest): string {
  const fixed = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  return fixed || req.nextUrl.origin;
}
