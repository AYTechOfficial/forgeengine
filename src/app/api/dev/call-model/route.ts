/**
 * FORGE — Internal model-router test endpoint (Phase 5). NOT USER
 * FACING.
 *
 * Dev-only: returns 404 when NODE_ENV=production, so it is compiled
 * out of production deployments entirely. Forwards the prompt to the
 * `callModel` callable function (Firebase Functions emulator locally,
 * deployed function in staging) using the callable REST protocol and
 * returns the raw result for the /dev/model-router test page.
 */
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "forge-dev";
const FUNCTIONS_BASE =
  process.env.FORGE_FUNCTIONS_BASE_URL ??
  `http://127.0.0.1:5001/${PROJECT_ID}/us-central1`;

interface TestRequestBody {
  prompt?: unknown;
  maxTokens?: unknown;
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  let body: TestRequestBody;
  try {
    body = (await request.json()) as TestRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.prompt !== "string" || body.prompt.trim() === "") {
    return NextResponse.json(
      { error: "prompt (string) is required." },
      { status: 400 },
    );
  }

  // Firebase callable protocol: POST {data: {...}} → {result: {...}}.
  const url = `${FUNCTIONS_BASE}/callModel`;
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        data: {
          prompt: body.prompt,
          ...(typeof body.maxTokens === "number" && body.maxTokens > 0
            ? { maxTokens: body.maxTokens }
            : {}),
        },
      }),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          "Could not reach the functions emulator. Is `npm run emulators` " +
          "running with functions enabled? " +
          (err instanceof Error ? err.message : ""),
      },
      { status: 502 },
    );
  }

  const payload = (await upstream.json().catch(() => ({}))) as {
    result?: unknown;
    error?: { message?: string; details?: unknown };
  };

  if (payload.error) {
    // Callable errors come back as {error: {message, details}}; the
    // router packs the attempt trail inside details.attempts.
    const details = payload.error.details as
      { attempts?: unknown[] } | undefined;
    return NextResponse.json(
      {
        error: payload.error.message ?? "callModel failed.",
        attempts: details?.attempts ?? null,
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ result: payload.result });
}
