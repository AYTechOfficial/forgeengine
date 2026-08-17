"use client";

/**
 * FORGE — Real team execution panel (Live Build Room). Phase 8.
 *
 * Runs the FULL dependency-aware agent team (Backend → UI → Frontend
 * → Feature → DevOps, QA last) in one shared sandbox workspace. All
 * six agent cards, their streaming logs (<1s via Firestore
 * onSnapshot), real diffs, per-agent stats, cancel, and the QA-gated
 * ready/error verdict render live from Firestore.
 */
import { useEffect, useMemo, useState } from "react";
import {
  cancelTeamBuild,
  runTeamBuild,
  subscribeAgentLogs,
  subscribeProjectAgents,
} from "@/lib/agent-client";
import { autoCheckpoint } from "@/lib/phase11-client";
import type {
  AgentStatus,
  ForgeAgentLogLine,
  ForgeAgentRun,
  ForgeProject,
} from "@/types";
import { StatusChip } from "./status-chip";
import { LogPanel } from "./log-panel";
import { DiffViewer } from "./diff-viewer";
import type { MockDiff, MockLogLine } from "@/lib/mock-build-simulator";

const ROLE_ORDER = [
  "backend",
  "ui-design",
  "frontend",
  "feature",
  "devops",
  "qa",
];

