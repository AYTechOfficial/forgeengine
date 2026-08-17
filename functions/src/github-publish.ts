/**
 * FORGE — Phase 9: GitHub publishing.
 *
 * publishToGithub(projectId, {repoName, isPrivate, confirmed}) uses
 * the user's server-stored GitHub OAuth token (Phase 2: stored at
 * /users/{uid}/private/github, NEVER client-visible) to:
 *
 *   1. Create a NEW repo under the user's account.
 *   2. Build a commit history that MIRRORS the agents' actual build
 *      steps: one commit per agent task (from the agents collection),
 *      in dependency/exec order, each containing exactly the files
 *      that agent wrote.
 *   3. Push everything to a NEW BRANCH (forge/auto-build) — never
 *      force-pushing main.
 *   4. Open a pull request for review.
 *
 * Safety: the callable refuses to run without `confirmed: true`
 * (the UI's explicit confirmation step) and requires project status
 * "ready" (QA-gated in Phase 8).
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import {
  getFirestore,
  type Firestore,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { requireCredits, chargeCredits, PRICES } from "./credits";

function adminApp(): App {
  return getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "forge-dev" });
}
function adminDb(): Firestore {
  return getFirestore(adminApp());
}

const GITHUB_API = "https://api.github.com";

class GithubError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "GithubError";
  }
}

async function gh(
  token: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Record<string, unknown>> {
  const res = await fetch(`${GITHUB_API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "FORGE-studio",
      ...(init.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const message =
      (body.message as string) ?? `GitHub API ${res.status} on ${path}`;
    throw new GithubError(message, res.status);
  }
  return body;
}

interface AgentDoc {
  role: string;
  name: string;
  status: string;
  task: string;
  files: string[];
  createdAt: number;
  diffs: { path: string; removed: string[]; added: string[] }[] | null;
}

export const publishToGithub = onCall(
  { memory: "512MiB", timeoutSeconds: 300, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as {
      projectId?: unknown;
      repoName?: unknown;
      isPrivate?: unknown;
      confirmed?: unknown;
    };
    if (typeof data.projectId !== "string") {
      throw new HttpsError("invalid-argument", "projectId (string) required");
    }
    if (data.confirmed !== true) {
      // The UI must pass an explicit confirmation — this callable is
      // the last line of defense before creating anything.
      throw new HttpsError(
        "failed-precondition",
        "publication requires explicit user confirmation",
      );
    }
    const repoName =
      typeof data.repoName === "string" && data.repoName.trim()
        ? data.repoName.trim()
        : null;
    const isPrivate = data.isPrivate === true;

    const db = adminDb();
    const projectRef = db.collection("projects").doc(data.projectId);
    const projectSnap = await projectRef.get();
    const project = projectSnap.data() as
      | {
          ownerUid?: string;
          name?: string;
          status?: string;
          plan?: { files?: unknown };
        }
      | undefined;
    if (!project || project.ownerUid !== uid) {
      throw new HttpsError("not-found", "project not found");
    }
    if (project.status !== "ready" && project.status !== "published") {
      throw new HttpsError(
        "failed-precondition",
        `project is not QA-verified yet (status: ${project.status ?? "unknown"}) — run the team first`,
      );
    }

    // Phase 11: publishing costs credits (gated + charged).
    try {
      await requireCredits(uid, PRICES.publish);
    } catch (err) {
      throw new HttpsError(
        "resource-exhausted",
        err instanceof Error ? err.message : "insufficient credits",
      );
    }

    // 1. The server-stored OAuth token (Phase 2) — never the client's.
    const tokenDoc = await db
      .collection("users")
      .doc(uid)
      .collection("private")
      .doc("github")
      .get();
    const accessToken = (
      tokenDoc.data() as { accessToken?: string } | undefined
    )?.accessToken;
    if (!accessToken) {
      throw new HttpsError(
        "failed-precondition",
        "No GitHub token stored — sign in with GitHub (not the dev sign-in) so FORGE can publish on your behalf.",
      );
    }

    // 2. Collect the agents' outputs in execution order.
    const agentsSnap = await projectRef
      .collection("agents")
      .orderBy("createdAt", "asc")
      .get();
    const agents = agentsSnap.docs
      .map((d: QueryDocumentSnapshot) => d.data() as AgentDoc)
      .filter((a) => a.diffs && a.diffs.length > 0);
    if (agents.length === 0) {
      throw new HttpsError(
        "failed-precondition",
        "project has no agent output to publish — run the team first",
      );
    }

    // File contents: reconstruct from diffs (added lines = full file
    // for new files; the team runner stores per-agent diffs).
    const fileContent = (diff: { added: string[] }): string =>
      diff.added.filter((l) => !l.startsWith("…(")).join("\n");

    try {
      const token = accessToken;
      // 3. Who am I (validates the token, 401 → clear message).
      const user = await gh(token, "/user");
      const login = user.login as string;
      logger.info("publishToGithub: token valid", { login });

      // 4. Create the repo (409 → name taken, clear message).
      const finalRepoName = repoName ?? `forge-${data.projectId.slice(0, 8)}`;
      const repo = await gh(token, "/user/repos", {
        method: "POST",
        body: {
          name: finalRepoName,
          description: `Built by FORGE — ${project.name ?? "project"}`,
          private: isPrivate,
          auto_init: false,
        },
      });
      const fullName = repo.full_name as string;
      logger.info("publishToGithub: repo created", { fullName });

      // 5. Commit history mirroring the agents' steps. Start from an
      //    empty tree; one commit per agent task with that agent's
      //    files. The refs API builds branch forge/auto-build without
      //    touching main.
      const branch = "forge/auto-build";
      let parentSha: string | null = null;

      for (const agent of agents) {
        const blobs: { path: string; sha: string }[] = [];
        for (const diff of agent.diffs ?? []) {
          const blob = await gh(token, `/repos/${fullName}/git/blobs`, {
            method: "POST",
            body: { content: fileContent(diff), encoding: "utf-8" },
          });
          blobs.push({ path: diff.path, sha: blob.sha as string });
        }
        let baseTreeSha: string | undefined;
        if (parentSha) {
          const parentCommit = await gh(
            token,
            `/repos/${fullName}/git/commits/${parentSha}`,
          );
          const parentTree = parentCommit.tree as { sha?: string };
          baseTreeSha = parentTree.sha;
        }
        const tree = await gh(token, `/repos/${fullName}/git/trees`, {
          method: "POST",
          body: {
            ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
            tree: blobs.map((b) => ({
              path: b.path,
              mode: "100644",
              type: "blob",
              sha: b.sha,
            })),
          },
        });
        const commitMessage = `feat(${agent.role}): ${agent.task}

Generated by the FORGE ${agent.name}.`;
        const commit = await gh(token, `/repos/${fullName}/git/commits`, {
          method: "POST",
          body: {
            message: commitMessage,
            tree: tree.sha,
            ...(parentSha ? { parents: [parentSha] } : {}),
          },
        });
        parentSha = commit.sha as string;
      }

      // 6. Point the new branch at the final commit (creates ref).
      await gh(token, `/repos/${fullName}/git/refs`, {
        method: "POST",
        body: { ref: `refs/heads/${branch}`, sha: parentSha },
      });
      logger.info("publishToGithub: branch pushed", { fullName, branch });

      // 7. Open a PR for review.
      const pr = await gh(token, `/repos/${fullName}/pulls`, {
        method: "POST",
        body: {
          title: `FORGE auto-build: ${project.name ?? "project"}`,
          head: branch,
          base: "main",
          body: "Automated build by the FORGE agent team. Review the per-agent commit history.",
        },
      });

      const repoUrl = repo.html_url as string;
      const prUrl = pr.html_url as string;

      // 8. Charge + persist the publication on the project doc.
      await chargeCredits(
        uid,
        PRICES.publish,
        "GitHub publish",
        data.projectId,
      );
      await projectRef.update({
        status: "published",
        repoUrl,
        repoBranch: branch,
        prUrl,
        publishedAt: Date.now(),
      });

      return {
        repoUrl,
        prUrl,
        branch,
        login,
        commits: agents.length,
      };
    } catch (err) {
      if (err instanceof GithubError) {
        logger.warn("publishToGithub: GitHub API error", {
          status: err.status,
          message: err.message,
        });
        throw new HttpsError(
          err.status === 401 || err.status === 403
            ? "unauthenticated"
            : err.status === 422 || err.status === 409
              ? "already-exists"
              : "internal",
          `GitHub: ${err.message}`,
        );
      }
      throw new HttpsError("internal", "publishToGithub failed unexpectedly");
    }
  },
);
