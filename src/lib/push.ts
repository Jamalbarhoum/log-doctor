import { createHash } from "node:crypto";
import webpush from "web-push";
import { config } from "./config";
import { mutate } from "./store";
import type { PushPrefs, PushSub, Severity } from "./types";

export const DEFAULT_PREFS: PushPrefs = { severities: ["critical", "high"], serverDown: true };
const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

export function pushEnabled(): boolean {
  return Boolean(config.vapidPublic && config.vapidPrivate);
}

export const subId = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 24);

export function cleanPrefs(input: unknown): PushPrefs {
  const p = (input ?? {}) as Partial<PushPrefs>;
  const severities = Array.isArray(p.severities) ? SEVERITIES.filter((s) => p.severities!.includes(s)) : DEFAULT_PREFS.severities;
  return { severities, serverDown: p.serverDown !== false };
}

export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  /** Keeps the notification on screen until tapped (critical problems, server down). */
  urgent?: boolean;
}

let configured = false;
function setup() {
  if (configured) return;
  webpush.setVapidDetails(config.vapidSubject, config.vapidPublic, config.vapidPrivate);
  configured = true;
}

/**
 * Sends one message to each subscription. Subscriptions the push service reports as gone
 * (404/410) are removed. Returns how many were delivered.
 */
export async function sendPush(subs: PushSub[], msg: PushMessage): Promise<number> {
  if (!pushEnabled() || subs.length === 0) return 0;
  setup();
  const gone: string[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(msg), {
          TTL: msg.urgent ? 3600 : 6 * 3600,
          urgency: msg.urgent ? "high" : "normal",
          topic: msg.tag?.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
        });
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(subId(sub.endpoint));
        else console.warn(`[push] send failed (${status ?? "?"}): ${e instanceof Error ? e.message : e}`);
      }
    }),
  );
  if (gone.length) {
    await mutate((s) => {
      for (const id of gone) delete s.push?.[id];
    });
  }
  return sent;
}
