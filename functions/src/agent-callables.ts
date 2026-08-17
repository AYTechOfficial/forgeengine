/**
 * FORGE — Phase 7 callables: the first real sub-agent (Frontend
 * Engineer) plus its cancellation endpoint.
 *
 * runAgentTask(projectId, taskIndex?) executes ONE frontend task
 * from the stored plan inside a real sandbox (temp dir + allowlisted
 * shell + hard timeouts), streaming structured logs to
 * projects/{projectId}/agents/{agentId}/logs in near-real-time and
 * storing the resulting file diffs on the agent doc. The callable
 * runs synchronously so teardown is always guaranteed.
 *
 * cancelAgentTask(projectId, agentId) flips the agent doc to
 * "cancelling"; the runner notices between actions (and kills any
 * running command's process tree), tears the sandbox down, and
 * finishes as "cancelled" — no orphaned processes, no leftover dirs.
 *
 * AGENT_TEST_MODE (functions/.env.local) swaps ONLY the brain for a
 * scripted sequence; the sandbox machinery stays 100% real.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import {
  runAgentTask as runTaskLoop,
  type AgentBrain,
  type AgentTask,
} from "./agent-runner";
import { callModel as runCascade } from "./router";
import type { BuildPlan } from "./plan-schema";

/* Firestore (Admin) access. In the emulator FIRESTORE_EMULATOR_HOST
 * routes this to :8080. Admin bypasses security rules; every doc
 * written here carries ownerUid so the CLIENT rules can gate reads. */
function adminApp(): App {
  return getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "forge-dev" });
}
function adminDb(): Firestore {
  return getFirestore(adminApp());
}

/** The real brain: the Phase 5 model router with an execution prompt. */
const REAL_AGENT_BRAIN: AgentBrain = async (task, history) => {
  const prompt = [
    "You are the Frontend Engineer agent of FORGE executing one task in a sandbox.",
    `Task: ${task.title} — ${task.description}`,
    task.files.length > 0
      ? `Responsible for files: ${task.files.join(", ")}`
      : "",
    `Project context: ${task.context}`,
    "",
    "Actions so far:",
    history.length === 0
      ? "(none yet)"
      : history
          .slice(-8)
          .map(
            (h) =>
              `- ${h.kind}: ${h.detail}${h.output ? ` → ${h.output.slice(0, 300)}` : ""}`,
          )
          .join("\n"),
    "",
    "Decide the single next action. Reply with ONE JSON object, exactly one of:",
    '{"action":"write_file","path":"src/App.tsx","content":"<full file content>"}',
    '{"action":"run_command","command":"node --version"}',
    '{"action":"done","summary":"what was accomplished"}',
  ]
    .filter(Boolean)
    .join("\n");
  const result = await runCascade({ prompt, maxTokens: 3000 }, logger);
  return result.content;
};

/**
 * ⚠️ TEST-ONLY brains (AGENT_TEST_MODE in functions/.env.local).
 * They drive the REAL sandbox machinery — actual file writes, actual
 * process spawns, actual teardown — with a scripted decision
 * sequence, so Phase 7's acceptance flows can be verified without
 * provider keys. The agent doc records testMode for honest labeling.
 *
 *   scripted → write two real files, run a real command, done
 *   broken   → write a file with a syntax error, run it (real exit
 *              code 1), attempt a disallowed command, then return
 *              garbage twice → surfaces a clear error, never hangs
 */
