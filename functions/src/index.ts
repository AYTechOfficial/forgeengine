/**
 * FORGE Cloud Functions — Phase 5: Model Router.
 *
 * `callModel` is an INTERNAL callable function. It is the only door
 * to LLM providers in the whole system; later phases (Lead Agent,
 * sub-agents) call it rather than talking to providers directly.
 *
 * Which provider actually served each call is logged (functions
 * logger) and returned in the response metadata.
 *
 * Deploy config: keys live in server-side env config only
 * (functions/.env locally; `firebase functions:secrets` for prod —
 * see SETUP.md §8). They are never included in any response.
 *
 * TODO(Phase 9/11): enforce App Check / admin-only auth on this
 * callable before exposing the app publicly. During local emulator
 * development the callable is open by design so the internal test
 * page can exercise it.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { callModel as runCascade, CallModelError } from "./router";
import type { ProviderId } from "./providers";
import {
  planWithRetry,
  PlanValidationError,
  type ModelCaller,
} from "./lead-agent";
import { buildPlanSchema, type BuildPlan } from "./plan-schema";
import { chargeModelCall, requireCredits } from "./credits";

// Phase 7 — first real sub-agent (Frontend Engineer) + cancellation.
export { runAgentTask, cancelAgentTask } from "./agent-callables";
// Phase 8 — full dependency-aware team + cancellation.
export { runTeam, cancelTeam } from "./team-callables";
// Phase 9 — GitHub publishing (token server-side, confirm-gated).
export { publishToGithub } from "./github-publish";
// Phase 10 — deployment (vercel | firebase | render).
export { deployProject } from "./deploy";
// Phase 11 — forking, checkpoints/rollback, gallery opt-in.
export {
  forkProject,
  saveCheckpoint,
  rollbackToCheckpoint,
  setProjectVisibility,
} from "./project-features";

export const callModel = onCall(
  { memory: "256MiB", timeoutSeconds: 120, region: "us-central1" },
  (request) => {
    const data = request.data as {
      prompt?: unknown;
      maxTokens?: unknown;
      providerOrder?: unknown;
      tier?: unknown;
    };

    if (typeof data.prompt !== "string" || data.prompt.trim() === "") {
      throw new HttpsError("invalid-argument", "prompt (string) is required");
    }
    const maxTokens =
      typeof data.maxTokens === "number" && data.maxTokens > 0
        ? Math.min(Math.floor(data.maxTokens), 8192)
        : undefined;
    const providerOrder =
      Array.isArray(data.providerOrder) &&
      data.providerOrder.every((p): p is ProviderId =>
        ["glm", "nvidia-nim", "openrouter"].includes(p as ProviderId),
      )
        ? (data.providerOrder as ProviderId[])
        : undefined;

    const tier =
      data.tier === "fast" ||
      data.tier === "max" ||
      data.tier === "extra-effort"
        ? data.tier
        : undefined;
    return runCascade(
      { prompt: data.prompt, maxTokens, providerOrder, tier },
      logger,
    ).catch((err) => {
      if (err instanceof CallModelError) {
        // Surface the structured attempt trail to the caller; the
        // functions log already has the per-provider detail.
        throw new HttpsError("unavailable", err.message, {
          attempts: err.attempts,
        } as unknown as object);
      }
      throw err instanceof HttpsError
        ? err
        : new HttpsError("internal", "callModel failed unexpectedly");
    });
  },
);

/* ============================================================
 * Phase 6 — Lead Orchestrator Agent (planning only).
 *
 * planProject(prompt, tier) → validated BuildPlan JSON. Uses the
 * Phase 5 model router (callModel) internally; retries once on
 * malformed output; surfaces a clear error after two bad attempts.
 * No sandbox execution / file writing happens here.
 * ============================================================ */

const REAL_MODEL_CALLER: ModelCaller = async (prompt) => {
  const result = await runCascade({ prompt, maxTokens: 2048 }, logger);
  return result.content;
};

/** Tier-aware caller factory (Phase 11): tier measurably changes
 *  routing, and each served call charges credits by provider × tier. */
const tierModelCaller =
  (
    tier: "fast" | "max" | "extra-effort",
    uid: string,
    projectId?: string,
  ): ModelCaller =>
  async (prompt) => {
    const result = await runCascade({ prompt, maxTokens: 2048, tier }, logger);
    await chargeModelCall(uid, result.provider, tier, projectId).catch((e) =>
      logger.warn("planProject: credit charge failed", { error: String(e) }),
    );
    return result.content;
  };

/**
 * ⚠️ TEST-ONLY responder (clearly labeled; enabled ONLY when
 * PLAN_TEST_MODE is set in functions/.env). It never touches a real
 * provider and exists so the planning pipeline can be exercised
 * locally without API keys or token spend. The response metadata
 * carries testMode: true so the UI can label it honestly.
 *
 * Modes:
 *   valid           → schema-conformant canned plan, first try
 *   retry-then-valid→ malformed output first, valid plan on retry
 *   always-malformed→ malformed both times (surfaces the error path)
 */
