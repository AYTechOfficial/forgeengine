/**
 * FORGE — Lead Agent plan client (Phase 6).
 *
 * Calls the `planProject` callable function (real model via the
 * Phase 5 router) and persists the validated plan on the project
 * doc so the Live Build Room renders it on every visit.
 */
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import type { ForgeBuildPlan } from "@/types";

interface PlanProjectResponse {
  plan: ForgeBuildPlan;
  attempts: number;
  testMode: string | null;
}

/**
 * Ask the Lead Agent to plan the project. Throws with a readable
 * message when the model output can't be validated after one retry
 * or when the router has no reachable provider.
 */
export async function requestProjectPlan(input: {
  prompt: string;
  tier: "fast" | "max" | "extra-effort";
}): Promise<PlanProjectResponse> {
  const callable = httpsCallable<
    { prompt: string; tier: string },
    PlanProjectResponse
  >(functions, "planProject");
  const result = await callable(input);
  return result.data;
}

/** Persist a generated plan onto the project doc (owner-writable). */
export async function savePlanToProject(
  projectId: string,
  plan: ForgeBuildPlan,
  meta: { attempts: number; testMode: string | null },
): Promise<void> {
  await updateDoc(doc(db, "projects", projectId), {
    plan,
    plannedAt: Date.now(),
    planTestMode: Boolean(meta.testMode),
    status: "planning", // real execution statuses arrive in Phase 7+
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
  });
}

/** Drop a stored plan so the room re-plans (dev convenience). */
export async function clearProjectPlan(projectId: string): Promise<void> {
  await updateDoc(doc(db, "projects", projectId), {
    plan: null,
    plannedAt: null,
    planTestMode: false,
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
  });
}
