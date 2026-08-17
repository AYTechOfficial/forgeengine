/**
 * FORGE — callModel() router unit tests (Phase 5).
 *
 * Every provider call is mocked (no network). Scenarios mirror the
 * phase acceptance criteria:
 *   - primary healthy → primary serves, no fallback
 *   - primary 401 (invalid key) → secondary serves, cascade logged
 *   - primary 429 + secondary 401 → tertiary serves
 *   - all providers fail → CallModelError with the full attempt trail
 *   - timeout (AbortError) → fallback
 *   - 200 with malformed body → fallback
 *   - provider without an API key → skipped, logged as not configured
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callModel, CallModelError } from "./router";
import type { RouterLogger } from "./router";
import { PROVIDERS } from "./providers";

/** Build a capture logger so tests can assert the log trail. */
function makeLogger() {
  const entries: {
    level: "info" | "warn" | "error";
    message: string;
    meta?: Record<string, unknown>;
  }[] = [];
  const logger: RouterLogger = {
    info: (message, meta) => entries.push({ level: "info", message, meta }),
    warn: (message, meta) => entries.push({ level: "warn", message, meta }),
    error: (message, meta) => entries.push({ level: "error", message, meta }),
  };
  return { logger, entries };
}

/** An OpenAI-compatible success response body. */
function okBody(content = "hello from provider") {
  return { choices: [{ message: { content } }] };
}

/** Route fetch() responses per provider endpoint. */
function mockFetchByProvider(
  handlers: Partial<
    Record<string, { status: number; body?: unknown } | { networkError: Error }>
  >,
) {
  return vi.fn(async (url: string | URL) => {
    const u = url.toString();
    for (const [fragment, handler] of Object.entries(handlers)) {
      if (u.includes(fragment)) {
        if ("networkError" in handler) throw handler.networkError;
        return new Response(
          handler.body === undefined ? "" : JSON.stringify(handler.body),
          { status: handler.status },
        );
      }
    }
    throw new Error(`unexpected fetch to ${u}`);
  });
}

