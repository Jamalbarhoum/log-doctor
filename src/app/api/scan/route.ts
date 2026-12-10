import { scan } from "@/lib/scan";

export const dynamic = "force-dynamic";

export async function POST() {
  const store = await scan();
  return Response.json(store);
}
