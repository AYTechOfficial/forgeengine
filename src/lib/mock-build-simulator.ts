/**
 * FORGE — Mock build simulator (Phase 4).
 *
 * ⚠️ THIS IS 100% HARDCODED MOCK DATA. There is NO model call, NO
 * sandbox, and NO shell execution anywhere in this file. It exists
 * only to drive the Live Build Room UI with a realistic agent run so
 * the interface can be built and verified before real agents exist.
 *
 * Phase 6 replaces the Lead Agent's "plan" with a real callModel()
 * plan; Phase 7+ replaces sub-agent execution with real sandboxes and
 * Firestore-streamed logs. This module is then deleted.
 *
 * The engine is a declarative timeline: an ordered list of steps,
 * each with a delay and a state mutation. A runner schedules them
 * with setTimeout and emits an immutable snapshot to a subscriber.
 */

import type { AgentRole, AgentStatus, ForgePlanTask, LogLevel } from "@/types";

/** Simulated overall run status (mirrors ProjectStatus minus drafts). */
export type MockRunStatus =
  "planning" | "building" | "testing" | "ready" | "error";

export interface MockAgent {
  id: string;
  role: AgentRole;
  name: string;
  /** One-line description of the agent's current task. */
  task: string;
  status: AgentStatus;
  /** 0–100 per-agent progress for the mini progress bars. */
  progress: number;
  /** Files this agent is responsible for (mock plan output). */
  files: string[];
}

export interface MockLogLine {
  id: number;
  agentId: string;
  agentName: string;
  level: LogLevel;
  message: string;
  /** Epoch ms the line was "generated". */
  timestamp: number;
}

export interface MockDiff {
  id: string;
  agentId: string;
  path: string;
  /** Unified-diff style hunks: removed lines then added lines. */
  removed: string[];
  added: string[];
}

export interface MockRunState {
  running: boolean;
  overallStatus: MockRunStatus;
  /** 0–100 weighted completion across all agents. */
  overallProgress: number;
  agents: MockAgent[];
  logs: MockLogLine[];
  diffs: MockDiff[];
}

/** Agent metadata used to seed the mock org chart. */
const AGENT_SEED: Omit<MockAgent, "status" | "progress">[] = [
  {
    id: "lead",
    role: "lead",
    name: "Lead Agent",
    task: "Orchestrating the build",
    files: ["plan.json"],
  },
  {
    id: "backend",
    role: "backend",
    name: "Backend Engineer",
    task: "Schema + API layer",
    files: ["db/schema.sql", "src/api/routes.ts"],
  },
  {
    id: "frontend",
    role: "frontend",
    name: "Frontend Engineer",
    task: "App shell + components",
    files: ["src/App.tsx", "src/components/Button.tsx"],
  },
  {
    id: "ui-design",
    role: "ui-design",
    name: "UI/Design Agent",
    task: "Design tokens + layout",
    files: ["src/theme.css", "src/layout/Grid.tsx"],
  },
  {
    id: "feature",
    role: "feature",
    name: "Feature Agent",
    task: "Feature: prompt history",
    files: ["src/features/history.tsx"],
  },
  {
    id: "qa",
    role: "qa",
    name: "QA Agent",
    task: "Build + test verification",
    files: ["tests/app.test.ts"],
  },
  {
    id: "devops",
    role: "devops",
    name: "DevOps Agent",
    task: "CI pipeline + deploy config",
    files: [".github/workflows/ci.yml", "vercel.json"],
  },
];

type Mutation = (draft: MockRunState) => void;

interface Step {
  /** Delay from the previous step in ms. */
  afterMs: number;
  apply: Mutation;
}

function setStatus(
  draft: MockRunState,
  agentId: string,
  status: AgentStatus,
  task?: string,
) {
  const agent = draft.agents.find((a) => a.id === agentId);
  if (!agent) return;
  agent.status = status;
  if (task !== undefined) agent.task = task;
}

