/**
 * FORGE — Phase 11 client library: live credits, forking,
 * checkpoints/rollback, and gallery visibility.
 */
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Unsubscribe,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import type { ForgeBuildPlan } from "@/types";

/* ── Credits (live meter) ─────────────────────────────────────── */

export interface CreditEventView {
  id: string;
  delta: number;
  balanceAfter: number | null;
  reason: string;
  at: number;
}

/** Live subscription to the user's credit balance. */
export function subscribeCredits(
  uid: string,
  onData: (balance: number) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, "users", uid),
    (snap) => {
      const data = snap.data() as { credits?: unknown } | undefined;
      onData(typeof data?.credits === "number" ? data.credits : 1000);
    },
    (err) => onError?.(err as Error),
  );
}

/** Live subscription to the latest credit events (the meter feed). */
export function subscribeCreditEvents(
  uid: string,
  onData: (events: CreditEventView[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, "users", uid, "creditEvents"),
    orderBy("at", "desc"),
    limit(12),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      onData(
        snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            delta: typeof data.delta === "number" ? data.delta : 0,
            balanceAfter:
              typeof data.balanceAfter === "number" ? data.balanceAfter : null,
            reason: String(data.reason ?? ""),
            at: typeof data.at === "number" ? data.at : 0,
          };
        }),
      );
    },
    (err) => onError?.(err as Error),
  );
}

/* ── Fork / checkpoints / visibility ──────────────────────────── */

export async function forkProjectAction(
  projectId: string,
): Promise<{ projectId: string }> {
  const callable = httpsCallable<{ projectId: string }, { projectId: string }>(
    functions,
    "forkProject",
  );
  return (await callable({ projectId })).data;
}

export async function saveCheckpointAction(
  projectId: string,
  label?: string,
): Promise<{ checkpointId: string }> {
  const callable = httpsCallable<
    { projectId: string; label?: string },
    { checkpointId: string }
  >(functions, "saveCheckpoint");
  return (await callable({ projectId, label })).data;
}

export async function rollbackToCheckpointAction(
  projectId: string,
  checkpointId: string,
): Promise<{ ok: boolean }> {
  const callable = httpsCallable<
    { projectId: string; checkpointId: string },
    { ok: boolean }
  >(functions, "rollbackToCheckpoint");
  return (await callable({ projectId, checkpointId })).data;
}

export async function setProjectVisibilityAction(
  projectId: string,
  isPublic: boolean,
): Promise<{ ok: boolean }> {
  const callable = httpsCallable<
    { projectId: string; isPublic: boolean },
    { ok: boolean }
  >(functions, "setProjectVisibility");
  return (await callable({ projectId, isPublic })).data;
}

/* ── Checkpoints (read) ───────────────────────────────────────── */

export interface CheckpointView {
  id: string;
  label: string;
  createdAt: number;
  status: string;
}

export function subscribeCheckpoints(
  projectId: string,
  onData: (checkpoints: CheckpointView[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, "projects", projectId, "checkpoints"),
    orderBy("createdAt", "desc"),
    limit(10),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      onData(
        snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const state = data.projectState as { status?: string } | undefined;
          return {
            id: d.id,
            label: String(data.label ?? "checkpoint"),
            createdAt: typeof data.createdAt === "number" ? data.createdAt : 0,
            status: state?.status ?? "unknown",
          };
        }),
      );
    },
    (err) => onError?.(err as Error),
  );
}

/**
 * Auto-checkpoint helper (called after planning and after team runs):
 * snapshots current state so rollback is always possible. Failures
 * are non-fatal — checkpoints are a safety net, not a gate.
 */
export async function autoCheckpoint(
  projectId: string,
  label: string,
): Promise<void> {
  await saveCheckpointAction(projectId, label).catch(() => {});
}