describe("callModel cascade", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    // All three providers configured with fake keys.
    process.env.GLM_API_KEY = "test-glm-key";
    process.env.NVIDIA_NIM_API_KEY = "test-nim-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("primary healthy → GLM serves with no fallback", async () => {
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 200, body: okBody("glm says hi") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();

    const result = await callModel({ prompt: "hello" }, logger);

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("glm");
    expect(result.content).toBe("glm says hi");
    expect(result.attempt).toBe(1);
    expect(result.attempts).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Logged which provider actually served the call.
    expect(
      entries.some(
        (e) => e.level === "info" && e.message.includes("served by glm"),
      ),
    ).toBe(true);
  });

  it("primary 401 (invalid key) → falls back to NVIDIA NIM", async () => {
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 401 },
      "api.nvidia.com": { status: 200, body: okBody("nim says hi") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();

    const result = await callModel({ prompt: "hello" }, logger);

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("nvidia-nim");
    expect(result.attempt).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      entries.some(
        (e) =>
          e.level === "warn" && e.message.includes("glm failed (HTTP 401)"),
      ),
    ).toBe(true);
    expect(
      entries.some(
        (e) => e.level === "info" && e.message.includes("served by nvidia-nim"),
      ),
    ).toBe(true);
  });

  it("primary 429 + secondary 401 → OpenRouter (3rd) serves", async () => {
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 429 },
      "api.nvidia.com": { status: 401 },
      "openrouter.ai": { status: 200, body: okBody("or says hi") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();

    const result = await callModel({ prompt: "hello" }, logger);

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("openrouter");
    expect(result.attempt).toBe(3);
    expect(result.attempts.map((a) => a.provider)).toEqual([
      "glm",
      "nvidia-nim",
      "openrouter",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      entries.some(
        (e) =>
          e.level === "warn" && e.message.includes("glm failed (HTTP 429)"),
      ),
    ).toBe(true);
    expect(
      entries.some(
        (e) => e.level === "info" && e.message.includes("served by openrouter"),
      ),
    ).toBe(true);
  });

  it("all providers fail → CallModelError with full trail", async () => {
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 500 },
      "api.nvidia.com": { status: 429 },
      "openrouter.ai": { status: 403 },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();

    await expect(callModel({ prompt: "hello" }, logger)).rejects.toBeInstanceOf(
      CallModelError,
    );

    const errorLog = entries.find(
      (e) => e.level === "error" && e.message.includes("all providers failed"),
    );
    expect(errorLog).toBeDefined();
    expect(
      entries.filter((e) => e.level === "warn" && e.message.includes("failed")),
    ).toHaveLength(3);
  });

  it("timeout on primary (AbortError) → falls back", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { networkError: abortError },
      "api.nvidia.com": { status: 200, body: okBody("nim backup") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();

    const result = await callModel({ prompt: "hello", timeoutMs: 50 }, logger);

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("nvidia-nim");
    expect(
      entries.some(
        (e) =>
          e.level === "warn" &&
          e.message.includes("glm failed (timeout after 50ms)"),
      ),
    ).toBe(true);
  });

  it("200 with malformed body → treated as failure, falls back", async () => {
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 200, body: { unexpected: true } },
      "api.nvidia.com": { status: 200, body: okBody("nim catches it") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();

    const result = await callModel({ prompt: "hello" }, logger);

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("nvidia-nim");
    expect(result.attempts[0].error).toContain("empty completion");
  });

  it("missing API key → provider skipped as not configured", async () => {
    delete process.env.GLM_API_KEY;
    const fetchMock = mockFetchByProvider({
      "api.nvidia.com": { status: 200, body: okBody("nim first in line") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();

    const result = await callModel({ prompt: "hello" }, logger);

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("nvidia-nim");
    expect(result.attempts[0].provider).toBe("glm");
    expect(result.attempts[0].error).toContain("not configured");
    expect(
      entries.some(
        (e) => e.level === "warn" && e.message.includes("not configured"),
      ),
    ).toBe(true);
  });

  it("network error on every provider → CallModelError", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();

    await expect(callModel({ prompt: "hello" }, logger)).rejects.toThrow(
      /ECONNREFUSED/,
    );
  });

  it("providerOrder override respected (openrouter first)", async () => {
    const fetchMock = mockFetchByProvider({
      "openrouter.ai": { status: 200, body: okBody("or first") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();

    const result = await callModel(
      { prompt: "hello", providerOrder: ["openrouter"] },
      logger,
    );

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("openrouter");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("empty prompt → rejected before any provider call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();

    await expect(callModel({ prompt: "   " }, logger)).rejects.toBeInstanceOf(
      CallModelError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("request body targets the configured model per provider", async () => {
    process.env.GLM_MODEL = "glm-5.2-air";
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 200, body: okBody() },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();

    const result = await callModel({ prompt: "hello" }, logger);

    const call = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    const body = JSON.parse(call[1].body);
    expect(body.model).toBe("glm-5.2-air");
    expect(body.messages[0].role).toBe("user");
    expect(result.model).toBe("glm-5.2-air");
  });
});

describe("provider definitions", () => {
  it("cascade order matches master spec §3 (GLM → NIM → OpenRouter)", () => {
    expect(PROVIDERS.map((p) => p.id)).toEqual([
      "glm",
      "nvidia-nim",
      "openrouter",
    ]);
  });
});

describe("Phase 11 — tier routing", () => {
  beforeEach(() => {
    process.env.GLM_API_KEY = "test-glm-key";
    process.env.NVIDIA_NIM_API_KEY = "test-nim-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
  });

  it("fast tier routes glm → nvidia-nim (no openrouter)", async () => {
    const fetchMock = mockFetchByProvider({
      "api.nvidia.com": { status: 200, body: okBody("nim for fast") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger, entries } = makeLogger();
    const result = await callModel({ prompt: "x", tier: "fast" }, logger);
    expect(result.provider).toBe("nvidia-nim");
    expect(result.attempts.map((a) => a.provider)).toEqual([
      "glm",
      "nvidia-nim",
    ]);
    expect(
      entries.some(
        (e) =>
          e.meta &&
          JSON.stringify(e.meta).includes('"fast"') &&
          e.message.includes("tier route selected"),
      ),
    ).toBe(true);
  });

  it("extra-effort tier prefers openrouter as first fallback", async () => {
    const fetchMock = mockFetchByProvider({
      "openrouter.ai": { status: 200, body: okBody("or for effort") },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();
    const result = await callModel(
      { prompt: "x", tier: "extra-effort" },
      logger,
    );
    expect(result.provider).toBe("openrouter");
    expect(result.attempts.map((a) => a.provider)).toEqual([
      "glm",
      "openrouter",
    ]);
  });

  it("extra-effort multiplies the token budget (1.5×)", async () => {
    const fetchMock = mockFetchByProvider({
      "bigmodel.cn": { status: 200, body: okBody() },
    });
    vi.stubGlobal("fetch", fetchMock);
    const { logger } = makeLogger();
    await callModel(
      { prompt: "x", tier: "extra-effort", maxTokens: 1000 },
      logger,
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    expect(JSON.parse(init.body).max_tokens).toBe(1500);
  });
});
