import { analyze } from "./analyzer";
import { config } from "./config";
import { demoLogs } from "./demo";
import { fetchLogs } from "./grafana";
import { applyScan, getStore, lastScanAt, markScanned, mutate } from "./store";
import type { ScanInfo, Store } from "./types";

let running: Promise<Store> | null = null;

/** Every open screen asks for a scan; within this gap they all get the stored result instead of a new scan and write. */
const MIN_GAP_MS = 55_000;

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
export function scan(): Promise<Store> {
  running ??= (async () => {
    const last = await lastScanAt();
    return Date.now() - last < MIN_GAP_MS ? getStore() : doScan();
  })().finally(() => {
    running = null;
  });
  return running;
}
