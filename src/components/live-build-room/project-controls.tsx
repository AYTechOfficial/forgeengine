"use client";

/**
 * FORGE — Project controls (Phase 11): checkpoints/rollback,
 * gallery opt-in, and forking — compact panel under the room.
 */
import { useEffect, useState } from "react";
import { useForgeAuth } from "@/lib/auth-context";
import {
  forkProjectAction,
  rollbackToCheckpointAction,
  saveCheckpointAction,
  setProjectVisibilityAction,
  subscribeCheckpoints,
  type CheckpointView,
} from "@/lib/phase11-client";
import type { ForgeProject } from "@/types";

export function ProjectControls({ project }: { project: ForgeProject }) {
  const { user } = useForgeAuth();
  const [checkpoints, setCheckpoints] = useState<CheckpointView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isPublic, setIsPublic] = useState(false);

  useEffect(() => {
    return subscribeCheckpoints(project.id, setCheckpoints, () => {});
  }, [project.id]);

  async function act(key: string, fn: () => Promise<string>) {
    if (busy) return;
    setBusy(key);
    setMessage(null);
    try {
      setMessage(await fn());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="glass flex flex-col gap-3 p-5">
      <p className="label-caps">Project controls</p>
      <div className="flex flex-wrap gap-2">
        <button
          className="btn-ghost !text-xs"
          disabled={busy !== null}
          onClick={() =>
            act("cp", async () => {
              await saveCheckpointAction(project.id);
              return "Checkpoint saved.";
            })
          }
        >
          {busy === "cp" ? "Saving…" : "◈ Save checkpoint"}
        </button>
        <button
          className="btn-ghost !text-xs"
          disabled={busy !== null || !user}
          onClick={() =>
            act("fork", async () => {
              const r = await forkProjectAction(project.id);
              return `Forked → ${r.projectId.slice(0, 10)}… (open it from your dashboard)`;
            })
          }
        >
          {busy === "fork" ? "Forking…" : "⑂ Fork project"}
        </button>
        <button
          className="btn-ghost !text-xs"
          disabled={busy !== null}
          onClick={() =>
            act("vis", async () => {
              const next = !isPublic;
              await setProjectVisibilityAction(project.id, next);
              setIsPublic(next);
              return next
                ? "Added to the public gallery."
                : "Removed from the gallery.";
            })
          }
        >
          {busy === "vis" ? "Updating…" : isPublic ? "🔓 Public" : "🔒 Private"}
        </button>
      </div>

      {checkpoints.length > 0 ? (
        <div>
          <p className="label-caps mb-2">
            Checkpoints — click to roll back (a pre-rollback snapshot is kept)
          </p>
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {checkpoints.map((cp) => (
              <button
                key={cp.id}
                disabled={busy !== null}
                onClick={() =>
                  act(`rb-${cp.id}`, async () => {
                    await rollbackToCheckpointAction(project.id, cp.id);
                    return `Rolled back to “${cp.label}”.`;
                  })
                }
                className="flex w-full items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-1.5 text-left transition-colors hover:border-violet-500/40"
              >
                <span className="truncate text-[11px] text-slate-300">
                  {cp.label}
                </span>
                <span className="mono shrink-0 pl-2 text-[10px] text-slate-600">
                  {cp.status}
                  {busy === `rb-${cp.id}` ? " · restoring…" : ""}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-slate-600">
          No checkpoints yet — they also save automatically after planning and
          team runs.
        </p>
      )}

      {message ? (
        <p className="rounded-lg border border-violet-500/25 bg-violet-500/10 px-3 py-2 text-[11px] text-violet-200">
          {message}
        </p>
      ) : null}
    </div>
  );
}
