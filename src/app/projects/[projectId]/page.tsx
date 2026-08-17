"use client";

/**
 * FORGE — Project detail / Live Build Room (protected).
 *
 * Phase 3: loads the project doc in real time; ownership enforced
 * client-side (defense-in-depth) and by Firestore rules.
 * Phase 4: projects without a prompt show the prompt composer
 * (writes prompt + tier to the doc); projects with a prompt show the
 * Live Build Room, driven by the clearly-labeled MOCK simulator —
 * no real model calls until Phase 6.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useForgeAuth } from "@/lib/auth-context";
import { LiveBuildRoom } from "@/components/live-build-room/live-build-room";
import { PromptComposer } from "@/components/prompt-composer";
import type { ForgeProject } from "@/types";

export default function ProjectDetailPage() {
  const params = useParams<{ projectId: string }>();
  const projectId = params.projectId;
  const router = useRouter();
  const { user, loading } = useForgeAuth();

  const [project, setProject] = useState<ForgeProject | null>(null);
  const [projectLoading, setProjectLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Redirect to login if unauthenticated.
  useEffect(() => {
    if (!loading && !user) {
      router.replace(`/login?redirect=/projects/${projectId}`);
    }
  }, [loading, user, router, projectId]);

  // Subscribe to the single project doc in real time.
  // projectLoading starts true; the snapshot callback flips it to
  // false on first data/error, so no synchronous setState is needed
  // inside the effect.
  useEffect(() => {
    if (!user || !projectId) return;
    const unsubscribe = onSnapshot(
      doc(db, "projects", projectId),
      (snapshot) => {
        if (!snapshot.exists()) {
          setProject(null);
          setError("Project not found or you do not have access.");
          setProjectLoading(false);
          return;
        }
        const data = snapshot.data() as Omit<ForgeProject, "id"> & {
          createdAtMs?: number;
          updatedAtMs?: number;
        };
        // Enforce ownership client-side as a defense-in-depth check;
        // the Firestore rules are the real gate.
        if (data.ownerUid !== user.uid) {
          setProject(null);
          setError("Project not found or you do not have access.");
          setProjectLoading(false);
          return;
        }
        // Firestore Timestamps come back as objects with .toMillis();
        // null means a serverTimestamp is still pending (offline /
        // local write) — fall back to the numeric mirror.
        const toMs = (v: unknown, mirror: number | undefined): number => {
          if (typeof v === "number") return v;
          if (
            v &&
            typeof (v as { toMillis?: () => number }).toMillis === "function"
          ) {
            return (v as { toMillis: () => number }).toMillis();
          }
          return mirror ?? 0;
        };
        setProject({
          id: snapshot.id,
          ownerUid: data.ownerUid,
          name: data.name,
          prompt: data.prompt,
          tier: data.tier,
          status: data.status,
          createdAt: toMs(data.createdAt, data.createdAtMs),
          updatedAt: toMs(data.updatedAt, data.updatedAtMs),
          plan: data.plan ?? null,
          plannedAt: data.plannedAt ?? null,
          planTestMode: data.planTestMode ?? false,
          teamSummary: data.teamSummary ?? null,
          repoUrl: data.repoUrl ?? null,
          prUrl: data.prUrl ?? null,
          repoBranch: data.repoBranch ?? null,
          publishedAt: data.publishedAt ?? null,
          deployUrl: data.deployUrl ?? null,
          deployProvider: data.deployProvider ?? null,
          deployedAt: data.deployedAt ?? null,
          deployState:
            (data.deployState as ForgeProject["deployState"]) ?? null,
        });
        setError(null);
        setProjectLoading(false);
      },
      (err) => {
        // A rules rejection (e.g. nonexistent or foreign doc) surfaces
        // as a permission error; show the friendly message instead of
        // the raw SDK/emulator text.
        const permissionDenied =
          err.message.toLowerCase().includes("permission") ||
          (err as { code?: string }).code === "permission-denied";
        setError(
          permissionDenied
            ? "Project not found or you do not have access."
            : err.message,
        );
        setProjectLoading(false);
      },
    );
    return unsubscribe;
  }, [user, projectId]);

  if (loading || projectLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        <svg
          className="h-8 w-8 animate-spin text-indigo-400"
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
          />
        </svg>
      </div>
    );
  }

  if (!user) return null; // redirect in flight

  return (
    <div className="relative flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <div className="pointer-events-none absolute top-1/4 left-1/2 h-[300px] w-[600px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-indigo-600/30 to-purple-600/30 blur-[120px]" />

      {/* Header */}
      <header className="z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 p-[1px] shadow-lg shadow-indigo-500/20">
            <div className="flex h-full w-full items-center justify-center rounded-[11px] bg-slate-950 bg-gradient-to-r from-indigo-400 to-pink-400 bg-clip-text text-lg font-black text-transparent">
              F
            </div>
          </div>
          <span className="bg-gradient-to-r from-white via-slate-200 to-slate-400 bg-clip-text text-xl font-bold tracking-tight text-transparent">
            FORGE
          </span>
        </div>
        <Link
          href="/dashboard"
          className="rounded-full border border-slate-800 bg-slate-900/80 px-4 py-1.5 text-xs font-semibold text-slate-300 backdrop-blur-md transition-all hover:border-slate-700 hover:bg-slate-800"
        >
          ← Back to dashboard
        </Link>
      </header>

      {/* Main */}
      <main
        className={`z-10 mx-auto w-full flex-1 px-6 py-8 ${
          project && !error && project.prompt ? "max-w-7xl" : "max-w-4xl"
        }`}
      >
        {error ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-8 text-center">
            <h1 className="mb-2 text-xl font-bold text-red-200">{error}</h1>
            <Link
              href="/dashboard"
              className="text-sm text-indigo-300 hover:underline"
            >
              Return to dashboard
            </Link>
          </div>
        ) : project ? (
          <div>
            {project.prompt ? (
              /* ── Live Build Room (Phase 4: mock simulation) ── */
              <LiveBuildRoom project={project} />
            ) : (
              /* ── Prompt composer entry point ── */
              <>
                <div className="mb-6">
                  <div className="mb-2 flex items-center gap-3">
                    <h1 className="text-3xl font-bold text-white">
                      {project.name}
                    </h1>
                    <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[10px] font-semibold text-slate-300 uppercase">
                      {project.status}
                    </span>
                  </div>
                  <p className="text-sm text-slate-500">
                    Created{" "}
                    {new Date(project.createdAt).toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </p>
                </div>
                <PromptComposer project={project} onError={setError} />
              </>
            )}
          </div>
        ) : null}
      </main>

      <footer className="z-10 w-full border-t border-slate-900 py-6 text-center text-xs text-slate-600">
        FORGE Engine &copy; {new Date().getFullYear()} — Phase 4
      </footer>
    </div>
  );
}
