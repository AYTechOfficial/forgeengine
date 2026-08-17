"use client";

/**
 * FORGE — Live Build Room. Phases 4–7.
 *
 * Three-stage room:
 *   1. PLANNING (real, Phase 6): Lead Agent callable via the model
 *      router; the validated plan is saved to the project doc.
 *   2. REAL EXECUTION (Phase 7): the Frontend Engineer runs a plan
 *      task inside a REAL sandbox — live status, streaming logs,
 *      real diffs, cancel — all from Firestore.
 *   3. SIMULATED TEAM (demo, Phase 4): the scripted full-team run,
 *      collapsed behind a toggle until Phase 8 wires the remaining
 *      agents for real.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentStatus, ForgeProject } from "@/types";
import {
  startMockBuild,
  initialMockState,
  type MockRunHandle,
  type MockRunState,
} from "@/lib/mock-build-simulator";
import { clearProjectPlan } from "@/lib/plan";
import { AgentRail } from "./agent-rail";
import { LogPanel } from "./log-panel";
import { DiffViewer } from "./diff-viewer";
import { ProgressBar } from "./progress-bar";
import { PlanPanel } from "./plan-panel";
import { PlanningPhase } from "./planning-phase";
import { ExecutionPanel } from "./execution-panel";
import { PublishPanel } from "./publish-panel";
import { DeployPanel } from "./deploy-panel";
import { ProjectControls } from "./project-controls";

const ALL_STATUSES: AgentStatus[] = [
  "planning",
  "coding",
  "testing",
  "done",
  "blocked",
  "error",
];

const TIER_LABEL: Record<ForgeProject["tier"], string> = {
  fast: "Fast",
  max: "Max",
  "extra-effort": "Extra Effort",
};

export function LiveBuildRoom({ project }: { project: ForgeProject }) {
  const hasPlan = Boolean(project.plan);

  // ── Phase 4 demo simulation (collapsed by default now) ──────────
  const [showDemo, setShowDemo] = useState(false);
  const [state, setState] = useState<MockRunState>(initialMockState);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [demoAgent, setDemoAgent] = useState<string>("frontend");
  const handleRef = useRef<MockRunHandle | null>(null);
  const [runCount, setRunCount] = useState(0);

  useEffect(() => {
    if (!showDemo || !hasPlan || !project.plan) return;
    const handle = startMockBuild(setState, project.plan.tasks);
    handleRef.current = handle;
    return () => handle.stop();
  }, [runCount, hasPlan, showDemo, project.plan]);

  const lead = useMemo(
    () => state.agents.find((a) => a.role === "lead"),
    [state.agents],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Header: project identity */}
      <div className="glass materialize flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-bold text-white">
              {project.name} <span className="gradient-text">· live</span>
            </h1>
            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-slate-300 uppercase">
              {TIER_LABEL[project.tier]} tier
            </span>
            <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-indigo-300 uppercase">
              {hasPlan
                ? "Real plan · real FE execution"
                : "Planning via model router"}
            </span>
          </div>
          <p className="mt-1 line-clamp-1 text-xs text-slate-500">
            {project.prompt}
          </p>
        </div>
        {hasPlan ? (
          <button
            onClick={() => clearProjectPlan(project.id).catch(() => {})}
            className="shrink-0 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition-all hover:bg-slate-700"
          >
            ↻ Re-plan with Lead Agent
          </button>
        ) : null}
      </div>

      {/* Stage 1: real Lead Agent planning */}
      {!hasPlan ? (
        <PlanningPhase project={project} onPlanned={() => {}} />
      ) : null}

      {/* Stage 2: the real plan (replaces the Phase 4 mock plan.json) */}
      {hasPlan && project.plan ? (
        <PlanPanel
          plan={project.plan}
          testMode={Boolean(project.planTestMode)}
          plannedAt={project.plannedAt ?? null}
        />
      ) : null}

      {/* Stage 3 (real): full agent team sandbox execution */}
      {hasPlan ? <ExecutionPanel project={project} /> : null}

      {/* Stage 4 (Phase 9): publish with explicit confirmation */}
      {hasPlan ? <PublishPanel project={project} /> : null}

      {/* Stage 5 (Phase 10): deploy with provider choice */}
      {hasPlan ? <DeployPanel project={project} /> : null}

      {/* Stage 6 (Phase 11): checkpoints, fork, gallery opt-in */}
      {hasPlan ? <ProjectControls project={project} /> : null}

      {/* Simulated full-team run (Phase 4 demo) */}
      {hasPlan ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40">
          <button
            onClick={() => setShowDemo((s) => !s)}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <span className="font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
              {showDemo ? "▾" : "▸"} Demo — simulated full-team run (mock)
            </span>
            {showDemo ? (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setRunCount((c) => c + 1);
                }}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-[10px] font-semibold text-slate-300 hover:bg-slate-700"
              >
                ↻ Replay
              </span>
            ) : null}
          </button>

          {showDemo ? (
            <div className="flex flex-col gap-4 border-t border-slate-800/60 p-4">
              <ProgressBar state={state} />
              {lead ? (
                <p className="-mt-2 text-xs text-slate-500">
                  Lead: <span className="text-slate-400">{lead.task}</span>
                </p>
              ) : null}

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
                <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-3 lg:max-h-[640px] lg:overflow-y-auto">
                  <p className="mb-3 px-1 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    Agent team — tasks from the real plan
                  </p>
                  <AgentRail
                    agents={state.agents}
                    selectedAgentId={selectedAgentId}
                    onSelect={(id) =>
                      setSelectedAgentId((cur) => (cur === id ? null : id))
                    }
                  />
                </div>

                <div className="flex min-h-0 flex-col gap-4">
                  <div className="h-64">
                    <LogPanel
                      logs={state.logs}
                      filterAgentId={selectedAgentId}
                      onClearFilter={() => setSelectedAgentId(null)}
                    />
                  </div>
                  <div className="h-72">
                    <DiffViewer diffs={state.diffs} />
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-4">
                <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  Demo controls (mock only — force a status chip)
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={demoAgent}
                    onChange={(e) => setDemoAgent(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
                    aria-label="Demo agent"
                  >
                    {state.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  {ALL_STATUSES.map((s) => (
                    <button
                      key={s}
                      onClick={() =>
                        handleRef.current?.forceStatus(demoAgent, s)
                      }
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 transition-all hover:bg-slate-700"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
