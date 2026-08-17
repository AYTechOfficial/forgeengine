"use client";

/**
 * FORGE — Agent org-chart rail (Live Build Room).
 *
 * Phase 4: Renders the Lead Agent above its six sub-agents with a
 * connector line. Each card shows the agent's role, current task,
 * animated status chip, per-agent progress, and assigned files.
 * Clicking a card selects the agent in the log panel.
 */
import type { MockAgent } from "@/lib/mock-build-simulator";
import { StatusChip } from "./status-chip";

const ROLE_INITIALS: Record<string, string> = {
  lead: "LD",
  backend: "BE",
  frontend: "FE",
  "ui-design": "UI",
  feature: "FT",
  qa: "QA",
  devops: "DO",
};

function AgentCard({
  agent,
  active,
  onSelect,
}: {
  agent: MockAgent;
  active: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      onClick={() => onSelect(agent.id)}
      className={`w-full rounded-xl border p-3 text-left backdrop-blur-sm transition-all ${
        active
          ? "border-indigo-500/60 bg-indigo-500/10 shadow-lg shadow-indigo-500/10"
          : "border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900"
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold ${
              agent.role === "lead"
                ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                : "border-slate-700 bg-slate-800 text-slate-400"
            }`}
          >
            {ROLE_INITIALS[agent.role] ?? "??"}
          </span>
          <span
            className={`truncate text-xs font-semibold ${
              agent.role === "lead" ? "text-indigo-200" : "text-slate-200"
            }`}
          >
            {agent.name}
          </span>
        </div>
        <StatusChip status={agent.status} />
      </div>
      <p
        className="mb-2 truncate text-[11px] text-slate-500"
        title={agent.task}
      >
        {agent.task}
      </p>
      <div className="mb-2 h-1 overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-400 transition-all duration-700"
          style={{ width: `${agent.progress}%` }}
        />
      </div>
      <p
        className="truncate font-mono text-[10px] text-slate-600"
        title={agent.files.join(", ")}
      >
        {agent.files.join(" · ")}
      </p>
    </button>
  );
}

export function AgentRail({
  agents,
  selectedAgentId,
  onSelect,
}: {
  agents: MockAgent[];
  selectedAgentId: string | null;
  onSelect: (id: string) => void;
}) {
  const lead = agents.find((a) => a.role === "lead");
  const subs = agents.filter((a) => a.role !== "lead");

  return (
    <div className="flex flex-col gap-3">
      {lead ? (
        <AgentCard
          agent={lead}
          active={selectedAgentId === lead.id}
          onSelect={onSelect}
        />
      ) : null}
      {/* Connector from lead to the sub-agent column */}
      <div className="ml-6 h-3 w-px bg-slate-800" />
      <div className="ml-3 flex flex-col gap-3 border-l border-slate-800 pl-3">
        {subs.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            active={selectedAgentId === agent.id}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}