function setProgress(draft: MockRunState, agentId: string, progress: number) {
  const agent = draft.agents.find((a) => a.id === agentId);
  if (agent) agent.progress = Math.min(100, Math.max(0, progress));
}

let logSeq = 0;

function log(
  draft: MockRunState,
  agentId: string,
  level: LogLevel,
  message: string,
) {
  const agent = draft.agents.find((a) => a.id === agentId);
  draft.logs.push({
    id: ++logSeq,
    agentId,
    agentName: agent?.name ?? agentId,
    level,
    message,
    timestamp: Date.now(),
  });
  // Keep the terminal panel bounded.
  if (draft.logs.length > 200) draft.logs.splice(0, draft.logs.length - 200);
}

function addDiff(
  draft: MockRunState,
  agentId: string,
  path: string,
  removed: string[],
  added: string[],
) {
  draft.diffs.push({
    id: `${agentId}:${path}:${Date.now()}`,
    agentId,
    path,
    removed,
    added,
  });
}

/** Weighted completion: done=100, error/blocked freeze progress, etc. */
function recomputeOverall(draft: MockRunState) {
  const weightFor = (s: AgentStatus): number => {
    switch (s) {
      case "done":
        return 100;
      case "testing":
        return 80;
      case "coding":
        return 50;
      case "planning":
        return 20;
      case "blocked":
      case "error":
      case "cancelling":
      case "cancelled":
        return 10;
    }
  };
  const total = draft.agents.reduce((sum, a) => sum + weightFor(a.status), 0);
  draft.overallProgress = Math.round(total / draft.agents.length);
}

/**
 * The scripted mock run. Deliberately includes every agent state at
 * least once: planning → coding → testing → done, plus a Blocked
 * event (Feature waits on Backend's schema) and an Error event (QA
 * hits a type error, retries, passes).
 */
