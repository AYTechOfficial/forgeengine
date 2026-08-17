/**
 * FORGE — Model provider adapters (Phase 5).
 *
 * Each provider exposes an OpenAI-compatible /chat/completions HTTP
 * endpoint, so one adapter covers all three. Provider ids, model
 * defaults, and env var names follow master spec §3:
 *
 *   1. GLM-5.2 (primary)        — Zhipu/Z.AI bigmodel API
 *   2. NVIDIA NIM (fallback 1)  — integrate.api.nvidia.com free tier
 *   3. OpenRouter (fallback 2)  — free-tier models
 *
 * API keys are read ONLY from server-side env config
 * (functions/.env when running via the emulator / deploy). They are
 * never returned in responses or logs.
 */

export type ProviderId = "glm" | "nvidia-nim" | "openrouter";

export interface ProviderDef {
  id: ProviderId;
  label: string;
  endpoint: string;
  /** Default model; overridable per provider via env. */
  defaultModel: string;
  modelEnv: string;
  apiKeyEnv: string;
  /** Extra headers some providers expect. */
  extraHeaders?: Record<string, string>;
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: "glm",
    label: "GLM-5.2 (Zhipu)",
    endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    defaultModel: "glm-5.2",
    modelEnv: "GLM_MODEL",
    apiKeyEnv: "GLM_API_KEY",
  },
  {
    id: "nvidia-nim",
    label: "NVIDIA NIM (free tier)",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
    defaultModel: "meta/llama-3.3-70b-instruct",
    modelEnv: "NVIDIA_NIM_MODEL",
    apiKeyEnv: "NVIDIA_NIM_API_KEY",
  },
  {
    id: "openrouter",
    label: "OpenRouter (free tier)",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    modelEnv: "OPENROUTER_MODEL",
    apiKeyEnv: "OPENROUTER_API_KEY",
    extraHeaders: {
      // OpenRouter attribution headers (recommended, not required).
      "HTTP-Referer": "https://forge.dev",
      "X-Title": "FORGE",
    },
  },
];

export function providerById(id: string): ProviderDef | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function resolveModel(provider: ProviderDef): string {
  return process.env[provider.modelEnv]?.trim() || provider.defaultModel;
}

export function hasApiKey(provider: ProviderDef): boolean {
  return Boolean(process.env[provider.apiKeyEnv]?.trim());
}

/** One attempt against one provider. Never throws. */
export interface AttemptResult {
  ok: boolean;
  /** HTTP status when the server responded. */
  status?: number;
  /** Completion text on success. */
  content?: string;
  /** Short human-readable failure reason on error. */
  error?: string;
}

export async function callProvider(
  provider: ProviderDef,
  input: { prompt: string; maxTokens: number; timeoutMs: number },
): Promise<AttemptResult> {
  const apiKey = process.env[provider.apiKeyEnv]?.trim();
  if (!apiKey) {
    return { ok: false, error: `missing ${provider.apiKeyEnv}` };
  }
  const model = resolveModel(provider);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const res = await fetch(provider.endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(provider.extraHeaders ?? {}),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: input.prompt }],
        max_tokens: input.maxTokens,
        stream: false,
      }),
    });

    if (!res.ok) {
      // Deliberately do NOT include the body — it may echo the key or
      // other sensitive material. Status code is enough for routing.
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }

    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      error?: { message?: string };
    };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.length === 0) {
      return {
        ok: false,
        status: res.status,
        error: body.error?.message?.slice(0, 200) ?? "empty completion",
      };
    }
    return { ok: true, status: res.status, content };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      error: aborted
        ? `timeout after ${input.timeoutMs}ms`
        : err instanceof Error
          ? err.message.slice(0, 200)
          : "network error",
    };
  } finally {
    clearTimeout(timer);
  }
}
