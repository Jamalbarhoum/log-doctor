import { config } from "./config";

/**
 * GitHub REST helpers that work on any host (no local checkout, no git binary): read the code, and publish a
 * fix as one commit on a new branch plus a pull request. They run with the token of the person who clicked.
 */
export class RepoError extends Error {}

/** GITHUB_API_URL lets a GitHub Enterprise host (or a test double) stand in for api.github.com. */
const API = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");

async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const msg = (() => {
      try {
        return (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {
        return text;
      }
    })();
    if (res.status === 401) throw new RepoError("توكن GitHub مرفوض أو منتهي. أعد ربطه من صفحة الحالة.");
    if (res.status === 403 || res.status === 404) {
      throw new RepoError(`GitHub ${res.status}: ${msg.slice(0, 140)} — تأكد أن التوكن عنده صلاحية Contents وPull requests (Read and write) على ${config.githubRepo}.`);
    }
    throw new RepoError(`GitHub ${res.status}: ${msg.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

const repo = () => config.githubRepo;
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

// The tree of a branch changes rarely; keep it for a few minutes so a chat does not re-download it each question.
const treeCache = new Map<string, { at: number; paths: string[] }>();

export async function listPaths(token: string, ref: string): Promise<string[]> {
  const hit = treeCache.get(`${repo()}@${ref}`);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.paths;
  const data = await gh<{ tree: { path: string; type: string; size?: number }[]; truncated?: boolean }>(
    token,
    `/repos/${repo()}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
  );
  const paths = data.tree.filter((n) => n.type === "blob" && !/(^|\/)(node_modules|dist|\.git)\//.test(n.path)).map((n) => n.path);
  treeCache.set(`${repo()}@${ref}`, { at: Date.now(), paths });
  if (treeCache.size > 6) treeCache.delete(treeCache.keys().next().value as string);
  return paths;
}

export async function readFile(token: string, ref: string, path: string): Promise<string> {
  const data = await gh<{ content?: string; encoding?: string; size: number; type?: string }>(token, `/repos/${repo()}/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`);
  if (data.type && data.type !== "file") throw new RepoError(`${path} ليس ملفًا`);
  if (data.size > 400_000) throw new RepoError(`${path} كبير جدًا (${Math.round(data.size / 1024)} KB)`);
  if (data.encoding !== "base64" || data.content === undefined) throw new RepoError(`تعذّرت قراءة ${path}`);
  return Buffer.from(data.content, "base64").toString("utf8");
}

export interface CodeHit {
  path: string;
  fragments: string[];
}

/** GitHub code search inside the backend repo (the default branch only). Falls back to path matching. */
export async function searchCode(token: string, ref: string, query: string): Promise<CodeHit[]> {
  const q = query.trim().slice(0, 100);
  if (!q) return [];
  try {
    const data = await gh<{ items: { path: string; text_matches?: { fragment: string }[] }[] }>(
      token,
      `/search/code?q=${encodeURIComponent(`${q} repo:${repo()}`)}&per_page=8`,
      { headers: { Accept: "application/vnd.github.text-match+json" } },
    );
    if (data.items.length) return data.items.map((i) => ({ path: i.path, fragments: (i.text_matches ?? []).map((m) => m.fragment.slice(0, 400)).slice(0, 2) }));
  } catch {
    /* search is rate limited (10/min) and indexes only the default branch: fall through to paths */
  }
  const needle = q.toLowerCase().replace(/\s+/g, "");
  return (await listPaths(token, ref))
    .filter((p) => p.toLowerCase().includes(needle))
    .slice(0, 8)
    .map((path) => ({ path, fragments: [] }));
}

export interface RepoInfo {
  defaultBranch: string;
  canPush: boolean;
}

export async function repoInfo(token: string): Promise<RepoInfo> {
  const r = await gh<{ default_branch: string; permissions?: { push?: boolean } }>(token, `/repos/${repo()}`);
  return { defaultBranch: r.default_branch, canPush: r.permissions?.push !== false };
}

/** The configured base branch if it exists in the repo, else the repo's default branch. */
export async function resolveBase(token: string): Promise<string> {
  try {
    await gh(token, `/repos/${repo()}/git/ref/heads/${enc(config.baseBranch)}`);
    return config.baseBranch;
  } catch {
    return (await repoInfo(token)).defaultBranch;
  }
}

export interface FileEdit {
  path: string;
  content: string;
}

/** One commit with all the edited files on a fresh branch cut from `base`. */
export async function commitOnNewBranch(token: string, base: string, branch: string, edits: FileEdit[], message: string): Promise<{ sha: string }> {
  const baseRef = await gh<{ object: { sha: string } }>(token, `/repos/${repo()}/git/ref/heads/${enc(base)}`);
  const baseCommit = await gh<{ tree: { sha: string } }>(token, `/repos/${repo()}/git/commits/${baseRef.object.sha}`);
  const tree = await gh<{ sha: string }>(token, `/repos/${repo()}/git/trees`, {
    method: "POST",
    body: JSON.stringify({
      base_tree: baseCommit.tree.sha,
      tree: edits.map((e) => ({ path: e.path, mode: "100644", type: "blob", content: e.content })),
    }),
  });
  const commit = await gh<{ sha: string }>(token, `/repos/${repo()}/git/commits`, {
    method: "POST",
    body: JSON.stringify({ message, tree: tree.sha, parents: [baseRef.object.sha] }),
  });
  await gh(token, `/repos/${repo()}/git/refs`, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  return { sha: commit.sha };
}

export async function openPullRequest(token: string, o: { title: string; body: string; head: string; base: string; draft?: boolean }): Promise<{ number: number; url: string }> {
  const pr = await gh<{ number: number; html_url: string }>(token, `/repos/${repo()}/pulls`, {
    method: "POST",
    body: JSON.stringify({ title: o.title, body: o.body, head: o.head, base: o.base, draft: o.draft ?? true, maintainer_can_modify: true }),
  });
  return { number: pr.number, url: pr.html_url };
}

/** Maps a path from a compiled stack frame (/app/dist/src/x.js) to a source path that exists in the repo. */
export function frameToSource(frame: string, paths: Set<string>): string | undefined {
  const m = /(?:\/app\/)?(?:dist\/)?(src\/[\w./-]+?)\.(?:js|ts)$/.exec(frame);
  if (!m) return undefined;
  const rel = `${m[1]}.ts`;
  return paths.has(rel) ? rel : undefined;
}