function buildTimeline(): Step[] {
  return [
    // ── Lead plans ──────────────────────────────────────────────
    {
      afterMs: 0,
      apply: (d) => {
        d.running = true;
        d.overallStatus = "planning";
        setStatus(d, "lead", "planning", "Parsing the user prompt");
        log(d, "lead", "info", "Received build request (tier: mock-tier)");
        log(d, "lead", "info", "Analyzing prompt requirements…");
      },
    },
    {
      afterMs: 1200,
      apply: (d) => {
        setProgress(d, "lead", 40);
        log(
          d,
          "lead",
          "debug",
          "Selected stack: Next.js + Firestore (mock plan)",
        );
      },
    },
    {
      afterMs: 1400,
      apply: (d) => {
        setProgress(d, "lead", 80);
        log(d, "lead", "info", "Drafting file list and sub-agent tasks…");
      },
    },
    {
      afterMs: 1400,
      apply: (d) => {
        d.overallStatus = "building";
        setStatus(d, "lead", "coding", "Dispatching sub-agent tasks");
        addDiff(
          d,
          "lead",
          "plan.json",
          [],
          [
            "{",
            '  "name": "mock-app",',
            '  "stack": ["next", "firebase"],',
            '  "agents": 6,',
            '  "files": 9',
            "}",
          ],
        );
        log(d, "lead", "info", "Plan committed — dispatching 6 sub-agents");
        for (const id of ["backend", "frontend", "ui-design"]) {
          setStatus(d, id, "planning");
        }
        log(d, "backend", "info", "Task received: schema + API layer");
        log(d, "frontend", "info", "Task received: app shell + components");
        log(d, "ui-design", "info", "Task received: design tokens + layout");
      },
    },

    // ── Backend: schema first (Feature depends on it) ───────────
    {
      afterMs: 1600,
      apply: (d) => {
        setStatus(d, "backend", "coding", "Writing db/schema.sql");
        setProgress(d, "backend", 30);
        log(
          d,
          "backend",
          "debug",
          "Designing collections: users, prompts, runs",
        );
      },
    },
    {
      afterMs: 1800,
      apply: (d) => {
        addDiff(
          d,
          "backend",
          "db/schema.sql",
          ["CREATE TABLE users (id INT);"],
          [
            "CREATE TABLE users (",
            "  id TEXT PRIMARY KEY,",
            "  email TEXT,",
            "  created_at TIMESTAMP",
            ");",
            "CREATE TABLE prompts (",
            "  id TEXT PRIMARY KEY,",
            "  user_id TEXT REFERENCES users(id),",
            "  body TEXT",
            ");",
          ],
        );
        setProgress(d, "backend", 60);
        log(d, "backend", "info", "db/schema.sql written (+10 lines)");
      },
    },

    // ── UI/Design works in parallel ─────────────────────────────
    {
      afterMs: 1600,
      apply: (d) => {
        setStatus(d, "ui-design", "coding", "Generating design tokens");
        setProgress(d, "ui-design", 40);
        log(d, "ui-design", "debug", "Palette: indigo primary, slate neutrals");
      },
    },
    {
      afterMs: 2000,
      apply: (d) => {
        addDiff(
          d,
          "ui-design",
          "src/theme.css",
          [],
          [
            ":root {",
            "  --color-primary: #6366f1;",
            "  --color-surface: #0f172a;",
            "  --radius-card: 16px;",
            "}",
          ],
        );
        setProgress(d, "ui-design", 90);
        setStatus(d, "ui-design", "testing", "Verifying token contrast ratios");
        log(d, "ui-design", "info", "src/theme.css written (+6 lines)");
      },
    },

    // ── Feature agent BLOCKS on backend schema ──────────────────
    {
      afterMs: 1200,
      apply: (d) => {
        setStatus(
          d,
          "feature",
          "blocked",
          "Waiting on db/schema.sql (backend)",
        );
        log(
          d,
          "feature",
          "warn",
          "Blocked: dependency db/schema.sql not committed yet",
        );
        recomputeOverall(d);
      },
    },

    // ── Frontend starts ─────────────────────────────────────────
    {
      afterMs: 1600,
      apply: (d) => {
        setStatus(d, "frontend", "coding", "Building app shell");
        setProgress(d, "frontend", 35);
        log(d, "frontend", "debug", "Scaffolding routes and layout");
      },
    },
    {
      afterMs: 2200,
      apply: (d) => {
        addDiff(
          d,
          "frontend",
          "src/App.tsx",
          ["export default function App() { return null; }"],
          [
            'import { Grid } from "./layout/Grid";',
            "",
            "export default function App() {",
            '  return <Grid title="Mock App">Hello FORGE</Grid>;',
            "}",
          ],
        );
        setProgress(d, "frontend", 70);
        log(d, "frontend", "info", "src/App.tsx written (+5 lines)");
      },
    },
    {
      afterMs: 1800,
      apply: (d) => {
        addDiff(
          d,
          "frontend",
          "src/components/Button.tsx",
          [],
          [
            "export function Button({ label }: { label: string }) {",
            '  return <button className="btn">{label}</button>;',
            "}",
          ],
        );
        setProgress(d, "frontend", 95);
        log(
          d,
          "frontend",
          "info",
          "src/components/Button.tsx written (+3 lines)",
        );
      },
    },

    // ── Backend finishes → Feature unblocks ─────────────────────
    {
      afterMs: 1600,
      apply: (d) => {
        addDiff(
          d,
          "backend",
          "src/api/routes.ts",
          [],
          [
            'import { db } from "../db";',
            "",
            "export async function listPrompts(userId: string) {",
            '  return db.prompts.where("user_id").eq(userId);',
            "}",
          ],
        );
        setStatus(d, "backend", "testing", "Running schema smoke checks");
        setProgress(d, "backend", 85);
        log(d, "backend", "debug", "Smoke check: 12 inserts, 0 failures");
      },
    },
    {
      afterMs: 1400,
      apply: (d) => {
        setStatus(d, "backend", "done", "Schema + API complete");
        setProgress(d, "backend", 100);
        log(d, "backend", "info", "Task complete — schema committed");
        setStatus(d, "feature", "planning", "Reading schema, planning feature");
        log(d, "feature", "info", "Unblocked — dependency ready");
      },
    },

    // ── UI/Design + Frontend wrap up ────────────────────────────
    {
      afterMs: 1000,
      apply: (d) => {
        setStatus(d, "ui-design", "done", "Design system ready");
        setProgress(d, "ui-design", 100);
        log(d, "ui-design", "info", "Contrast checks passed (WCAG AA)");
      },
    },
    {
      afterMs: 1000,
      apply: (d) => {
        setStatus(d, "frontend", "testing", "Type-checking components");
        log(d, "frontend", "debug", "tsc --noEmit …");
      },
    },
    {
      afterMs: 1600,
      apply: (d) => {
        setStatus(d, "frontend", "done", "App shell complete");
        setProgress(d, "frontend", 100);
        log(d, "frontend", "info", "Type-check passed");
      },
    },

    // ── Feature codes ───────────────────────────────────────────
    {
      afterMs: 1400,
      apply: (d) => {
        setStatus(d, "feature", "coding", "Building prompt history view");
        setProgress(d, "feature", 45);
        log(d, "feature", "debug", "Wiring listPrompts() into the UI");
      },
    },
    {
      afterMs: 2200,
      apply: (d) => {
        addDiff(
          d,
          "feature",
          "src/features/history.tsx",
          [],
          [
            'import { listPrompts } from "../api/routes";',
            "",
            "export function History({ userId }: { userId: string }) {",
            "  const items = listPrompts(userId);",
            "  return <ul>{items.map((i) => <li key={i.id}>{i.body}</li>)}</ul>;",
            "}",
          ],
        );
        setProgress(d, "feature", 90);
        setStatus(d, "feature", "testing", "Verifying feature wiring");
        log(
          d,
          "feature",
          "info",
          "src/features/history.tsx written (+7 lines)",
        );
      },
    },
    {
      afterMs: 1400,
      apply: (d) => {
        setStatus(d, "feature", "done", "Feature complete");
        setProgress(d, "feature", 100);
        log(d, "feature", "info", "Task complete");
      },
    },

    // ── QA runs the build — hits an ERROR once, retries, passes ─
    {
      afterMs: 1000,
      apply: (d) => {
        d.overallStatus = "testing";
        setStatus(d, "qa", "testing", "Running generated project build");
        log(d, "qa", "info", "npm run build (mock sandbox)");
        setStatus(d, "devops", "coding", "Writing CI workflow");
        setProgress(d, "devops", 50);
      },
    },
    {
      afterMs: 2200,
      apply: (d) => {
        setStatus(d, "qa", "error", "Build failed: type error in Button.tsx");
        log(
          d,
          "qa",
          "error",
          "src/components/Button.tsx(12,3): error TS2322: Type 'number' is not assignable to type 'string'",
        );
        log(d, "qa", "warn", "Build failed — requesting a fix retry");
      },
    },
    {
      afterMs: 2000,
      apply: (d) => {
        log(d, "qa", "info", "Retry 1/1: patched variant prop type");
        addDiff(
          d,
          "qa",
          "src/components/Button.tsx",
          ["  variant: number;"],
          ['  variant: "primary" | "ghost";'],
        );
        setStatus(d, "qa", "testing", "Re-running build after fix");
      },
    },
    {
      afterMs: 2000,
      apply: (d) => {
        log(d, "qa", "info", "Build passed ✓ — running tests");
        log(d, "qa", "debug", "3 suites, 11 tests, 0 failures");
        setStatus(d, "qa", "done", "Build + tests green");
        setProgress(d, "qa", 100);
      },
    },

    // ── DevOps + Lead finish ────────────────────────────────────
    {
      afterMs: 1200,
      apply: (d) => {
        addDiff(
          d,
          "devops",
          ".github/workflows/ci.yml",
          [],
          [
            "name: ci",
            "on: [push]",
            "jobs:",
            "  build:",
            "    runs-on: ubuntu-latest",
            "    steps:",
            "      - uses: actions/checkout@v4",
            "      - run: npm ci && npm run build",
          ],
        );
        setProgress(d, "devops", 90);
        log(d, "devops", "info", ".github/workflows/ci.yml written (+8 lines)");
      },
    },
    {
      afterMs: 1400,
      apply: (d) => {
        setStatus(d, "devops", "done", "CI ready");
        setProgress(d, "devops", 100);
        setStatus(d, "lead", "testing", "Verifying all sub-agent outputs");
        log(d, "lead", "info", "All sub-agents reported done");
      },
    },
    {
      afterMs: 1600,
      apply: (d) => {
        d.running = false;
        d.overallStatus = "ready";
        d.overallProgress = 100;
        setStatus(d, "lead", "done", "Build complete (simulated)");
        setProgress(d, "lead", 100);
        log(
          d,
          "lead",
          "info",
          "MOCK RUN COMPLETE — no real code was generated",
        );
      },
    },
  ];
}

