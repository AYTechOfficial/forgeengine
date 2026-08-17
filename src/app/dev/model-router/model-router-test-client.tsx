"use client";

/**
 * FORGE — Internal model-router test page (Phase 5). NOT USER FACING.
 *
 * Minimal harness to manually trigger callModel() with a sample
 * prompt and inspect the raw output: which provider served the call,
 * latency, the full attempt trail, and the completion text.
 * The server route (and this page) are compiled out of production.
 */
import { useState } from "react";

interface Attempt {
  provider: string;
  model: string;
  ok: boolean;
  status?: number;
  error?: string;
  latencyMs: number;
}

interface CallResult {
  ok: boolean;
  content: string;
  provider: string;
  model: string;
  latencyMs: number;
  attempt: number;
  attempts: Attempt[];
}

export function ModelRouterTestClient() {
  const [prompt, setPrompt] = useState(
    "Reply with exactly: FORGE model router online.",
  );
  const [maxTokens, setMaxTokens] = useState(256);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CallResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attemptsOnError, setAttemptsOnError] = useState<Attempt[] | null>(
    null,
  );

  async function run() {
    setPending(true);
    setError(null);
    setResult(null);
    setAttemptsOnError(null);
    try {
      const res = await fetch("/api/dev/call-model", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, maxTokens }),
      });
      const data = (await res.json()) as {
        result?: CallResult;
        error?: string;
        attempts?: Attempt[];
      };
      if (!res.ok || !data.result) {
        setError(data.error ?? `HTTP ${res.status}`);
        setAttemptsOnError(data.attempts ?? null);
      } else {
        setResult(data.result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 px-6 py-10 text-slate-100">
      <div className="mx-auto max-w-3xl">
        <p className="mb-2 inline-block rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-[10px] font-bold tracking-wider text-amber-300 uppercase">
          Internal · dev only · not user-facing
        </p>
        <h1 className="mb-1 text-2xl font-bold text-white">
          Model Router — callModel() test bench
        </h1>
        <p className="mb-6 text-sm text-slate-500">
          Cascade: <span className="font-mono text-slate-400">GLM-5.2</span> →{" "}
          <span className="font-mono text-slate-400">NVIDIA NIM</span> →{" "}
          <span className="font-mono text-slate-400">OpenRouter</span>. Requires
          the functions emulator (<code>npm run emulators</code>) and keys in{" "}
          <code>functions/.env</code> for live completions.
        </p>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          className="mb-3 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 font-mono text-sm text-slate-100 outline-none focus:border-indigo-500"
        />
        <div className="mb-4 flex items-center gap-3">
          <label className="text-xs text-slate-500">maxTokens</label>
          <input
            type="number"
            min={1}
            max={8192}
            value={maxTokens}
            onChange={(e) => setMaxTokens(Number(e.target.value) || 256)}
            className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <button
            onClick={run}
            disabled={pending || !prompt.trim()}
            className="rounded-xl border border-indigo-500/40 bg-indigo-500/20 px-5 py-2 text-sm font-semibold text-indigo-200 transition-all hover:bg-indigo-500/30 disabled:opacity-50"
          >
            {pending ? "Calling…" : "Run callModel()"}
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
            <p className="mb-2 font-mono text-sm text-red-300">{error}</p>
            {attemptsOnError && <AttemptTrail attempts={attemptsOnError} />}
          </div>
        )}

        {result && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <p className="text-sm text-emerald-300">
                Served by <span className="font-bold">{result.provider}</span> ·
                model <span className="font-mono">{result.model}</span> ·
                attempt {result.attempt} · {result.latencyMs}ms
              </p>
            </div>
            <div>
              <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                Completion
              </p>
              <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-4 font-mono text-sm whitespace-pre-wrap text-slate-200">
                {result.content}
              </pre>
            </div>
            <div>
              <p className="mb-2 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                Attempt trail
              </p>
              <AttemptTrail attempts={result.attempts} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AttemptTrail({ attempts }: { attempts: Attempt[] }) {
  return (
    <div className="space-y-1">
      {attempts.map((a, i) => (
        <div
          key={i}
          className={`rounded-lg border px-3 py-2 font-mono text-xs ${
            a.ok
              ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-300"
              : "border-red-500/20 bg-red-500/5 text-red-300"
          }`}
        >
          {i + 1}. {a.provider} ({a.model}) —{" "}
          {a.ok ? "served" : (a.error ?? "failed")}{" "}
          {a.status ? `· HTTP ${a.status}` : ""} · {a.latencyMs}ms
        </div>
      ))}
    </div>
  );
}
