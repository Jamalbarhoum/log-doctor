import type { NextRequest } from "next/server";
import { appOrigin } from "@/app/api/auth/origin";
import { createIssue, githubEnabled } from "@/lib/github";
import { getTask, updateTask } from "@/lib/store";
import { callerEmail, resolveCredential } from "@/lib/user-creds";

export const maxDuration = 30;

/** Opens a GitHub issue for this task in the backend repo (once; later calls return the same issue). */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/tasks/[id]/issue">) {
  const { id } = await ctx.params;
  // Issues are opened as the person who clicked when they connected GitHub, else as the team account.
  const { token } = await resolveCredential(await callerEmail(req), "github");
  if (!githubEnabled(token)) return Response.json({ error: "لا يوجد توكن GitHub. اربط حسابك من صفحة الحالة." }, { status: 503 });
  const task = await getTask(id);
  if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
  if (task.githubIssue) return Response.json(task);
  try {
    const issue = await createIssue(task, appOrigin(req), token);
    const updated = await updateTask(id, {
      githubIssue: { ...issue, createdAt: Date.now() },
      status: task.status === "open" ? "in_progress" : task.status,
    });
    return Response.json(updated);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
