/**
 * FORGE — Credits (Phase 11).
 *
 * Every user starts with STARTING_CREDITS. Model calls, agent
 * execution, publishing, and deployment each charge a labeled amount
 * to users/{uid}.credits and append an event to
 * users/{uid}/creditEvents/{id} — the client subscribes to both for
 * the LIVE credit meter (balance updates in real time during a
 * build).
 *
 * Pricing is honest about what costs what: provider quality sets the
 * model-call price; sandbox execution (files + commands) is a real
 * infrastructure cost; publish/deploy are premium actions.
 */
import { FieldValue } from "firebase-admin/firestore";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import type { ProviderId } from "./providers";

export const STARTING_CREDITS = 1000;

/** Price table (credits). Tier multiplies model-call cost. */
export const PRICES = {
  modelCall: {
    glm: 4,
    "nvidia-nim": 2,
    openrouter: 3,
  } as Record<ProviderId, number>,
  tierMultiplier: { fast: 1, max: 1.25, "extra-effort": 1.75 } as Record<
    "fast" | "max" | "extra-effort",
    number
  >,
  agentStart: 5,
  publish: 10,
  deploy: 20,
} as const;

export interface CreditEvent {
  delta: number;
  balanceAfter: number;
  reason: string;
  projectId?: string;
  at: number;
}

function adminApp(): App {
  return getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "forge-dev" });
}
function db(): Firestore {
  return getFirestore(adminApp());
}

export class InsufficientCreditsError extends Error {
  constructor(
    public readonly needed: number,
    public readonly balance: number,
  ) {
    super(
      `insufficient credits: need ${needed}, balance ${balance} — top up or choose the Fast tier`,
    );
    this.name = "InsufficientCreditsError";
  }
}

export interface Balance {
  credits: number;
}

async function readBalance(uid: string): Promise<number> {
  const snap = await db().collection("users").doc(uid).get();
  const raw = (snap.data() as { credits?: unknown } | undefined)?.credits;
  if (typeof raw === "number") return raw;
  // Lazily initialize legacy accounts.
  await snap.ref.update({ credits: STARTING_CREDITS }).catch(() => {});
  return STARTING_CREDITS;
}

/**
 * Atomically charge credits and append a ledger event. Uses a
 * Firestore transaction so concurrent agents can't overspend past
 * zero by racing.
 */
export async function chargeCredits(
  uid: string,
  amount: number,
  reason: string,
  projectId?: string,
): Promise<CreditEvent> {
  const database = db();
  const userRef = database.collection("users").doc(uid);
  const eventsRef = userRef.collection("creditEvents");

  return database.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const data = snap.data() as { credits?: unknown } | undefined;
    let balance =
      typeof data?.credits === "number" ? data.credits : STARTING_CREDITS;
    if (!snap.exists || typeof data?.credits !== "number") {
      tx.set(userRef, { credits: balance }, { merge: true });
    }
    if (balance < amount) {
      throw new InsufficientCreditsError(amount, balance);
    }
    balance -= amount;
    tx.update(userRef, { credits: balance, creditsUpdatedAt: Date.now() });
    const eventRef = eventsRef.doc();
    const event: CreditEvent = {
      delta: -amount,
      balanceAfter: balance,
      reason,
      ...(projectId ? { projectId } : {}),
      at: Date.now(),
    };
    tx.create(eventRef, { ...event, ownerUid: uid });
    return event;
  });
}

/** Refund/credit (e.g., monthly grant) — rarely used. */
export async function grantCredits(
  uid: string,
  amount: number,
  reason: string,
): Promise<void> {
  const userRef = db().collection("users").doc(uid);
  await userRef.update({
    credits: FieldValue.increment(amount),
    creditsUpdatedAt: Date.now(),
  });
  await userRef.collection("creditEvents").add({
    ownerUid: uid,
    delta: amount,
    reason,
    at: Date.now(),
    balanceAfter: null,
  });
}

/** Pre-flight gate: fail fast with a clear error before any work. */
export async function requireCredits(
  uid: string,
  amount: number,
): Promise<void> {
  const balance = await readBalance(uid);
  if (balance < amount) {
    throw new InsufficientCreditsError(amount, balance);
  }
}

/** Charge a model call by provider × tier. */
export async function chargeModelCall(
  uid: string,
  provider: ProviderId,
  tier: "fast" | "max" | "extra-effort",
  projectId?: string,
): Promise<CreditEvent> {
  const cost = Math.max(
    1,
    Math.round(PRICES.modelCall[provider] * PRICES.tierMultiplier[tier]),
  );
  return chargeCredits(
    uid,
    cost,
    `model call (${provider}, ${tier})`,
    projectId,
  );
}
