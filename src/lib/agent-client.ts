/**
 * FORGE — Real sub-agent client (Phase 7).
 *
 * Invokes the runAgentTask / cancelAgentTask callables and
 * subscribes live to the agent doc + its log subcollection so the
 * Live Build Room shows REAL execution: status chips, streaming
 * logs (<1s via Firestore onSnapshot), and real file diffs.
 */
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  type Unsubscribe,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import type {
  AgentStatus,
  ForgeAgentLogLine,
  ForgeAgentRun,
  LogLevel,
} from "@/types";

export interface RunAgentTaskResult {
  agentId: string;
  status: AgentStatus;
  summary: string;
  files: string[];
  iterations: number;
  durationMs: number;
  testMode: string | null;
}

/** Start the Frontend Engineer on a task from the stored plan. */
export async function runFrontendTask(
  projectId: string,
  taskIndex: number,
): Promise<RunAgentTaskResult> {
  const callable = httpsCallable<
    { projectId: string; taskIndex: number; role: "frontend" },
    RunAgentTaskResult
  >(functions, "runAgentTask");
  const result = await callable({ projectId, taskIndex, role: "frontend" });
  return result.data;
}

/** Ask a running agent to cancel (runner tears the sandbox down). */
export async function cancelAgentRun(
  projectId: string,
  agentId: string,
): Promise<{ ok: boolean; alreadyFinished: boolean }> {
  const callable = httpsCallable<
    { projectId: string; agentId: string },
    { ok: boolean; alreadyFinished: boolean }
  >(functions, "cancelAgentTask");
  const result = await callable({ projectId, agentId });
  return result.data;
}

export interface TeamRunResult {
  status: "ready" | "error" | "cancelled";
  summary: string;
  agents: { role: string; agentId: string; status: string; summary: string }[];
  files: string[];
  durationMs: number;
  testMode: string | null;
}

/** Phase 8: run the FULL dependency-aware agent team. */
export async function runTeamBuild(projectId: string): Promise<TeamRunResult> {
  const callable = httpsCallable<{ projectId: string }, TeamRunResult>(
    functions,
    "runTeam",
  );
  const result = await callable({ projectId });
  return result.data;
}

/** Phase 8: cancel a running team (kills commands, tears down). */
export async function cancelTeamBuild(
  projectId: string,
): Promise<{ ok: boolean }> {
  const callable = httpsCallable<{ projectId: string }, { ok: boolean }>(
    functions,
    "cancelTeam",
  );
  const result = await callable({ projectId });
  return result.data;
}

function toMillisLike(v: unknown): number {
  if (typeof v === "number") return v;
  if (v && typeof (v as { toMillis?: () => number }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  return 0;
}

/** Live subscription to a running/finished agent doc. */
export function subscribeAgentRun(
  projectId: string,
  agentId: string,
  onData: (run: ForgeAgentRun | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, "projects", projectId, "agents", agentId),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      const d = snapshot.data() as Record<string, unknown>;
      onData({
        id: snapshot.id,
        role: String(d.role ?? "frontend"),
        name: String(d.name ?? "Frontend Engineer"),
        status: d.status as AgentStatus,
        task: String(d.task ?? ""),
        files: Array.isArray(d.files) ? (d.files as string[]) : [],
        testMode: Boolean(d.testMode),
        createdAt: toMillisLike(d.createdAt),
        endedAt: d.endedAt ? toMillisLike(d.endedAt) : null,
        summary: typeof d.summary === "string" ? d.summary : null,
        iterations: typeof d.iterations === "number" ? d.iterations : null,
        durationMs: typeof d.durationMs === "number" ? d.durationMs : null,
        diffs: Array.isArray(d.diffs)
          ? (d.diffs as ForgeAgentRun["diffs"])
          : null,
      });
    },
    (err) => onError?.(err as Error),
  );
}

/** Live subscription to an agent's streaming logs (ordered). */
export function subscribeAgentLogs(
  projectId: string,
  agentId: string,
  onData: (logs: ForgeAgentLogLine[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, "projects", projectId, "agents", agentId, "logs"),
    orderBy("timestamp", "asc"),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const logs: ForgeAgentLogLine[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          level: data.level as LogLevel,
          message: String(data.message ?? ""),
          timestamp: toMillisLike(data.timestamp),
        };
      });
      onData(logs);
    },
    (err) => onError?.(err as Error),
  );
}

/** All agent runs for a project (most recent first). */
export function subscribeProjectAgents(
  projectId: string,
  onData: (runs: ForgeAgentRun[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, "projects", projectId, "agents"),
    orderBy("createdAt", "desc"),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const runs: ForgeAgentRun[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          role: String(data.role ?? ""),
          name: String(data.name ?? "Agent"),
          status: data.status as AgentStatus,
          task: String(data.task ?? ""),
          files: Array.isArray(data.files) ? (data.files as string[]) : [],
          testMode: Boolean(data.testMode),
          createdAt: toMillisLike(data.createdAt),
          endedAt: data.endedAt ? toMillisLike(data.endedAt) : null,
          summary: typeof data.summary === "string" ? data.summary : null,
          iterations:
            typeof data.iterations === "number" ? data.iterations : null,
          durationMs:
            typeof data.durationMs === "number" ? data.durationMs : null,
          diffs: Array.isArray(data.diffs)
            ? (data.diffs as ForgeAgentRun["diffs"])
            : null,
        };
      });
      onData(runs);
    },
    (err) => onError?.(err as Error),
  );
}
