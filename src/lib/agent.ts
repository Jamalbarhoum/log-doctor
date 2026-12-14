import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlock, BetaMessageParam, BetaTool, BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

/**
 * A small tool-use loop: the model may call tools any number of times (bounded), each tool is plain async
 * code on the server, and everything a tool returns is handed back as data. Used by the Doctor's chat and by
 * the fixer that prepares a pull request.
 */
export interface AgentTool {
  def: BetaTool;
  /** Returns text for the model. Throwing is fine: the model is told the call failed and can try something else. */
  run: (input: Record<string, unknown>) => Promise<string>;
  /** Short Arabic label shown to the person while the tool runs. */
  label?: (input: Record<string, unknown>) => string;
}

export interface AgentEvents {
  onTool?: (name: string, input: Record<string, unknown>, label: string) => void;
  onToolDone?: (name: string, ok: boolean) => void;
}

export interface AgentOptions extends AgentEvents {
  apiKey: string;
  model: string;
  system: string;
  messages: BetaMessageParam[];
  tools: AgentTool[];
  maxTurns?: number;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** Stops the loop as soon as this returns true after a tool ran (e.g. a final `submit_*` tool was called). */
  stopWhen?: () => boolean;
  signal?: AbortSignal;
}

export interface AgentResult {
  text: string;
  turns: number;
  stopped: "end" | "tool" | "limit";
}

const MAX_TOOL_OUTPUT = 14_000;
const clip = (s: string) => (s.length > MAX_TOOL_OUTPUT ? `${s.slice(0, MAX_TOOL_OUTPUT)}\n…[truncated ${s.length - MAX_TOOL_OUTPUT} chars]` : s);

export async function runAgent(o: AgentOptions): Promise<AgentResult> {
  const client = new Anthropic({ apiKey: o.apiKey });
  const messages: BetaMessageParam[] = [...o.messages];
  const byName = new Map(o.tools.map((t) => [t.def.name, t]));
  const maxTurns = o.maxTurns ?? 8;
  let text = "";

  for (let turn = 1; turn <= maxTurns; turn++) {
    const res = await client.beta.messages.create(
      {
        model: o.model,
        max_tokens: o.maxTokens ?? 8000,
        system: o.system,
        thinking: { type: "adaptive" },
        output_config: { effort: o.effort ?? "medium" },
        tools: o.tools.map((t) => t.def),
        messages,
      },
      { signal: o.signal },
    );

    const blocks = res.content as BetaContentBlock[];
    text = blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim() || text;
    if (res.stop_reason === "refusal") throw new Error("Claude declined to continue with this request.");

    const calls = blocks.flatMap((b) => (b.type === "tool_use" ? [b] : []));
    if (res.stop_reason !== "tool_use" || calls.length === 0) return { text, turns: turn, stopped: "end" };

    // Thinking blocks must travel back unchanged together with the tool calls they belong to.
    messages.push({ role: "assistant", content: res.content as BetaContentBlock[] as never });

    const results: BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      const tool = byName.get(call.name);
      const input = (call.input ?? {}) as Record<string, unknown>;
      if (!tool) {
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: `Unknown tool ${call.name}` });
        continue;
      }
      o.onTool?.(call.name, input, tool.label?.(input) ?? call.name);
      try {
        results.push({ type: "tool_result", tool_use_id: call.id, content: clip(await tool.run(input)) });
        o.onToolDone?.(call.name, true);
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: clip(e instanceof Error ? e.message : String(e)) });
        o.onToolDone?.(call.name, false);
      }
    }
    messages.push({ role: "user", content: results });
    if (o.stopWhen?.()) return { text, turns: turn, stopped: "tool" };
  }
  return { text, turns: maxTurns, stopped: "limit" };
}

/** Arabic explanation for the Claude API failures people can actually fix; null for anything else. */
export function explainClaudeError(e: unknown): string | null {
  const msg = e instanceof Error ? e.message : String(e);
  if (/credit balance is too low/i.test(msg)) {
    return "رصيد حساب Anthropic المرتبط بهذا المفتاح انتهى. اشحن الرصيد من console.anthropic.com ← Plans & Billing، أو اربط مفتاحًا من حساب فيه رصيد.";
  }
  if (e instanceof Anthropic.AuthenticationError) return "مفتاح Claude مرفوض. حدّثه من صفحة الحالة.";
  if (e instanceof Anthropic.RateLimitError) return "Claude مشغول الآن (حد الاستخدام). جرّب بعد لحظات.";
  if (e instanceof Anthropic.PermissionDeniedError) return "مفتاح Claude لا يملك صلاحية استخدام هذا النموذج.";
  return null;
}
