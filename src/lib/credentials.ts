import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config";

/**
 * Each signed-in person can connect their own Claude, GitHub and Grafana credentials. They are encrypted with
 * AES-256-GCM before they touch storage, bound to the owner's email, and never sent back to the browser:
 * the UI only ever sees a short hint (last four characters) and what the provider said about the account.
 */
export type Service = "anthropic" | "github" | "grafana";
export const SERVICES: Service[] = ["anthropic", "github", "grafana"];

interface Stored {
  enc: string;
  hint: string;
  meta?: Record<string, string | boolean>;
  at: number;
}
type Record_ = Partial<Record<Service, Stored>>;

export interface PublicCredential {
  hint: string;
  meta: Record<string, string | boolean>;
  at: number;
}

function material(): string {
  const m = (process.env.CREDENTIALS_KEY || process.env.AUTH_SECRET || process.env.GOOGLE_CLIENT_SECRET || "").trim();
  if (m) return m;
  // Only a local demo run (no auth, no real secrets) may use a fixed key; production must have a secret.
  if (process.env.NODE_ENV !== "production") return "log-doctor-local-dev-key";
  throw new Error("لا يوجد سر للتشفير. اضبط AUTH_SECRET أو CREDENTIALS_KEY على الخادم.");
}

const key = () => crypto.createHash("sha256").update(`log-doctor:credentials:v1|${material()}`).digest();
const idOf = (email: string) => crypto.createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 40);

export function encrypt(plain: string, email: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(email.trim().toLowerCase()));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
}

export function decrypt(blob: string, email: string): string {
  const [v, iv, tag, ct] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("bad credential blob");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAAD(Buffer.from(email.trim().toLowerCase()));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

// ── storage: Upstash Redis when configured, otherwise a private file ─────────
const useRedis = () => Boolean(config.redisUrl && config.redisToken);
const redisKey = (email: string) => `log-doctor:cred:${idOf(email)}`;
const FILE = path.join(config.dataDir, "credentials.json");
let fileQueue: Promise<unknown> = Promise.resolve();

async function redis(cmd: string[]): Promise<unknown> {
  const res = await fetch(config.redisUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.redisToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Redis ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

async function readFile(): Promise<Record<string, Record_>> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as Record<string, Record_>;
  } catch {
    return {};
  }
}

async function load(email: string): Promise<Record_> {
  if (useRedis()) {
    const raw = (await redis(["GET", redisKey(email)])) as string | null;
    return raw ? (JSON.parse(raw) as Record_) : {};
  }
  return (await readFile())[idOf(email)] ?? {};
}

async function save(email: string, rec: Record_): Promise<void> {
  if (useRedis()) {
    if (Object.keys(rec).length === 0) await redis(["DEL", redisKey(email)]);
    else await redis(["SET", redisKey(email), JSON.stringify(rec)]);
    return;
  }
  const run = async () => {
    const all = await readFile();
    if (Object.keys(rec).length === 0) delete all[idOf(email)];
    else all[idOf(email)] = rec;
    await fs.mkdir(config.dataDir, { recursive: true });
    await fs.writeFile(FILE, JSON.stringify(all), { mode: 0o600 });
  };
  fileQueue = fileQueue.then(run, run);
  await fileQueue;
}

export const hintOf = (token: string) => token.slice(-4);

export async function saveCredential(email: string, service: Service, token: string, meta: Stored["meta"] = {}): Promise<void> {
  const rec = await load(email);
  rec[service] = { enc: encrypt(token, email), hint: hintOf(token), meta, at: Date.now() };
  await save(email, rec);
}

/** Records that the person's account was verified with the service, without storing any secret. */
export async function saveLink(email: string, service: Service, meta: Stored["meta"] = {}): Promise<void> {
  const rec = await load(email);
  rec[service] = { enc: "", hint: "", meta: { ...meta, via: "account" }, at: Date.now() };
  await save(email, rec);
}

export async function removeCredential(email: string, service: Service): Promise<void> {
  const rec = await load(email);
  delete rec[service];
  await save(email, rec);
}

/** The decrypted token, only ever used server-side for a call made on this person's behalf. */
export async function getCredential(email: string, service: Service): Promise<string | null> {
  const s = (await load(email))[service];
  if (!s || !s.enc) return null;
  try {
    return decrypt(s.enc, email);
  } catch {
    return null; // key rotated or record damaged: treated as not connected
  }
}

export async function publicCredentials(email: string): Promise<Partial<Record<Service, PublicCredential>>> {
  const rec = await load(email);
  const out: Partial<Record<Service, PublicCredential>> = {};
  for (const s of SERVICES) if (rec[s]) out[s] = { hint: rec[s]!.hint, meta: rec[s]!.meta ?? {}, at: rec[s]!.at };
  return out;
}