export function ExecutionPanel({ project }: { project: ForgeProject }) {
  const [runs, setRuns] = useState<ForgeAgentRun[]>([]);
  const [logsByAgent, setLogsByAgent] = useState<
    Record<string, ForgeAgentLogLine[]>
  >({});
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // All agent runs, newest first — subscribed BEFORE invoking so new
  // agent docs stream in live during the team run.
  useEffect(() => {
    return subscribeProjectAgents(project.id, setRuns, (err) =>
      setError(err.message),
    );
  }, [project.id]);

  const agentIds = useMemo(() => runs.map((r) => r.id).join(","), [runs]);

  // Subscribe to each agent's logs (agent set grows during the run).
  useEffect(() => {
    const ids = agentIds ? agentIds.split(",") : [];
    const unsubs = ids.map((id) =>
      subscribeAgentLogs(
        project.id,
        id,
        (incoming) => setLogsByAgent((prev) => ({ ...prev, [id]: incoming })),
        (err) => setError(err.message),
      ),
    );
    return () => unsubs.forEach((u) => u());
  }, [project.id, agentIds]);

  const teamActive = runs.some(
    (r) => r.status === "coding" || r.status === "cancelling",
  );

  async function handleRun() {
    if (starting || teamActive) return;
    setError(null);
    setLogsByAgent({});
    setStarting(true);
    runTeamBuild(project.id)
      .catch((err: unknown) => {
        setError(
          err instanceof Error ? err.message : "Failed to start the team.",
        );
      })
      .finally(async () => {
        setStarting(false);
        await autoCheckpoint(project.id, "after team run");
      });
  }

  async function handleCancel() {
    try {
      await cancelTeamBuild(project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancel failed.");
    }
  }

  // Latest run per role (a project may have multiple team runs).
  const latestByRole = useMemo(() => {
    const byRole = new Map<string, ForgeAgentRun>();
    for (const r of runs) {
      if (!byRole.has(r.role)) byRole.set(r.role, r); // newest first
    }
    return byRole;
  }, [runs]);

  const agents = ROLE_ORDER.map((role) => latestByRole.get(role)).filter(
    (r): r is ForgeAgentRun => Boolean(r),
  );

  // Merge all agents' logs, chronologically.
  const mergedLogs: MockLogLine[] = useMemo(() => {
    const all: (MockLogLine & { ts: number })[] = [];
    let seq = 0;
    for (const a of agents) {
      for (const l of logsByAgent[a.id] ?? []) {
        all.push({
          id: ++seq,
          ts: l.timestamp,
          agentId: a.id,
          agentName: a.name,
          level: l.level,
          message: l.message,
          timestamp: l.timestamp,
        });
      }
    }
    return all.sort((x, y) => x.ts - y.ts).map((l, i) => ({ ...l, id: i + 1 }));
  }, [agents, logsByAgent]);

  // Aggregate diffs across agents.
  const panelDiffs: MockDiff[] = useMemo(() => {
    const diffs: MockDiff[] = [];
    for (const a of agents) {
      for (const d of a.diffs ?? []) {
        diffs.push({
          id: `${a.id}:${d.path}`,
          agentId: a.id,
          path: d.path,
          removed: d.removed,
          added: d.added,
        });
      }
    }
    return diffs;
  }, [agents]);

  const teamDone = project.status === "ready" || project.status === "error";
  const qaAgent = latestByRole.get("qa");

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-emerald-500/25 bg-slate-900/60 p-5 backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
            ● Real execution — agent team
          </span>
          {teamActive || teamDone ? (
            <StatusChip
              status={
                project.status === "ready"
                  ? "done"
                  : project.status === "error"
                    ? "error"
                    : project.status === "testing"
                      ? "testing"
                      : "coding"
              }
            />
          ) : null}
          {runs[0]?.testMode ? (
            <span className="rounded-full border border-amber-500/50 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-300 uppercase">
              ⚠ scripted brains · real sandbox
            </span>
          ) : null}
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleRun}
            disabled={starting || teamActive}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 transition-all hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {starting
              ? "Starting…"
              : teamActive
                ? "Team running…"
                : "▶ Run full agent team"}
          </button>
          {teamActive ? (
            <button
              onClick={handleCancel}
              className="rounded-xl border border-red-500/40 bg-red-500/15 px-4 py-2 text-xs font-semibold text-red-200 transition-all hover:bg-red-500/25"
            >
              ■ Cancel team
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 font-mono text-xs text-red-300">
          {error}
        </p>
      ) : null}

      {/* Real agent rail */}
      {agents.length > 0 ? (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {agents.map((a) => (
            <button
              key={a.id}
              className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-left transition-all hover:border-slate-700"
            >
              <div className="mb-1.5 flex items-center justify-between gap-1">
                <span className="truncate text-[11px] font-semibold text-slate-200">
                  {a.name}
                </span>
              </div>
              <StatusChip status={a.status as AgentStatus} />
              <p
                className="mt-1.5 truncate text-[10px] text-slate-500"
                title={a.task}
              >
                {a.task}
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-slate-600">
                {a.files.length} file{a.files.length === 1 ? "" : "s"}
                {a.durationMs ? ` · ${(a.durationMs / 1000).toFixed(1)}s` : ""}
              </p>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500 italic">
          No runs yet — press “Run full agent team” to execute every plan task
          in a shared sandbox (QA gates the final verdict).
        </p>
      )}

      {/* Team verdict */}
      {teamDone ? (
        <p
          className={`rounded-lg border px-4 py-3 text-xs ${
            project.status === "ready"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
          }`}
        >
          {project.status === "ready" ? "✓ " : "✕ "}
          {project.status === "ready"
            ? "Team complete — QA verified the build. Ready to publish."
            : `Build failed: ${project.teamSummary ?? "see agent logs"}`}
        </p>
      ) : null}

      {qaAgent && qaAgent.status === "error" ? (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 font-mono text-[11px] text-red-300">
          QA: {qaAgent.summary}
        </p>
      ) : null}

      {mergedLogs.length > 0 || teamActive ? (
        <div className="h-60">
          <LogPanel
            logs={mergedLogs}
            filterAgentId={null}
            onClearFilter={() => {}}
          />
        </div>
      ) : null}

      {panelDiffs.length > 0 ? (
        <div className="h-64">
          <DiffViewer diffs={panelDiffs} />
        </div>
      ) : null}
    </div>
  );
}
