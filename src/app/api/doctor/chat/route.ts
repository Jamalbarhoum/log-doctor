import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { chat, type ChatTurn } from "@/lib/doctor-chat";
import { DOCTOR_WINDOWS } from "@/lib/doctor-search";
import { allow, badKey, callerEmail, resolveCredential, sameOrigin } from "@/lib/user-creds";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Talk to the Doctor. The reply is a stream of JSON lines: {t:"status"} while he works, {t:"report"} for each
 * Grafana search he runs, {t:"issue"} for issue buttons, then {t:"text"} with his answer.
 * Answers 503 when no Claude key is connected, so the client can fall back to a plain search.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { messages?: ChatTurn[]; window?: string } | null;
  const turns = (body?.messages ?? [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));
  if (!turns.length || turns[turns.length - 1].role !== "user") return Response.json({ error: "اكتب رسالة للدكتور أولاً." }, { status: 400 });
  const window = body?.window && DOCTOR_WINDOWS[body.window] ? body.window : "6h";

  const email = await callerEmail(req);
  const [ai, gf, gh] = await Promise.all([resolveCredential(email, "anthropic"), resolveCredential(email, "grafana"), resolveCredential(email, "github")]);
  const bad = badKey(ai, "anthropic");
  if (bad) return Response.json({ error: bad }, { status: 422 });
  if (!ai.token) return Response.json({ error: "لا يوجد مفتاح Claude مربوط." }, { status: 503 });
  if (!allow(`${email ?? "anon"}:chat`, 15)) return Response.json({ error: "رسائل كثيرة خلال دقيقة، انتظر قليلاً." }, { status: 429 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const emit = (e: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        await chat({ turns, window, anthropicKey: ai.token!, grafanaToken: gf.token ?? undefined, githubToken: gh.token, emit, signal: AbortSignal.timeout(110_000) });
      } catch (e) {
        let message = e instanceof Error ? e.message : String(e);
        if (e instanceof Anthropic.AuthenticationError) message = "مفتاح Claude مرفوض. حدّثه من صفحة الحالة.";
        else if (e instanceof Anthropic.RateLimitError) message = "Claude مشغول الآن، جرّب بعد لحظات.";
        else if (e instanceof Error && e.name === "TimeoutError") message = "استغرق الفحص وقتًا أطول من المسموح. جرّب سؤالًا أضيق أو مدة أقصر.";
        emit({ t: "error", message });
      } finally {
        if (open) controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
