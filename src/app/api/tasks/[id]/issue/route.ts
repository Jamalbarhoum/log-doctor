import type { NextRequest } from "next/server";
import { appOrigin } from "@/app/api/auth/origin";
import { createIssue, githubEnabled } from "@/lib/github";
import { getTask, updateTask } from "@/lib/store";

export const maxDuration = 30;

/** Opens a GitHub issue for this task in the backend repo (once; later calls return the same issue). */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/tasks/[id]/issue">) {
  const { id } = await ctx.params;
  if (!githubEnabled()) return Response.json({ error: "GITHUB_TOKEN غير مضاف على الخادم" }, { status: 503 });
  const task = await getTask(id);
  if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
  if (task.githubIssue) return Response.json(task);
  try {
    const issue = await createIssue(task, appOrigin(req));
    const updated = await updateTask(id, {
      githubIssue: { ...issue, createdAt: Date.now() },
      status: task.status === "open" ? "in_progress" : task.status,
    });
    return Response.json(updated);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
