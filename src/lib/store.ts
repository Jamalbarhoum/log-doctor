import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { config } from "./config";
import type { Issue, ScanInfo, Store, Task } from "./types";

const FILE = path.join(config.dataDir, "store.json");
let queue: Promise<unknown> = Promise.resolve();

const REDIS_KEY = "log-doctor:store";
/** Tiny key holding the last scan time, so a throttled scan costs one small read instead of the whole store. */
const LAST_SCAN_KEY = "log-doctor:last-scan";
/** Changes on every write; lets each server instance reuse its in-memory copy until someone else writes. */
const REV_KEY = "log-doctor:rev";
/** Tasks not seen for this long are dropped, unless someone is working on them or chose to ignore them. */
const PRUNE_AFTER_MS = 7 * 24 * 60 * 60_000;

/**
 * Upstash's free plan suspends the database once a month's traffic passes 10 GB. Every request's
 * bytes are tallied here and flushed into a per-month counter, so scans can slow down well before that.
 */
const GB = 1024 ** 3;
export const BANDWIDTH_LIMIT = (Number(process.env.REDIS_BANDWIDTH_GB) || 10) * GB;
/** Rough per-request HTTP overhead that Upstash also counts. */
const REQUEST_OVERHEAD = 400;
let pendingBytes = 0;
const bandwidthKey = () => `log-doctor:bw:${new Date().toISOString().slice(0, 7)}`;

async function redis(cmd: string[]): Promise<unknown> {
  const body = JSON.stringify(cmd);
  const res = await fetch(config.redisUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.redisToken}`, "Content-Type": "application/json" },
    body,
    cache: "no-store",
  });
  if (!res.ok) {
    // Upstash puts the reason (quota, size limit, permissions) in the body; it never echoes the token.
    const reason = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Redis ${res.status}${reason ? `: ${reason}` : ""}`);
  }
  const text = await res.text();
  pendingBytes += body.length + text.length + REQUEST_OVERHEAD;
  return (JSON.parse(text) as { result: unknown }).result;
}

const useRedis = () => Boolean(config.redisUrl && config.redisToken);

/** Gzipped + base64 store: log samples compress ~10×, and every byte counts against Upstash bandwidth. */
const pack = (store: Store) => "gz:" + gzipSync(JSON.stringify(store)).toString("base64");
const unpack = (raw: string): Store =>
  JSON.parse(raw.startsWith("gz:") ? gunzipSync(Buffer.from(raw.slice(3), "base64")).toString("utf8") : raw) as Store;

/**
 * Last store this instance read or wrote, tagged with its revision. A read first asks Redis for the tiny
 * revision key and only downloads the whole store when another instance has written since.
 */
let cache: { rev: string; json: string } | null = null;

async function read(): Promise<Store> {
  if (useRedis()) {
    // Let Redis errors surface: treating them as "empty" would overwrite every task on the next write.
    const rev = (await redis(["GET", REV_KEY])) as string | null;
    if (cache && rev && cache.rev === rev) return JSON.parse(cache.json) as Store;
    const [raw, freshRev] = (await redis(["MGET", REDIS_KEY, REV_KEY])) as [string | null, string | null];
    const store = raw ? unpack(raw) : { tasks: {} };
    cache = freshRev ? { rev: freshRev, json: JSON.stringify(store) } : null;
    return store;
  }
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as Store;
  } catch {
    return { tasks: {} };
  }
}

async function write(store: Store): Promise<void> {
  if (useRedis()) {
    const rev = randomUUID();
    await redis(["MSET", REDIS_KEY, pack(store), REV_KEY, rev]);
    cache = { rev, json: JSON.stringify(store) };
    return;
  }
  await fs.mkdir(config.dataDir, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(store, null, 2));
  await fs.rename(tmp, FILE);
}

