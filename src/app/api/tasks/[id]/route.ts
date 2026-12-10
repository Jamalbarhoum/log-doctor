import type { NextRequest } from "next/server";
import { updateTask } from "@/lib/store";
import type { TaskStatus } from "@/lib/types";

const STATUSES: TaskStatus[] = ["open", "in_progress", "resolved", "ignored"];

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/tasks/[id]">) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { status?: TaskStatus };
  if (!body.status || !STATUSES.includes(body.status)) {
    return Response.json({ error: "Invalid status" }, { status: 400 });
  }
  const task = await updateTask(id, { status: body.status });
  return task ? Response.json(task) : Response.json({ error: "Task not found" }, { status: 404 });
}
