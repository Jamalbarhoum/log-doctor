import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { AiUnavailableError, generatePlan } from "@/lib/ai";
import { config } from "@/lib/config";
import { getTask, updateTask } from "@/lib/store";

export const maxDuration = 300;

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/tasks/[id]/plan">) {
  const { id } = await ctx.params;
  const task = await getTask(id);
  if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
  if (!config.hasAnthropic) {
    return Response.json({ error: "ANTHROPIC_API_KEY is not set in .env.local" }, { status: 503 });
  }
  try {
    const aiPlan = await generatePlan(task);
    return Response.json(await updateTask(id, { aiPlan }));
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    let status = 502;
    if (e instanceof AiUnavailableError) status = 422;
    else if (e instanceof Anthropic.AuthenticationError) message = "Anthropic API key was rejected";
    else if (e instanceof Anthropic.RateLimitError) message = "Claude API rate limit — try again shortly";
    else if (e instanceof Anthropic.APIError) message = `Claude API error ${e.status}: ${e.message}`;
    return Response.json({ error: message }, { status });
  }
}
