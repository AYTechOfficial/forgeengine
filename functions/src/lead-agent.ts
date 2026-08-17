/**
 * FORGE — Lead Orchestrator Agent (planning only). Phase 6.
 *
 * Takes the user's prompt + effort tier, asks callModel() for a
 * structured build plan, validates it against the plan schema, and
 * retries ONCE with a corrective instruction if the output is
 * malformed or schema-invalid. A second failure surfaces a clear
 * error — never a crash, never a silently-bad plan.
 *
 * No sandbox execution, no file writing, no shell commands happen
 * here; sub-agents arrive in Phase 7+.
 *
 * The model caller is injected so unit tests can fake completions
 * without any network.
 */
import { extractJsonObject, validatePlan, type BuildPlan } from "./plan-schema";
import type { RouterLogger } from "./router";

export type ModelCaller = (prompt: string) => Promise<string>;

export interface PlanRequest {
  prompt: string;
  tier: "fast" | "max" | "extra-effort";
}

export interface PlanResult {
  plan: BuildPlan;
  /** Which attempt produced the valid plan (1 or 2). */
  attempts: number;
  /** Provider that served the winning completion, when known. */
  provider?: string;
}

export class PlanValidationError extends Error {
  constructor(
    message: string,
    public readonly attempts: { error: string }[],
  ) {
    super(message);
    this.name = "PlanValidationError";
  }
}

const TIER_GUIDANCE: Record<PlanRequest["tier"], string> = {
  fast: "Keep the plan tight: the minimum feature set that delights, few files, short tasks.",
  max: "Plan a complete, production-quality app with sensible scope (5-8 features).",
  "extra-effort":
    "Plan an ambitious, polished app: richer features, thorough QA and DevOps tasks.",
};

export function buildPlanningPrompt(request: PlanRequest): string {
  return [
    "You are the Lead Orchestrator Agent of FORGE, an autonomous software studio.",
    "Design a build plan for the app described below.",
    "",
    `User prompt: ${request.prompt}`,
    `Effort tier: ${request.tier} — ${TIER_GUIDANCE[request.tier]}`,
    "",
    "Respond with ONLY a single JSON object. No markdown fences, no prose.",
    "The JSON must match this schema exactly:",
    `{
  "projectName": string (1-60 chars, brandable),
  "summary": string (20-600 chars),
  "stack": string[] (2-10 technologies),
  "features": [{ "name": string, "description": string }] (3-10),
  "files": [{ "path": string (relative path), "purpose": string }] (4-30),
  "tasks": [{
    "agentRole": "frontend" | "backend" | "ui-design" | "feature" | "qa" | "devops",
    "title": string,
    "description": string,
    "files": string[] (paths from the files list),
    "dependencies": agentRole[] (roles that must finish before this task)
  }] (4-16 tasks covering the roles that make sense)
}`,
  ].join("\n");
}

function buildRetryPrompt(previous: string, reason: string): string {
  return [
    "Your previous response was NOT valid for the plan schema.",
    `Reason: ${reason}`,
    "Return ONLY the corrected JSON object matching the schema. No fences, no prose.",
    "--- previous response (first 500 chars) ---",
    previous.slice(0, 500),
  ].join("\n");
}

/**
 * Run the plan loop: generate → validate → (retry once) → validate.
 * Throws PlanValidationError if both attempts fail.
 */
export async function planWithRetry(
  request: PlanRequest,
  modelCaller: ModelCaller,
  logger: RouterLogger,
): Promise<PlanResult> {
  const prompt = buildPlanningPrompt(request);
  const attempts: { error: string }[] = [];

  let currentPrompt = prompt;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let raw: string;
    try {
      raw = await modelCaller(currentPrompt);
    } catch (err) {
      // The model router itself failed (all providers down etc.).
      attempts.push({
        error: err instanceof Error ? err.message : "model call failed",
      });
      logger.warn(`planProject: model call failed on attempt ${attempt}`, {
        attempt,
      });
      if (attempt === 2) break;
      continue;
    }

    try {
      const parsed = extractJsonObject(raw);
      const validated = validatePlan(parsed);
      if (validated.ok) {
        logger.info(`planProject: valid plan on attempt ${attempt}`, {
          attempt,
        });
        return { plan: validated.plan, attempts: attempt };
      }
      attempts.push({ error: `schema invalid: ${validated.reason}` });
      logger.warn(
        `planProject: schema invalid on attempt ${attempt} (${validated.reason})`,
        { attempt },
      );
      currentPrompt = buildRetryPrompt(raw, validated.reason);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "unparseable JSON";
      attempts.push({ error: `unparseable: ${reason}` });
      logger.warn(`planProject: unparseable output on attempt ${attempt}`, {
        attempt,
        reason,
      });
      currentPrompt = buildRetryPrompt(raw, reason);
    }
  }

  throw new PlanValidationError(
    `could not produce a valid plan: ${attempts
      .map((a, i) => `attempt ${i + 1}: ${a.error}`)
      .join("; ")}`,
    attempts,
  );
}
