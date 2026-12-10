import type { NextRequest } from "next/server";
import { FixError, isLive, readFixLog, startFix } from "@/lib/fixer";
import { getTask, updateTask } from "@/lib/store";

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
  if (task.fix.state === "running" && !isLive(id)) {
    // The server restarted while the session ran; the process is gone.
    task = await updateTask(id, {
      fix: { ...task.fix, state: "failed", finishedAt: Date.now(), error: "Session interrupted (server restarted)" },
    });
  }
  return Response.json({ fix: task!.fix, log: await readFixLog(task!.fix!.logFile) });
}
