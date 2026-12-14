export type Severity = "critical" | "high" | "medium" | "low";

export type Category =
  | "database"
  | "external_api"
  | "timeout"
  | "auth"
  | "validation"
  | "not_found"
  | "resource"
  | "payment"
  | "integration"
  | "scheduler"
  | "application";

export type TaskStatus = "open" | "in_progress" | "resolved" | "ignored";

/** One raw log line as read from Loki. */
export interface LogLine {
  ts: number; // epoch ms
  line: string;
  labels: Record<string, string>;
}

/** A log line after parsing, ready to be grouped. */
export interface ParsedLine {
  ts: number;
  level: string;
  message: string;
  container: string;
  method?: string;
  url?: string;
  status?: number;
  error?: string;
  stack?: string;
  raw: string;
}

/** A group of similar lines found in one scan. */
export interface Issue {
  fingerprint: string;
  title: string;
  category: Category;
  severity: Severity;
  level: string;
  count: number;
  firstSeen: number;
  lastSeen: number;
  containers: string[];
  endpoint?: string;
  httpStatus?: number;
  searchKey: string;
  samples: string[];
  timeline: number[]; // occurrences per bucket across the scan window
}

export interface AiPlan {
  summary: string;
  rootCause: string;
  impact: string;
  steps: string[];
  codeChanges: { file: string; change: string }[];
  verification: string[];
  confidence: "high" | "medium" | "low";
  /** Source files the analysis actually read (empty when it could only see the logs). */
  sources?: string[];
  model: string;
  createdAt: number;
}

export type FixState = "running" | "succeeded" | "failed";

export interface FixSession {
  state: FixState;
  branch: string;
  /** "local": Claude Code in a worktree on this machine. "cloud": edits prepared through the GitHub API. */
  mode?: "local" | "cloud";
  worktree?: string;
  logFile?: string;
  /** Progress lines of a cloud fix (a local one keeps its log in `logFile`). */
  log?: string[];
  /** What a finished cloud fix concluded when it decided not to open a PR. */
  outcome?: string;
  prUrl?: string;
  prNumber?: number;
  startedAt: number;
  finishedAt?: number;
  error?: string;
}

export interface Task extends Issue {
  id: string;
  status: TaskStatus;
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number;
  regressed?: boolean;
  totalSeen: number;
  aiPlan?: AiPlan;
  fix?: FixSession;
  githubIssue?: { number: number; url: string; createdAt: number };
}

export interface ScanInfo {
  at: number;
  source: "grafana" | "demo";
  query: string;
  linesRead: number;
  problemLines: number;
  issues: number;
  windowMs: number;
  error?: string;
}

/** What one device wants to be alerted about. */
export interface PushPrefs {
  severities: Severity[];
  serverDown: boolean;
}

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  prefs: PushPrefs;
  email?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AlertState {
  /** Task id → what was last alerted for it. */
  notified: Record<string, { at: number; regressed: boolean }>;
  /** Consecutive failed health checks, and whether the "down" alert went out. */
  downCount: number;
  downSince?: number;
  downNotified?: boolean;
  downReason?: string;
  lastCheck?: number;
}

export interface Store {
  tasks: Record<string, Task>;
  lastScan?: ScanInfo;
  push?: Record<string, PushSub>;
  alerts?: AlertState;
}
