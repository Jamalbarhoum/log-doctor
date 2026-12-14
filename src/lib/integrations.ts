import { config } from "./config";
import type { Service } from "./credentials";

export interface Validated {
  ok: boolean;
  error?: string;
  meta?: Record<string, string | boolean>;
}

const fail = (error: string): Validated => ({ ok: false, error });
const timeout = () => AbortSignal.timeout(15_000);

async function anthropic(token: string): Promise<Validated> {
  if (!/^sk-ant-[\w-]{20,}$/.test(token)) return fail("المفتاح يجب أن يبدأ بـ sk-ant- (من console.anthropic.com).");
  const res = await fetch("https://api.anthropic.com/v1/models?limit=1", {
    headers: { "x-api-key": token, "anthropic-version": "2023-06-01" },
    signal: timeout(),
    cache: "no-store",
  }).catch(() => null);
  if (!res) return fail("تعذّر الوصول إلى Anthropic. حاول مرة أخرى.");
  if (res.status === 401 || res.status === 403) return fail("Anthropic رفض المفتاح. تأكد أنه صحيح وغير ملغى.");
  if (!res.ok) return fail(`Anthropic أجاب بخطأ ${res.status}.`);
  return { ok: true, meta: { verified: true } };
}

async function github(token: string): Promise<Validated> {
  if (!/^(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})$/.test(token)) {
    return fail("صيغة التوكن غير معروفة. يبدأ عادة بـ github_pat_ أو ghp_.");
  }
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const me = await fetch("https://api.github.com/user", { headers, signal: timeout(), cache: "no-store" }).catch(() => null);
  if (!me) return fail("تعذّر الوصول إلى GitHub. حاول مرة أخرى.");
  if (me.status === 401) return fail("GitHub رفض التوكن. تأكد أنه صحيح ولم تنتهِ صلاحيته.");
  if (!me.ok) return fail(`GitHub أجاب بخطأ ${me.status}.`);
  const login = ((await me.json()) as { login?: string }).login ?? "";
  // The token must be able to open issues in the backend repo; say so now rather than at the first click.
  const repo = await fetch(`https://api.github.com/repos/${config.githubRepo}`, { headers, signal: timeout(), cache: "no-store" }).catch(() => null);
  const repoOk = Boolean(repo?.ok);
  // Opening a pull request needs write access; a read-only token can still open issues, so only report it.
  const canPush = repoOk && ((await repo!.json().catch(() => ({}))) as { permissions?: { push?: boolean } }).permissions?.push === true;
  return { ok: true, meta: { login, repo: config.githubRepo, repoOk, canPush } };
}

async function grafana(token: string): Promise<Validated> {
  if (/[^\x21-\x7e]/.test(token)) return fail("التوكن فيه حروف أو مسافات غير صحيحة. انسخه كما هو من Grafana.");
  const res = await fetch(`${config.grafanaUrl}/api/org`, {
    headers: { Authorization: `Bearer ${token}`, "X-Grafana-Org-Id": config.grafanaOrgId, Accept: "application/json" },
    signal: timeout(),
    cache: "no-store",
  }).catch(() => null);
  if (!res) return fail("تعذّر الوصول إلى Grafana. تأكد أنك على الشبكة المسموحة.");
  if (res.status === 401 || res.status === 403) return fail("Grafana رفض التوكن. استخدم Service Account token بصلاحية Viewer.");
  if (!res.ok) return fail(`Grafana أجاب بخطأ ${res.status}.`);
  const org = ((await res.json().catch(() => ({}))) as { name?: string }).name ?? "";
  return { ok: true, meta: { org, host: new URL(config.grafanaUrl).host } };
}

export const githubOAuthEnabled = () => Boolean(process.env.GITHUB_OAUTH_CLIENT_ID?.trim() && process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim());

export function validate(service: Service, token: string): Promise<Validated> {
  return service === "anthropic" ? anthropic(token) : service === "github" ? github(token) : grafana(token);
}
