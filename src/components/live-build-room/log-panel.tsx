"use client";

/**
 * FORGE — Terminal/log panel (Live Build Room).
 *
 * Phase 4: Renders streamed log lines with per-level coloring and
 * auto-scrolls to the newest line. Optionally filtered to a single
 * agent (clicking a card in the agent rail).
 */
import { useEffect, useRef } from "react";
import type { MockLogLine } from "@/lib/mock-build-simulator";

const LEVEL_COLOR: Record<MockLogLine["level"], string> = {
  info: "text-slate-300",
  debug: "text-slate-500",
  warn: "text-amber-300",
  error: "text-red-400 font-semibold",
};

const LEVEL_TAG: Record<MockLogLine["level"], string> = {
  info: "INFO",
  debug: "DBUG",
  warn: "WARN",
  error: "ERR!",
};

function formatTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString(undefined, {
    hour12: false,
    minute: "2-digit",
    second: "2-digit",
  });
}

export function LogPanel({
  logs,
  filterAgentId,
  onClearFilter,
}: {
  logs: MockLogLine[];
  filterAgentId: string | null;
  onClearFilter: () => void;
}) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const filtered = filterAgentId
    ? logs.filter((l) => l.agentId === filterAgentId)
    : logs;

  // Auto-scroll to the newest line as logs stream in.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [logs.length]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/90">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/70" />
          </span>
          <span className="font-mono text-xs font-semibold text-slate-400">
            forge://build.log
          </span>
          {filterAgentId ? (
            <button
              onClick={onClearFilter}
              className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-300 transition-all hover:bg-indigo-500/20"
            >
              filtered ✕
            </button>
          ) : null}
        </div>
        <span className="font-mono text-[10px] text-slate-600">
          {filtered.length} lines
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed">
        {filtered.length === 0 ? (
          <p className="text-slate-600">$ waiting for agent output…</p>
        ) : (
          filtered.map((line) => (
            <div key={line.id} className="flex gap-2 whitespace-pre-wrap">
              <span className="shrink-0 text-slate-600">
                {formatTime(line.timestamp)}
              </span>
              <span
                className={`w-10 shrink-0 ${LEVEL_COLOR[line.level]}`}
              >{`[${LEVEL_TAG[line.level]}]`}</span>
              <span className="shrink-0 text-indigo-400/80">
                {line.agentName.replace(" Agent", "")}
              </span>
              <span className={LEVEL_COLOR[line.level]}>{line.message}</span>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
