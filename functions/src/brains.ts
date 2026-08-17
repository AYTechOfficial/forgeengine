/**
 * FORGE — Role brains (Phase 8).
 *
 * Every sub-agent shares the Phase 7 action protocol
 * (write_file / run_command / done); only the role framing differs.
 * AGENT_TEST_MODE swaps real brains for scripted ones that still
 * drive the REAL sandbox machinery.
 */
import { callModel as runCascade } from "./router";
import { logger } from "firebase-functions";
import type { AgentBrain, AgentHistoryEntry, AgentTask } from "./agent-runner";
import { chargeModelCall } from "./credits";

export const TEAM_ROLES = [
  "frontend",
  "backend",
  "ui-design",
  "feature",
  "qa",
  "devops",
] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

const ROLE_FRAME: Record<TeamRole, string> = {
  frontend:
    "the Frontend Engineer: build the app shell, pages, and reusable UI components",
  backend:
    "the Backend Engineer: design the data schema and API/service layer first — other agents depend on it",
  "ui-design":
    "the UI/Design agent: create the design tokens, theme, and layout primitives the UI is built on",
  feature:
    "the Feature agent: implement the product's core features on top of the existing schema and UI",
  qa: "the QA agent: VERIFY the generated project — syntax-check or run the code/tests with real commands and report honestly",
  devops:
    "the DevOps agent: add CI/workflow config and deployment preparation files",
};

const ACTION_CONTRACT = [
  "Decide the single next action. Reply with ONE JSON object, exactly one of:",
  '{"action":"write_file","path":"src/App.tsx","content":"<full file content>"}',
  '{"action":"run_command","command":"node --version"}',
  '{"action":"done","summary":"what was accomplished"}',
].join("\n");

function buildPrompt(
  role: TeamRole,
  task: AgentTask,
  history: AgentHistoryEntry[],
  workspaceFiles: string[],
): string {
  return [
    `You are ${ROLE_FRAME[role]} of FORGE, executing one task inside the project sandbox.`,
    `Task: ${task.title} — ${task.description}`,
    task.files.length > 0
      ? `You are responsible for: ${task.files.join(", ")}`
      : "",
    `Project context: ${task.context}`,
    workspaceFiles.length > 0
      ? `Files already in the workspace (from other agents): ${workspaceFiles.slice(0, 30).join(", ")}`
      : "",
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
    ACTION_CONTRACT,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The REAL brain for a role: model router (tier-routed) + role framing. */
export function makeRealBrain(
  role: TeamRole,
  tier: "fast" | "max" | "extra-effort" = "max",
  uid?: string,
  projectId?: string,
): AgentBrain {
  return async (task, history) => {
    // The runner does not know about workspace files; the prompt
    // builder accepts an empty list for the shared-workspace note
    // (the callable injects workspace context via task.context).
    const prompt = buildPrompt(role, task, history, []);
    const result = await runCascade({ prompt, maxTokens: 3000, tier }, logger);
    if (uid) {
      await chargeModelCall(uid, result.provider, tier, projectId).catch(
        () => {},
      );
    }
    return result.content;
  };
}

/* ── ⚠️ TEST-ONLY scripted brains (AGENT_TEST_MODE) ──────────────
 * Each drives the REAL sandbox with role-appropriate scripted
 * actions so the full team pipeline verifies without provider keys.
 * Modes: "scripted" (healthy build) | "broken" (QA must catch it).
 */

function json(v: unknown): string {
  return JSON.stringify(v);
}

export function makeScriptedBrain(role: TeamRole, mode: string): AgentBrain {
  let step = 0;
  const healthy: Record<TeamRole, unknown[]> = {
    backend: [
      {
        action: "write_file",
        path: "db/schema.js",
        content: "export const collections = ['users', 'items'];",
      },
      { action: "done", summary: "Schema written (db/schema.js)." },
    ],
    "ui-design": [
      {
        action: "write_file",
        path: "src/theme.css",
        content: ":root { --primary: #6366f1; }",
      },
      { action: "done", summary: "Design tokens written (src/theme.css)." },
    ],
    frontend: [
      {
        action: "write_file",
        path: "src/App.js",
        content: "const app = () => 'app shell'; module.exports = { app };",
      },
      {
        action: "write_file",
        path: "src/main.js",
        content: "const { app } = require('./App'); console.log(app());",
      },
      {
        action: "done",
        summary: "App shell written (src/App.js, src/main.js).",
      },
    ],
    feature: [
      {
        action: "write_file",
        path: "src/features/items.js",
        content: "const list = () => ['a', 'b']; module.exports = { list };",
      },
      {
        action: "run_command",
        command: "node -e console.log('feature-check-ok')",
      },
      { action: "done", summary: "Feature implemented and smoke-checked." },
    ],
    qa: [
      { action: "run_command", command: "node src/main.js" },
      { action: "run_command", command: "node --check src/features/items.js" },
      { action: "done", summary: "All QA checks passed." },
    ],
    devops: [
      {
        action: "write_file",
        path: ".github/workflows/ci.yml",
        content: "build: node src/main.js",
      },
      { action: "done", summary: "CI config written." },
    ],
  };
  // Broken mode: the Frontend Engineer writes genuinely broken code;
  // QA then REALLY runs it and the deterministic gate fails the team.
  const broken: Record<TeamRole, unknown[]> = {
    ...healthy,
    frontend: [
      {
        action: "write_file",
        path: "src/main.js",
        content: "const { app } = require('./App') console.log(app())",
      },
      { action: "done", summary: "App shell written." },
    ],
    qa: [
      { action: "run_command", command: "node --check src/main.js" },
      { action: "done", summary: "QA ran the generated code." },
    ],
  };
  const script = (mode === "broken" ? broken : healthy)[role];
  return async () => {
    const action = script[Math.min(step, script.length - 1)];
    step++;
    return json(action);
  };
}

export function brainForRole(
  role: TeamRole,
  testMode: string,
  tier: "fast" | "max" | "extra-effort" = "max",
  uid?: string,
  projectId?: string,
): AgentBrain {
  return testMode
    ? makeScriptedBrain(role, testMode)
    : makeRealBrain(role, tier, uid, projectId);
}
