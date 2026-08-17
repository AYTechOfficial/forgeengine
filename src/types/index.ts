/**
 * FORGE — shared TypeScript types.
 *
 * Phase 3: concrete domain types for the Firestore data model
 * (projects, agents, logs) per master spec §7. Earlier-phase types
 * (tiers, statuses, user profile) are preserved.
 */

/** Application build tier (per master spec). */
export type BuildTier = "fast" | "max" | "extra-effort";

/**
 * Top-level agent status across the build lifecycle.
 * Phase 7 adds the cancellation transition states.
 */
export type AgentStatus =
  | "planning"
  | "coding"
  | "testing"
  | "done"
  | "blocked"
  | "error"
  | "cancelling"
  | "cancelled";

/** Overall project status across the build lifecycle. */
export type ProjectStatus =
  | "draft"
  | "planning"
  | "building"
  | "testing"
  | "ready"
  | "published"
  | "error";

/** The six sub-agent roles in the FORGE team (per master spec). */
export type AgentRole =
  "lead" | "frontend" | "backend" | "ui-design" | "feature" | "qa" | "devops";

/**
 * Phase 2 — public user profile doc stored at /users/{uid}.
 * The GitHub access token is NOT part of this doc; it lives in a
 * server-only subcollection (/users/{uid}/private/github) that the
 * client can never read.
 */
export interface ForgeUserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  githubUsername: string | null;
  updatedAt: number;
}

/**
 * Phase 6 — a sub-agent task from the Lead Agent's plan. Mirrors the
 * server-side zod schema (functions/src/plan-schema.ts).
 */
export interface ForgePlanTask {
  agentRole: AgentRole;
  title: string;
  description: string;
  files: string[];
  dependencies: AgentRole[];
}

/**
 * Phase 6 — the Lead Agent's structured build plan, stored on the
 * project doc at projects/{id}.plan. Produced by the planProject
 * callable (real model via the Phase 5 router, or clearly-labeled
 * PLAN_TEST_MODE for local verification).
 */
export interface ForgeBuildPlan {
  projectName: string;
  summary: string;
  stack: string[];
  features: { name: string; description: string }[];
  files: { path: string; purpose: string }[];
  tasks: ForgePlanTask[];
}

/**
 * Phase 3 — central project entity stored at /projects/{projectId}.
 *
 * Schema (per master spec §7):
 *   /projects/{projectId}                 -> ForgeProject
 *   /projects/{projectId}/agents/{agentId} -> ForgeAgent
 *   /projects/{projectId}/agents/{agentId}/logs/{logId} -> ForgeLog
 */
export interface ForgeProject {
  id: string;
  /** Owner uid — used by security rules to isolate users. */
  ownerUid: string;
  name: string;
  /** The user's original prompt that seeded the build. */
  prompt: string;
  tier: BuildTier;
  status: ProjectStatus;
  createdAt: number;
  updatedAt: number;
  /** Phase 6: the Lead Agent's validated build plan, once generated. */
  plan?: ForgeBuildPlan | null;
  /** Phase 6: when the plan was generated (epoch ms). */
  plannedAt?: number | null;
  /**
   * Phase 6: true when the plan came from PLAN_TEST_MODE instead of a
   * real model call — the UI labels it honestly.
   */
  planTestMode?: boolean;
  /** Phase 8: verdict of the last team run (set with ready/error). */
  teamSummary?: string | null;
  /** Optional: GitHub repo URL once published (Phase 9). */
  repoUrl?: string | null;
  /** Phase 9: PR URL + branch + timestamp once published. */
  prUrl?: string | null;
  repoBranch?: string | null;
  publishedAt?: number | null;
  /** Optional: live deployment URL (Phase 10). */
  deployUrl?: string | null;
  /** Phase 10: provider name + timestamp + live progress state. */
  deployProvider?: string | null;
  deployedAt?: number | null;
  deployState?: {
    status?: string;
    error?: string;
    url?: string;
    provider?: string;
  } | null;
}

/**
 * Phase 3 — agent doc stored at /projects/{projectId}/agents/{agentId}.
 * The Lead Agent + each sub-agent gets one doc; its `status` drives the
 * Live Build Room status chips (Phase 4+).
 */
export interface ForgeAgent {
  id: string;
  projectId: string;
  /** Owner uid — mirrors the parent project's ownerUid so Firestore
   *  rules can gate sub-doc reads without a parent get(). */
  ownerUid: string;
  role: AgentRole;
  name: string;
  status: AgentStatus;
  /** Human-readable summary of the agent's current task. */
  task?: string;
  /** Ordered list of file paths the agent is responsible for. */
  files?: string[];
  createdAt: number;
  updatedAt: number;
}

/**
 * Phase 7 — runtime view of a REAL agent run, read live from
 * projects/{id}/agents/{agentId} (+ its logs subcollection) while a
 * task executes in the sandbox.
 */
export interface ForgeAgentRun {
  id: string;
  role: string;
  name: string;
  status: AgentStatus;
  task: string;
  files: string[];
  testMode: boolean;
  createdAt: number;
  endedAt: number | null;
  summary: string | null;
  iterations: number | null;
  durationMs: number | null;
  diffs: { path: string; removed: string[]; added: string[] }[] | null;
}

/** Phase 7 — a streamed log line from a real agent run. */
export interface ForgeAgentLogLine {
  id: string;
  level: LogLevel;
  message: string;
  timestamp: number;
}

/** Severity for a single log line streamed from a sandbox. */
export type LogLevel = "info" | "warn" | "error" | "debug";

/**
 * Phase 3 — log line stored at
 * /projects/{projectId}/agents/{agentId}/logs/{logId}.
 * Written in near-real-time by sub-agents (Phase 7+).
 */
export interface ForgeLog {
  id: string;
  agentId: string;
  /** Owner uid — mirrors the parent project's ownerUid so Firestore
   *  rules can gate log reads without a parent get(). */
  ownerUid: string;
  level: LogLevel;
  message: string;
  /** Epoch ms when the log was generated. */
  timestamp: number;
}
