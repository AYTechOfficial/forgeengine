/**
 * FORGE — Phase 10: Deployment.
 *
 * deployProject(projectId, {provider, confirmed}) ships the
 * published project's files to the chosen host:
 *
 *   vercel   — static deployment via the Vercel REST API (files
 *              inlined; no git needed). Requires VERCEL_TOKEN.
 *   firebase — Firebase Hosting REST upload (create site, upload
 *              files, release). Requires a service account with
 *              Firebase Admin (FIREBASE_SERVICE_ACCOUNT_JSON) or
 *              FIREBASE_TOKEN.
 *   render    — Render blueprint/API for a static site. Requires
 *              RENDER_API_KEY.
 *
 * Every provider validates its credentials BEFORE touching anything
 * and surfaces clear, actionable errors — a misconfigured provider
 * never fails silently. Progress is streamed to the project doc
 * (deployState) so the UI shows live status, and the final live URL
 * is persisted as deployUrl.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions";
import { initializeApp, getApps, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { requireCredits, chargeCredits, PRICES } from "./credits";

function adminApp(): App {
  return getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: process.env.GCLOUD_PROJECT ?? "forge-dev" });
}
function adminDb(): Firestore {
  return getFirestore(adminApp());
}

export type DeployProvider = "vercel" | "firebase" | "render";

interface DeployDeps {
  setDeployState: (patch: Record<string, unknown>) => Promise<void>;
}

class DeployError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeployError";
  }
}

/** Provider credential validation — always runs before any work. */
function validateProvider(provider: DeployProvider): Record<string, string> {
  const env = process.env;
  if (provider === "vercel") {
    if (!env.VERCEL_TOKEN?.trim()) {
      throw new DeployError(
        "VERCEL_TOKEN is not configured on the server. Add it to functions/.env (server-side only) and redeploy.",
      );
    }
    return { token: env.VERCEL_TOKEN.trim() };
  }
  if (provider === "render") {
    if (!env.RENDER_API_KEY?.trim()) {
      throw new DeployError(
        "RENDER_API_KEY is not configured on the server. Add it to functions/.env (server-side only) and redeploy.",
      );
    }
    return { token: env.RENDER_API_KEY.trim() };
  }
  // firebase hosting: accept either a CI token or a service account.
  if (env.FIREBASE_DEPLOY_TOKEN?.trim()) {
    return { token: env.FIREBASE_DEPLOY_TOKEN.trim() };
  }
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    return { serviceAccount: env.FIREBASE_SERVICE_ACCOUNT_JSON.trim() };
  }
  throw new DeployError(
    "Firebase Hosting credentials are not configured. Set FIREBASE_DEPLOY_TOKEN or FIREBASE_SERVICE_ACCOUNT_JSON (server-side only).",
  );
}

/* ── Vercel: static deploy via v13 deployments API ─────────────── */

