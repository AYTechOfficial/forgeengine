/**
 * FORGE — Phase 11: project forking, checkpoints/rollback, and the
 * public gallery opt-in.
 *
 * forkProject(sourceProjectId):
 *   Copies prompt/plan/tier from a source the caller owns OR that is
 *   opted into the public gallery, creating a fresh project owned by
 *   the caller ("name (fork)").
 *
 * saveCheckpoint(projectId, label):
 *   Snapshots the project's plan/status + every agent's diffs into
 *   projects/{id}/checkpoints/{cpId}. Auto-checkpoints happen after
 *   planning and after team runs; this callable adds manual ones.
 *
 * rollbackToCheckpoint(projectId, checkpointId):
 *   Restores plan/status/teamSummary from the checkpoint. Agents
 *   history stays (it's an audit log); the restored state becomes
 *   current.
 *
 * setProjectVisibility(projectId, isPublic):
 *   Gallery opt-in/out. Public projects are readable by any signed-in
 *   user (rules) and listed on /gallery.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

function adminApp(): App {
  return getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "forge-dev" });
}
function adminDb(): Firestore {
  return getFirestore(adminApp());
}

interface ProjectDoc {
  ownerUid: string;
  name: string;
  prompt: string;
  tier: string;
  status: string;
  plan?: unknown;
  isPublic?: boolean;
  teamSummary?: string;
  ownerName?: string;
}

async function getOwnedProject(
  db: Firestore,
  projectId: string,
  uid: string,
): Promise<ProjectDoc> {
  const snap = await db.collection("projects").doc(projectId).get();
  const doc = snap.data() as ProjectDoc | undefined;
  if (!doc || doc.ownerUid !== uid) {
    throw new HttpsError("not-found", "project not found");
  }
  return doc;
}

export const forkProject = onCall(
  { memory: "256MiB", timeoutSeconds: 60, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as { projectId?: unknown };
    if (typeof data.projectId !== "string") {
      throw new HttpsError("invalid-argument", "projectId (string) required");
    }
    const db = adminDb();
    const snap = await db.collection("projects").doc(data.projectId).get();
    const source = snap.data() as ProjectDoc | undefined;
    if (!source) throw new HttpsError("not-found", "source project not found");
    // Forking allowed for own projects and public gallery projects.
    if (source.ownerUid !== uid && source.isPublic !== true) {
      throw new HttpsError("permission-denied", "project is not forkable");
    }

    const ownerSnap = await db.collection("users").doc(uid).get();
    const ownerName =
      (ownerSnap.data() as { displayName?: string } | undefined)?.displayName ??
      null;

    const now = Date.now();
    const forkRef = await db.collection("projects").add({
      ownerUid: uid,
      ownerName,
      name: `${source.name} (fork)`.slice(0, 60),
      prompt: source.prompt,
      tier: source.tier,
      status: "draft",
      plan: null,
      plannedAt: null,
      planTestMode: false,
      forkedFrom: data.projectId,
      createdAt: now,
      updatedAt: now,
      createdAtMs: now,
      updatedAtMs: now,
      isPublic: false,
    });
    logger.info("forkProject: forked", {
      from: data.projectId,
      to: forkRef.id,
    });
    return { projectId: forkRef.id };
  },
);

export const saveCheckpoint = onCall(
  { memory: "256MiB", timeoutSeconds: 60, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as { projectId?: unknown; label?: unknown };
    if (typeof data.projectId !== "string") {
      throw new HttpsError("invalid-argument", "projectId (string) required");
    }
    const db = adminDb();
    const project = await getOwnedProject(db, data.projectId, uid);

    const agentsSnap = await db
      .collection("projects")
      .doc(data.projectId)
      .collection("agents")
      .orderBy("createdAt", "asc")
      .get();
    const agents = agentsSnap.docs.map((d) => {
      const a = d.data() as {
        role: string;
        status: string;
        task: string;
        diffs: unknown;
        createdAt: number;
      };
      return {
        role: a.role,
        status: a.status,
        task: a.task,
        diffs: a.diffs ?? null,
        createdAt: a.createdAt,
      };
    });

    const cpRef = await db
      .collection("projects")
      .doc(data.projectId)
      .collection("checkpoints")
      .add({
        ownerUid: uid,
        label:
          typeof data.label === "string" && data.label.trim()
            ? data.label.trim().slice(0, 60)
            : `checkpoint ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
        projectState: {
          plan: project.plan ?? null,
          status: project.status,
          teamSummary: project.teamSummary ?? null,
        },
        agents,
        createdAt: Date.now(),
      });
    return { checkpointId: cpRef.id };
  },
);

export const rollbackToCheckpoint = onCall(
  { memory: "256MiB", timeoutSeconds: 60, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as {
      projectId?: unknown;
      checkpointId?: unknown;
    };
    if (
      typeof data.projectId !== "string" ||
      typeof data.checkpointId !== "string"
    ) {
      throw new HttpsError(
        "invalid-argument",
        "projectId and checkpointId (strings) required",
      );
    }
    const db = adminDb();
    await getOwnedProject(db, data.projectId, uid);

    const cpSnap = await db
      .collection("projects")
      .doc(data.projectId)
      .collection("checkpoints")
      .doc(data.checkpointId)
      .get();
    const cp = cpSnap.data() as
      | {
          projectState?: {
            plan?: unknown;
            status?: string;
            teamSummary?: string;
          };
        }
      | undefined;
    if (!cp || !cp.projectState) {
      throw new HttpsError("not-found", "checkpoint not found");
    }

    // Safety: snapshot the CURRENT state before rolling back.
    const project = await getOwnedProject(db, data.projectId, uid);
    await db
      .collection("projects")
      .doc(data.projectId)
      .collection("checkpoints")
      .add({
        ownerUid: uid,
        label: "pre-rollback auto-snapshot",
        projectState: {
          plan: project.plan ?? null,
          status: project.status,
          teamSummary: project.teamSummary ?? null,
        },
        agents: [],
        createdAt: Date.now(),
      });

    await db
      .collection("projects")
      .doc(data.projectId)
      .update({
        plan: cp.projectState.plan ?? null,
        status: cp.projectState.status ?? "draft",
        teamSummary: cp.projectState.teamSummary ?? null,
        rolledBackAt: Date.now(),
        updatedAt: Date.now(),
      });
    logger.info("rollbackToCheckpoint: restored", {
      projectId: data.projectId,
      checkpointId: data.checkpointId,
    });
    return { ok: true };
  },
);

export const setProjectVisibility = onCall(
  { memory: "256MiB", timeoutSeconds: 30, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as { projectId?: unknown; isPublic?: unknown };
    if (
      typeof data.projectId !== "string" ||
      typeof data.isPublic !== "boolean"
    ) {
      throw new HttpsError(
        "invalid-argument",
        "projectId (string) and isPublic (boolean) required",
      );
    }
    const db = adminDb();
    await getOwnedProject(db, data.projectId, uid);

    // Denormalize the owner display name for the gallery card.
    const ownerSnap = await db.collection("users").doc(uid).get();
    const ownerName =
      (ownerSnap.data() as { displayName?: string } | undefined)?.displayName ??
      "a FORGE builder";

    await db.collection("projects").doc(data.projectId).update({
      isPublic: data.isPublic,
      ownerName,
      updatedAt: Date.now(),
    });
    return { ok: true, isPublic: data.isPublic };
  },
);
