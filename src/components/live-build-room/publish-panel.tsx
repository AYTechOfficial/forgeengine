"use client";

/**
 * FORGE — Publish panel (Live Build Room). Phase 9.
 *
 * Two-STEP confirmation: the panel first shows exactly what will be
 * created (repo name, branch, per-agent commit plan) behind an
 * "Publish to GitHub" button; the user must then explicitly confirm
 * (or cancel) before ANY repo is created. After publication the
 * project shows the repo + PR links.
 */
import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { subscribeProjectAgents } from "@/lib/agent-client";
import type { ForgeAgentRun, ForgeProject } from "@/types";

interface PublishResult {
  repoUrl: string;
  prUrl: string;
  branch: string;
  login: string;
  commits: number;
}

export function PublishPanel({ project }: { project: ForgeProject }) {
  const [stage, setStage] = useState<"idle" | "review" | "publishing">("idle");
  const [repoName, setRepoName] = useState(
    `forge-${project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 30)}`,
  );
  const [isPrivate, setIsPrivate] = useState(true);
  const [result, setResult] = useState<PublishResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agents, setAgents] = useState<ForgeAgentRun[]>([]);

  useEffect(() => {
    return subscribeProjectAgents(project.id, setAgents, () => {});
  }, [project.id]);

  const ready = project.status === "ready" || project.status === "published";
  // Commit plan: agents with file output, in execution order.
  const commitPlan = agents.filter((a) => (a.diffs?.length ?? 0) > 0);

  async function confirmPublish() {
    setStage("publishing");
    setError(null);
    try {
      const callable = httpsCallable<
        {
          projectId: string;
          repoName: string;
          isPrivate: boolean;
          confirmed: boolean;
        },
        PublishResult
      >(functions, "publishToGithub");
      const res = await callable({
        projectId: project.id,
        repoName,
        isPrivate,
        confirmed: true,
      });
      setResult(res.data);
      setStage("idle");
    } catch (err) {
      setStage("idle");
      const message = err instanceof Error ? err.message : "Publish failed.";
      setError(
        message.includes("No GitHub token")
          ? "No GitHub token stored. Sign in with your real GitHub account (GitHub OAuth), then retry — the token is kept server-side."
          : message,
      );
    }
  }

  if (project.repoUrl) {
    return (
      <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/60 p-5 backdrop-blur-xl">
        <p className="mb-2 text-[10px] font-bold tracking-wider text-indigo-300 uppercase">
          ✦ Published
        </p>
        <p className="text-sm text-slate-300">
          Repository:{" "}
          <a
            href={project.repoUrl}
            target="_blank"
            rel="noreferrer"
            className="text-indigo-300 underline"
          >
            {project.repoUrl}
          </a>
        </p>
        {project.prUrl ? (
          <p className="text-sm text-slate-300">
            Pull request:{" "}
            <a
              href={project.prUrl}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-300 underline"
            >
              {project.prUrl}
            </a>
          </p>
        ) : null}
        <p className="mt-1 text-xs text-slate-600">
          Commit history mirrors each agent&apos;s build steps.
        </p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-4 text-center text-xs text-slate-500">
        Publishing unlocks when the team finishes and QA verifies the build
        (project status: {project.status}).
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-indigo-500/25 bg-slate-900/60 p-5 backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-indigo-300 uppercase">
          ◆ Publish to GitHub
        </span>
        {stage === "idle" ? (
          <button
            onClick={() => {
              setStage("review");
              setError(null);
            }}
            className="rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-4 py-2 text-xs font-semibold text-indigo-200 transition-all hover:bg-indigo-500/25"
          >
            Publish to GitHub →
          </button>
        ) : null}
      </div>

      {stage === "review" ? (
        <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
          <p className="mb-3 text-sm font-semibold text-white">
            Review before anything is created
          </p>
          <label className="mb-1 block text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Repository name
          </label>
          <input
            value={repoName}
            onChange={(e) => setRepoName(e.target.value)}
            className="mb-3 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <label className="mb-3 flex items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
            />
            Private repository
          </label>
          <p className="mb-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Commit plan ({commitPlan.length} commits — one per agent step)
          </p>
          <ul className="mb-4 max-h-32 space-y-1 overflow-y-auto">
            {commitPlan.map((a, i) => (
              <li key={a.id} className="font-mono text-[11px] text-slate-400">
                {i + 1}. feat({a.role}): {a.task} — {a.diffs?.length} file(s)
              </li>
            ))}
          </ul>
          <p className="mb-4 text-[11px] text-slate-500">
            Pushes to a new branch{" "}
            <code className="text-slate-400">forge/auto-build</code> (main is
            never force-pushed) and opens a pull request.
          </p>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setStage("idle")}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              Cancel — create nothing
            </button>
            <button
              onClick={confirmPublish}
              className="rounded-lg border border-indigo-500/40 bg-indigo-500/25 px-4 py-2 text-xs font-semibold text-indigo-100 hover:bg-indigo-500/35"
            >
              Confirm &amp; publish
            </button>
          </div>
        </div>
      ) : null}

      {stage === "publishing" ? (
        <p className="animate-pulse text-xs text-slate-400">
          Creating repository, mirroring {commitPlan.length} agent commits,
          opening PR…
        </p>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
          ✓ Published {result.commits} commits to{" "}
          <a href={result.repoUrl} className="underline">
            {result.repoUrl}
          </a>{" "}
          · PR:{" "}
          <a href={result.prUrl} className="underline">
            #{result.prUrl.split("/").pop()}
          </a>
        </div>
      ) : null}
    </div>
  );
}