export function initialMockState(planTasks?: ForgePlanTask[]): MockRunState {
  const state: MockRunState = {
    running: false,
    overallStatus: "planning",
    overallProgress: 0,
    agents: AGENT_SEED.map((a) => ({ ...a, status: "planning", progress: 0 })),
    logs: [],
    diffs: [],
  };
  // Seed agents as idle until the run starts.
  for (const a of state.agents) {
    if (a.id !== "lead") {
      a.status = "planning";
      a.task = "Queued for dispatch";
    }
  }
  // Phase 6: when a real Lead Agent plan exists, seed each sub-agent
  // card with its REAL task title + files from the plan. Only the
  // status progression stays simulated.
  if (planTasks && planTasks.length > 0) {
    for (const task of planTasks) {
      const agent = state.agents.find((a) => a.role === task.agentRole);
      if (agent && task.files.length > 0) {
        agent.task = task.title;
        agent.files = task.files;
      }
    }
  }
  return state;
}

function clone(state: MockRunState): MockRunState {
  return {
    running: state.running,
    overallStatus: state.overallStatus,
    overallProgress: state.overallProgress,
    agents: state.agents.map((a) => ({ ...a })),
    logs: state.logs.map((l) => ({ ...l })),
    diffs: state.diffs.map((d) => ({ ...d })),
  };
}

