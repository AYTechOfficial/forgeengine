"use client";

/**
 * FORGE — Dashboard (protected).
 *
 * Phase 3: Real project dashboard. Shows a grid of the signed-in
 * user's project cards with create / rename / delete, an empty state,
 * and real-time updates via Firestore onSnapshot.
 * Phase 4: the "New project" dialog is a prompt composer — it
 * captures name, prompt, and effort tier, then navigates to the
 * project's Live Build Room (mock simulation).
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForgeAuth } from "@/lib/auth-context";
import {
  createProject,
  deleteProject,
  renameProject,
  subscribeToUserProjects,
} from "@/lib/projects";
import type { BuildTier, ForgeProject, ProjectStatus } from "@/types";
import { CreditMeter } from "@/components/credit-meter";

const STATUS_STYLES: Record<ProjectStatus, string> = {
  draft: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  planning: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  building: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  testing: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  ready: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  published: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  error: "bg-red-500/10 text-red-400 border-red-500/20",
};

export default function DashboardPage() {
  const { user, loading, signOutUser } = useForgeAuth();
  const router = useRouter();

  const [projects, setProjects] = useState<ForgeProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);

  // Create dialog state (Phase 4 prompt composer)
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [newTier, setNewTier] = useState<BuildTier>("fast");
  const [createPending, setCreatePending] = useState(false);

  // Rename dialog state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renamePending, setRenamePending] = useState(false);

  // Delete confirmation state
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  const newNameInputRef = useRef<HTMLInputElement>(null);

  // Redirect to login if auth resolves to no user.
  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login?redirect=/dashboard");
    }
  }, [loading, user, router]);

  // Subscribe to the user's projects in real time.
  // projectsLoading starts true; the subscription callback flips it
  // to false on first data/error, so no synchronous setState is
  // needed inside the effect.
  useEffect(() => {
    if (!user) return;
    const unsubscribe = subscribeToUserProjects(
      user.uid,
      (data) => {
        setProjects(data);
        setProjectsLoading(false);
        setProjectsError(null);
      },
      (err) => {
        setProjectsError(err.message);
        setProjectsLoading(false);
      },
    );
    return unsubscribe;
  }, [user]);

  // Focus the create input when the dialog opens.
  useEffect(() => {
    if (creating) newNameInputRef.current?.focus();
  }, [creating]);

  // subscribeToUserProjects() already returns docs ordered by
  // createdAt desc, so no client-side sort is needed.
  async function handleCreate() {
    if (!user) return;
    setCreatePending(true);
    try {
      const id = await createProject(user.uid, {
        name: newName,
        prompt: newPrompt.trim() || undefined,
        tier: newTier,
      });
      setNewName("");
      setNewPrompt("");
      setNewTier("fast");
      setCreating(false);
      // Head straight into the project (Live Build Room entry).
      router.push(`/projects/${id}`);
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : "Create failed.");
      setCreatePending(false);
    }
  }

  async function handleRename() {
    if (!renamingId) return;
    setRenamePending(true);
    try {
      await renameProject(renamingId, renameValue);
      setRenamingId(null);
      setRenameValue("");
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : "Rename failed.");
    } finally {
      setRenamePending(false);
    }
  }

  async function handleDelete() {
    if (!deletingId) return;
    setDeletePending(true);
    try {
      await deleteProject(deletingId);
      setDeletingId(null);
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setDeletePending(false);
    }
  }

  if (loading) {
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
      <header className="z-10 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-400/30 bg-gradient-to-br from-violet-500/20 to-cyan-400/10 shadow-lg shadow-violet-500/20">
            <span className="gradient-text text-lg font-black">F</span>
          </div>
          <span className="gradient-text text-xl font-extrabold tracking-[0.3em]">
            FORGE
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <CreditMeter />
          <Link href="/gallery" className="btn-ghost !py-1.5 !text-xs">
            ✦ Gallery
          </Link>
          <div className="glass flex items-center gap-2 px-3 py-1.5 text-xs text-slate-300">
            {user.photoURL ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.photoURL}
                alt={user.displayName ?? "user avatar"}
                className="h-5 w-5 rounded-full"
              />
            ) : (
              <span className="h-5 w-5 rounded-full bg-slate-700" />
            )}
            <span className="font-mono text-slate-200">
              {user.displayName ?? user.email ?? "user"}
            </span>
          </div>
          <button
            onClick={() => signOutUser()}
            className="rounded-full border border-slate-800 bg-slate-900/80 px-4 py-1.5 text-xs font-semibold text-slate-300 backdrop-blur-md transition-all hover:border-slate-700 hover:bg-slate-800"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Main */}
      <main className="z-10 mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Your <span className="gradient-text">projects</span>
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Create, rename, and delete projects. Real-time synced with
              Firestore.
            </p>
          </div>
          <button
            onClick={() => setCreating(true)}
            className="btn-primary flex items-center gap-2"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 4v16m8-8H4"
              />
            </svg>
            New project
          </button>
        </div>

        {projectsError && (
          <p className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {projectsError}
          </p>
        )}

        {projectsLoading ? (
          <div className="flex items-center justify-center py-24 text-slate-500">
            <svg
              className="h-6 w-6 animate-spin text-indigo-400"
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
        ) : projects.length === 0 ? (
          /* Empty state */
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 py-24 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900 text-slate-500">
              <svg
                className="h-7 w-7"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z"
                />
              </svg>
            </div>
            <h2 className="mb-1 text-lg font-semibold text-slate-200">
              No projects yet
            </h2>
            <p className="mb-6 max-w-sm text-sm text-slate-500">
              Create your first project to start building with the FORGE agent
              team.
            </p>
            <button
              onClick={() => setCreating(true)}
              className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-4 py-2 text-sm font-semibold text-indigo-300 transition-all hover:border-indigo-500/60 hover:bg-indigo-500/20"
            >
              Create your first project
            </button>
          </div>
        ) : (
          /* Project grid */
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project, i) => (
              <div
                key={project.id}
                className="glass glass-hover materialize group relative flex flex-col p-5"
                style={{ animationDelay: `${Math.min(i, 8) * 70}ms` }}
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <Link
                    href={`/projects/${project.id}`}
                    className="min-w-0 flex-1"
                  >
                    <h3 className="truncate text-base font-semibold text-slate-100 group-hover:text-white">
                      {project.name}
                    </h3>
                  </Link>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase ${STATUS_STYLES[project.status]}`}
                  >
                    {project.status}
                  </span>
                </div>

                {project.prompt ? (
                  <p className="mb-4 line-clamp-2 text-sm text-slate-400">
                    {project.prompt}
                  </p>
                ) : (
                  <p className="mb-4 text-sm text-slate-600 italic">
                    No prompt yet
                  </p>
                )}

                <div className="mt-auto flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {new Date(project.createdAt).toLocaleDateString(undefined, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                  <span className="font-mono uppercase">{project.tier}</span>
                </div>

                {/* Hover actions */}
                <div className="mt-3 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    onClick={() => {
                      setRenamingId(project.id);
                      setRenameValue(project.name);
                    }}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 transition-all hover:bg-slate-700"
                  >
                    Rename
                  </button>
                  <button
                    onClick={() => setDeletingId(project.id)}
                    className="flex-1 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 transition-all hover:bg-red-500/20"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <footer className="z-10 w-full border-t border-slate-900 py-6 text-center text-xs text-slate-600">
        FORGE Engine &copy; {new Date().getFullYear()} — Phase 4
      </footer>

      {/* Create dialog (Phase 4: prompt composer) */}
      {creating && (
        <Dialog onClose={() => !createPending && setCreating(false)}>
          <h2 className="mb-1 text-lg font-bold text-white">New project</h2>
          <p className="mb-4 text-sm text-slate-400">
            Name it, describe what to build, and pick an effort tier.
          </p>
          <input
            ref={newNameInputRef}
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !createPending) handleCreate();
            }}
            placeholder="My awesome app"
            className="mb-3 w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500"
          />
          <textarea
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="Optional now: describe what the agent team should build… (you can also add it on the project page)"
            rows={3}
            className="mb-3 w-full resize-none rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm leading-relaxed text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500"
          />
          <div className="mb-4 flex gap-2">
            {(["fast", "max", "extra-effort"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setNewTier(t)}
                className={`flex-1 rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize transition-all ${
                  newTier === t
                    ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                    : "border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700"
                }`}
              >
                {t === "extra-effort" ? "Extra Effort" : t}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setCreating(false)}
              disabled={createPending}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-700 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              onClick={handleCreate}
              disabled={createPending}
              className="rounded-lg border border-indigo-500/40 bg-indigo-500/20 px-4 py-2 text-sm font-semibold text-indigo-200 transition-all hover:bg-indigo-500/30 disabled:opacity-60"
            >
              {createPending ? "Creating…" : "Create & open"}
            </button>
          </div>
        </Dialog>
      )}

      {/* Rename dialog */}
      {renamingId && (
        <Dialog onClose={() => !renamePending && setRenamingId(null)}>
          <h2 className="mb-1 text-lg font-bold text-white">Rename project</h2>
          <p className="mb-4 text-sm text-slate-400">Enter a new name.</p>
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !renamePending) handleRename();
            }}
            autoFocus
            className="mb-4 w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500"
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setRenamingId(null)}
              disabled={renamePending}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-700 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              onClick={handleRename}
              disabled={renamePending}
              className="rounded-lg border border-indigo-500/40 bg-indigo-500/20 px-4 py-2 text-sm font-semibold text-indigo-200 transition-all hover:bg-indigo-500/30 disabled:opacity-60"
            >
              {renamePending ? "Saving…" : "Save"}
            </button>
          </div>
        </Dialog>
      )}

      {/* Delete confirmation */}
      {deletingId && (
        <Dialog onClose={() => !deletePending && setDeletingId(null)}>
          <h2 className="mb-1 text-lg font-bold text-white">Delete project?</h2>
          <p className="mb-4 text-sm text-slate-400">
            This permanently removes the project. This action cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setDeletingId(null)}
              disabled={deletePending}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-700 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              onClick={handleDelete}
              disabled={deletePending}
              className="rounded-lg border border-red-500/40 bg-red-500/20 px-4 py-2 text-sm font-semibold text-red-200 transition-all hover:bg-red-500/30 disabled:opacity-60"
            >
              {deletePending ? "Deleting…" : "Delete"}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Small modal wrapper used by the create/rename/delete dialogs. */
function Dialog({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 px-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
