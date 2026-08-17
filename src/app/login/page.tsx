"use client";

/**
 * FORGE — Login page (Phase 11 visual language).
 */
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForgeAuth } from "@/lib/auth-context";

function safeRedirectTarget(target: string | null): string {
  const allowed = ["/dashboard", "/projects"];
  if (
    target &&
    allowed.some((p) => target === p || target.startsWith(`${p}/`))
  ) {
    return target;
  }
  return "/dashboard";
}

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const {
    user,
    loading,
    sessionReady,
    exchanging,
    sessionError,
    signInWithGitHub,
    signInWithDevEmail,
  } = useForgeAuth();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const devEmulatorsEnabled =
    process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === "true";
  const [devEmail, setDevEmail] = useState("");
  const [devPassword, setDevPassword] = useState("");
  const [devPending, setDevPending] = useState(false);

  // Navigate ONLY when the session cookie exchange has settled —
  // navigating earlier makes the proxy bounce us back before the
  // cookie exists (the "unable to log in" stall).
  const target = safeRedirectTarget(params.get("redirect"));
  const canNavigate =
    !loading && Boolean(user) && sessionReady && exchanging === 0;
  useEffect(() => {
    if (!canNavigate || !target) return;
    router.replace(target);
  }, [canNavigate, target, router]);

  // Self-heal: if we're authed + settled but STILL on /login (a
  // bounce that didn't retrigger the effect above), retry briefly.
  useEffect(() => {
    if (!canNavigate) return;
    const t = setInterval(() => router.replace(target), 1500);
    const stop = setTimeout(() => clearInterval(t), 12000);
    return () => {
      clearInterval(t);
      clearTimeout(stop);
    };
  }, [canNavigate, target, router]);

  /**
   * Belt-and-braces: after a successful sign-in, if the SPA router
   * still hasn't left /login shortly after the exchange settles,
   * force a hard navigation. Covers exotic webviews where
   * router.replace() stalls.
   */
  function hardNavigateIfStuck() {
    setTimeout(() => {
      if (window.location.pathname === "/login") {
        window.location.href = target;
      }
    }, 900);
  }

  async function handleLogin() {
    setError(null);
    setPending(true);
    try {
      await signInWithGitHub();
      router.replace(safeRedirectTarget(params.get("redirect")));
      hardNavigateIfStuck();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "GitHub sign-in failed.";
      setError(message);
      setPending(false);
    }
  }

  async function handleDevLogin() {
    setError(null);
    setDevPending(true);
    try {
      await signInWithDevEmail(devEmail, devPassword);
      router.replace(safeRedirectTarget(params.get("redirect")));
      hardNavigateIfStuck();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Dev sign-in failed.";
      setError(message);
      setDevPending(false);
    }
  }

  return (
    <div className="relative z-10 flex min-h-screen flex-col items-center justify-center px-6">
      <div className="materialize glass w-full max-w-md p-9">
        {/* Mark */}
        <div className="mb-8 flex flex-col items-center">
          <div className="relative mb-5">
            <div className="pulse-ring flex h-16 w-16 items-center justify-center rounded-2xl border border-violet-400/30 bg-gradient-to-br from-violet-500/20 to-cyan-400/10 backdrop-blur-xl">
              <span className="gradient-text text-2xl font-black">F</span>
            </div>
          </div>
          <span className="gradient-text text-2xl font-extrabold tracking-[0.32em]">
            FORGE
          </span>
          <p className="label-caps mt-2">Autonomous build studio</p>
        </div>

        <h1 className="mb-2 text-center text-xl font-semibold text-white">
          Command your agent team
        </h1>
        <p className="mb-8 text-center text-sm leading-relaxed text-slate-400">
          Describe software. FORGE plans it, builds it in isolated sandboxes,
          verifies it, and ships it — live in front of you.
        </p>

        <button
          onClick={handleLogin}
          disabled={pending || loading}
          className="btn-primary flex w-full items-center justify-center gap-3 py-3.5"
        >
          {pending ? (
            <>
              <span className="flex gap-1">
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-violet-300" />
                <span
                  className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-300"
                  style={{ animationDelay: "0.15s" }}
                />
                <span
                  className="typing-dot h-1.5 w-1.5 rounded-full bg-cyan-300"
                  style={{ animationDelay: "0.3s" }}
                />
              </span>
              Connecting…
            </>
          ) : (
            <>
              <svg
                className="h-5 w-5"
                fill="currentColor"
                viewBox="0 0 24 24"
                aria-hidden
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M12 2C6.477 2 2 6.484 2 12.017c0 4.418 2.865 8.136 6.839 9.462.5.092.682-.217.682-.483 0-.237-.009-.868-.014-1.703-2.782.605-3.369-1.342-3.369-1.342-.454-1.157-1.11-1.465-1.11-1.465-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.031-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.026 2.747-1.026.546 1.378.202 2.397.1 2.65.641.7 1.031 1.595 1.031 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0022 12.017C22 6.484 17.523 2 12 2z"
                />
              </svg>
              Continue with GitHub
            </>
          )}
        </button>

        {(error || sessionError) && (
          <p className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-center text-xs text-rose-300">
            {error ?? sessionError}
          </p>
        )}

        {devEmulatorsEnabled && (
          <div className="mt-7 rounded-2xl border border-slate-800/70 bg-slate-950/50 p-4">
            <p className="label-caps mb-3 text-center">
              Local emulator dev sign-in — never in production
            </p>
            <div className="flex flex-col gap-2">
              <input
                type="email"
                value={devEmail}
                onChange={(e) => setDevEmail(e.target.value)}
                placeholder="dev@example.com"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs text-slate-100 transition-colors outline-none placeholder:text-slate-600 focus:border-violet-500/60"
              />
              <input
                type="password"
                value={devPassword}
                onChange={(e) => setDevPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs text-slate-100 transition-colors outline-none placeholder:text-slate-600 focus:border-violet-500/60"
              />
              <button
                onClick={handleDevLogin}
                disabled={devPending || !devEmail || !devPassword}
                className="btn-ghost w-full"
              >
                {devPending ? "Signing in…" : "Dev sign-in (emulator only)"}
              </button>
            </div>
          </div>
        )}

        <p className="mt-7 text-center text-[11px] leading-relaxed text-slate-600">
          Your GitHub token is stored server-side only — never exposed to the
          browser.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginInner />
    </Suspense>
  );
}
