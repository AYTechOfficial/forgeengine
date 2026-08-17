"use client";

/**
 * FORGE — Public gallery (Phase 11).
 *
 * Projects their owners opted into. Signed-in users can fork any
 * listed project into their own workspace.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  collection,
  onSnapshot,
  orderBy,
  query,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useForgeAuth } from "@/lib/auth-context";
import { forkProjectAction } from "@/lib/phase11-client";
import type { ForgeProject } from "@/types";

export default function GalleryPage() {
  const { user, loading } = useForgeAuth();
  const [projects, setProjects] = useState<ForgeProject[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [forking, setForking] = useState<string | null>(null);
  const [forkResult, setForkResult] = useState<{
    sourceId: string;
    newId: string;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, "projects"),
      where("isPublic", "==", true),
      orderBy("createdAt", "desc"),
    );
    const unsub: Unsubscribe = onSnapshot(
      q,
      (snap) => {
        const toMs = (v: unknown): number =>
          typeof v === "number"
            ? v
            : ((v as { toMillis?: () => number })?.toMillis?.() ?? 0);
        setProjects(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown> & {
              ownerName?: string;
            };
            return {
              id: d.id,
              ownerUid: String(data.ownerUid ?? ""),
              name: String(data.name ?? "Untitled"),
              prompt: String(data.prompt ?? ""),
              tier: (data.tier as ForgeProject["tier"]) ?? "fast",
              status: (data.status as ForgeProject["status"]) ?? "draft",
              createdAt: toMs(data.createdAt),
              updatedAt: toMs(data.updatedAt),
              ownerName: data.ownerName,
            } as ForgeProject & { ownerName?: string };
          }),
        );
        setError(null);
      },
      (err) => setError(err.message),
    );
    return unsub;
  }, [user]);

  async function fork(id: string) {
    if (forking) return;
    setForking(id);
    try {
      const result = await forkProjectAction(id);
      setForkResult({ sourceId: id, newId: result.projectId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fork failed.");
    } finally {
      setForking(null);
    }
  }

  return (
    <div className="relative z-10 mx-auto min-h-screen w-full max-w-6xl px-6 py-8">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-400/30 bg-gradient-to-br from-violet-500/20 to-cyan-400/10">
            <span className="gradient-text text-lg font-black">F</span>
          </div>
          <span className="gradient-text text-xl font-extrabold tracking-[0.3em]">
            FORGE
          </span>
        </div>
        <Link href="/dashboard" className="btn-ghost !py-1.5 !text-xs">
          ← My projects
        </Link>
      </header>

      <h1 className="mb-1 text-3xl font-bold tracking-tight text-white">
        Public <span className="gradient-text">gallery</span>
      </h1>
      <p className="label-caps mb-8">
        Builds their makers shared with the world
      </p>

      {error ? (
        <p className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : projects.length === 0 ? (
        <div className="glass flex flex-col items-center justify-center py-24 text-center">
          <div className="pulse-ring mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/30 bg-violet-500/10">
            <span className="gradient-text text-xl font-black">✦</span>
          </div>
          <h2 className="mb-1 text-lg font-semibold text-slate-200">
            Nothing shared yet
          </h2>
          <p className="max-w-sm text-sm text-slate-500">
            Opt one of your projects into the gallery from its build room to see
            it here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project, i) => {
            const owner = (project as ForgeProject & { ownerName?: string })
              .ownerName;
            return (
              <div
                key={project.id}
                className="glass glass-hover materialize flex flex-col p-5"
                style={{ animationDelay: `${Math.min(i, 8) * 70}ms` }}
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <h3 className="min-w-0 truncate text-base font-semibold text-slate-100">
                    {project.name}
                  </h3>
                  <span className="mono shrink-0 rounded-full border border-slate-700/60 bg-slate-900/70 px-2 py-0.5 text-[10px] text-slate-400 uppercase">
                    {project.tier}
                  </span>
                </div>
                <p className="mb-4 line-clamp-3 flex-1 text-sm leading-relaxed text-slate-400">
                  {project.prompt || "No prompt"}
                </p>
                <div className="mb-3 flex items-center justify-between text-[11px] text-slate-600">
                  <span>by {owner ?? "a FORGE builder"}</span>
                  <span className="mono uppercase">{project.status}</span>
                </div>
                {forkResult?.sourceId === project.id ? (
                  <Link
                    href={`/projects/${forkResult.newId}`}
                    className="btn-primary text-center"
                  >
                    Open your fork →
                  </Link>
                ) : (
                  <button
                    onClick={() => fork(project.id)}
                    disabled={forking === project.id}
                    className="btn-primary"
                  >
                    {forking === project.id ? "Forking…" : "⑂ Fork this build"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
