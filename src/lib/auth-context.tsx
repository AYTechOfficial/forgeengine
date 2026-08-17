"use client";

/**
 * FORGE — Client-side auth context.
 *
 * Phase 2: Wraps the app, exposes the current Firebase user, and
 * provides `signInWithGitHub()` / `signOutUser()` actions.
 *
 * SECURITY: The GitHub OAuth access token obtained from the popup or
 * redirect credential is forwarded to the server login route so it can
 * be stored server-side only. It is never persisted in client state or
 * localStorage, and is never read back from any API response.
 *
 * Sign-in uses signInWithPopup and falls back to signInWithRedirect
 * when the popup cannot open (popup blocker / embedded webview). The
 * redirect flow completes on the next page load via
 * getRedirectResult(), which then performs the same server exchange.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  GithubAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from "firebase/auth";
import { auth } from "@/lib/firebase";
import type { FirebaseError } from "firebase/app";

interface ForgeAuthContextValue {
  user: User | null;
  loading: boolean;
  /**
   * True once any pending server-side session exchange (cookie
   * minting) has settled. Protected navigation should wait for this
   * so the proxy never bounces an authenticated user in a loop.
   */
  sessionReady: boolean;
  /**
   * Number of cookie exchanges currently in flight. Navigation must
   * wait for 0 — otherwise the proxy bounces an authenticated user
   * back to /login before the session cookie exists.
   */
  exchanging: number;
  /** Error from the redirect sign-in completion, if any. */
  sessionError: string | null;
  signInWithGitHub: () => Promise<void>;
  /**
   * Dev-only email/password sign-in for local emulator testing.
   * Only surfaced by the UI when NEXT_PUBLIC_USE_FIREBASE_EMULATORS
   * is enabled; production always uses GitHub OAuth.
   */
  signInWithDevEmail: (email: string, password: string) => Promise<void>;
  signOutUser: () => Promise<void>;
}

const ForgeAuthContext = createContext<ForgeAuthContextValue>({
  user: null,
  loading: true,
  sessionReady: true,
  exchanging: 0,
  sessionError: null,
  signInWithGitHub: async () => {},
  signInWithDevEmail: async () => {},
  signOutUser: async () => {},
});

/**
 * Exchange the Firebase ID token (and GitHub access token, when
 * present) for an httpOnly session cookie server-side. The GitHub
 * token is stored in a server-only Firestore doc and never returned.
 */
async function exchangeServerSessionOnce(
  user: User,
  githubAccessToken: string | null,
) {
  const idToken = await user.getIdToken();
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idToken,
      githubAccessToken,
    }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      data.error ?? `Login exchange failed (HTTP ${res.status}).`,
    );
  }
}

/**
 * Exchange with one retry — in dev, the first hit on the login route
 * can wait out a compile or hiccup; a single delayed retry absorbs
 * that instead of surfacing a scary error.
 */
async function exchangeServerSession(
  user: User,
  githubAccessToken: string | null,
) {
  try {
    await exchangeServerSessionOnce(user, githubAccessToken);
  } catch (err) {
    await new Promise((r) => setTimeout(r, 1500));
    await exchangeServerSessionOnce(user, githubAccessToken);
  }
}

export function ForgeAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [exchanging, setExchanging] = useState(0);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Wrap every exchange so the login page can wait for the cookie.
  const runExchange = useCallback(
    async (user: User, githubAccessToken: string | null) => {
      setExchanging((n) => n + 1);
      try {
        await exchangeServerSession(user, githubAccessToken);
      } finally {
        setExchanging((n) => n - 1);
      }
    },
    [],
  );

  // Track auth state. Whenever a signed-in user appears on a fresh
  // page load, (re-)mint the session cookie so proxy-protected routes
  // never bounce-loop when an old cookie has expired.
  useEffect(() => {
    let exchanged = false;
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);
      if (firebaseUser && !exchanged) {
        exchanged = true;
        try {
          await runExchange(firebaseUser, null);
        } catch {
          // Non-fatal: the explicit login paths retry the exchange.
        }
        setSessionReady(true);
      } else if (!firebaseUser) {
        setSessionReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Complete the signInWithRedirect flow after the provider redirects
  // back to the app. The GitHub access token is only available here,
  // so the exchange is repeated with it (overwriting the tokenless
  // exchange the auth-state listener may already have done).
  useEffect(() => {
    let cancelled = false;
    getRedirectResult(auth)
      .then(async (result) => {
        if (!result || cancelled) return;
        const token =
          GithubAuthProvider.credentialFromResult(result)?.accessToken ?? null;
        await runExchange(result.user, token);
      })
      .catch((err) => {
        // Keep the message visible on the login screen instead of
        // failing silently; the user can retry from there.
        if (!cancelled) {
          setSessionError(
            err instanceof Error ? err.message : "Redirect sign-in failed.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setSessionReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signInWithGitHub = useCallback(async () => {
    const provider = new GithubAuthProvider();
    // Request the scopes we need for later phases (repo, email).
    provider.addScope("repo");
    provider.addScope("read:user");

    try {
      const result = await signInWithPopup(auth, provider);
      const credential = GithubAuthProvider.credentialFromResult(result);
      await runExchange(result.user, credential?.accessToken ?? null);
    } catch (err) {
      const code = (err as FirebaseError)?.code;
      // Any popup failure (blocked, closed, cancelled, or an
      // embedded webview that severs window.opener) falls back to a
      // full-page redirect; the exchange completes on the next load
      // via getRedirectResult().
      if (
        code === "auth/popup-blocked" ||
        code === "auth/popup-closed-by-user" ||
        code === "auth/cancelled-popup-request" ||
        code === "auth/operation-not-supported-in-this-environment"
      ) {
        await signInWithRedirect(auth, provider);
        return;
      }
      throw err;
    }
  }, []);

  const signInWithDevEmail = useCallback(
    async (email: string, password: string) => {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      await runExchange(cred.user, null);
    },
    [],
  );

  const signOutUser = useCallback(async () => {
    // Tell the server to clear the session cookie first.
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    // Then clear client-side Firebase Auth state.
    await signOut(auth);
  }, []);

  const value = useMemo<ForgeAuthContextValue>(
    () => ({
      user,
      loading,
      sessionReady,
      exchanging,
      sessionError,
      signInWithGitHub,
      signInWithDevEmail,
      signOutUser,
    }),
    [
      user,
      loading,
      sessionReady,
      sessionError,
      signInWithGitHub,
      signInWithDevEmail,
      signOutUser,
    ],
  );

  return (
    <ForgeAuthContext.Provider value={value}>
      {children}
    </ForgeAuthContext.Provider>
  );
}

export function useForgeAuth() {
  return useContext(ForgeAuthContext);
}

// Re-export for convenience in components that need the raw type.
export type { User };