export interface MockRunHandle {
  stop: () => void;
  /** Force an agent into a status (demo controls / testing only). */
  forceStatus: (agentId: string, status: AgentStatus) => void;
}

/**
 * Start the scripted mock run. `onState` is called with a fresh
 * snapshot after every step. Returns a handle to stop the run
 * (clears all pending timers) — components MUST call stop() on
 * unmount to avoid leaking timers.
 */
export function startMockBuild(
  onState: (state: MockRunState) => void,
  planTasks?: ForgePlanTask[],
): MockRunHandle {
  let state = initialMockState(planTasks);
  const timers: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;

  const emit = () => {
    state = clone(state);
    recomputeOverall(state);
    onState(state);
  };

  // Emit the initial state immediately.
  emit();

  let elapsed = 0;
  for (const step of buildTimeline()) {
    elapsed += step.afterMs;
    const at = elapsed;
    timers.push(
      setTimeout(() => {
        if (stopped) return;
        step.apply(state);
        emit();
      }, at),
    );
  }

  return {
    stop: () => {
      stopped = true;
      for (const t of timers) clearTimeout(t);
    },
    forceStatus: (agentId: string, status: AgentStatus) => {
      setStatus(state, agentId, status);
      log(state, agentId, "warn", `Demo control: forced status "${status}"`);
      emit();
    },
  };
}
