import { config } from "@/lib/config";
import { pushEnabled } from "@/lib/push";

export function GET() {
  return Response.json({ enabled: pushEnabled(), key: pushEnabled() ? config.vapidPublic : null });
}
