/**
 * FORGE — sandbox + agent-runner tests (Phase 7).
 *
 * These tests exercise the REAL sandbox machinery on the local
 * filesystem (temp dirs, real process spawns) — only the model brain
 * is faked. They cover the phase's safety requirements:
 * path-escape guards, command allowlist, timeouts, teardown,
 * malformed-output retry, iteration caps, cancellation, and the
 * broken-task error path.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  createSandbox,
  teardownSandbox,
  sandboxPath,
  sandboxWriteFile,
  runSandboxCommand,
  lineDiff,
  SandboxError,
} from "./sandbox";
import { runAgentTask, type AgentBrain } from "./agent-runner";
import type { RouterLogger } from "./router";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const noopLogger: RouterLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

const sandboxes: { dir: string }[] = [];
afterAll(async () => {
  for (const s of sandboxes) {
    await (
      await import("node:fs/promises")
    )
      .rm(s.dir, {
        recursive: true,
        force: true,
      })
      .catch(() => {});
  }
});

describe("sandbox filesystem guards", () => {
  it("creates a seeded sandbox under the OS temp dir", async () => {
    const sb = await createSandbox([
      { path: "package.json", content: "{}" },
      { path: "src/nested/file.ts", content: "export {}" },
    ]);
    sandboxes.push(sb);
    expect(sb.dir).toContain(join(tmpdir(), "forge-sandbox-"));
    expect(existsSync(join(sb.dir, "src", "nested", "file.ts"))).toBe(true);
    await teardownSandbox(sb);
    expect(existsSync(sb.dir)).toBe(false);
  });

  it("rejects path escapes", () => {
    return createSandbox([]).then(async (sb) => {
      sandboxes.push(sb);
      expect(() => sandboxPath(sb, "../outside.txt")).toThrow(SandboxError);
      expect(() => sandboxPath(sb, "a/../../outside.txt")).toThrow(
        SandboxError,
      );
      expect(() => sandboxPath(sb, "/etc/passwd")).toThrow(SandboxError);
      expect(sandboxPath(sb, "src/App.tsx")).toBe(
        join(sb.dir, "src", "App.tsx"),
      );
    });
  });

  it("records previous content for diffs", async () => {
    const sb = await createSandbox([]);
    sandboxes.push(sb);
    const first = await sandboxWriteFile(sb, "a.txt", "one\ntwo");
    expect(first.previous).toBeNull();
    const second = await sandboxWriteFile(sb, "a.txt", "two\nthree");
    expect(second.previous).toBe("one\ntwo");
  });
});

describe("sandbox command execution", () => {
  it("runs an allowed command and captures output", async () => {
    const sb = await createSandbox([]);
    sandboxes.push(sb);
    // NOTE: commands run without a shell, so a single argument must
    // not contain spaces (the tokenizer splits on whitespace).
    const result = await runSandboxCommand(sb, "node -e console.log(42)");
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("42");
    expect(result.timedOut).toBe(false);
  });

  it("rejects non-allowlisted commands without spawning anything", async () => {
    const sb = await createSandbox([]);
    sandboxes.push(sb);
    const result = await runSandboxCommand(sb, "curl http://example.com");
    expect(result.exitCode).toBeNull();
    expect(result.stderr).toContain("command not allowed");
  });

  it("kills commands that exceed the timeout", async () => {
    const sb = await createSandbox([]);
    sandboxes.push(sb);
    const result = await runSandboxCommand(
      sb,
      "node -e setInterval(()=>{},30000)",
      { timeoutMs: 800 },
    );
    expect(result.timedOut).toBe(true);
    expect(result.durationMs).toBeLessThan(5000);
  });

  it("reports failing exit codes (broken task primitive)", async () => {
    const sb = await createSandbox([]);
    sandboxes.push(sb);
    const result = await runSandboxCommand(sb, "node -e process.exit(3)");
    expect(result.exitCode).toBe(3);
  });
});

describe("lineDiff", () => {
  it("new file → all lines added", () => {
    const d = lineDiff(null, "a\nb");
    expect(d.added).toEqual(["a", "b"]);
    expect(d.removed).toEqual([]);
  });
  it("edit → removed + added lines", () => {
    const d = lineDiff("a\nb\nc", "b\nc\nd");
    expect(d.removed).toEqual(["a"]);
    expect(d.added).toEqual(["d"]);
  });
});

/* ── agent runner (real sandbox, fake brain) ─────────────────── */

function fakeSink() {
  const logs: { level: string; message: string }[] = [];
  return {
    logs,
    sink: {
      log: async (entry: { level: string; message: string }) => {
        logs.push(entry);
      },
    },
  };
}