function makeTestBrain(mode: string): AgentBrain {
  let step = 0;
  const scripted: AgentBrain = async () => {
    step++;
    switch (step) {
      case 1:
        return JSON.stringify({
          action: "write_file",
          path: "src/App.tsx",
          content: [
            "export function App() {",
            '  return <main className="app">Built by the real sandbox</main>;',
            "}",
          ].join("\n"),
        });
      case 2:
        return JSON.stringify({
          action: "write_file",
          path: "src/components/Button.tsx",
          content: [
            "export function Button({ label }: { label: string }) {",
            '  return <button className="btn">{label}</button>;',
            "}",
          ].join("\n"),
        });
      case 3:
        return JSON.stringify({
          action: "run_command",
          command: "node --version",
        });
      case 4:
        return JSON.stringify({
          action: "done",
          summary: "Wrote App.tsx + Button.tsx and verified the runtime.",
        });
      default:
        return JSON.stringify({
          action: "done",
          summary: "scripted steps exhausted",
        });
    }
  };
  const broken: AgentBrain = async () => {
    step++;
    switch (step) {
      case 1:
        return JSON.stringify({
          action: "write_file",
          path: "broken.js",
          content: "const broken = {",
        });
      case 2:
        return JSON.stringify({
          action: "run_command",
          command: "node broken.js",
        });
      case 3:
        return JSON.stringify({
          action: "run_command",
          command: "curl http://example.com",
        });
      default:
        // Garbage twice → the runner surfaces a clear error.
        return "I have no idea what JSON is, sorry!";
    }
  };
  const slow: AgentBrain = async () => {
    step++;
    switch (step) {
      case 1:
        return JSON.stringify({
          action: "write_file",
          path: "slow-task-marker.ts",
          content: "export const marker = true;",
        });
      case 2:
        // Single token (no spaces) — runs a real 30s process so
        // cancellation can be exercised deterministically.
        return JSON.stringify({
          action: "run_command",
          command: "node -e setInterval(()=>{},30000)",
        });
      default:
        return JSON.stringify({ action: "done", summary: "slow path done" });
    }
  };
  if (mode === "broken") return broken;
  if (mode === "slow") return slow;
  return scripted;
}

interface AgentDocData {
  ownerUid: string;
  projectId: string;
  role: string;
  name: string;
  status: string;
  task: string;
  files: string[];
  createdAt: number;
  updatedAt: number;
  endedAt?: number;
  summary?: string;
  testMode?: boolean;
  diffs?: unknown[];
  iterations?: number;
  durationMs?: number;
}

