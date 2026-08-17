/**
 * FORGE — Team runner (Phase 8): dependency-aware orchestration of
 * all six sub-agents in ONE shared sandbox workspace.
 *
 * Scheduling: Kahn's topological sort over plan.tasks[].dependencies
 * (roles). A task runs only after its dependency roles finish OK.
 * QA always runs LAST and gates the project: "ready" requires QA's
 * loop to end `done` with zero failed/timed-out commands — measured
 * deterministically from real exit codes, not from the model's word.
 *
 * Failure policy: if an agent ends error/cancelled, its downstream
 * dependents are marked `blocked` (skipped) and the team ends error.
 * The workspace is torn down in finally — always.
 *
 * Pure orchestration: Firestore wiring lives in team-callables.
 */
import type { RouterLogger } from "./router";
import { createSandbox, teardownSandbox, type Sandbox } from "./sandbox";
import {
  runAgentTask,
  type AgentBrain,
  type AgentTask,
  type AgentRunResult,
} from "./agent-runner";
import type { TeamRole } from "./brains";

export interface PlanTaskInput {
  agentRole: TeamRole;
  title: string;
  description: string;
  files: string[];
  dependencies: string[];
}

export interface TeamAgentHandle {
  role: TeamRole;
  agentId: string;
}

export interface TeamRunnerDeps {
  /** Create the agent doc; returns its id. */
  createAgent: (role: TeamRole, task: PlanTaskInput) => Promise<string>;
  /** Patch the agent doc (status, summary, stats…). */
  updateAgent: (
    agentId: string,
    patch: Record<string, unknown>,
  ) => Promise<void>;
  /** Stream one log line for one agent. */
  log: (
    agentId: string,
    role: TeamRole,
    entry: { level: string; message: string },
  ) => Promise<void>;
  /** Patch the PROJECT doc (status building/testing/ready/error…). */
  updateProject: (patch: Record<string, unknown>) => Promise<void>;
  /** True when the user requested team cancellation. */
  cancelRequested: () => Promise<boolean>;
  brainFor: (role: TeamRole) => AgentBrain;
  logger: RouterLogger;
}

export interface TeamRunResult {
  status: "ready" | "error" | "cancelled";
  summary: string;
  agents: {
    role: TeamRole;
    agentId: string;
    status: string;
    summary: string;
  }[];
  files: { path: string; content: string }[];
  durationMs: number;
}

/** Topological order by role dependencies. Throws on cycles. */
export function topoSortTasks(tasks: PlanTaskInput[]): PlanTaskInput[] {
  const byRole = new Map(tasks.map((t) => [t.agentRole, t]));
  // Role-level in-degree: a role depends on the roles its task lists
  // (a self-dependency is treated as a cycle).
  const deps = new Map<TeamRole, Set<TeamRole>>();
  for (const t of tasks) {
    deps.set(
      t.agentRole,
      new Set(
        t.dependencies.filter((d): d is TeamRole => byRole.has(d as TeamRole)),
      ),
    );
  }
  const order: PlanTaskInput[] = [];
  const done = new Set<TeamRole>();
  const remaining = [...tasks];
  let guard = 0;
  while (remaining.length > 0) {
    if (++guard > tasks.length + 1) {
      throw new Error(
        `dependency cycle among: ${remaining.map((t) => t.agentRole).join(", ")}`,
      );
    }
    let progressed = false;
    for (let i = 0; i < remaining.length; i++) {
      const t = remaining[i];
      const needs = deps.get(t.agentRole) ?? new Set<TeamRole>();
      const unmet = [...needs].filter((d) => !done.has(d));
      if (unmet.length === 0) {
        order.push(t);
        done.add(t.agentRole);
        remaining.splice(i, 1);
        i--;
        progressed = true;
      }
    }
    if (!progressed) {
      // Every remaining task waits on a role that can never finish
      // (deps are pre-filtered to known roles) → cycle.
      throw new Error(
        `dependency cycle among: ${remaining.map((t) => t.agentRole).join(", ")}`,
      );
    }
  }
  // QA gates the project — run it last no matter what the graph says.
  const qa = order.filter((t) => t.agentRole === "qa");
  const rest = order.filter((t) => t.agentRole !== "qa");
  return [...rest, ...qa];
}