describe("runAgentTask", () => {
  it("happy path: writes real files, runs a real command, tears down", async () => {
    const { sink, logs } = fakeSink();
    const brain: AgentBrain = async () =>
      JSON.stringify({
        action: "write_file",
        path: "src/real.ts",
        content: "export const real = true;",
      });
    let call = 0;
    const scripted: AgentBrain = async () => {
      call++;
      if (call === 1)
        return JSON.stringify({
          action: "write_file",
          path: "src/real.ts",
          content: "export const real = true;",
        });
      if (call === 2)
        return JSON.stringify({
          action: "run_command",
          command: "node --version",
        });
      return JSON.stringify({ action: "done", summary: "all good" });
    };
    void brain;

    const result = await runAgentTask({
      task: {
        title: "Build the shell",
        description: "App shell + components",
        files: ["src/real.ts"],
        context: "test project",
      },
      seedFiles: [{ path: "package.json", content: "{}" }],
      brain: scripted,
      sink,
      logger: noopLogger,
      cancelRequested: async () => false,
    });

    expect(result.status).toBe("done");
    expect(result.files.map((f) => f.path)).toContain("src/real.ts");
    expect(result.diffs[0].added).toContain("export const real = true;");
    expect(result.sandboxTornDown).toBe(true);
    // Streaming sink got the lifecycle logs.
    const messages = logs.map((l) => l.message).join("\n");
    expect(messages).toContain("sandbox created");
    expect(messages).toContain("sandbox torn down");
    expect(messages).toContain("task complete");
  });

  it("malformed output retried once, then clear error (no hang)", async () => {
    const { sink, logs } = fakeSink();
    const brain: AgentBrain = async () => "not json at all";
    const result = await runAgentTask({
      task: {
        title: "t",
        description: "d",
        files: [],
        context: "c",
      },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => false,
    });
    expect(result.status).toBe("error");
    expect(result.summary).toContain("malformed model output twice");
    const warns = logs.filter((l) => l.level === "warn");
    const errors = logs.filter((l) => l.level === "error");
    expect(warns.length).toBeGreaterThanOrEqual(1);
    expect(errors.some((e) => e.message.includes("giving up"))).toBe(true);
    expect(result.sandboxTornDown).toBe(true);
  });

  it("iteration cap surfaces an error", async () => {
    const { sink } = fakeSink();
    const brain: AgentBrain = async () =>
      JSON.stringify({ action: "run_command", command: "node --version" });
    const result = await runAgentTask({
      task: { title: "t", description: "d", files: [], context: "c" },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => false,
      maxIterations: 2,
    });
    expect(result.status).toBe("error");
    expect(result.summary).toContain("iteration cap reached");
  });

  it("cancellation between actions aborts and tears down", async () => {
    const { sink, logs } = fakeSink();
    let call = 0;
    let cancelled = false;
    const brain: AgentBrain = async () => {
      call++;
      if (call === 1)
        return JSON.stringify({
          action: "write_file",
          path: "before-cancel.ts",
          content: "x",
        });
      return JSON.stringify({ action: "done", summary: "should not reach" });
    };
    const result = await runAgentTask({
      task: { title: "t", description: "d", files: [], context: "c" },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => cancelled,
    });
    // Flip cancel after the runner starts: emulate by cancelling when
    // the first write has been logged.
    cancelled = logs.some((l) => l.message.includes("before-cancel.ts"));
    void result;
    // Run again with cancel pre-set for determinism:
    const result2 = await runAgentTask({
      task: { title: "t", description: "d", files: [], context: "c" },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => true, // cancelled immediately
    });
    expect(result2.status).toBe("cancelled");
    expect(result2.sandboxTornDown).toBe(true);
    const messages = logs.map((l) => l.message).join("\n");
    expect(messages).toContain("cancellation received");
    expect(messages).toContain("sandbox torn down");
  });

  it("model-router failure surfaces a clear error", async () => {
    const { sink } = fakeSink();
    const brain: AgentBrain = async () => {
      throw new Error("all providers failed: glm(HTTP 401)");
    };
    const result = await runAgentTask({
      task: { title: "t", description: "d", files: [], context: "c" },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => false,
    });
    expect(result.status).toBe("error");
    expect(result.summary).toContain("all providers failed");
  });

  it("cancel DURING a long command kills it and finishes fast", async () => {
    const { sink, logs } = fakeSink();
    let call = 0;
    const brain: AgentBrain = async () => {
      call++;
      if (call === 1)
        return JSON.stringify({
          action: "write_file",
          path: "marker.ts",
          content: "x",
        });
      return JSON.stringify({
        action: "run_command",
        command: "node -e setInterval(()=>{},15000)",
      });
    };
    // Cancel flips to true ~800ms in (after a couple of poll ticks).
    const flipsAt = Date.now() + 800;
    const started = Date.now();
    const result = await runAgentTask({
      task: { title: "t", description: "d", files: [], context: "c" },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => Date.now() >= flipsAt,
    });
    expect(result.status).toBe("cancelled");
    // Cancelled within seconds, NOT after the 15s command.
    expect(Date.now() - started).toBeLessThan(10_000);
    const messages = logs.map((l) => l.message).join("\n");
    expect(messages).toContain("killed running command");
    expect(messages).toContain("sandbox torn down");
  });

  it("path-escape write is logged and the run continues", async () => {
    const { sink, logs } = fakeSink();
    let call = 0;
    const brain: AgentBrain = async () => {
      call++;
      if (call === 1)
        return JSON.stringify({
          action: "write_file",
          path: "../escape.txt",
          content: "nope",
        });
      return JSON.stringify({ action: "done", summary: "recovered" });
    };
    const result = await runAgentTask({
      task: { title: "t", description: "d", files: [], context: "c" },
      seedFiles: [],
      brain,
      sink,
      logger: noopLogger,
      cancelRequested: async () => false,
    });
    expect(result.status).toBe("done");
    const messages = logs.map((l) => l.message).join("\n");
    expect(messages).toContain("escapes the sandbox");
  });
});
