import { analyze } from "./analyzer";
import { config } from "./config";
import { demoLogs } from "./demo";
import { fetchLogs } from "./grafana";
import { applyScan, getStore, mutate } from "./store";
import type { ScanInfo, Store } from "./types";

let running: Promise<Store> | null = null;

async function doScan(): Promise<Store> {
  const demo = !config.grafanaToken;
  try {
    const { lines, query } = demo
      ? { lines: demoLogs(config.windowMs), query: "(demo data — set GRAFANA_TOKEN to read real logs)" }
      : await fetchLogs();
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
    return await applyScan(issues, info);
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
    return getStore();
  }
}

/** Runs one scan; concurrent callers share the scan already in flight. */
export function scan(): Promise<Store> {
  running ??= doScan().finally(() => {
    running = null;
  });
  return running;
}
