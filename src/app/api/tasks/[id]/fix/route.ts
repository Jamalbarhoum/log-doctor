import type { NextRequest } from "next/server";
import { FixError, isLive, readFixLog, startFix } from "@/lib/fixer";
import { getTask, updateTask } from "@/lib/store";
import { CLOUD_FIX_STALE_MS } from "@/lib/cloud-fix";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/tasks/[id]/fix">) {
  const { id } = await ctx.params;
  try {
    const fix = await startFix(id);
    return Response.json({ fix });
  } catch (e) {
    const status = e instanceof FixError ? 400 : 500;
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status });
  }
}

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/tasks/[id]/fix">) {
  const { id } = await ctx.params;
  let task = await getTask(id);
  if (!task?.fix) return Response.json({ fix: null, log: [] });
  if (task.fix.mode === "cloud") {
    // A cloud run lives in a serverless function, not in this process: trust it for a few minutes, then call it dead.
    if (task.fix.state === "running" && Date.now() - task.fix.startedAt > CLOUD_FIX_STALE_MS) {
      task = await updateTask(id, { fix: { ...task.fix, state: "failed", finishedAt: Date.now(), error: "انقطعت الجلسة قبل أن تنتهي." } });
    }
    return Response.json({ fix: task!.fix, log: task!.fix!.log ?? [] });
  }
  if (task.fix.state === "running" && !isLive(id)) {
    // The server restarted while the session ran; the process is gone.
    task = await updateTask(id, {
      fix: { ...task.fix, state: "failed", finishedAt: Date.now(), error: "Session interrupted (server restarted)" },
    });
  }
  return Response.json({ fix: task!.fix, log: task!.fix!.logFile ? await readFixLog(task!.fix!.logFile) : [] });
}
