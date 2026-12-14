import { analyze } from "./analyzer";
import { config } from "./config";
import { demoLogs } from "./demo";
import { fetchLogs } from "./grafana";
import { applyScan, BANDWIDTH_LIMIT, getStore, markScanned, mutate, scanGate } from "./store";
import type { ScanInfo, Store } from "./types";

let running: Promise<Store> | null = null;

/**
 * Every open screen asks for a scan; within this gap they all get the stored result instead of a new scan
 * and write. The gap widens as the month's Redis traffic nears the plan limit, so the database is never
 * suspended again: past 60% scans run every 5 minutes (the scheduled check's pace), past 85% every 15.
 */
export function scanGap(used: number): number {
  const share = used / BANDWIDTH_LIMIT;
  if (share >= 0.85) return 15 * 60_000;
  if (share >= 0.6) return 5 * 60_000 - 5_000;
  return 55_000;
}

async function doScan(token?: string): Promise<Store> {
  const demo = !(config.grafanaToken || token);
  try {
    const { lines, query } = demo
      ? { lines: demoLogs(config.windowMs), query: "(demo data — set GRAFANA_TOKEN to read real logs)" }
      : await fetchLogs(config.grafanaToken ? undefined : token);
    const { issues, problemLines } = analyze(lines, config.windowMs);
    const info: ScanInfo = {
      at: Date.now(),
      source: demo ? "demo" : "grafana",
      query,
      linesRead: lines.length,
      problemLines,
      issues: issues.length,
      windowMs: config.windowMs,
    };
    const store = await applyScan(issues, info);
    await markScanned(info.at);
    return store;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await mutate((s) => {
      s.lastScan = {
        at: Date.now(),
        source: demo ? "demo" : "grafana",
        query: "",
        linesRead: 0,
        problemLines: 0,
        issues: 0,
        windowMs: config.windowMs,
        error,
      };
    });
    await markScanned(Date.now()).catch(() => undefined);
    return getStore();
  }
}

/** Runs one scan; concurrent callers share the scan already in flight. */
/** `token` is a signed-in person's own Grafana token; it is used only when the server has no team token. */
export function scan(token?: string): Promise<Store> {
  running ??= (async () => {
    const { last, used } = await scanGate();
    return Date.now() - last < scanGap(used) ? getStore() : doScan(token);
  })().finally(() => {
    running = null;
  });
  return running;
}