export const runAgentTask = onCall(
  { memory: "512MiB", timeoutSeconds: 300, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError("unauthenticated", "sign-in required");
    }
    const data = request.data as {
      projectId?: unknown;
      taskIndex?: unknown;
      role?: unknown;
    };
    if (
      typeof data.projectId !== "string" ||
      typeof data.taskIndex !== "number"
    ) {
      throw new HttpsError(
        "invalid-argument",
        "projectId (string) and taskIndex (number) are required",
      );
    }
    if (data.role !== undefined && data.role !== "frontend") {
      throw new HttpsError(
        "invalid-argument",
        `role "${String(data.role)}" is not available yet — the other sub-agents arrive in Phase 8`,
      );
    }

    const db = adminDb();
    const projectSnap = await db
      .collection("projects")
      .doc(data.projectId)
      .get();
    const project = projectSnap.data() as
      { ownerUid?: string; plan?: BuildPlan; name?: string } | undefined;
    if (!project || project.ownerUid !== uid) {
      throw new HttpsError("not-found", "project not found");
    }
    if (!project.plan?.tasks?.length) {
      throw new HttpsError("failed-precondition", "project has no plan yet");
    }
    // Prefer the plan's frontend task; fall back to the given index.
    const frontendIndex = project.plan.tasks.findIndex(
      (t) => t.agentRole === "frontend",
    );
    const idx =
      data.taskIndex >= 0 && data.taskIndex < project.plan.tasks.length
        ? data.taskIndex
        : frontendIndex >= 0
          ? frontendIndex
          : 0;
    const planTask = project.plan.tasks[idx];

    const now = Date.now();
    const agentRef = await db
      .collection("projects")
      .doc(data.projectId)
      .collection("agents")
      .add({
        ownerUid: uid,
        projectId: data.projectId,
        role: "frontend",
        name: "Frontend Engineer",
        status: "coding",
        task: planTask.title,
        files: planTask.files,
        createdAt: now,
        updatedAt: now,
        testMode: Boolean(process.env.AGENT_TEST_MODE?.trim()),
      } satisfies AgentDocData);

    const agentId = agentRef.id;
    const logsRef = agentRef.collection("logs");
    let logSeq = 0;
    const sink = {
      log: async (entry: { level: string; message: string }) => {
        await logsRef.add({
          ownerUid: uid,
          agentId,
          level: entry.level,
          message: entry.message,
          timestamp: Date.now(),
          seq: ++logSeq,
        });
      },
    };
    const cancelRequested = async (): Promise<boolean> => {
      const snap = await agentRef.get();
      return snap.data()?.status === "cancelling";
    };

    await sink.log({
      level: "info",
      message: `task received: ${planTask.title}`,
    });

    const testMode = process.env.AGENT_TEST_MODE?.trim() || "";
    if (testMode) {
      logger.warn(
        `runAgentTask: AGENT_TEST_MODE="${testMode}" active — scripted brain, REAL sandbox`,
        { testMode },
      );
    }
    const brain = testMode ? makeTestBrain(testMode) : REAL_AGENT_BRAIN;

    const task: AgentTask = {
      title: planTask.title,
      description: planTask.description,
      files: planTask.files,
      context: `${project.name ?? "project"} — ${project.plan.summary} (stack: ${project.plan.stack.join(", ")})`,
    };

    const result = await runTaskLoop({
      task,
      seedFiles: [
        {
          path: "package.json",
          content: JSON.stringify(
            { name: "sandbox-app", private: true, version: "0.0.0" },
            null,
            2,
          ),
        },
      ],
      brain,
      sink,
      logger,
      cancelRequested,
      deadlineMs: 220_000,
    });

    // Final agent-doc update: status, summary, diffs (truncated for
    // the 1MB Firestore doc limit), stats.
    const trunc = (lines: string[], max = 60): string[] =>
      lines.length > max
        ? [...lines.slice(0, max), `…(+${lines.length - max} more lines)`]
        : lines;
    await agentRef.update({
      status: result.status,
      updatedAt: Date.now(),
      endedAt: Date.now(),
      summary: result.summary,
      iterations: result.iterations,
      durationMs: result.durationMs,
      diffs: result.diffs.map((d) => ({
        path: d.path,
        removed: trunc(d.removed),
        added: trunc(d.added),
      })),
      files: result.files.map((f) => f.path),
    } satisfies Partial<AgentDocData>);

    return {
      agentId,
      status: result.status,
      summary: result.summary,
      files: result.files.map((f) => f.path),
      iterations: result.iterations,
      durationMs: result.durationMs,
      testMode: testMode || null,
    };
  },
);

export const cancelAgentTask = onCall(
  { memory: "256MiB", timeoutSeconds: 30, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError("unauthenticated", "sign-in required");
    }
    const data = request.data as { projectId?: unknown; agentId?: unknown };
    if (
      typeof data.projectId !== "string" ||
      typeof data.agentId !== "string"
    ) {
      throw new HttpsError(
        "invalid-argument",
        "projectId and agentId (strings) are required",
      );
    }
    const ref = adminDb()
      .collection("projects")
      .doc(data.projectId)
      .collection("agents")
      .doc(data.agentId);
    const snap = await ref.get();
    const doc = snap.data() as
      { ownerUid?: string; status?: string } | undefined;
    if (!doc || doc.ownerUid !== uid) {
      throw new HttpsError("not-found", "agent not found");
    }
    if (doc.status !== "coding" && doc.status !== "planning") {
      return { ok: true, alreadyFinished: true, status: doc.status };
    }
    await ref.update({ status: "cancelling", updatedAt: Date.now() });
    logger.info("cancelAgentTask: cancellation requested", {
      projectId: data.projectId,
      agentId: data.agentId,
    });
    return { ok: true, alreadyFinished: false };
  },
);