/** Serialises every read-modify-write so concurrent requests never clobber each other. */
export function mutate<T>(fn: (store: Store) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const store = await read();
    const result = await fn(store);
    await write(store);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

export async function getStore(): Promise<Store> {
  await queue.catch(() => undefined);
  return read();
}

/** Last scan time and this month's Redis traffic, in one tiny read. */
export async function scanGate(): Promise<{ last: number; used: number }> {
  if (!useRedis()) return { last: (await getStore()).lastScan?.at ?? 0, used: 0 };
  const [last, used] = (await redis(["MGET", LAST_SCAN_KEY, bandwidthKey()])) as [string | null, string | null];
  return { last: Number(last) || 0, used: Number(used) || 0 };
}

export async function markScanned(at: number): Promise<void> {
  if (!useRedis()) return;
  await redis(["SET", LAST_SCAN_KEY, String(at)]);
  await flushBandwidth();
}

/** Adds this instance's unreported traffic to the month's counter (kept 40 days, then it expires). */
export async function flushBandwidth(): Promise<void> {
  if (!useRedis() || pendingBytes <= 0) return;
  const bytes = pendingBytes + 2 * REQUEST_OVERHEAD;
  pendingBytes = 0;
  const key = bandwidthKey();
  const total = Number(await redis(["INCRBY", key, String(bytes)]));
  if (total === bytes) await redis(["EXPIRE", key, String(40 * 24 * 3600)]);
}

export async function bandwidthUsed(): Promise<number | null> {
  if (!useRedis()) return null;
  return Number(await redis(["GET", bandwidthKey()])) || 0;
}

export async function getTask(id: string): Promise<Task | undefined> {
  return (await getStore()).tasks[id];
}

/** Merges a scan's issues into the task list: new issues become tasks, resolved ones that come back reopen. */
export function applyScan(issues: Issue[], info: ScanInfo): Promise<Store> {
  return mutate((store) => {
    const now = Date.now();
    for (const issue of issues) {
      const existing = store.tasks[issue.fingerprint];
      if (!existing) {
        store.tasks[issue.fingerprint] = {
          ...issue,
          id: issue.fingerprint,
          status: "open",
          createdAt: now,
          updatedAt: now,
          totalSeen: issue.count,
        };
        continue;
      }
      const newSince = existing.resolvedAt && issue.lastSeen > existing.resolvedAt;
      const grew = issue.lastSeen > existing.lastSeen;
      Object.assign(existing, {
        ...issue,
        firstSeen: Math.min(existing.firstSeen, issue.firstSeen),
        totalSeen: existing.totalSeen + (grew ? Math.max(0, issue.count - existing.count) : 0),
        updatedAt: now,
      });
      if (existing.status === "resolved" && newSince) {
        existing.status = "open";
        existing.regressed = true;
        existing.resolvedAt = undefined;
      }
    }
    // Issues that no longer appear in the window keep their task, with a zero live count.
    const seen = new Set(issues.map((i) => i.fingerprint));
    for (const t of Object.values(store.tasks)) {
      if (!seen.has(t.id)) {
        t.count = 0;
        t.timeline = t.timeline.map(() => 0);
      }
    }
    for (const t of Object.values(store.tasks)) {
      const kept = t.status === "in_progress" || t.status === "ignored" || t.githubIssue;
      if (!kept && !seen.has(t.id) && now - t.lastSeen > PRUNE_AFTER_MS) delete store.tasks[t.id];
      // Tasks stored before samples were capped still carry 5 × 4000 characters.
      else if (t.samples.length > 3 || t.samples.some((s) => s.length > 2000)) {
        t.samples = t.samples.slice(0, 3).map((s) => s.slice(0, 2000));
      }
    }
    store.lastScan = info;
    return store;
  });
}

export function updateTask(id: string, patch: Partial<Task>): Promise<Task | undefined> {
  return mutate((store) => {
    const t = store.tasks[id];
    if (!t) return undefined;
    Object.assign(t, patch, { updatedAt: Date.now() });
    if (patch.status === "resolved") {
      t.resolvedAt = Date.now();
      t.regressed = false;
    }
    return t;
  });
}
