/**
 * Deep links into the Grafana logs dashboard that land on one specific issue.
 *
 * The dashboard's `search` box is a LogQL regex, so a raw log fragment such as
 * "[DealChargeCapturedListener] Failed…" (an unescaped character class) matched nothing and the
 * panel opened empty. Here the term is built to match the raw log line: placeholders that only exist
 * in our normalised titles (:id, <n>) never reach it, and everything else is regex-escaped.
 */

export interface LinkTask {
  endpoint?: string;
  searchKey: string;
  title: string;
  containers: string[];
  firstSeen: number;
  lastSeen: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A LogQL-regex search term that finds this issue's raw lines. */
export function issueSearchTerm(t: Pick<LinkTask, "endpoint" | "searchKey" | "title">): string {
  if (t.endpoint) {
    const path = t.endpoint.split(/\s+/).slice(1).join(" ") || t.endpoint;
    // Normalised ids (:id) stand for "any one path segment" in the real URL.
    return path
      .split("/")
      .map((seg) => (seg === ":id" ? '[^/"?]+' : escapeRe(seg)))
      .join("/");
  }
  const clean = (t.searchKey || t.title)
    .replace(/<[a-z]+>/gi, " ")
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, " ");
  // Quotes and backslashes are escaped differently in the raw JSON line, so cut the text there and keep
  // the longest run. Brackets are literal in the log, so they stay (escaped) and keep the class name.
  const runs = clean.split(/["'`\\<>]+/).map((r) => r.trim()).filter(Boolean);
  let best = runs.sort((a, b) => b.length - a.length)[0] ?? clean.trim();
  if (best.length > 48) best = best.slice(0, 48).replace(/\s+\S*$/, "") || best.slice(0, 48);
  return escapeRe(best.trim());
}

/** Dashboard link focused on one issue: search term, its container, and the time it actually happened. */
export function grafanaIssueLink(base: string, t: LinkTask, now = Date.now()): string {
  try {
    const u = new URL(base);
    const live = now - t.lastSeen < 10 * 60_000;
    const from = Math.max(0, t.firstSeen - 2 * 60_000);
    const to = live ? now + 60_000 : t.lastSeen + 2 * 60_000;
    u.searchParams.set("from", String(from));
    u.searchParams.set("to", String(to));
    u.searchParams.set("var-search", issueSearchTerm(t));
    if (t.containers.length === 1) u.searchParams.set("var-container", t.containers[0]);
    return u.toString();
  } catch {
    return base;
  }
}
