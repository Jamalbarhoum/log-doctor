import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CATEGORY_META } from "./categories";
import { codeContext, formatContext, remoteCodeContext } from "./code-context";
import type { AiPlan, Task } from "./types";

const MODEL = "claude-opus-5-5";

const PlanSchema = z.object({
  summary: z.string().describe("One or two sentences in Arabic: what is happening."),
  rootCause: z.string().describe("The most likely root cause, in Arabic, citing the evidence from the logs or code."),
  impact: z.string().describe("Who or what is affected (customers, teams, payments, syncs), in Arabic."),
  steps: z.array(z.string()).describe("Ordered fix steps in Arabic; concrete, each one an action."),
  codeChanges: z
    .array(z.object({ file: z.string(), change: z.string() }))
    .describe("Specific code changes: repo-relative file path and what to change (may include a short code snippet)."),
  verification: z.array(z.string()).describe("How to confirm the fix worked, in Arabic (tests, Grafana query, endpoint check)."),
  confidence: z.enum(["high", "medium", "low"]),
});

const SYSTEM = `You are a senior backend engineer on call for CleanLife's booking platform (booking_api: NestJS + TypeORM + PostgreSQL, logs via winston to Loki/Grafana, host booking-prod).
You receive one grouped production issue: its classification, frequency, sample log lines, and the source code most likely involved.
Diagnose it and produce a fix plan an engineer can act on immediately. Write all prose in Arabic (Saudi-friendly, technical terms may stay in English).
Base the root cause on the evidence given. When the evidence is not enough to be sure, say what is missing and set confidence accordingly — do not invent files or functions that are not shown; when you must guess a location, say it is a guess.
If the log is expected behaviour (for example client validation errors logged at error level), say so and recommend lowering the log level or fixing the client instead of changing business logic.`;

export class AiUnavailableError extends Error {}

export async function generatePlan(task: Task, apiKey?: string, githubToken?: string | null): Promise<AiPlan> {
  const client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
  // A local checkout wins; otherwise read the repo through GitHub so the analysis sees real code even on Vercel.
  let snippets = await codeContext(task);
  if (!snippets.length && githubToken) snippets = await remoteCodeContext(task, githubToken);
  const cat = CATEGORY_META[task.category];

  const prompt = `## Issue
- Title: ${task.title}
- Category: ${task.category} (${cat.label})
- Severity (auto): ${task.severity}
- Level: ${task.level}${task.httpStatus ? `\n- HTTP status: ${task.httpStatus}` : ""}${task.endpoint ? `\n- Endpoint: ${task.endpoint}` : ""}
- Occurrences in the last scan window: ${task.count} (total tracked: ${task.totalSeen})
- First seen: ${new Date(task.firstSeen).toISOString()} — last seen: ${new Date(task.lastSeen).toISOString()}
- Containers: ${task.containers.join(", ")}
- Hourly-ish timeline (oldest→newest): ${task.timeline.join(", ")}

## Sample log lines
${task.samples.map((s, i) => `<log index="${i + 1}">\n${s}\n</log>`).join("\n")}

## Related source code
${snippets.length ? formatContext(snippets) : "(no source located — reason from the logs)"}`;

  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: betaZodOutputFormat(PlanSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content: prompt }],
  });

  if (response.stop_reason === "refusal") {
    throw new AiUnavailableError("Claude declined to analyse this issue.");
  }
  if (!response.parsed_output) {
    throw new AiUnavailableError(`Claude returned no plan (stop_reason: ${response.stop_reason}).`);
  }
  return { ...response.parsed_output, sources: snippets.map((s) => s.file), model: response.model, createdAt: Date.now() };
}
