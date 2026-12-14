import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./config";
import { frameToSource, listPaths, readFile, resolveBase, searchCode } from "./github-repo";
import type { Task } from "./types";

const run = promisify(execFile);
const MAX_FILES = 4;
const RADIUS = 40;

interface Snippet {
  file: string;
  line: number;
  code: string;
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(() => true, () => false);
}

/** Maps a compiled path in a stack frame (/app/dist/src/x.js) to the repo source file. */
async function toSource(frame: string): Promise<string | undefined> {
  const m = /(?:\/app\/)?(?:dist\/)?(src\/[\w./-]+?)\.(?:js|ts)$/.exec(frame);
  if (!m) return undefined;
  const rel = `${m[1]}.ts`;
  return (await exists(path.join(/*turbopackIgnore: true*/ config.repoPath, rel))) ? rel : undefined;
}

async function snippet(rel: string, line: number): Promise<Snippet> {
  const lines = (await fs.readFile(path.join(/*turbopackIgnore: true*/ config.repoPath, rel), "utf8")).split("\n");
  const from = Math.max(0, line - RADIUS);
  const to = Math.min(lines.length, line + RADIUS);
  const code = lines.slice(from, to).map((l, i) => `${from + i + 1}: ${l}`).join("\n");
  return { file: rel, line, code };
}

/** Finds the source most likely involved in an issue: stack frames first, then the endpoint's controller. */
export async function codeContext(task: Task): Promise<Snippet[]> {
  if (!config.repoPath || !(await exists(config.repoPath))) return [];
  const out: Snippet[] = [];
  const seen = new Set<string>();

  const frameRe = /\(?((?:\/app\/)?(?:dist\/)?src\/[\w./-]+\.(?:js|ts)):(\d+)/g;
  for (const sample of task.samples) {
    for (const m of sample.matchAll(frameRe)) {
      const rel = await toSource(m[1]);
      if (!rel || seen.has(rel)) continue;
      seen.add(rel);
      out.push(await snippet(rel, Number(m[2])));
      if (out.length >= MAX_FILES) return out;
    }
  }

  if (task.endpoint) {
    const segs = task.endpoint.split(" ").pop()!.split("/").filter((s) => s && !s.startsWith(":") && !/^v\d+$/.test(s));
    const last = segs[segs.length - 1];
    // Nest splits a route between @Controller('prefix') and @Get('sub'), so try the full tail first, then the decorator argument.
    const needles = [segs.slice(-2).join("/"), `'${last}'`, `"${last}"`].filter((n) => n && n !== "''");
    for (const needle of needles) {
      if (!last || out.length >= MAX_FILES) break;
      try {
        const { stdout } = await run("git", ["grep", "-n", "-F", needle, "--", "src/*.controller.ts", "src/**/*.controller.ts"], {
          cwd: config.repoPath,
          maxBuffer: 1 << 20,
        });
        for (const hit of stdout.split("\n").filter(Boolean).slice(0, 6)) {
          const [file, line] = hit.split(":");
          if (seen.has(file)) continue;
          seen.add(file);
          out.push(await snippet(file, Number(line)));
          if (out.length >= MAX_FILES) break;
        }
        if (stdout.trim()) break;
      } catch {
        /* git grep exits 1 when nothing matches */
      }
    }
  }
  return out;
}

export function formatContext(snippets: Snippet[]): string {
  return snippets.map((s) => `### ${s.file} (around line ${s.line})\n\`\`\`ts\n${s.code}\n\`\`\``).join("\n\n");
}

function around(rel: string, text: string, line: number): Snippet {
  const lines = text.split("\n");
  const from = Math.max(0, line - RADIUS);
  const to = Math.min(lines.length, line + RADIUS);
  return { file: rel, line, code: lines.slice(from, to).map((l, i) => `${from + i + 1}: ${l}`).join("\n") };
}

/**
 * Same idea as codeContext, but reads the backend repo through the GitHub API, so it works on a host that has
 * no checkout (Vercel). Stack frames first, then the controller that serves the endpoint.
 */
export async function remoteCodeContext(task: Task, token: string): Promise<Snippet[]> {
  const out: Snippet[] = [];
  try {
    const base = await resolveBase(token);
    const paths = new Set(await listPaths(token, base));
    const seen = new Set<string>();
    const frameRe = /\(?((?:\/app\/)?(?:dist\/)?src\/[\w./-]+\.(?:js|ts)):(\d+)/g;
    for (const sample of task.samples) {
      for (const m of sample.matchAll(frameRe)) {
        const rel = frameToSource(m[1], paths);
        if (!rel || seen.has(rel)) continue;
        seen.add(rel);
        out.push(around(rel, await readFile(token, base, rel), Number(m[2])));
        if (out.length >= MAX_FILES) return out;
      }
    }
    if (task.endpoint) {
      const segs = task.endpoint.split(" ").pop()!.split("/").filter((s) => s && !s.startsWith(":") && !/^v\d+$/.test(s));
      const last = segs[segs.length - 1];
      if (last) {
        const hits = (await searchCode(token, base, `${last} controller`)).filter((h) => /\.controller\.ts$/.test(h.path));
        for (const h of hits) {
          if (seen.has(h.path) || out.length >= MAX_FILES) continue;
          seen.add(h.path);
          const text = await readFile(token, base, h.path);
          const idx = text.split("\n").findIndex((l) => l.includes(last));
          out.push(around(h.path, text, idx >= 0 ? idx + 1 : 1));
        }
      }
    }
  } catch {
    /* the analysis still works from the logs alone */
  }
  return out;
}
