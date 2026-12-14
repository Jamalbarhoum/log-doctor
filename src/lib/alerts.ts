import { SEVERITY_META } from "./categories";
import { authEnabled } from "./auth";
import { config } from "./config";
import { hostIsLogging } from "./grafana";
import { sendPush, type PushMessage } from "./push";
import { scan } from "./scan";
import { getStore, mutate } from "./store";
import type { AlertState, PushSub, Task } from "./types";

/** Failed health checks in a row before the "server down" alert goes out (~10 min at 5-min checks). */
const DOWN_AFTER = 2;

async function health(scanError?: string): Promise<{ ok: boolean; reason?: string }> {
  if (!config.grafanaToken) return { ok: true }; // demo mode: nothing real to watch
  if (scanError) return { ok: false, reason: `تعذّر قراءة Grafana: ${scanError.slice(0, 140)}` };
  if (config.healthUrl) {
    try {
      const res = await fetch(config.healthUrl, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (res.status >= 500) return { ok: false, reason: `فحص الصحة رجّع ${res.status}` };
    } catch (e) {
      return { ok: false, reason: `فحص الصحة ما ردّ: ${e instanceof Error ? e.message : e}` };
    }
  }
  try {
    if (!(await hostIsLogging(config.silenceMinutes))) {
      return { ok: false, reason: `${config.host} ما كتب أي لوج آخر ${config.silenceMinutes} دقائق` };
    }
  } catch (e) {
    return { ok: false, reason: `تعذّر قراءة Loki: ${e instanceof Error ? e.message : e}` };
  }
  return { ok: true };
}

const link = (id?: string) => (id ? `/?task=${encodeURIComponent(id)}` : "/");

function issueMessage(t: Task): PushMessage {
  if (t.id === "drill") {
    return { title: `مشكلة حرجة — ${config.host} (تجربة)`, body: t.title, url: "/", tag: "drill", urgent: true };
  }
  const sev = SEVERITY_META[t.severity].label;
  return {
    title: `${t.regressed ? "رجعت: " : ""}مشكلة ${sev} — ${config.host}`,
    body: `${t.title.slice(0, 160)}\n${t.count} مرة في آخر ${config.windowRaw}`,
    url: link(t.id),
    tag: `task-${t.id}`,
    urgent: t.severity === "critical",
  };
}

function summaryMessage(list: Task[]): PushMessage {
  const critical = list.filter((t) => t.severity === "critical").length;
  return {
    title: `${list.length} مشاكل جديدة — ${config.host}`,
    body: `${critical ? `${critical} حرجة · ` : ""}${list.slice(0, 3).map((t) => t.title.slice(0, 60)).join(" · ")}`,
    url: "/",
    tag: "summary",
    urgent: critical > 0,
  };
}

export interface CheckResult {
  issues: number;
  newAlerts: number;
  delivered: number;
  healthy: boolean;
  reason?: string;
  baseline?: boolean;
  subscribers: number;
}

/**
 * One scheduled check: scan Grafana, alert subscribers about new or returning problems that
 * match their severities, and alert when the server stops / comes back.
 */
export async function runCheck(opts: { simulate?: boolean } = {}): Promise<CheckResult> {
  // The scheduled check has no signed-in person, and there is no shared Grafana token any more: with sign-in on
  // there is nothing real it could read (and it must never write demo data into the shared store).
  if (authEnabled()) {
    const subs = Object.keys((await getStore()).push ?? {}).length;
    return { issues: 0, newAlerts: 0, delivered: 0, healthy: true, reason: "التنبيهات المجدولة متوقفة: لا يوجد مفتاح Grafana مشترك", subscribers: subs };
  }
  const store = await scan();
  const before = (await getStore()).alerts;
  const state: AlertState = before ? structuredClone(before) : { notified: {}, downCount: 0 };
  const firstRun = !before;
  const subs: PushSub[] = Object.values(store.push ?? {});

  // 1) Problems: new ones, and ones that came back after being resolved.
  const active = Object.values(store.tasks).filter((t) => (t.status === "open" || t.status === "in_progress") && t.count > 0);
  const fresh: Task[] = [];
  for (const t of active) {
    const seen = state.notified[t.id];
    if (!seen || (t.regressed && !seen.regressed)) fresh.push(t);
    state.notified[t.id] = { at: seen && !fresh.includes(t) ? seen.at : Date.now(), regressed: Boolean(t.regressed) };
  }
  // Forget tasks that are gone so the map doesn't grow forever.
  for (const id of Object.keys(state.notified)) if (!store.tasks[id]) delete state.notified[id];

  // Drill: one made-up critical problem goes through the exact same alert path, but is never stored.
  if (opts.simulate) {
    const drill = {
      id: "drill",
      severity: "critical",
      regressed: false,
      title: "تجربة تنبيه: 500 POST /v1/appointments — مشكلة حرجة وهمية للاختبار",
      count: 42,
    } as Task;
    fresh.push(drill);
  }

  let delivered = 0;
  // The very first check only records what already exists, so nobody gets a flood of old problems.
  if ((!firstRun || opts.simulate) && fresh.length) {
    for (const sub of subs) {
      const mine = fresh.filter((t) => sub.prefs.severities.includes(t.severity));
      if (!mine.length) continue;
      const msgs = mine.length > 3 ? [summaryMessage(mine)] : mine.map(issueMessage);
      for (const m of msgs) delivered += await sendPush([sub], m);
    }
  }

  // 2) Server down / back up.
  const h = await health(store.lastScan?.error);
  const watchers = subs.filter((s) => s.prefs.serverDown);
  if (!h.ok) {
    state.downCount += 1;
    state.downSince ??= Date.now();
    state.downReason = h.reason;
    if (state.downCount >= DOWN_AFTER && !state.downNotified) {
      delivered += await sendPush(watchers, {
        title: `السيرفر ${config.host} متوقف`,
        body: h.reason ?? "ما في استجابة",
        url: "/",
        tag: "server-down",
        urgent: true,
      });
      state.downNotified = true;
    }
  } else {
    if (state.downNotified) {
      const mins = state.downSince ? Math.round((Date.now() - state.downSince) / 60_000) : 0;
      delivered += await sendPush(watchers, {
        title: `السيرفر ${config.host} رجع يشتغل`,
        body: mins ? `كان متوقف حوالي ${mins} دقيقة` : "رجع يكتب لوجز طبيعي",
        url: "/",
        tag: "server-down",
      });
    }
    state.downCount = 0;
    state.downSince = undefined;
    state.downNotified = false;
    state.downReason = undefined;
  }

  state.lastCheck = Date.now();
  await mutate((s) => {
    s.alerts = state;
  });
  return { issues: active.length, newAlerts: firstRun ? 0 : fresh.length, delivered, healthy: h.ok, reason: h.reason, baseline: firstRun || undefined, subscribers: subs.length };
}