export async function runTeam(
  tasks: PlanTaskInput[],
  projectContext: string,
  deps: TeamRunnerDeps,
): Promise<TeamRunResult> {
  const started = Date.now();
  const ordered = topoSortTasks(tasks);
  const results = new Map<
    TeamRole,
    { agentId: string; result: AgentRunResult }
  >();
  let workspace: Sandbox | null = null;
  let status: TeamRunResult["status"] = "error";
  let summary = "";

  const finishedRoles = new Set<TeamRole>();
  const failedRoles = new Set<TeamRole>();

  try {
    workspace = await createSandbox([
      {
        path: "package.json",
        content: JSON.stringify(
          { name: "forge-build", private: true, version: "0.0.0" },
          null,
          2,
        ),
      },
    ]);
    await deps.updateProject({ status: "building" });

    for (const task of ordered) {
      const role = task.agentRole;

      // ── skip when an upstream dependency failed ────────────────
      const unmet = task.dependencies.filter(
        (d) => byHas(failedRoles, d) && !byHas(finishedRoles, d),
      );
      const upstreamFailed = task.dependencies.some((d) =>
        failedRoles.has(d as TeamRole),
      );
      const cancelledAlready = await deps.cancelRequested();
      if (upstreamFailed || cancelledAlready) {
        const reason = cancelledAlready
          ? "skipped: team cancelled"
          : `skipped: upstream failure (${unmet.join(", ") || task.dependencies.join(", ")})`;
        const agentId = await deps.createAgent(role, task);
        await deps.updateAgent(agentId, {
          status: "blocked",
          endedAt: Date.now(),
          summary: reason,
        });
        await deps.log(agentId, role, { level: "warn", message: reason });
        failedRoles.add(role);
        if (cancelledAlready) {
          status = "cancelled";
          summary = "team run cancelled by user";
        }
        continue;
      }

      const agentId = await deps.createAgent(role, task);
      await deps.updateProject({
        status: role === "qa" ? "testing" : "building",
      });

      const agentTask: AgentTask = {
        title: task.title,
        description: task.description,
        files: task.files,
        context: `${projectContext} — workspace files: ${[...workspace.writtenFiles.keys()].slice(0, 25).join(", ") || "(empty)"}`,
      };

      const result = await runAgentTask({
        task: agentTask,
        seedFiles: [],
        brain: deps.brainFor(role),
        sink: {
          log: async (entry) => deps.log(agentId, role, entry),
        },
        logger: deps.logger,
        cancelRequested: deps.cancelRequested,
        sandbox: workspace,
      });

      results.set(role, { agentId, result });

      // ── QA gate: deterministic, based on REAL exit codes ───────
      let finalStatus = result.status;
      let finalSummary = result.summary;
      if (role === "qa" && result.status === "done") {
        if (result.commandsRun === 0) {
          finalStatus = "error";
          finalSummary = "QA ran no verification commands";
        } else if (result.commandsFailed > 0) {
          finalStatus = "error";
          finalSummary = `QA FAILED: ${result.commandsFailed}/${result.commandsRun} command(s) failed or timed out`;
        }
      }

      const trunc = (lines: string[], max = 60): string[] =>
        lines.length > max
          ? [...lines.slice(0, max), `…(+${lines.length - max} more lines)`]
          : lines;
      await deps.updateAgent(agentId, {
        status: finalStatus,
        endedAt: Date.now(),
        summary: finalSummary,
        iterations: result.iterations,
        durationMs: result.durationMs,
        commandsRun: result.commandsRun,
        commandsFailed: result.commandsFailed,
        diffs: result.diffs.map((d) => ({
          path: d.path,
          removed: trunc(d.removed),
          added: trunc(d.added),
        })),
        files: result.files.map((f) => f.path),
      });

      if (finalStatus === "done") {
        finishedRoles.add(role);
      } else if (finalStatus === "cancelled") {
        failedRoles.add(role);
        status = "cancelled";
        summary = "team run cancelled by user";
      } else {
        failedRoles.add(role);
        if (role === "qa") {
          summary = finalSummary;
        } else if (!summary) {
          summary = `${role} failed: ${finalSummary}`;
        }
      }
    }

    if (status !== "cancelled") {
      const qaResult = results.get("qa");
      const qaPassed =
        qaResult !== undefined &&
        qaResult.result.status === "done" &&
        qaResult.result.commandsRun > 0 &&
        qaResult.result.commandsFailed === 0 &&
        !failedRoles.has("qa");
      if (qaPassed && failedRoles.size === 0) {
        status = "ready";
        summary = "All agents completed; QA verified the build.";
        await deps.updateProject({ status: "ready", teamSummary: summary });
      } else {
        status = "error";
        summary =
          summary ||
          (qaResult === undefined
            ? "no QA agent in the plan — project not marked ready"
            : "QA gate failed");
        await deps.updateProject({ status: "error", teamSummary: summary });
      }
    } else {
      await deps.updateProject({ status: "error", teamSummary: summary });
    }
  } catch (err) {
    status = "error";
    summary = err instanceof Error ? err.message : "team run failed";
    await deps
      .updateProject({ status: "error", teamSummary: summary })
      .catch(() => {});
  } finally {
    if (workspace) {
      const tornDown = await teardownSandbox(workspace);
      deps.logger.info("team workspace torn down", { tornDown });
    }
  }

  return {
    status,
    summary,
    agents: [...results.entries()].map(([role, { agentId, result }]) => ({
      role,
      agentId,
      status: result.status,
      summary: result.summary,
    })),
    files: workspace?.writtenFiles.size
      ? [...workspace.writtenFiles.entries()].map(([path, content]) => ({
          path,
          content,
        }))
      : [],
    durationMs: Date.now() - started,
  };
}

function byHas(set: Set<TeamRole>, role: string): boolean {
  return set.has(role as TeamRole);
}
