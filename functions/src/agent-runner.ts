/**
 * FORGE — Sub-agent runner (Phase 7: Frontend Engineer).
 *
 * Executes ONE task from the Lead Agent's plan inside a sandbox:
 *   loop { ask model for an action → apply it → report }
 * Actions: write_file | run_command | done. Every step streams a log
 * line through the injected sink; every write produces a diff entry.
 *
 * Safety rails:
 *   - max iterations (model-call budget)
 *   - overall deadline (checked between actions)
 *   - cancellation (checked between actions AND by killing the
 *     running command's process tree)
 *   - malformed model output → one corrective retry per step, then a
 *     clear error (the UI never hangs silently)
 *
 * No phase-8 roles here: the runner is role-agnostic but the
 * callable gates execution to "frontend" tasks for now.
 */
import {
  createSandbox,
  teardownSandbox,
  sandboxWriteFile,
  runSandboxCommand,
  lineDiff,
  killTree,
  SandboxError,
  type CommandResult,
  type Sandbox,
} from "./sandbox";
import type { RouterLogger } from "./router";
import { extractJsonObject } from "./plan-schema";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type AgentAction =
  | { action: "write_file"; path: string; content: string }
  | { action: "run_command"; command: string }
  | { action: "done"; summary: string };

/** The "brain": maps (task, history) → next action JSON string. */
export type AgentBrain = (
  task: AgentTask,
  history: AgentHistoryEntry[],
) => Promise<string>;

export interface AgentTask {
  title: string;
  description: string;
  files: string[];
  /** Project context (plan summary + stack) for better decisions. */
  context: string;
}

export interface AgentHistoryEntry {
  kind: "write" | "command" | "error";
  detail: string;
  /** Truncated output / content preview. */
  output?: string;
}

export interface AgentLogEntry {
  level: "info" | "warn" | "error" | "debug";
  message: string;
}

export interface AgentDiffEntry {
  path: string;
  removed: string[];
  added: string[];
}

export interface AgentSink {
  log: (entry: AgentLogEntry) => Promise<void>;
}

export interface AgentRunResult {
  status: "done" | "error" | "cancelled";
  summary: string;
  files: { path: string; content: string }[];
  diffs: AgentDiffEntry[];
  logs: AgentLogEntry[];
  iterations: number;
  durationMs: number;
  sandboxTornDown: boolean;
  /** Phase 8: how many commands ran, and how many failed/timed out —
   *  drives QA's pass/fail gating deterministically. */
  commandsRun: number;
  commandsFailed: number;
}

export interface AgentRunOptions {
  task: AgentTask;
  seedFiles: { path: string; content: string }[];
  brain: AgentBrain;
  sink: AgentSink;
  logger: RouterLogger;
  cancelRequested: () => Promise<boolean>;
  maxIterations?: number;
  deadlineMs?: number;
  /**
   * Phase 8: an externally managed sandbox (team workspace). When
   * provided the runner neither creates nor tears it down — the
   * owner (team runner) controls its lifecycle.
   */
  sandbox?: Sandbox;
}

const ACTION_SCHEMA_HINT =
  'Reply with ONE JSON object: {"action":"write_file","path":"src/x.ts","content":"..."} or {"action":"run_command","command":"npm install"} or {"action":"done","summary":"..."}';

function parseAction(
  raw: string,
): { ok: true; action: AgentAction } | { ok: false; reason: string } {
  try {
    const value = extractJsonObject(raw) as Record<string, unknown>;
    if (value.action === "write_file") {
      if (typeof value.path !== "string" || typeof value.content !== "string") {
        return {
          ok: false,
          reason: "write_file requires path and content strings",
        };
      }
      return {
        ok: true,
        action: {
          action: "write_file",
          path: value.path,
          content: value.content,
        },
      };
    }
    if (value.action === "run_command") {
      if (typeof value.command !== "string" || value.command.trim() === "") {
        return { ok: false, reason: "run_command requires a command string" };
      }
      return {
        ok: true,
        action: { action: "run_command", command: value.command },
      };
    }
    if (value.action === "done") {
      if (typeof value.summary !== "string") {
        return { ok: false, reason: "done requires a summary string" };
      }
      return { ok: true, action: { action: "done", summary: value.summary } };
    }
    return { ok: false, reason: `unknown action "${String(value.action)}"` };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "unparseable action JSON",
    };
  }
}

