"use client";

/**
 * FORGE — Diff viewer (Live Build Room).
 *
 * Phase 4: Lists file diffs produced by the (mock) agents. Left rail
 * shows files; the pane shows removed (−, red) and added (+, green)
 * lines in unified-diff style.
 */
import { useState } from "react";
import type { MockDiff } from "@/lib/mock-build-simulator";

export function DiffViewer({ diffs }: { diffs: MockDiff[] }) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const active = diffs.find((d) => d.path === selectedPath) ?? diffs[0] ?? null;

  return (
    <div className="flex h-full min-h-0 overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/90">
      {/* File list */}
      <div className="w-56 shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-900/60 p-2">
        <p className="px-2 pt-1 pb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
          Files changed ({diffs.length})
        </p>
        {diffs.length === 0 ? (
          <p className="px-2 text-xs text-slate-600 italic">No diffs yet</p>
        ) : (
          diffs.map((d) => (
            <button
              key={d.id}
              onClick={() => setSelectedPath(d.path)}
              className={`mb-1 block w-full truncate rounded-lg px-2 py-1.5 text-left font-mono text-[11px] transition-all ${
                active?.id === d.id
                  ? "border border-indigo-500/40 bg-indigo-500/10 text-indigo-200"
                  : "border border-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
              }`}
              title={d.path}
            >
              {d.path}
            </button>
          ))
        )}
      </div>

      {/* Diff pane */}
      <div className="min-w-0 flex-1 overflow-y-auto">
        {!active ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-600 italic">
            Diffs appear as agents write files
          </div>
        ) : (
          <div>
            <div className="sticky top-0 flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-4 py-2 backdrop-blur-sm">
              <span className="font-mono text-xs text-slate-300">
                {active.path}
              </span>
              <span className="font-mono text-[10px]">
                <span className="text-emerald-400">+{active.added.length}</span>{" "}
                <span className="text-red-400">−{active.removed.length}</span>
              </span>
            </div>
            <div className="p-2 font-mono text-[11px] leading-relaxed">
              {active.removed.map((line, i) => (
                <div
                  key={`r${i}`}
                  className="truncate rounded bg-red-500/10 px-2 text-red-300"
                  title={line}
                >
                  <span className="text-red-500 select-none">− </span>
                  {line}
                </div>
              ))}
              {active.added.map((line, i) => (
                <div
                  key={`a${i}`}
                  className="truncate rounded bg-emerald-500/10 px-2 text-emerald-300"
                  title={line}
                >
                  <span className="text-emerald-500 select-none">+ </span>
                  {line}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
