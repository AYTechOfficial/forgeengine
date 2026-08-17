"use client";

/**
 * FORGE — Overall build progress bar (Live Build Room).
 *
 * Phase 4: displays the mock run's weighted completion with a
 * shimmer while the run is active.
 */
import type { MockRunState } from "@/lib/mock-build-simulator";

const STATUS_LABEL: Record<MockRunState["overallStatus"], string> = {
  planning: "Planning",
  building: "Building",
  testing: "Testing",
  ready: "Ready",
  error: "Error",
};

const STATUS_COLOR: Record<MockRunState["overallStatus"], string> = {
  planning: "from-blue-500 to-indigo-500",
  building: "from-indigo-500 to-purple-500",
  testing: "from-purple-500 to-fuchsia-500",
  ready: "from-emerald-500 to-teal-500",
  error: "from-red-500 to-orange-500",
};

export function ProgressBar({ state }: { state: MockRunState }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold tracking-wider text-slate-400 uppercase">
          Overall progress
        </span>
        <span className="flex items-center gap-2">
          <span
            className={`rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-semibold text-slate-300`}
          >
            {STATUS_LABEL[state.overallStatus]}
          </span>
          <span className="font-mono text-slate-300">
            {state.overallProgress}%
          </span>
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full border border-slate-800 bg-slate-900">
        <div
          className={`h-full rounded-full transition-all duration-700 ease-out ${
            state.running
              ? "progress-energy"
              : "bg-gradient-to-r from-emerald-500 to-cyan-400"
          }`}
          style={{ width: `${state.overallProgress}%` }}
        />
      </div>
    </div>
  );
}