function makeTestModelCaller(mode: string): ModelCaller {
  const validPlan: BuildPlan = buildPlanSchema.parse({
    projectName: "Test Mode App",
    summary:
      "A canned, schema-conformant plan produced by PLAN_TEST_MODE for local pipeline verification without any real model call.",
    stack: ["next", "typescript", "tailwind", "firestore"],
    features: [
      { name: "Auth", description: "Email + OAuth sign in" },
      { name: "Dashboard", description: "Per-user data overview" },
      { name: "Search", description: "Full-text search across items" },
    ],
    files: [
      { path: "db/schema.js", purpose: "Data schema" },
      { path: "src/theme.css", purpose: "Design tokens" },
      { path: "src/App.js", purpose: "App shell" },
      { path: "src/main.js", purpose: "Entry point" },
      { path: "src/features/items.js", purpose: "Core feature" },
      { path: ".github/workflows/ci.yml", purpose: "CI pipeline" },
    ],
    tasks: [
      {
        agentRole: "backend",
        title: "Model the data layer",
        description: "Define the schema and data access helpers.",
        files: ["db/schema.js"],
        dependencies: [],
      },
      {
        agentRole: "ui-design",
        title: "Design tokens + theme",
        description: "Create the visual token set.",
        files: ["src/theme.css"],
        dependencies: [],
      },
      {
        agentRole: "frontend",
        title: "Build the app shell",
        description: "App entry and shell components.",
        files: ["src/App.js", "src/main.js"],
        dependencies: ["backend"],
      },
      {
        agentRole: "feature",
        title: "Implement the core feature",
        description: "Build the primary feature on the schema and shell.",
        files: ["src/features/items.js"],
        dependencies: ["backend", "frontend"],
      },
      {
        agentRole: "devops",
        title: "Ship the CI pipeline",
        description: "Build-and-test workflow on every push.",
        files: [".github/workflows/ci.yml"],
        dependencies: [],
      },
      {
        agentRole: "qa",
        title: "Verify the build",
        description: "Run the generated code and gate the release.",
        files: [],
        dependencies: ["frontend", "feature"],
      },
    ],
  });
  let calls = 0;
  return async () => {
    calls++;
    if (mode === "always-malformed") {
      return "Sorry! I can't produce JSON today. Here is prose instead.";
    }
    if (mode === "retry-then-valid" && calls === 1) {
      // Schema-violating: features is a plain string array.
      return JSON.stringify({ ...validPlan, features: ["Auth", "Search"] });
    }
    return JSON.stringify(validPlan);
  };
}

export const planProject = onCall(
  { memory: "256MiB", timeoutSeconds: 180, region: "us-central1" },
  async (request) => {
    const data = request.data as {
      prompt?: unknown;
      tier?: unknown;
    };
    if (typeof data.prompt !== "string" || data.prompt.trim() === "") {
      throw new HttpsError("invalid-argument", "prompt (string) is required");
    }
    const tier =
      data.tier === "fast" ||
      data.tier === "max" ||
      data.tier === "extra-effort"
        ? data.tier
        : "max";

    const testMode = process.env.PLAN_TEST_MODE?.trim() || "";
    const modelCaller = testMode
      ? makeTestModelCaller(testMode)
      : REAL_MODEL_CALLER;
    if (testMode) {
      logger.warn(
        `planProject: PLAN_TEST_MODE="${testMode}" is active — NO real model will be called`,
        { testMode },
      );
    }

    // Phase 11: pre-flight credit gate for planning.
    try {
      await requireCredits(request.auth!.uid, 3);
    } catch (err) {
      throw new HttpsError(
        "resource-exhausted",
        err instanceof Error ? err.message : "insufficient credits",
      );
    }
    try {
      const tierCaller = testMode
        ? modelCaller
        : tierModelCaller(tier, request.auth!.uid);
      const result = await planWithRetry(
        { prompt: data.prompt.trim(), tier },
        tierCaller,
        logger,
      );
      return {
        plan: result.plan,
        attempts: result.attempts,
        testMode: testMode || null,
      };
    } catch (err) {
      if (err instanceof PlanValidationError) {
        throw new HttpsError("failed-precondition", err.message, {
          attempts: err.attempts,
          testMode: testMode || null,
        } as unknown as object);
      }
      if (err instanceof CallModelError) {
        throw new HttpsError("unavailable", err.message, {
          attempts: err.attempts,
          testMode: testMode || null,
        } as unknown as object);
      }
      throw new HttpsError("internal", "planProject failed unexpectedly");
    }
  },
);
