import { NextResponse, type NextRequest } from "next/server";
import { sessionToken, verifySession } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const s = await verifySession(sessionToken(req));
  return NextResponse.json(s ? { via: s.via, email: s.email ?? null, name: s.name ?? null, picture: s.picture ?? null } : null);
}
