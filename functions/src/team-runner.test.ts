/**
 * FORGE — Team runner tests (Phase 8).
 *
 * Real sandboxes and real command spawns; fake brains and in-memory
 * sinks (no Firestore). Covers: topological ordering, QA-last,
 * dependency skip on upstream failure, the deterministic QA gate
 * (healthy build → ready; broken code → QA error → project error),
 * cancellation, and workspace teardown.
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  runTeam,
  topoSortTasks,
  type PlanTaskInput,
  type TeamRunnerDeps,
} from "./team-runner";
import { makeScriptedBrain, type TeamRole } from "./brains";
import type { RouterLogger } from "./router";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readdir } from "node:fs/promises";

const noopLogger: RouterLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

const capturedDirs: string[] = [];
afterAll(async () => {
  for (const d of capturedDirs) {
    await rm(d).catch(() => {});
  }
});
async function rm(dir: string) {
  const { rm } = await import("node:fs/promises");
  await rm(dir, { recursive: true, force: true });
}

function makeDeps(opts: { cancelAfter?: number } = {}) {
  const agents: {
    role: TeamRole;
    agentId: string;
    status: string;
    summary: string;
    task: PlanTaskInput;
  }[] = [];
  const projectPatches: Record<string, unknown>[] = [];
  const logs: { role: TeamRole; message: string }[] = [];
  let created = 0;
  let seq = 0;
  const deps: TeamRunnerDeps = {
    createAgent: async (role, task) => {
      const id = `agent-${++seq}`;
      agents.push({ role, agentId: id, status: "coding", summary: "", task });
      return id;
    },
    updateAgent: async (agentId, patch) => {
      const a = agents.find((x) => x.agentId === agentId);
      if (a) {
        if (typeof patch.status === "string") a.status = patch.status;
        if (typeof patch.summary === "string") a.summary = patch.summary;
      }
    },
    log: async (_id, role, entry) => {
      logs.push({ role, message: entry.message });
      // Track workspace dirs for cleanup via log lines.
      const m = entry.message.match(/workspace at (.+)$/);
      if (m) capturedDirs.push(m[1]);
    },
    updateProject: async (patch) => projectPatches.push(patch),
    cancelRequested: async () =>
      opts.cancelAfter !== undefined && created > opts.cancelAfter,
    brainFor: (role) => makeScriptedBrain(role, "scripted"),
    logger: noopLogger,
  };
  // count created agents for cancellation tests
  const origCreate = deps.createAgent;
  deps.createAgent = async (role, task) => {
    created++;
    return origCreate(role, task);
  };
  return { deps, agents, projectPatches, logs };
}

const FULL_PLAN: PlanTaskInput[] = [
  {
    agentRole: "feature",
    title: "Feature work",
    description: "d",
    files: ["src/features/items.js"],
    dependencies: ["backend", "frontend"],
  },
  {
    agentRole: "qa",
    title: "Verify",
    description: "d",
    files: [],
    dependencies: ["frontend", "feature"],
  },
  {
    agentRole: "frontend",
    title: "App shell",
    description: "d",
    files: ["src/App.js"],
    dependencies: [],
  },
  {
    agentRole: "backend",
    title: "Schema",
    description: "d",
    files: ["db/schema.js"],
    dependencies: [],
  },
  {
    agentRole: "ui-design",
    title: "Tokens",
    description: "d",
    files: ["src/theme.css"],
    dependencies: [],
  },
  {
    agentRole: "devops",
    title: "CI",
    description: "d",
    files: ["ci.txt"],
    dependencies: [],
  },
];

describe("topoSortTasks", () => {
  it("orders by dependencies and puts QA last", () => {
    const order = topoSortTasks(FULL_PLAN).map((t) => t.agentRole);
    const iBackend = order.indexOf("backend");
    const iFrontend = order.indexOf("frontend");
    const iFeature = order.indexOf("feature");
    const iQa = order.indexOf("qa");
    expect(iBackend).toBeLessThan(iFeature);
    expect(iFrontend).toBeLessThan(iFeature);
    expect(iFeature).toBeLessThan(iQa);
    expect(order[order.length - 1]).toBe("qa");
  });

  it("throws on dependency cycles", () => {
    expect(() =>
      topoSortTasks([
        {
          agentRole: "frontend",
          title: "a",
          description: "d",
          files: [],
          dependencies: ["backend"],
        },
        {
          agentRole: "backend",
          title: "b",
          description: "d",
          files: [],
          dependencies: ["frontend"],
        },
      ]),
    ).toThrow(/cycle/);
  });

  it("dependencies on absent roles are ignored (not cycles)", () => {
    const order = topoSortTasks([
      {
        agentRole: "frontend",
        title: "a",
        description: "d",
        files: [],
        dependencies: ["feature"],
      },
    ]);
    expect(order.map((t) => t.agentRole)).toEqual(["frontend"]);
  });
});

describe("runTeam (real sandbox, scripted brains)", () => {
  it("healthy build: all agents done, QA passes, project ready", async () => {
    const { deps, agents, projectPatches } = makeDeps();
    const result = await runTeam(FULL_PLAN, "test project", deps);

    expect(result.status).toBe("ready");
    expect(agents.every((a) => a.status === "done")).toBe(true);
    expect(agents).toHaveLength(6);
    // Real files exist in the result set.
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain("db/schema.js");
    expect(paths).toContain("src/App.js");
    expect(paths).toContain("src/theme.css");
    // Project status flow ended at ready.
    const statuses = projectPatches.map((p) => p.status);
    expect(statuses[statuses.length - 1]).toBe("ready");
    expect(statuses).toContain("testing"); // QA phase
  }, 60_000);

  it("broken build: QA REALLY runs the bad code and fails the team", async () => {
    const { deps, agents, projectPatches, logs } = makeDeps();
    deps.brainFor = (role) => makeScriptedBrain(role, "broken");

    const result = await runTeam(FULL_PLAN, "test project", deps);

    const qa = agents.find((a) => a.role === "qa");
    expect(qa?.status).toBe("error");
    expect(qa?.summary).toMatch(/QA FAILED: 1\/1/);
    expect(result.status).toBe("error");
    // The QA logs show the REAL syntax-check failure.
    const qaLogs = logs
      .filter((l) => l.role === "qa")
      .map((l) => l.message)
      .join("\n");
    expect(qaLogs).toContain("node --check src/main.js");
    expect(qaLogs).toMatch(/command exited 1/);
    expect(projectPatches[projectPatches.length - 1].status).toBe("error");
  }, 60_000);

  it("upstream failure skips dependents as blocked", async () => {
    const { deps, agents } = makeDeps();
    // Frontend brain always errors (malformed output twice).
    deps.brainFor = (role) =>
      role === "frontend"
        ? async () => "garbage not json"
        : makeScriptedBrain(role, "scripted");

    const result = await runTeam(FULL_PLAN, "test project", deps);
    expect(result.status).toBe("error");
    const feature = agents.find((a) => a.role === "feature");
    expect(feature?.status).toBe("blocked");
    expect(feature?.summary).toContain("upstream failure");
    const frontend = agents.find((a) => a.role === "frontend");
    expect(frontend?.status).toBe("error");
  }, 60_000);

  it("cancellation marks remaining agents blocked and project error", async () => {
    const { deps, agents, projectPatches } = makeDeps({ cancelAfter: 2 });
    const result = await runTeam(FULL_PLAN, "test project", deps);
    expect(result.status).toBe("cancelled");
    const blocked = agents.filter((a) => a.status === "blocked");
    expect(blocked.length).toBeGreaterThanOrEqual(1);
    expect(projectPatches[projectPatches.length - 1].status).toBe("error");
  }, 60_000);
});
