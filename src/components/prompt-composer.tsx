"use client";

/**
 * FORGE — Prompt composer (Live Build Room entry point).
 *
 * Phase 4: Writes the user's prompt and tier selection to the
 * project doc (`projects/{id}`) via Firestore. Because the project
 * page subscribes to the doc in real time, saving the prompt makes
 * the page transition to the Live Build Room automatically.
 *
 * NOTE: the room this launches is the Phase 4 MOCK simulation — no
 * real model is called.
 */
import { useState } from "react";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { BuildTier, ForgeProject } from "@/types";

const TIERS: {
  id: BuildTier;
  label: string;
  blurb: string;
}[] = [
  {
    id: "fast",
    label: "Fast",
    blurb: "Quick single-pass build. Best for small utilities.",
  },
  {
    id: "max",
    label: "Max",
    blurb: "Full agent team with review cycles. Balanced default.",
  },
  {
    id: "extra-effort",
    label: "Extra Effort",
    blurb: "Maximum iterations + QA retries. For complex apps.",
  },
];

export function PromptComposer({
  project,
  onError,
}: {
  project: ForgeProject;
  onError: (message: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [tier, setTier] = useState<BuildTier>(project.tier);
  const [pending, setPending] = useState(false);

  async function handleSubmit() {
    const trimmed = prompt.trim();
    if (!trimmed || pending) return;
    setPending(true);
    try {
      await updateDoc(doc(db, "projects", project.id), {
        prompt: trimmed,
        tier,
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
      });
      // No local navigation needed: the realtime subscription on the
      // project doc flips this page into the Live Build Room.
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save prompt.");
      setPending(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 backdrop-blur-xl">
      <h2 className="mb-1 text-lg font-bold text-white">
        What should the agent team build?
      </h2>
      <p className="mb-4 text-sm text-slate-500">
        Describe your app. On submit, the Lead Agent plans the build and
        dispatches the sub-agent team.
      </p>

      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="e.g. A markdown note-taking app with tags, full-text search, and offline support…"
        rows={4}
        className="mb-4 w-full resize-none rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-3 text-sm leading-relaxed text-slate-100 outline-none placeholder:text-slate-600 focus:border-indigo-500"
      />

      <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
        Effort tier
      </p>
      <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {TIERS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTier(t.id)}
            className={`rounded-xl border p-3 text-left transition-all ${
              tier === t.id
                ? "border-indigo-500/60 bg-indigo-500/10 shadow-lg shadow-indigo-500/10"
                : "border-slate-700 bg-slate-800/60 hover:border-slate-600 hover:bg-slate-800"
            }`}
          >
            <span
              className={`mb-1 block text-sm font-semibold ${
                tier === t.id ? "text-indigo-200" : "text-slate-200"
              }`}
            >
              {t.label}
            </span>
            <span className="block text-[11px] leading-snug text-slate-500">
              {t.blurb}
            </span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <p className="text-[11px] text-slate-600">
          Phase 4: the build run is a clearly-labeled simulation — no real model
          calls yet.
        </p>
        <button
          onClick={handleSubmit}
          disabled={pending || !prompt.trim()}
          className="shrink-0 rounded-xl border border-indigo-500/40 bg-indigo-500/20 px-5 py-2.5 text-sm font-semibold text-indigo-200 transition-all hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Saving…" : "Launch build →"}
        </button>
      </div>
    </div>
  );
}