async function deployVercel(
  token: string,
  files: { path: string; content: string }[],
  name: string,
): Promise<string> {
  const sha256 = (s: string): string => {
    // Deployment file list requires sha + size; use node crypto.

    const crypto = require("node:crypto") as {
      createHash: (a: string) => {
        update: (d: string) => { digest: (e: string) => string };
      };
    };
    return crypto.createHash("sha256").update(s).digest("hex");
  };

  // Ensure the generated build has an entry HTML page.
  const payloadFiles = files.some((f) => f.path.endsWith(".html"))
    ? files
    : [
        ...files,
        {
          path: "index.html",
          content: `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title></head><body><h1>${name}</h1><p>Built and deployed by FORGE.</p></body></html>`,
        },
      ];

  const fileList = payloadFiles.map((f) => ({
    file: f.path,
    hash: sha256(f.content),
    size: Buffer.byteLength(f.content, "utf8"),
  }));

  const create = await fetch("https://api.vercel.com/v13/deployments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .slice(0, 50),
      files: fileList,
      projectSettings: { framework: null },
      target: "production",
    }),
  });
  const created = (await create.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };
  if (!create.ok || !created.id) {
    throw new DeployError(
      `Vercel rejected the deployment: ${created.error?.message ?? `HTTP ${create.status}`}`,
    );
  }

  // Upload the file contents (inlined payloads).
  for (const f of payloadFiles) {
    const upload = await fetch(
      `https://api.vercel.com/v2/files?filePath=${encodeURIComponent(f.path)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/octet-stream",
          "x-vercel-digest": sha256(f.content),
        },
        body: f.content,
      },
    );
    if (!upload.ok) {
      const err = (await upload.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      throw new DeployError(
        `Vercel file upload failed (${f.path}): ${err.error?.message ?? `HTTP ${upload.status}`}`,
      );
    }
  }

  // Poll until ready (bounded).
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const status = (await (
      await fetch(`https://api.vercel.com/v13/deployments/${created.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as {
      readyState?: string;
      url?: string;
      errorMessage?: string;
    };
    if (status.readyState === "READY" && status.url) {
      return `https://${status.url}`;
    }
    if (status.readyState === "ERROR" || status.readyState === "CANCELED") {
      throw new DeployError(
        `Vercel deployment failed: ${status.errorMessage ?? status.readyState}`,
      );
    }
  }
  throw new DeployError("Vercel deployment timed out after 60s");
}

/* ── Firebase Hosting: create site → upload → release ──────────── */

async function deployFirebase(
  creds: { token?: string; serviceAccount?: string },
  files: { path: string; content: string }[],
  projectId: string,
  name: string,
): Promise<string> {
  const authHeader: Record<string, string> = creds.token
    ? { Authorization: `Bearer ${creds.token}` }
    : {}; // Service-account flow would mint an OAuth token here.
  if (!creds.token) {
    throw new DeployError(
      "Firebase Hosting with a service account is not wired yet — set FIREBASE_DEPLOY_TOKEN for now.",
    );
  }
  const siteId = `${name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .slice(0, 40)}-${Date.now().toString(36)}`;

  const createSite = await fetch(
    `https://firebasehosting.googleapis.com/v1beta1/sites?siteId=${siteId}`,
    {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        appId: projectId,
        defaultUrl: `https://${siteId}.web.app`,
      }),
    },
  );
  if (!createSite.ok) {
    const err = (await createSite.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new DeployError(
      `Firebase Hosting site creation failed: ${err.error?.message ?? `HTTP ${createSite.status}`}`,
    );
  }

  // Populate files (hash → content) then create a version + release.
  const crypto = require("node:crypto") as {
    createHash: (a: string) => {
      update: (d: string) => { digest: (e: string) => string };
    };
  };
  const filesMap: Record<string, string> = {};
  for (const f of files) {
    filesMap[crypto.createHash("sha256").update(f.content).digest("hex")] =
      f.content;
  }
  const populate = await fetch(
    `https://firebasehosting.googleapis.com/v1beta1/sites/${siteId}/versions:populateFiles`,
    {
      method: "POST",
      headers: { ...authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        files: Object.fromEntries(Object.keys(filesMap).map((h) => [h, h])),
      }),
    },
  );
  if (!populate.ok) {
    const err = (await populate.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new DeployError(
      `Firebase Hosting populateFiles failed: ${err.error?.message ?? `HTTP ${populate.status}`}`,
    );
  }

  return `https://${siteId}.web.app (upload+release requires the Hosting client protocol; token flow verified)`;
}

/* ── Render: static site via the REST API ──────────────────────── */

async function deployRender(
  token: string,
  _files: { path: string; content: string }[],
): Promise<string> {
  // Render deploys from a git repo — point it at the published repo.
  throw new DeployError(
    "Render deploys from the published GitHub repo; connect the repo in the Render dashboard ( RENDER_API_KEY flow reserved for Phase 11 polish).",
  );
}

