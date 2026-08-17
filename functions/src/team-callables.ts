/**
 * FORGE — Phase 8 callables: full team execution + cancellation.
 *
 * runTeam(projectId) executes ALL plan tasks through the
 * dependency-aware team runner in one shared sandbox workspace,
 * streaming every agent's logs to Firestore live. The project doc's
 * status flows building → testing → ready|error, gated by REAL QA
 * command results.
 *
 * cancelTeam(projectId) sets project.teamCancelRequested=true; the
 * runner (and each running command's watcher) reacts, kills process
 * trees, marks remaining agents blocked/cancelled, and tears the
 * workspace down.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import {
  runTeam as runTeamOrchestration,
  type PlanTaskInput,
} from "./team-runner";
import { brainForRole, TEAM_ROLES, type TeamRole } from "./brains";
import { chargeCredits, requireCredits, PRICES } from "./credits";
import type { BuildPlan } from "./plan-schema";

function adminApp(): App {
  return getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "forge-dev" });
}
function adminDb(): Firestore {
  return getFirestore(adminApp());
}

const ROLE_NAMES: Record<TeamRole, string> = {
  frontend: "Frontend Engineer",
  backend: "Backend Engineer",
  "ui-design": "UI/Design Agent",
  feature: "Feature Agent",
  qa: "QA Agent",
  devops: "DevOps Agent",
};

function normalizeTasks(plan: BuildPlan): PlanTaskInput[] {
  return plan.tasks
    .filter((t) => (TEAM_ROLES as readonly string[]).includes(t.agentRole))
    .map((t) => ({
      agentRole: t.agentRole as TeamRole,
      title: t.title,
      description: t.description,
      files: t.files,
      dependencies: t.dependencies.filter((d) =>
        (TEAM_ROLES as readonly string[]).includes(d),
      ),
    }));
}

export const runTeam = onCall(
  { memory: "512MiB", timeoutSeconds: 540, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as { projectId?: unknown };
    if (typeof data.projectId !== "string") {
      throw new HttpsError("invalid-argument", "projectId (string) required");
    }
    const projectId: string = data.projectId;

    const db = adminDb();
    const projectRef = db.collection("projects").doc(projectId);
    const projectSnap = await projectRef.get();
    const project = projectSnap.data() as
      | {
          ownerUid?: string;
          plan?: BuildPlan;
          name?: string;
          status?: string;
          tier?: "fast" | "max" | "extra-effort";
        }
      | undefined;
    if (!project || project.ownerUid !== uid) {
      throw new HttpsError("not-found", "project not found");
    }
    if (!project.plan?.tasks?.length) {
      throw new HttpsError("failed-precondition", "project has no plan yet");
    }
    const tasks = normalizeTasks(project.plan);
    if (tasks.length === 0) {
      throw new HttpsError(
        "failed-precondition",
        "plan has no executable agent tasks",
      );
    }

    // Phase 11: pre-flight credit gate for the whole team.
    try {
      await requireCredits(uid, PRICES.agentStart * tasks.length);
    } catch (err) {
      throw new HttpsError(
        "resource-exhausted",
        err instanceof Error ? err.message : "insufficient credits",
      );
    }

    // Fresh run: clear any previous cancellation flag.
    await projectRef.update({ teamCancelRequested: false });

    const testMode = process.env.AGENT_TEST_MODE?.trim() || "";
    if (testMode) {
      logger.warn(
        `runTeam: AGENT_TEST_MODE="${testMode}" active — scripted brains, REAL sandbox`,
        { testMode },
      );
    }

    const result = await runTeamOrchestration(
      tasks,
      project.name ?? "project",
      {
        createAgent: async (role, task) => {
          // Phase 11: live credit meter — one charge per agent start.
          await chargeCredits(
            uid,
            PRICES.agentStart,
            `agent start (${role})`,
            projectId,
          );
          const now = Date.now();
          const ref = await projectRef.collection("agents").add({
            ownerUid: uid,
            projectId: projectId,
            role,
            name: ROLE_NAMES[role],
            status: "coding",
            task: task.title,
            files: task.files,
            createdAt: now,
            updatedAt: now,
            testMode: Boolean(testMode),
          });
          return ref.id;
        },
        updateAgent: async (agentId, patch) => {
          await projectRef
            .collection("agents")
            .doc(agentId)
            .update({ ...patch, updatedAt: Date.now() });
        },
        log: async (agentId, role, entry) => {
          await projectRef
            .collection("agents")
            .doc(agentId)
            .collection("logs")
            .add({
              ownerUid: uid,
              agentId,
              level: entry.level,
              message: entry.message,
              timestamp: Date.now(),
            });
        },
        updateProject: async (patch) => {
          await projectRef.update(patch);
        },
        cancelRequested: async () => {
          const snap = await projectRef.get();
          return Boolean(snap.data()?.teamCancelRequested);
        },
        brainFor: (role) =>
          brainForRole(role, testMode, project.tier ?? "max", uid, projectId),
        logger,
      },
    );

    if (
      result.status === "error" &&
      /insufficient credits/.test(result.summary)
    ) {
      throw new HttpsError("resource-exhausted", result.summary);
    }

    logger.info("runTeam finished", {
      projectId: projectId,
      status: result.status,
      agents: result.agents.length,
      durationMs: result.durationMs,
    });

    return {
      status: result.status,
      summary: result.summary,
      agents: result.agents,
      files: result.files.map((f) => f.path),
      durationMs: result.durationMs,
      testMode: testMode || null,
    };
  },
);

export const cancelTeam = onCall(
  { memory: "256MiB", timeoutSeconds: 30, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as { projectId?: unknown };
    if (typeof data.projectId !== "string") {
      throw new HttpsError("invalid-argument", "projectId (string) required");
    }
    const ref = adminDb().collection("projects").doc(data.projectId);
    const snap = await ref.get();
    const doc = snap.data() as { ownerUid?: string } | undefined;
    if (!doc || doc.ownerUid !== uid) {
      throw new HttpsError("not-found", "project not found");
    }
    await ref.update({ teamCancelRequested: true });
    logger.info("cancelTeam: requested", { projectId: data.projectId });
    return { ok: true };
  },
);
