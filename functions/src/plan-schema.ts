/**
 * FORGE — Build-plan JSON schema (Phase 6).
 *
 * The Lead Agent must return a plan conforming to this schema. The
 * same shape is mirrored client-side (src/types/index.ts) for the
 * Live Build Room UI.
 */
import { z } from "zod";

export const AGENT_ROLES = [
  "frontend",
  "backend",
  "ui-design",
  "feature",
  "qa",
  "devops",
] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

export const buildPlanSchema = z.object({
  projectName: z
    .string()
    .min(1)
    .max(60)
    .describe("Short, brandable project name"),
  summary: z
    .string()
    .min(20)
    .max(600)
    .describe("One-paragraph description of what will be built"),
  stack: z
    .array(z.string().min(1).max(40))
    .min(2)
    .max(10)
    .describe("Technology stack, e.g. next, typescript, firestore"),
  features: z
    .array(
      z.object({
        name: z.string().min(1).max(60),
        description: z.string().min(1).max(200),
      }),
    )
    .min(3)
    .max(10)
    .describe("Core user-facing features"),
  files: z
    .array(
      z.object({
        path: z
          .string()
          .min(1)
          .max(200)
          .regex(/^[a-zA-Z0-9._\-/]+$/, "path must be a relative file path"),
        purpose: z.string().min(1).max(200),
      }),
    )
    .min(4)
    .max(30)
    .describe("Files the agent team will create"),
  tasks: z
    .array(
      z.object({
        agentRole: z.enum(AGENT_ROLES),
        title: z.string().min(1).max(80),
        description: z.string().min(1).max(400),
        files: z.array(z.string().min(1).max(200)).min(0).max(20),
        dependencies: z.array(z.enum(AGENT_ROLES)).min(0).max(5),
      }),
    )
    .min(4)
    .max(16)
    .describe("Sub-agent task list covering all six roles where sensible"),
});

export type BuildPlan = z.infer<typeof buildPlanSchema>;

/**
 * Extract a JSON object from a model response. Models frequently wrap
 * output in ```json fences or add prose despite instructions; this
 * tolerates both by locating the outermost { ... } block.
 */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  // Fast path: pure JSON.
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through to fence/brace extraction
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("no JSON object found in model output");
  }
  return JSON.parse(trimmed.slice(start, end + 1));
}

/** Validate a parsed value against the plan schema; returns a short
 *  human-readable reason when invalid (used for the retry prompt). */
export function validatePlan(
  value: unknown,
): { ok: true; plan: BuildPlan } | { ok: false; reason: string } {
  const result = buildPlanSchema.safeParse(value);
  if (result.success) {
    return { ok: true, plan: result.data };
  }
  const first = result.error.issues[0];
  const path = first.path.length > 0 ? first.path.join(".") : "root";
  return {
    ok: false,
    reason: `${path}: ${first.message} (${result.error.issues.length} issue${result.error.issues.length === 1 ? "" : "s"})`,
  };
}
