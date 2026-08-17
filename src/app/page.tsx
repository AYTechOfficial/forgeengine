"use client";

/**
 * FORGE — Homepage.
 *
 * Phase 2: Landing page that reflects auth state. Logged-out users see
 * a "Sign in" CTA; logged-in users see their avatar and a link to the
 * dashboard. The FORGE name/logo placeholder and build-lifecycle
 * status badges from Phase 1 are preserved.
 */
import Link from "next/link";
import { useForgeAuth } from "@/lib/auth-context";
import type { BuildTier, AgentStatus } from "@/types";

export default function Home() {
  const { user, loading, signInWithGitHub, signOutUser } = useForgeAuth();
  const defaultTier: BuildTier = "fast";
  const agentStatuses: { label: string; status: AgentStatus; color: string }[] =
    [
      {
        label: "Planning",
        status: "planning",
        color: "bg-blue-500/10 text-blue-400 border-blue-500/20",
      },
      {
        label: "Coding",
        status: "coding",
        color: "bg-amber-500/10 text-amber-400 border-amber-500/20",
      },
      {
        label: "Testing",
        status: "testing",
        color: "bg-purple-500/10 text-purple-400 border-purple-500/20",
      },
      {
        label: "Done",
        status: "done",
        color: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
      },
    ];

  return (
    <div className="relative z-10 flex min-h-screen flex-col items-center justify-between overflow-hidden px-6 font-sans text-slate-100">
      {/* Ambient background comes from the global layout (forge-ambient) */}
      <div className="pointer-events-none absolute right-10 bottom-10 h-72 w-72 rounded-full bg-blue-600/10 blur-[100px]" />

      {/* Header Navigation */}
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

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs text-slate-400 backdrop-blur-md">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span>
              Tier:{" "}
              <strong className="font-mono text-slate-200 uppercase">
                {defaultTier}
              </strong>
            </span>
          </div>

          {loading ? null : user ? (
            <>
              <Link
                href="/dashboard"
                className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs text-slate-300 backdrop-blur-md transition-all hover:border-slate-700 hover:bg-slate-800"
              >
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
              </Link>
              <button
                onClick={() => signOutUser()}
                className="rounded-full border border-slate-800 bg-slate-900/80 px-4 py-1.5 text-xs font-semibold text-slate-300 backdrop-blur-md transition-all hover:border-slate-700 hover:bg-slate-800"
              >
                Sign out
              </button>
            </>
          ) : (
            <button
              onClick={() => signInWithGitHub()}
              className="btn-primary flex items-center gap-2 !py-1.5 !text-xs"
            >
              <svg
                className="h-4 w-4"
                fill="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M12 2C6.477 2 2 6.484 2 12.017c0 4.418 2.865 8.136 6.839 9.462.5.092.682-.217.682-.483 0-.237-.009-.868-.014-1.703-2.782.605-3.369-1.342-3.369-1.342-.454-1.157-1.11-1.465-1.11-1.465-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.031-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.026 2.747-1.026.546 1.378.202 2.397.1 2.65.641.7 1.031 1.595 1.031 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0022 12.017C22 6.484 17.523 2 12 2z"
                />
              </svg>
              Sign in with GitHub
            </button>
          )}
        </div>
      </header>

      {/* Hero Section */}
      <main className="z-10 mx-auto my-auto flex w-full max-w-4xl flex-col items-center px-6 py-16 text-center">
        {/* Logo Badge */}
        <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-4 py-2 text-xs font-semibold tracking-wide text-indigo-300 uppercase shadow-inner">
          <svg
            className="h-4 w-4 animate-spin text-indigo-400"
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
          Phase 2 Authentication Active
        </div>

        {/* Brand Title / Logo Placeholder */}
        <h1 className="mb-6 bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-5xl font-extrabold tracking-tight text-transparent sm:text-7xl">
          FORGE
        </h1>

        <p className="mb-10 max-w-xl text-lg leading-relaxed text-slate-400">
          Autonomous multi-agent web app generator. Sign in with GitHub to start
          building with your autonomous agent team.
        </p>

        {/* Agent Status Lifecycle Badges */}
        <div className="w-full max-w-md rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-2xl backdrop-blur-xl">
          <h2 className="mb-4 text-left font-mono text-xs tracking-wider text-slate-500 uppercase">
            Build Lifecycle Statuses
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {agentStatuses.map((item) => (
              <div
                key={item.status}
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${item.color} text-sm font-medium backdrop-blur-sm transition-all hover:scale-[1.02]`}
              >
                <span>{item.label}</span>
                <span className="font-mono text-xs uppercase opacity-75">
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="z-10 w-full border-t border-slate-900 py-6 text-center text-xs text-slate-600">
        FORGE Engine &copy; {new Date().getFullYear()} — Built with Next.js &
        Firebase
      </footer>
    </div>
  );
}
