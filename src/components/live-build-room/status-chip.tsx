"use client";

/**
 * FORGE — Animated agent status chip (Live Build Room).
 *
 * Phase 4: Purely presentational. Every AgentStatus gets a visually
 * distinct color + motion cue:
 *   planning — pulsing blue dot
 *   coding   — shimmering amber
 *   testing  — pulsing purple
 *   done     — steady green with a check
 *   blocked  — blinking amber ring
 *   error    — red with a flashing dot
 */
import type { AgentStatus } from "@/types";

const STYLES: Record<
  AgentStatus,
  { label: string; chip: string; dot: string; icon: string }
> = {
  planning: {
    label: "Planning",
    chip: "border-blue-400/40 bg-blue-500/10 text-blue-200 shadow-[0_0_14px_-4px_rgba(96,165,250,0.5)]",
    dot: "bg-blue-400 animate-pulse",
    icon: "",
  },
  coding: {
    label: "Coding",
    chip: "border-amber-400/40 bg-amber-500/10 text-amber-200 shadow-[0_0_14px_-4px_rgba(251,191,36,0.5)]",
    dot: "bg-amber-400 animate-ping",
    icon: "",
  },
  testing: {
    label: "Testing",
    chip: "border-fuchsia-400/40 bg-fuchsia-500/10 text-fuchsia-200 shadow-[0_0_14px_-4px_rgba(232,121,249,0.5)]",
    dot: "bg-fuchsia-400 animate-pulse",
    icon: "",
  },
  done: {
    label: "Done",
    chip: "border-emerald-400/40 bg-emerald-500/10 text-emerald-200 shadow-[0_0_14px_-4px_rgba(52,211,153,0.5)]",
    dot: "bg-emerald-400",
    icon: "✓",
  },
  blocked: {
    label: "Blocked",
    chip: "border-orange-500/40 bg-orange-500/10 text-orange-300 animate-[chipblink_1.2s_ease-in-out_infinite]",
    dot: "bg-orange-400 animate-pulse",
    icon: "⏸",
  },
  error: {
    label: "Error",
    chip: "border-red-500/40 bg-red-500/10 text-red-300 animate-[chipblink_0.8s_ease-in-out_infinite]",
    dot: "bg-red-400 animate-ping",
    icon: "✕",
  },
  cancelling: {
    label: "Cancelling",
    chip: "border-slate-500/40 bg-slate-500/10 text-slate-300",
    dot: "bg-slate-400 animate-pulse",
    icon: "…",
  },
  cancelled: {
    label: "Cancelled",
    chip: "border-slate-600/40 bg-slate-800/60 text-slate-400",
    dot: "bg-slate-500",
    icon: "■",
  },
};

export function StatusChip({ status }: { status: AgentStatus }) {
  const s = STYLES[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${s.chip}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.icon ? <span aria-hidden>{s.icon}</span> : null}
      {s.label}
    </span>
  );
}
