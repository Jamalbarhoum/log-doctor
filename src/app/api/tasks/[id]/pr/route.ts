import type { NextRequest } from "next/server";
import { appOrigin } from "@/app/api/auth/origin";
import { explainClaudeError } from "@/lib/agent";
import { CLOUD_FIX_STALE_MS, cloudFix } from "@/lib/cloud-fix";
import { githubEnabled } from "@/lib/github";
import { getTask, updateTask } from "@/lib/store";
import { allow, badKey, callerEmail, resolveCredential, sameOrigin } from "@/lib/user-creds";
import type { FixSession, Task } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Fix it and open a draft PR through the GitHub API (works on Vercel). The response is a stream of JSON lines:
 * {t:"log"} progress, then {t:"done", task} or {t:"error", message}.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const email = await callerEmail(req);
  const [ai, gh] = await Promise.all([resolveCredential(email, "anthropic"), resolveCredential(email, "github")]);
  const bad = badKey(ai, "anthropic") ?? badKey(gh, "github");
  if (bad) return Response.json({ error: bad }, { status: 422 });
  if (!ai.token) return Response.json({ error: "لا يوجد مفتاح Claude. اربط مفتاحك من صفحة الحالة." }, { status: 503 });
  if (!githubEnabled(gh.token) || !gh.token) return Response.json({ error: "اربط حسابك على GitHub من صفحة الحالة ليتمكّن الدكتور من فتح PR." }, { status: 503 });
  if (!allow(`${email ?? "anon"}:pr`, 3)) return Response.json({ error: "محاولات كثيرة، انتظر دقيقة." }, { status: 429 });

  const task = await getTask(id);
  if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
  if (task.fix?.state === "running" && task.fix.mode === "cloud" && Date.now() - task.fix.startedAt < CLOUD_FIX_STALE_MS) {
    return Response.json({ error: "هناك جلسة إصلاح تعمل الآن على هذه المشكلة." }, { status: 409 });
  }

  const startedAt = Date.now();
  const lines: string[] = [];
  let session: FixSession = { state: "running", mode: "cloud", branch: "", log: lines, startedAt };
  await updateTask(id, { fix: session, status: "in_progress" });

  const enc = new TextEncoder();
  const appUrl = appOrigin(req);
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (o: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
        } catch {
          open = false; // the browser went away; the work still finishes and is saved
        }
      };
      let persist: Promise<unknown> = Promise.resolve();
      const log = (text: string) => {
        lines.push(text);
        send({ t: "log", text });
        persist = persist.then(() => updateTask(id, { fix: { ...session, log: [...lines] } })).catch(() => undefined);
      };

      try {
        const r = await cloudFix(task, { anthropicKey: ai.token!, githubToken: gh.token!, appUrl, log, signal: AbortSignal.timeout(270_000) });
        await persist;
        let done: Task | undefined;
        if (r.kind === "pr") {
          session = { state: "succeeded", mode: "cloud", branch: r.branch, log: lines, startedAt, finishedAt: Date.now(), prUrl: r.url, prNumber: r.number };
          done = await updateTask(id, { fix: session, status: "in_progress" });
        } else {
          session = { state: "succeeded", mode: "cloud", branch: "", log: lines, startedAt, finishedAt: Date.now(), outcome: r.explanation };
          done = await updateTask(id, { fix: session, status: task.status });
        }
        send({ t: "done", task: done });
      } catch (e) {
        await persist;
        const message = explainClaudeError(e) ?? (e instanceof Error ? (e.name === "TimeoutError" ? "انتهى الوقت المسموح قبل اكتمال الإصلاح. جرّب مرة أخرى." : e.message) : String(e));
        session = { state: "failed", mode: "cloud", branch: "", log: lines, startedAt, finishedAt: Date.now(), error: message };
        const failed = await updateTask(id, { fix: session }).catch(() => undefined);
        send({ t: "error", message, task: failed });
      } finally {
        if (open) controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
