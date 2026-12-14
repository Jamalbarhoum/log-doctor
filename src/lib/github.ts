import { CATEGORY_META, SEVERITY_META } from "./categories";
import { config, grafanaDashboardLink } from "./config";
import { grafanaIssueLink } from "./grafana-link";
import type { Task } from "./types";

export class GithubError extends Error {}

export const githubEnabled = (token: string | null | undefined = config.githubToken) => Boolean(token && config.githubRepo);

const grafanaLink = (t: Task) => grafanaIssueLink(grafanaDashboardLink(), t);

const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Riyadh" });

function body(t: Task, appUrl: string): string {
  const cat = CATEGORY_META[t.category];
  const lines = [
    `**الخطورة:** ${SEVERITY_META[t.severity].label} · **التصنيف:** ${cat.label} · **المستوى:** ${t.level}${t.httpStatus ? ` · ${t.httpStatus}` : ""}`,
    "",
    `| | |`,
    `|---|---|`,
    `| مرات الظهور (آخر ${config.windowRaw}) | ${t.count} |`,
    `| إجمالي المتابع | ${t.totalSeen} |`,
    `| أول ظهور | ${when(t.firstSeen)} |`,
    `| آخر ظهور | ${when(t.lastSeen)} |`,
    `| الحاويات | ${t.containers.join(", ")} |`,
    ...(t.endpoint ? [`| Endpoint | \`${t.endpoint}\` |`] : []),
    "",
    `[افتح في Grafana](${grafanaLink(t)})${appUrl ? ` · [افتح في Log Doctor](${appUrl}/?task=${t.id})` : ""}`,
    "",
    `### طريقة الحل السريعة`,
    cat.hint,
  ];
  if (t.aiPlan) {
    lines.push("", "### خطة Claude", t.aiPlan.summary, "", `**السبب الجذري:** ${t.aiPlan.rootCause}`, "", "**الخطوات:**");
    t.aiPlan.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    if (t.aiPlan.codeChanges.length) {
      lines.push("", "**تعديلات الكود:**");
      for (const c of t.aiPlan.codeChanges) lines.push(`- \`${c.file}\`: ${c.change}`);
    }
  }
  lines.push("", `### نماذج من اللوج`);
  for (const s of t.samples.slice(0, 3)) lines.push("```", s.slice(0, 1500).replace(/```/g, "ˋˋˋ"), "```");
  lines.push("", `<sub>أنشأه Log Doctor · ${t.id}</sub>`);
  return lines.join("\n");
}

/** Opens a GitHub issue in the backend repo for this task. */
export async function createIssue(t: Task, appUrl: string, token: string | null = config.githubToken): Promise<{ number: number; url: string }> {
  if (!githubEnabled(token)) throw new GithubError("لا يوجد توكن GitHub. اربط حسابك من صفحة الحالة.");
  const res = await fetch(`https://api.github.com/repos/${config.githubRepo}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title: `[${SEVERITY_META[t.severity].label}] ${t.title}`.slice(0, 250),
      body: body(t, appUrl),
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const hint = res.status === 401 ? "التوكن غير صالح" : res.status === 403 || res.status === 404 ? `التوكن ما عنده صلاحية Issues على ${config.githubRepo}` : "";
    throw new GithubError(`GitHub ${res.status}${hint ? ` — ${hint}` : ""}. ${text.slice(0, 160)}`);
  }
  const data = (await res.json()) as { number: number; html_url: string };
  return { number: data.number, url: data.html_url };
}
