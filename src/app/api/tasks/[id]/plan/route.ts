import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { AiUnavailableError, generatePlan } from "@/lib/ai";
import { badKey, callerEmail, resolveCredential } from "@/lib/user-creds";
import { getTask, updateTask } from "@/lib/store";

export const maxDuration = 300;

export async function POST(req: NextRequest, ctx: RouteContext<"/api/tasks/[id]/plan">) {
  const { id } = await ctx.params;
  const task = await getTask(id);
  if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
  // The caller's own Claude key is used first (so usage is billed to them); the team key is the fallback.
  const resolved = await resolveCredential(await callerEmail(req), "anthropic");
  const { token } = resolved;
  const bad = badKey(resolved, "anthropic");
  if (bad) return Response.json({ error: bad }, { status: 422 });
  if (!token) {
    return Response.json({ error: "لا يوجد مفتاح Claude. اربط مفتاحك من صفحة الحالة." }, { status: 503 });
  }
  // With GitHub connected the analysis also reads the real source; without it, it works from the logs alone.
  const gh = await resolveCredential(await callerEmail(req), "github");
  try {
    const aiPlan = await generatePlan(task, token, gh.token);
    return Response.json(await updateTask(id, { aiPlan }));
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    let status = 502;
    if (e instanceof AiUnavailableError) status = 422;
    else if (e instanceof Anthropic.AuthenticationError) message = "مفتاح Claude مرفوض. حدّثه من صفحة الحالة.";
    else if (e instanceof Anthropic.RateLimitError) message = "Claude API rate limit — try again shortly";
    else if (e instanceof Anthropic.APIError) message = `Claude API error ${e.status}: ${e.message}`;
    return Response.json({ error: message }, { status });
  }
}
