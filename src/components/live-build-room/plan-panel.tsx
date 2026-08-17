"use client";

/**
 * FORGE — Build-plan panel (Live Build Room). Phase 6.
 *
 * Renders the Lead Agent's REAL plan (project name, summary, stack,
 * features, files, per-agent tasks). Replaces the Phase 4 mock
 * plan.json as the room's source of truth.
 */
import type { ForgeBuildPlan } from "@/types";

const ROLE_LABEL: Record<string, string> = {
  frontend: "Frontend",
  backend: "Backend",
  "ui-design": "UI/Design",
  feature: "Feature",
  qa: "QA",
  devops: "DevOps",
};

export function PlanPanel({
  plan,
  testMode,
  plannedAt,
}: {
  plan: ForgeBuildPlan;
  testMode: boolean;
  plannedAt: number | null;
}) {
  const tasksByRole = new Map<string, ForgeBuildPlan["tasks"]>();
  for (const task of plan.tasks) {
    const list = tasksByRole.get(task.agentRole) ?? [];
    list.push(task);
    tasksByRole.set(task.agentRole, list);
  }

  return (
    <div className="rounded-2xl border border-indigo-500/25 bg-slate-900/60 p-5 backdrop-blur-xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
            ✓ Lead Agent plan
          </span>
          <span className="text-[11px] text-slate-500">
            {plannedAt
              ? new Date(plannedAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : null}
          </span>
        </div>
        {testMode ? (
          <span className="rounded-full border border-amber-500/50 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-300 uppercase">
            ⚠ PLAN_TEST_MODE — not a real model output
          </span>
        ) : null}
      </div>

      <div className="mb-4">
        <h3 className="mb-1 text-lg font-bold text-white">
          {plan.projectName}
        </h3>
        <p className="text-sm leading-relaxed text-slate-400">{plan.summary}</p>
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {plan.stack.map((tech) => (
          <span
            key={tech}
            className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 font-mono text-[10px] text-slate-300"
          >
            {tech}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Features ({plan.features.length})
          </p>
          <ul className="space-y-1.5">
            {plan.features.map((f) => (
              <li
                key={f.name}
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2"
              >
                <span className="text-xs font-semibold text-slate-200">
                  {f.name}
                </span>
                <span className="block text-[11px] text-slate-500">
                  {f.description}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Files ({plan.files.length})
          </p>
          <ul className="space-y-1">
            {plan.files.map((f) => (
              <li
                key={f.path}
                className="flex items-baseline justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5"
              >
                <span className="truncate font-mono text-[11px] text-indigo-300">
                  {f.path}
                </span>
                <span className="shrink-0 truncate text-[10px] text-slate-600">
                  {f.purpose}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-4">
        <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
          Sub-agent task assignments
        </p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {[...tasksByRole.entries()].map(([role, tasks]) => (
            <div
              key={role}
              className="rounded-lg border border-slate-800 bg-slate-900/70 p-3"
            >
              <p className="mb-1.5 text-[10px] font-bold tracking-wider text-indigo-400 uppercase">
                {ROLE_LABEL[role] ?? role}
              </p>
              {tasks.map((t, i) => (
                <div key={i} className="mb-1.5 last:mb-0">
                  <p className="text-xs font-semibold text-slate-200">
                    {t.title}
                    {t.dependencies.length > 0 ? (
                      <span className="ml-1 font-normal text-slate-600">
                        (after {t.dependencies.join(", ")})
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[11px] leading-snug text-slate-500">
                    {t.description}
                  </p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