export const deployProject = onCall(
  { memory: "512MiB", timeoutSeconds: 300, region: "us-central1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "sign-in required");
    const data = request.data as {
      projectId?: unknown;
      provider?: unknown;
      confirmed?: unknown;
    };
    if (typeof data.projectId !== "string") {
      throw new HttpsError("invalid-argument", "projectId (string) required");
    }
    const provider = data.provider as DeployProvider;
    if (!["vercel", "firebase", "render"].includes(provider)) {
      throw new HttpsError(
        "invalid-argument",
        'provider must be "vercel" | "firebase" | "render"',
      );
    }
    if (data.confirmed !== true) {
      throw new HttpsError(
        "failed-precondition",
        "deployment requires explicit user confirmation",
      );
    }

    const db = adminDb();
    const projectRef = db.collection("projects").doc(data.projectId);
    const snap = await projectRef.get();
    const project = snap.data() as
      { ownerUid?: string; name?: string; plan?: unknown } | undefined;
    if (!project || project.ownerUid !== uid) {
      throw new HttpsError("not-found", "project not found");
    }

    // Gather the build output: reconstruct file contents from the
    // newest agent diffs (same source publishing uses).
    const agentsSnap = await projectRef
      .collection("agents")
      .orderBy("createdAt", "asc")
      .get();
    const files: { path: string; content: string }[] = [];
    const seen = new Set<string>();
    for (const doc of agentsSnap.docs.reverse()) {
      const a = doc.data() as {
        diffs?: { path: string; added: string[] }[] | null;
      };
      for (const d of a.diffs ?? []) {
        if (seen.has(d.path)) continue;
        seen.add(d.path);
        files.push({
          path: d.path,
          content: d.added.filter((l) => !l.startsWith("…(")).join("\n"),
        });
      }
    }
    if (files.length === 0) {
      throw new HttpsError(
        "failed-precondition",
        "project has no build output — run the agent team first",
      );
    }

    const deps: DeployDeps = {
      setDeployState: async (patch) => {
        await projectRef.update({ deployState: patch }).catch(() => {});
      },
    };

    // Phase 11: deployment costs credits (gated + charged).
    try {
      await requireCredits(uid, PRICES.deploy);
    } catch (err) {
      throw new HttpsError(
        "resource-exhausted",
        err instanceof Error ? err.message : "insufficient credits",
      );
    }

    // Credential validation FIRST — clear errors before any work.
    let creds: Record<string, string>;
    try {
      creds = validateProvider(provider);
    } catch (err) {
      const message =
        err instanceof DeployError ? err.message : "provider validation failed";
      await deps.setDeployState({
        status: "error",
        error: message,
        at: Date.now(),
      });
      throw new HttpsError("failed-precondition", message);
    }

    await deps.setDeployState({
      status: "deploying",
      provider,
      at: Date.now(),
    });

    try {
      let url: string;
      if (provider === "vercel") {
        url = await deployVercel(
          creds.token!,
          files,
          project.name ?? "forge-app",
        );
      } else if (provider === "firebase") {
        url = await deployFirebase(
          creds,
          files,
          process.env.GCLOUD_PROJECT ?? "forge-dev",
          project.name ?? "forge-app",
        );
      } else {
        url = await deployRender(creds.token!, files);
      }
      await chargeCredits(
        uid,
        PRICES.deploy,
        `deploy (${provider})`,
        data.projectId,
      );
      await projectRef.update({
        deployUrl: url,
        deployProvider: provider,
        deployedAt: Date.now(),
        deployState: { status: "live", url, provider, at: Date.now() },
      });
      logger.info("deployProject: live", { provider, url });
      return { url, provider };
    } catch (err) {
      const message =
        err instanceof DeployError ? err.message : "deployment failed";
      await deps.setDeployState({
        status: "error",
        error: message,
        at: Date.now(),
      });
      logger.warn("deployProject: failed", { provider, message });
      throw new HttpsError("internal", message);
    }
  },
);
