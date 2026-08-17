/**
 * FORGE — Task sandbox (Phase 7).
 *
 * One isolated sandbox per agent task (master spec §8, pragmatic
 * Cloud Functions form): a throwaway temp directory seeded with the
 * project skeleton, an allowlisted shell, hard per-command timeouts,
 * output caps, and guaranteed teardown with process-tree kill.
 *
 * Guards:
 *   - All file writes are path-guarded: resolved paths must stay
 *     inside the sandbox directory (no ../ escapes, no absolute).
 *   - Only allowlisted commands may run; no network tools, no env
 *     dumps, no package managers beyond npm/npx.
 *   - Child env is scrubbed — provider/Firebase keys are NEVER
 *     passed to sandboxed commands.
 *   - Every command dies at CMD_TIMEOUT_MS; teardown kills the whole
 *     process tree (Windows: taskkill /T /F, POSIX: process group).
 */
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, dirname, resolve, sep } from "node:path";

export const CMD_TIMEOUT_MS = 30_000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_OUTPUT_CHARS = 8_000;

/** Command allowlist: exact binary names (no path, no shell builtins).
 *  No git (publishing is Phase 9, server-side); no network tools. */
const ALLOWED_BINARIES = new Set([
  "node",
  "npm",
  "npx",
  "tsc",
  "ls",
  "cat",
  "mkdir",
  "echo",
  "pwd",
]);

export interface Sandbox {
  dir: string;
  /** Files explicitly written through the sandbox API (path → content). */
  writtenFiles: Map<string, string>;
}

export class SandboxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxError";
  }
}

/** Create the sandbox dir + seed it with a minimal project skeleton. */
export async function createSandbox(
  seedFiles: {
    path: string;
    content: string;
  }[],
): Promise<Sandbox> {
  const dir = await mkdtemp(join(tmpdir(), "forge-sandbox-"));
  const sandbox: Sandbox = { dir, writtenFiles: new Map() };
  for (const file of seedFiles) {
    await sandboxWriteFile(sandbox, file.path, file.content);
  }
  return sandbox;
}

/**
 * Guaranteed teardown: remove the directory tree, retrying briefly —
 * on Windows, files of a just-killed process can still be held by
 * the OS for a moment (EBUSY), which a single rm() would silently
 * lose. Never throws.
 */
export async function teardownSandbox(sandbox: Sandbox): Promise<boolean> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await rm(sandbox.dir, { recursive: true, force: true });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
  return false;
}

/** Resolve a sandbox-relative path, refusing escapes. */
export function sandboxPath(sandbox: Sandbox, relativePath: string): string {
  const cleaned = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    isAbsolute(cleaned) ||
    cleaned.startsWith("..") ||
    cleaned.includes("/../")
  ) {
    throw new SandboxError(`path escapes the sandbox: ${relativePath}`);
  }
  const full = resolve(sandbox.dir, cleaned);
  if (full !== sandbox.dir && !full.startsWith(sandbox.dir + sep)) {
    throw new SandboxError(`path escapes the sandbox: ${relativePath}`);
  }
  return full;
}

/** Write a file inside the sandbox (records previous content for diffs). */
export async function sandboxWriteFile(
  sandbox: Sandbox,
  relativePath: string,
  content: string,
): Promise<{ previous: string | null }> {
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
    throw new SandboxError(`file too large (>${MAX_FILE_BYTES} bytes)`);
  }
  const full = sandboxPath(sandbox, relativePath);
  let previous: string | null = null;
  try {
    previous = await readFile(full, "utf8");
  } catch {
    previous = null;
  }
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, "utf8");
  sandbox.writtenFiles.set(relativePath, content);
  return { previous };
}

export async function sandboxReadFile(
  sandbox: Sandbox,
  relativePath: string,
): Promise<string> {
  const full = sandboxPath(sandbox, relativePath);
  return readFile(full, "utf8");
}

export interface CommandResult {
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

/** Kill an entire process tree, cross-platform. */
export function killTree(pid: number): void {
  if (process.platform === "win32") {
    // taskkill /T kills the tree; ignore errors (already-dead races).
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      stdio: "ignore",
    }).on("error", () => {});
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already dead */
      }
    }
  }
}

/** Minimal, scrubbed environment for sandboxed commands. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH };
  if (process.platform === "win32") {
    env.SYSTEMROOT = process.env.SYSTEMROOT;
    env.COMSPEC = process.env.COMSPEC;
    env.PATHEXT = process.env.PATHEXT;
  } else {
    env.HOME = process.env.HOME;
  }
  return env;
}

/**
 * Run an allowlisted command inside the sandbox with a hard timeout.
 * `onSpawn` lets the caller keep a handle for cancellation kills.
 */
export function runSandboxCommand(
  sandbox: Sandbox,
  commandLine: string,
  opts: { timeoutMs?: number; onSpawn?: (pid: number) => void } = {},
): Promise<CommandResult> {
  const timeoutMs = opts.timeoutMs ?? CMD_TIMEOUT_MS;
  const parts = commandLine.trim().split(/\s+/);
  const binary = (parts[0] ?? "").toLowerCase();
  // Strip nothing else: args are passed verbatim (no shell involved).
  if (!binary || !ALLOWED_BINARIES.has(binary)) {
    return Promise.resolve({
      command: commandLine,
      exitCode: null,
      stdout: "",
      stderr: `command not allowed: "${binary}" (allowlist: ${[...ALLOWED_BINARIES].join(", ")})`,
      timedOut: false,
      durationMs: 0,
    });
  }

  const started = Date.now();
  return new Promise<CommandResult>((resolveResult) => {
    // detached on POSIX makes it a process-group leader so killTree
    // can take down the whole tree; Windows relies on taskkill /T.
    const child = spawn(binary, parts.slice(1), {
      cwd: sandbox.dir,
      env: childEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      shell: false,
    });
    opts.onSpawn?.(child.pid ?? -1);

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killTree(child.pid);
    }, timeoutMs);

    const cap = (s: string): string =>
      s.length > MAX_OUTPUT_CHARS
        ? s.slice(0, MAX_OUTPUT_CHARS) +
          `\n…(truncated at ${MAX_OUTPUT_CHARS} chars)`
        : s;

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveResult({
        command: commandLine,
        exitCode: null,
        stdout: cap(stdout),
        stderr: cap(stderr + String(err)),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveResult({
        command: commandLine,
        exitCode: code,
        stdout: cap(stdout),
        stderr: cap(stderr),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
  });
}

/** Simple line diff (previous → next) for the diff viewer. */
export function lineDiff(
  previous: string | null,
  next: string,
): { removed: string[]; added: string[] } {
  if (previous === null) {
    return { removed: [], added: next.split("\n") };
  }
  const prevLines = previous.split("\n");
  const nextLines = next.split("\n");
  const removed: string[] = [];
  const added: string[] = [];
  // LCS is overkill here — agents mostly append/replace whole files;
  // a set-difference keeps diffs readable and honest.
  const prevSet = new Map<string, number>();
  for (const l of prevLines) prevSet.set(l, (prevSet.get(l) ?? 0) + 1);
  for (const l of nextLines) {
    const n = prevSet.get(l) ?? 0;
    if (n > 0) prevSet.set(l, n - 1);
    else added.push(l);
  }
  const nextSet = new Map<string, number>();
  for (const l of nextLines) nextSet.set(l, (nextSet.get(l) ?? 0) + 1);
  for (const l of prevLines) {
    const n = nextSet.get(l) ?? 0;
    if (n > 0) nextSet.set(l, n - 1);
    else removed.push(l);
  }
  return { removed, added };
}
