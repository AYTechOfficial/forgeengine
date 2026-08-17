"use client";

/**
 * FORGE — Planning phase (Live Build Room). Phase 6.
 *
 * Calls the REAL `planProject` callable (Lead Agent via the model
 * router), then persists the validated plan to the project doc. The
 * room re-renders with the plan through the realtime subscription.
 * Failures surface a readable error with a Retry button — the UI
 * never crashes on malformed output (the function already retried
 * once server-side).
 */
import { useEffect, useRef, useState } from "react";
import { requestProjectPlan, savePlanToProject } from "@/lib/plan";
import { autoCheckpoint } from "@/lib/phase11-client";
import type { ForgeProject } from "@/types";

export function PlanningPhase({
  project,
  onPlanned,
}: {
  project: ForgeProject;
  onPlanned: () => void;
}) {
  const [phase, setPhase] = useState<"idle" | "calling" | "saving">("idle");
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<number | null>(null);
  const pending = phase !== "idle";
  const startedRef = useRef(false);

  async function run() {
    setError(null);
    setAttempts(null);
    setPhase("calling");
    try {
      const result = await requestProjectPlan({
        prompt: project.prompt,
        tier: project.tier,
      });
      setPhase("saving");
      await savePlanToProject(project.id, result.plan, {
        attempts: result.attempts,
        testMode: result.testMode,
      });
      setPhase("idle");
      await autoCheckpoint(project.id, "after planning");
      onPlanned();
    } catch (err) {
      setPhase("idle");
      const message =
        err instanceof Error ? err.message : "Planning failed unexpectedly.";
      setError(message);
      // Surface how many attempts the Lead Agent made, when the
      // error carries the structured details.
      const detail = (err as { details?: { attempts?: unknown[] } }).details;
      if (detail?.attempts) setAttempts(detail.attempts.length);
    }
  }

  // Auto-start planning once on mount (the room opens → Lead Agent
  // plans). The ref guard keeps React strict-mode double-invoke safe.
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="rounded-2xl border border-indigo-500/25 bg-slate-900/60 p-6 backdrop-blur-xl">
      <div className="flex items-center gap-3">
        <span className="relative flex h-3 w-3">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-75" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-indigo-500" />
        </span>
        <h3 className="text-base font-bold text-white">
          Lead Agent is planning your build
        </h3>
      </div>
      <p className="mt-2 text-sm text-slate-500">
        {phase === "calling"
          ? "Calling the model router (GLM-5.2 → NVIDIA NIM → OpenRouter)…"
          : phase === "saving"
            ? "Valid plan received — saving to the project…"
            : "Preparing…"}
      </p>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-gradient-to-r from-indigo-500 to-purple-500" />
      </div>

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="mb-1 text-sm font-semibold text-red-200">
            Planning failed
          </p>
          <p className="font-mono text-xs leading-relaxed text-red-300">
            {error}
          </p>
          {attempts !== null ? (
            <p className="mt-1 text-[11px] text-red-400/80">
              Lead Agent attempts used: {attempts}
            </p>
          ) : null}
          <button
            onClick={run}
            disabled={pending}
            className="mt-3 rounded-lg border border-red-500/40 bg-red-500/15 px-4 py-1.5 text-xs font-semibold text-red-200 transition-all hover:bg-red-500/25 disabled:opacity-50"
          >
            Retry planning
          </button>
        </div>
      ) : null}
    </div>
  );
}