export async function runAgentTask(
  options: AgentRunOptions,
): Promise<AgentRunResult> {
  const {
    task,
    seedFiles,
    brain,
    sink,
    logger,
    cancelRequested,
    maxIterations = 8,
    deadlineMs = 200_000,
  } = options;

  const started = Date.now();
  const logs: AgentLogEntry[] = [];
  const diffs: AgentDiffEntry[] = [];
  const history: AgentHistoryEntry[] = [];
  let sandbox: Sandbox | null = null;
  let ownsSandbox = false;
  let currentChildPid: number | null = null;
  let iterations = 0;
  let commandsRun = 0;
  let commandsFailed = 0;

  const emit = async (entry: AgentLogEntry) => {
    logs.push(entry);
    await sink.log(entry);
  };

  let finalStatus: AgentRunResult["status"] = "error";
  let summary = "";
  let tornDown = true; // shared workspaces are the owner's concern

  try {
    if (options.sandbox) {
      sandbox = options.sandbox;
      await emit({
        level: "debug",
        message: `joining team workspace at ${sandbox.dir}`,
      });
    } else {
      sandbox = await createSandbox(seedFiles);
      ownsSandbox = true;
      await emit({
        level: "debug",
        message: `sandbox created at ${sandbox.dir}`,
      });
    }

    const deadline = started + deadlineMs;

    while (true) {
      // ── cancellation checkpoint ───────────────────────────────
      if (await cancelRequested()) {
        if (currentChildPid) {
          // runSandboxCommand registered the pid; kill the tree.
          const { spawn } = await import("node:child_process");
          if (process.platform === "win32") {
            spawn("taskkill", ["/pid", String(currentChildPid), "/T", "/F"], {
              stdio: "ignore",
            }).on("error", () => {});
          } else {
            try {
              process.kill(-currentChildPid, "SIGKILL");
            } catch {
              /* already dead */
            }
          }
        }
        finalStatus = "cancelled";
        summary = "cancelled by user";
        await emit({
          level: "warn",
          message: "cancellation received — aborting task",
        });
        break;
      }

      // ── deadline checkpoint ───────────────────────────────────
      if (Date.now() > deadline) {
        finalStatus = "error";
        summary = `deadline exceeded (${deadlineMs}ms)`;
        await emit({
          level: "error",
          message: `task deadline exceeded — aborting`,
        });
        break;
      }

      // ── iteration cap ─────────────────────────────────────────
      if (iterations >= maxIterations) {
        finalStatus = "error";
        summary = `iteration cap reached (${maxIterations}) without done`;
        await emit({
          level: "error",
          message: `iteration cap reached — agent never reported done`,
        });
        break;
      }

      // ── ask the brain for the next action (1 corrective retry) ─
      iterations++;
      let raw: string;
      try {
        raw = await brain(task, history);
      } catch (err) {
        finalStatus = "error";
        summary = `model call failed: ${err instanceof Error ? err.message : "unknown"}`;
        await emit({
          level: "error",
          message: `model call failed — ${summary}`,
        });
        break;
      }

      let parsed = parseAction(raw);
      if (!parsed.ok) {
        await emit({
          level: "warn",
          message: `malformed action (${parsed.reason}) — retrying step`,
        });
        raw = await brain(task, [
          ...history,
          {
            kind: "error",
            detail: `malformed output: ${parsed.reason}. ${ACTION_SCHEMA_HINT}`,
          },
        ]);
        parsed = parseAction(raw);
        if (!parsed.ok) {
          finalStatus = "error";
          summary = `malformed model output twice: ${parsed.reason}`;
          await emit({
            level: "error",
            message: `malformed model output — giving up (${parsed.reason})`,
          });
          break;
        }
      }

      const action = parsed.action;

      // ── apply the action ──────────────────────────────────────
      if (action.action === "write_file") {
        try {
          const { previous } = await sandboxWriteFile(
            sandbox,
            action.path,
            action.content,
          );
          const diff = lineDiff(previous, action.content);
          diffs.push({ path: action.path, ...diff });
          history.push({
            kind: "write",
            detail: action.path,
            output: action.content.slice(0, 200),
          });
          await emit({
            level: "info",
            message: `wrote ${action.path} (+${diff.added.length}/−${diff.removed.length} lines, ${action.content.length} bytes)`,
          });
        } catch (err) {
          const reason =
            err instanceof SandboxError
              ? err.message
              : err instanceof Error
                ? err.message
                : "write failed";
          history.push({
            kind: "error",
            detail: `write ${action.path} failed: ${reason}`,
          });
          await emit({
            level: "error",
            message: `write failed for ${action.path}: ${reason}`,
          });
          // A bad path is recoverable — let the brain correct it.
        }
        continue;
      }

      if (action.action === "run_command") {
        await emit({ level: "debug", message: `$ ${action.command}` });
        commandsRun++;
        // Watch for cancellation WHILE the command runs so a cancel
        // kills the process tree immediately instead of waiting out
        // the command (or its timeout). The watch self-terminates
        // once the command settles.
        let commandSettled = false;
        const commandPromise = runSandboxCommand(sandbox, action.command, {
          onSpawn: (pid) => {
            currentChildPid = pid;
          },
        }).finally(() => {
          commandSettled = true;
        });
        const cancelWatch = (async () => {
          while (!commandSettled) {
            await sleep(400);
            if (commandSettled) return;
            if (await cancelRequested()) {
              if (currentChildPid) killTree(currentChildPid);
              return;
            }
          }
        })();
        const result: CommandResult | null = await Promise.race([
          commandPromise,
          cancelWatch.then(() => null),
        ]);
        currentChildPid = null;

        if (result === null) {
          commandsFailed++;
          finalStatus = "cancelled";
          summary = "cancelled by user";
          await emit({
            level: "warn",
            message:
              "cancellation received — killed running command and aborting task",
          });
          break;
        }

        if (result.timedOut || result.exitCode !== 0) commandsFailed++;
        const output = (
          result.stdout + (result.stderr ? `\n${result.stderr}` : "")
        ).trim();
        history.push({
          kind: "command",
          detail: action.command,
          output: output.slice(0, 500),
        });
        if (result.timedOut) {
          await emit({
            level: "error",
            message: `command timed out after ${result.durationMs}ms: ${action.command}`,
          });
        } else if (result.exitCode !== 0) {
          await emit({
            level: "warn",
            message: `command exited ${result.exitCode}: ${action.command}${output ? ` — ${output.slice(0, 300)}` : ""}`,
          });
        } else {
          await emit({
            level: output ? "info" : "debug",
            message: `${action.command} ✓ ${result.durationMs}ms${output ? ` — ${output.slice(0, 300)}` : ""}`,
          });
        }
        continue;
      }

      if (action.action === "done") {
        finalStatus = "done";
        summary = action.summary;
        await emit({
          level: "info",
          message: `task complete — ${action.summary}`,
        });
        break;
      }
    }
  } catch (err) {
    finalStatus = "error";
    summary = err instanceof Error ? err.message : "unexpected sandbox failure";
    await emit({ level: "error", message: `sandbox failure — ${summary}` });
  } finally {
    // ── guaranteed teardown (only when this runner owns the sandbox;
    //    a shared team workspace is torn down by the team runner) ──
    if (sandbox && ownsSandbox) {
      tornDown = await teardownSandbox(sandbox);
      await emit({
        level: "debug",
        message: tornDown ? "sandbox torn down" : "sandbox teardown FAILED",
      });
    }
  }

  logger.info("runAgentTask finished", {
    status: finalStatus,
    iterations,
    files: diffs.length,
    durationMs: Date.now() - started,
  });

  // Files THIS agent wrote (a shared workspace accumulates the whole
  // team's files — filter to this agent's diff paths).
  const ownPaths = new Set(diffs.map((d) => d.path));
  return {
    status: finalStatus,
    summary,
    files:
      sandbox?.writtenFiles.size && ownPaths.size
        ? [...sandbox.writtenFiles.entries()]
            .filter(([path]) => ownPaths.has(path))
            .map(([path, content]) => ({ path, content }))
        : [],
    diffs,
    logs,
    iterations,
    durationMs: Date.now() - started,
    sandboxTornDown: tornDown,
    commandsRun,
    commandsFailed,
  };
}
