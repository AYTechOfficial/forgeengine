/**
 * FORGE — Lead Agent planning tests (Phase 6).
 *
 * The model caller is injected, so no network and no keys. Covers:
 *   - valid JSON first try
 *   - JSON wrapped in ``` fences / prose (extraction)
 *   - schema-invalid first attempt → corrective retry succeeds
 *   - malformed twice → PlanValidationError with both reasons
 *   - model router failure (rejects) both attempts → surfaced error
 *   - prompt includes the user prompt, tier guidance, and schema
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPlanningPrompt,
  planWithRetry,
  PlanValidationError,
} from "./lead-agent";
import { extractJsonObject, validatePlan } from "./plan-schema";
import type { RouterLogger } from "./router";

function makeLogger() {
  const entries: { level: string; message: string }[] = [];
  return {
    entries,
    logger: {
      info: (m: string) => entries.push({ level: "info", message: m }),
      warn: (m: string) => entries.push({ level: "warn", message: m }),
      error: (m: string) => entries.push({ level: "error", message: m }),
    } satisfies RouterLogger,
  };
}

const VALID_PLAN = {
  projectName: "Habit Hero",
  summary:
    "A habit tracker with streaks, reminders, and a stats dashboard that keeps users coming back daily.",
  stack: ["next", "typescript", "tailwind", "firestore"],
  features: [
    { name: "Streaks", description: "Daily streak tracking with freeze" },
    { name: "Reminders", description: "Push reminders at set times" },
    { name: "Stats", description: "Weekly completion charts" },
  ],
  files: [
    { path: "src/app/page.tsx", purpose: "Landing page" },
    { path: "src/app/stats.tsx", purpose: "Stats dashboard" },
    { path: "src/lib/habits.ts", purpose: "Habit data layer" },
    { path: "src/lib/notify.ts", purpose: "Reminder scheduling" },
  ],
  tasks: [
    {
      agentRole: "backend",
      title: "Habit schema + API",
      description: "Design the habits collection and access functions.",
      files: ["src/lib/habits.ts"],
      dependencies: [],
    },
    {
      agentRole: "frontend",
      title: "Build the dashboard",
      description: "Streak list and stats dashboard UI.",
      files: ["src/app/page.tsx", "src/app/stats.tsx"],
      dependencies: ["backend"],
    },
    {
      agentRole: "qa",
      title: "Test the flow",
      description: "End-to-end smoke tests.",
      files: [],
      dependencies: ["frontend"],
    },
    {
      agentRole: "devops",
      title: "CI pipeline",
      description: "Build-and-test workflow on push.",
      files: [],
      dependencies: [],
    },
  ],
};

describe("extractJsonObject", () => {
  it("parses bare JSON", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses ```json-fenced JSON", () => {
    const text = "```json\n" + JSON.stringify(VALID_PLAN) + "\n```";
    expect(extractJsonObject(text)).toEqual(VALID_PLAN);
  });

  it("parses JSON surrounded by prose", () => {
    const text =
      "Here is your plan:\n" +
      JSON.stringify(VALID_PLAN) +
      "\nHope this helps!";
    expect(extractJsonObject(text)).toEqual(VALID_PLAN);
  });

  it("throws when no object present", () => {
    expect(() => extractJsonObject("no json here")).toThrow(/no JSON object/);
  });
});

describe("validatePlan", () => {
  it("accepts a conformant plan", () => {
    const result = validatePlan(VALID_PLAN);
    expect(result.ok).toBe(true);
  });

  it("rejects wrong shapes with a located reason", () => {
    const result = validatePlan({ ...VALID_PLAN, stack: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("stack");
  });
});

describe("planWithRetry", () => {
  afterEach(() => vi.restoreAllMocks());

  it("valid JSON first try → attempts=1", async () => {
    const { logger, entries } = makeLogger();
    const caller = vi.fn(async () => JSON.stringify(VALID_PLAN));
    const result = await planWithRetry(
      { prompt: "habit tracker", tier: "max" },
      caller,
      logger,
    );
    expect(result.attempts).toBe(1);
    expect(result.plan.projectName).toBe("Habit Hero");
    expect(caller).toHaveBeenCalledTimes(1);
    expect(entries.some((e) => e.message.includes("attempt 1"))).toBe(true);
  });

  it("fenced JSON accepted without retry", async () => {
    const { logger } = makeLogger();
    const caller = vi.fn(
      async () => "```json\n" + JSON.stringify(VALID_PLAN) + "\n```",
    );
    const result = await planWithRetry(
      { prompt: "x", tier: "fast" },
      caller,
      logger,
    );
    expect(result.attempts).toBe(1);
    expect(caller).toHaveBeenCalledTimes(1);
  });

  it("schema-invalid first → corrective retry produces valid plan", async () => {
    const { logger, entries } = makeLogger();
    const caller = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({ ...VALID_PLAN, features: ["just strings"] }),
      )
      .mockResolvedValueOnce(JSON.stringify(VALID_PLAN));
    const result = await planWithRetry(
      { prompt: "x", tier: "max" },
      caller,
      logger,
    );
    expect(result.attempts).toBe(2);
    expect(caller).toHaveBeenCalledTimes(2);
    // The retry prompt must explain what was wrong.
    const retryArg = caller.mock.calls[1][0] as string;
    expect(retryArg).toContain("NOT valid");
    expect(retryArg).toContain("features");
    expect(entries.some((e) => e.message.includes("schema invalid"))).toBe(
      true,
    );
  });

  it("malformed twice → PlanValidationError with both reasons, no crash", async () => {
    const { logger } = makeLogger();
    const caller = vi.fn(async () => "I cannot do JSON, sorry!");
    await expect(
      planWithRetry({ prompt: "x", tier: "fast" }, caller, logger),
    ).rejects.toBeInstanceOf(PlanValidationError);
    expect(caller).toHaveBeenCalledTimes(2);
    try {
      await planWithRetry({ prompt: "x", tier: "fast" }, caller, logger);
    } catch (err) {
      const e = err as PlanValidationError;
      expect(e.attempts).toHaveLength(2);
      expect(e.attempts[0].error).toContain("unparseable");
    }
  });

  it("model router failure on both attempts → surfaced as error", async () => {
    const { logger } = makeLogger();
    const caller = vi.fn(async () => {
      throw new Error("all providers failed: glm(HTTP 401)");
    });
    await expect(
      planWithRetry({ prompt: "x", tier: "max" }, caller, logger),
    ).rejects.toThrow(/all providers failed/);
    expect(caller).toHaveBeenCalledTimes(2);
  });

  it("planning prompt embeds user prompt, tier guidance, and schema", () => {
    const p1 = buildPlanningPrompt({ prompt: "recipe manager", tier: "max" });
    expect(p1).toContain("recipe manager");
    expect(p1).toContain("max");
    expect(p1).toContain("projectName");
    expect(p1).toContain("agentRole");
    const p2 = buildPlanningPrompt({
      prompt: "x",
      tier: "extra-effort",
    });
    expect(p2).toContain("ambitious");
  });
});
