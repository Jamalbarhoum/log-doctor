export const SEV_COLOR = { critical: "#e0484d", high: "#ee7a2b", medium: "#d9a116", low: "#8d8378" } as const;

export function ago(ts?: number): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `قبل ${s} ث`;
  const m = Math.round(s / 60);
  if (m < 60) return `قبل ${m} د`;
  const h = Math.round(m / 60);
  if (h < 48) return `قبل ${h} س`;
  return `قبل ${Math.round(h / 24)} يوم`;
}

export function dateTime(ts?: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "medium" });
}

export { grafanaIssueLink, issueSearchTerm } from "@/lib/grafana-link";

export function grafanaLink(base: string, search: string): string {
  try {
    const u = new URL(base);
    u.searchParams.set("var-search", search);
    return u.toString();
  } catch {
    return base;
  }
}

export function prettySample(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
