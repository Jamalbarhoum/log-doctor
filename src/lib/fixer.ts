import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./config";
import { getTask, updateTask } from "./store";
import type { FixSession, Task } from "./types";

const run = promisify(execFile);

/** Task ids with a live claude process in this server (survives Next dev module reloads). */
const live: Set<string> = ((globalThis as { __logDoctorLive?: Set<string> }).__logDoctorLive ??= new Set());

export function isLive(id: string): boolean {
  return live.has(id);
}

export class FixError extends Error {}

function allowedTools(branch: string): string[] {
  return [
    "Read",
    "Edit",
    "Write",
    "Grep",
    "Glob",
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(git add:*)",
    "Bash(git commit:*)",
    `Bash(git push -u origin ${branch}:*)`,
    "Bash(gh pr create:*)",
    "Bash(npm run lint:*)",
    "Bash(npm run build:*)",
    "Bash(npm test:*)",
    "Bash(npx jest:*)",
    "Bash(npx eslint:*)",
    "Bash(npx tsc:*)",
    "Bash(ls:*)",
  ];
}

function buildPrompt(task: Task, branch: string): string {
  const plan = task.aiPlan
    ? `\n## Fix plan already prepared (verify it against the code before following it)
Root cause: ${task.aiPlan.rootCause}
Steps:\n${task.aiPlan.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}
Code changes:\n${task.aiPlan.codeChanges.map((c) => `- ${c.file}: ${c.change}`).join("\n")}\n`
    : "";
  return `You are fixing a production issue detected in Grafana logs for host booking-prod.
You are inside a fresh git worktree of booking_api on branch \`${branch}\` (based on origin/${config.baseBranch}). Stay on this branch.

## Issue
- ${task.title}
- Category: ${task.category}, severity: ${task.severity}, level: ${task.level}${task.endpoint ? `, endpoint: ${task.endpoint}` : ""}${task.httpStatus ? `, HTTP ${task.httpStatus}` : ""}
- ${task.count} occurrences in the last scan window; last seen ${new Date(task.lastSeen).toISOString()}

## Sample log lines
${task.samples.slice(0, 3).map((s) => "```\n" + s.slice(0, 2500) + "\n```").join("\n")}
${plan}
## What to do
1. Read the repo's CLAUDE.md / AGENTS.md first and follow their rules (commit format, architecture).
2. Find the root cause in the code. Make the smallest correct fix. Do not refactor unrelated code.
3. Run the checks that cover what you touched (lint, type-check, the related tests).
4. Commit using the repo's commit convention.
5. Push: \`git push -u origin ${branch}\`
6. Open a DRAFT pull request: \`gh pr create --draft --base ${config.baseBranch}\` with a title in the repo's format and a body that starts with the repo's required category section, then explains the log evidence, root cause, the fix, and the checks you ran.
7. End your reply with the PR URL on its own line.

If you cannot find a safe fix, or the logs show expected behaviour, do not commit — explain what you found and what a human should decide.`;
}

/** Starts a headless Claude Code session in a new worktree of the backend repo. */
export async function startFix(id: string): Promise<FixSession> {
  const task = await getTask(id);
  if (!task) throw new FixError("Task not found");
  if (task.fix?.state === "running") throw new FixError("A fix session is already running for this task");
  if (!config.canFix) throw new FixError("Fix sessions run only on the local copy of Log Doctor (needs the booking_api repo and Claude Code)");
  if (!config.repoPath) throw new FixError("BACKEND_REPO_PATH is not set in .env.local");
  try {
    await fs.access(path.join(/*turbopackIgnore: true*/ config.repoPath, ".git"));
  } catch {
    throw new FixError(`BACKEND_REPO_PATH is not a git repository: ${config.repoPath}`);
  }

  const branch = `fix/logs-${task.id}-${Date.now().toString(36)}`;
  const worktree = path.join(/*turbopackIgnore: true*/ path.dirname(config.repoPath), ".log-doctor-worktrees", branch.replace(/\//g, "_"));
  const logDir = path.join(config.dataDir, "fix-logs");
  const logFile = path.join(logDir, `${branch.replace(/\//g, "_")}.jsonl`);
  await fs.mkdir(logDir, { recursive: true });
  await fs.mkdir(path.dirname(worktree), { recursive: true });

  try {
    await run("git", ["fetch", "origin", config.baseBranch], { cwd: config.repoPath });
    await run("git", ["worktree", "add", "-b", branch, worktree, `origin/${config.baseBranch}`], { cwd: config.repoPath });
  } catch (e) {
    throw new FixError(`Could not create the worktree: ${e instanceof Error ? e.message : e}`);
  }
  // Reuse the main checkout's dependencies so lint and tests run without a fresh install.
  await fs.symlink(path.join(/*turbopackIgnore: true*/ config.repoPath, "node_modules"), path.join(worktree, "node_modules")).catch(() => undefined);

  const session: FixSession = { state: "running", branch, worktree, logFile, startedAt: Date.now() };
  await updateTask(id, { fix: session, status: "in_progress" });

  live.add(id);
  const out = createWriteStream(logFile, { flags: "a" });
  const child = spawn(
    config.claudeBin,
    [
      "-p",
      buildPrompt(task, branch),
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      "--allowedTools",
      ...allowedTools(branch),
    ],
    { cwd: worktree, env: process.env, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.pipe(out, { end: false });
  child.stderr.on("data", (d: Buffer) => out.write(JSON.stringify({ type: "stderr", text: d.toString() }) + "\n"));

  const finish = async (code: number | null, error?: string) => {
    if (!live.delete(id)) return;
    out.end();
    const log = await fs.readFile(logFile, "utf8").catch(() => "");
    const prUrl = [...log.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)].pop()?.[0];
    await updateTask(id, {
      fix: {
        ...session,
        state: code === 0 ? "succeeded" : "failed",
        finishedAt: Date.now(),
        prUrl,
        error: error ?? (code === 0 ? undefined : `claude exited with code ${code}`),
      },
    });
  };
  child.on("error", (e) => void finish(null, `Could not start claude: ${e.message}`));
  child.on("close", (code) => void finish(code));

  return session;
}

/** Turns the stream-json log into short readable lines for the UI. */
export async function readFixLog(logFile: string, max = 200): Promise<string[]> {
  const raw = await fs.readFile(logFile, "utf8").catch(() => "");
  const lines: string[] = [];
  for (const row of raw.split("\n")) {
    if (!row.trim()) continue;
    try {
      const ev = JSON.parse(row) as {
        type: string;
        text?: string;
        result?: string;
        message?: { content?: { type: string; text?: string; name?: string; input?: Record<string, unknown> }[] };
      };
      if (ev.type === "assistant") {
        for (const c of ev.message?.content ?? []) {
          if (c.type === "text" && c.text?.trim()) lines.push(`${c.text.trim()}`);
          if (c.type === "tool_use") {
            const i = c.input ?? {};
            const arg = (i.command ?? i.file_path ?? i.pattern ?? "") as string;
            lines.push(`> ${c.name}${arg ? `: ${String(arg).slice(0, 160)}` : ""}`);
          }
        }
      } else if (ev.type === "result" && ev.result) {
        lines.push(`Done: ${ev.result.trim()}`);
      } else if (ev.type === "stderr" && ev.text?.trim()) {
        lines.push(`Warning: ${ev.text.trim()}`);
      }
    } catch {
      /* partial line */
    }
  }
  return lines.slice(-max);
}
