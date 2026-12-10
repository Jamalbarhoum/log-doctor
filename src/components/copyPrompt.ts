import { CATEGORY_META, SEVERITY_META } from "@/lib/categories";
import type { Task } from "@/lib/types";
import { grafanaLink, prettySample } from "./format";

const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Riyadh" }) + " (Riyadh)";

/**
 * A self-contained bug report to paste into Claude (claude.ai or Claude Code):
 * repo, endpoint, error, frequency and real log samples, plus what a good fix looks like.
 */
export function buildFixPrompt(t: Task, opts: { repo: string; branch: string; host: string; grafanaUrl: string; window: string }): string {
  const cat = CATEGORY_META[t.category];
  const lines: string[] = [
    `Fix this production error in the backend repository \`${opts.repo}\` (base branch \`${opts.branch}\`).`,
    "",
    "## Error",
    t.title,
    "",
    "## Where",
    `- Repository: ${opts.repo}`,
    `- Environment: ${opts.host}`,
    ...(t.endpoint ? [`- Endpoint: \`${t.endpoint}\``] : []),
    ...(t.httpStatus ? [`- HTTP status: ${t.httpStatus}`] : []),
    `- Container(s): ${t.containers.join(", ")}`,
    `- Log level: ${t.level}`,
    `- Category: ${cat.label} · Severity: ${SEVERITY_META[t.severity].label}`,
    "",
    "## How often",
    `- ${t.count} times in the last ${opts.window} (${t.totalSeen} tracked in total)`,
    `- First seen: ${when(t.firstSeen)}`,
    `- Last seen: ${when(t.lastSeen)}`,
    ...(t.regressed ? ["- It came back after being marked as resolved."] : []),
    "",
    "## Log samples",
  ];
  for (const s of t.samples.slice(0, 3)) {
    lines.push("```", prettySample(s).slice(0, 2500), "```");
  }
  if (t.aiPlan) {
    lines.push("", "## Earlier analysis (may help)", t.aiPlan.summary, `Root cause guess: ${t.aiPlan.rootCause}`);
  }
  lines.push(
    "",
    "## What I need",
    "1. Find the code path that produces this error and explain the root cause.",
    "2. Make the smallest safe fix. Handle the bad input or state instead of hiding the error.",
    "3. Add or update a test that reproduces it.",
    "4. Tell me how to confirm in the logs that it stopped.",
    "",
    `Grafana: ${grafanaLink(opts.grafanaUrl, t.searchKey)}`,
  );
  return lines.join("\n");
}
