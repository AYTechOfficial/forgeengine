"use client";

/**
 * FORGE — Deploy panel (Live Build Room). Phase 10.
 *
 * Provider choice (Vercel / Firebase Hosting / Render) with an
 * explicit confirmation, live progress from the project doc's
 * deployState, and the final live URL. Missing provider credentials
 * surface as clear, actionable errors — never silent failures.
 */
import { useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import type { ForgeProject } from "@/types";

type Provider = "vercel" | "firebase" | "render";

const PROVIDERS: { id: Provider; label: string; blurb: string }[] = [
  { id: "vercel", label: "Vercel", blurb: "Instant static deploy via API" },
  {
    id: "firebase",
    label: "Firebase Hosting",
    blurb: "Google CDN via Firebase sites",
  },
  { id: "render", label: "Render", blurb: "Static site from your repo" },
];

export function DeployPanel({ project }: { project: ForgeProject }) {
  const [provider, setProvider] = useState<Provider>("vercel");
  const [stage, setStage] = useState<"idle" | "review" | "deploying">("idle");
  const [error, setError] = useState<string | null>(null);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);

  const deployState = project.deployState as
    { status?: string; error?: string; url?: string } | undefined;
  const ready = project.status === "published" || project.status === "ready";

  async function confirmDeploy() {
    setStage("deploying");
    setError(null);
    try {
      const callable = httpsCallable<
        { projectId: string; provider: Provider; confirmed: boolean },
        { url: string; provider: string }
      >(functions, "deployProject");
      const res = await callable({
        projectId: project.id,
        provider,
        confirmed: true,
      });
      setLiveUrl(res.data.url);
      setStage("idle");
    } catch (err) {
      setStage("idle");
      setError(err instanceof Error ? err.message : "Deploy failed.");
    }
  }

  if (project.deployUrl) {
    return (
      <div className="rounded-2xl border border-cyan-500/30 bg-slate-900/60 p-5 backdrop-blur-xl">
        <p className="mb-2 text-[10px] font-bold tracking-wider text-cyan-300 uppercase">
          ▲ Live
        </p>
        <p className="text-sm text-slate-300">
          {project.deployProvider ?? "deployed"}:{" "}
          <a
            href={project.deployUrl}
            target="_blank"
            rel="noreferrer"
            className="text-cyan-300 underline"
          >
            {project.deployUrl}
          </a>
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-cyan-500/25 bg-slate-900/60 p-5 backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-cyan-300 uppercase">
          ▲ Deploy
        </span>
        {stage === "idle" && ready ? (
          <button
            onClick={() => {
              setStage("review");
              setError(null);
            }}
            className="rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 transition-all hover:bg-cyan-500/25"
          >
            Deploy →
          </button>
        ) : null}
      </div>

      {!ready ? (
        <p className="text-xs text-slate-500 italic">
          Deployment unlocks once the build is QA-verified (status:{" "}
          {project.status}).
        </p>
      ) : null}

      {stage === "review" ? (
        <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
          <p className="mb-3 text-sm font-semibold text-white">
            Choose a hosting provider
          </p>
          <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                onClick={() => setProvider(p.id)}
                className={`rounded-xl border p-3 text-left transition-all ${
                  provider === p.id
                    ? "border-cyan-500/60 bg-cyan-500/10"
                    : "border-slate-700 bg-slate-800/60 hover:border-slate-600"
                }`}
              >
                <span className="mb-1 block text-sm font-semibold text-slate-100">
                  {p.label}
                </span>
                <span className="block text-[11px] text-slate-500">
                  {p.blurb}
                </span>
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setStage("idle")}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              onClick={confirmDeploy}
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/25 px-4 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/35"
            >
              Confirm &amp; deploy
            </button>
          </div>
        </div>
      ) : null}

      {stage === "deploying" ? (
        <p className="animate-pulse text-xs text-slate-400">
          Deploying via {provider} — validating credentials, uploading,
          releasing…
        </p>
      ) : null}

      {deployState?.status === "deploying" ? (
        <p className="animate-pulse text-xs text-cyan-300">
          Server: deploying via {deployState.status}…
        </p>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 font-mono text-[11px] text-red-300">
          {error}
        </p>
      ) : null}

      {liveUrl ? (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
          ✓ Live at{" "}
          <a href={liveUrl} className="underline">
            {liveUrl}
          </a>
        </p>
      ) : null}
    </div>
  );
}
