import { scan } from "@/lib/scan";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    return Response.json(await scan());
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("scan failed:", error);
    return Response.json({ error }, { status: 503 });
  }
}
