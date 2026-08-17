/**
 * FORGE — Project CRUD helpers (client Firestore SDK).
 *
 * Phase 3: Create / read (real-time) / rename / delete projects for the
 * signed-in user. All writes set `ownerUid` to the current user's uid,
 * which the Firestore security rules use to isolate each user's data.
 *
 * No real or mock agent execution happens here (that's Phase 4+); these
 * helpers only manage the project docs themselves.
 */
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { ForgeProject } from "@/types";

const PROJECTS_COLLECTION = "projects";

/** Shape of the raw Firestore doc (serverTimestamps become numbers). */
interface ProjectDocData {
  ownerUid: string;
  name: string;
  prompt: string;
  tier: ForgeProject["tier"];
  status: ForgeProject["status"];
  createdAt: number | null;
  updatedAt: number | null;
  /** Numeric mirrors written alongside the server timestamps. */
  createdAtMs?: number;
  updatedAtMs?: number;
}

/**
 * Convert a Firestore value to epoch ms. While a serverTimestamp() is
 * still pending (offline / local write) the value comes through as
 * null — fall back to the numeric mirror so the UI never crashes.
 */
function toMillis(value: number | null, mirror: number | undefined): number {
  if (typeof value === "number") return value;
  if (
    value &&
    typeof (value as { toMillis?: () => number }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return mirror ?? 0;
}

/**
 * Subscribe to the signed-in user's projects in real time, newest
 * first. Returns an unsubscribe function. The callback receives a
 * typed `ForgeProject[]`.
 */
export function subscribeToUserProjects(
  uid: string,
  onData: (projects: ForgeProject[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, PROJECTS_COLLECTION),
    where("ownerUid", "==", uid),
    orderBy("createdAt", "desc"),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const projects: ForgeProject[] = snapshot.docs.map((d) => {
        const data = d.data() as ProjectDocData;
        return {
          id: d.id,
          ownerUid: data.ownerUid,
          name: data.name,
          prompt: data.prompt,
          tier: data.tier,
          status: data.status,
          createdAt: toMillis(data.createdAt, data.createdAtMs),
          updatedAt: toMillis(data.updatedAt, data.updatedAtMs),
        };
      });
      onData(projects);
    },
    (err) => onError?.(err as Error),
  );
}

/** Create a new project owned by `uid`. Returns the new project id. */
export async function createProject(
  uid: string,
  init: { name: string; prompt?: string; tier?: ForgeProject["tier"] },
): Promise<string> {
  const now = Date.now();
  const ref = await addDoc(collection(db, PROJECTS_COLLECTION), {
    ownerUid: uid,
    name: init.name.trim() || "Untitled project",
    prompt: init.prompt ?? "",
    tier: init.tier ?? "fast",
    status: "draft",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    // Numeric mirror of timestamps for cheap client sorting without
    // resolving serverTimestamp placeholders during the initial write.
    createdAtMs: now,
    updatedAtMs: now,
  });
  return ref.id;
}

/** Rename a project (updates `name` and `updatedAt`). */
export async function renameProject(
  projectId: string,
  newName: string,
): Promise<void> {
  const ref = doc(db, PROJECTS_COLLECTION, projectId);
  await updateDoc(ref, {
    name: newName.trim() || "Untitled project",
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
  });
}

/** Delete a project and (via rules) its subcollections are orphaned;
 *  Phase 7+ will cascade-delete agents/logs. For Phase 3 we delete the
 *  project doc only. */
export async function deleteProject(projectId: string): Promise<void> {
  const ref = doc(db, PROJECTS_COLLECTION, projectId);
  await deleteDoc(ref);
}
