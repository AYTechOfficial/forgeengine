/**
 * FORGE — callModel(): the single internal entry point every future
 * agent phase (Lead Agent planning, sub-agent execution) will use to
 * talk to an LLM. Phase 5.
 *
 * Cascade (master spec §3):
 *   GLM-5.2 → NVIDIA NIM → OpenRouter free tier
 *
 * On ANY provider failure (auth error, rate limit, 5xx, timeout,
 * network error, malformed response) the router logs the attempt and
 * falls through to the next provider. The response records which
 * provider actually served the call, plus the full attempt trail.
 *
 * All logging goes through the injected logger so unit tests can
 * capture it without Firebase.
 */
import {
  PROVIDERS,
  callProvider,
  hasApiKey,
  resolveModel,
  type ProviderDef,
  type ProviderId,
} from "./providers";

export interface RouterLogger {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

export interface CallModelInput {
  prompt: string;
  /** Cap on completion tokens. Default 1024. */
  maxTokens?: number;
  /** Per-provider timeout in ms. Default 25000. */
  timeoutMs?: number;
  /**
   * Test-only override of the cascade order by provider id. Defaults
   * to the tier-derived order (Phase 11) or the spec order.
   */
  providerOrder?: ProviderId[];
  /**
   * Phase 11: effort tier. Tiers measurably change which providers
   * are attempted, in what order, and the token budget.
   */
  tier?: "fast" | "max" | "extra-effort";
}

export interface AttemptTrail {
  provider: ProviderId;
  model: string;
  ok: boolean;
  status?: number;
  error?: string;
  latencyMs: number;
}

export interface CallModelSuccess {
  ok: true;
  content: string;
  provider: ProviderId;
  model: string;
  latencyMs: number;
  /** 1 = primary served; 2+ = fallback served. */
  attempt: number;
  attempts: AttemptTrail[];
}

export interface CallModelFailure {
  ok: false;
  error: string;
  attempts: AttemptTrail[];
}

export type CallModelResult = CallModelSuccess | CallModelFailure;

export class CallModelError extends Error {
  constructor(
    message: string,
    public readonly attempts: AttemptTrail[],
  ) {
    super(message);
    this.name = "CallModelError";
  }
}

/**
 * Phase 11 — tier routing. Each tier maps to a distinct provider
 * cascade and token budget so switching tiers MEASURABLY changes
 * which providers are attempted (visible in the attempt logs):
 *
 *   fast         → glm → nvidia-nim        (cheap, 2 stops)
 *   max          → glm → nvidia-nim → openrouter (spec default)
 *   extra-effort → glm → openrouter → nvidia-nim (big free model
 *                  preferred as fallback, 1.5× token budget)
 */
export const TIER_ROUTES: Record<
  "fast" | "max" | "extra-effort",
  { order: ProviderId[]; tokenMultiplier: number; label: string }
> = {
  fast: {
    order: ["glm", "nvidia-nim"],
    tokenMultiplier: 1,
    label: "Fast — GLM with one cheap fallback",
  },
  max: {
    order: ["glm", "nvidia-nim", "openrouter"],
    tokenMultiplier: 1,
    label: "Max — full cascade",
  },
  "extra-effort": {
    order: ["glm", "openrouter", "nvidia-nim"],
    tokenMultiplier: 1.5,
    label: "Extra Effort — big-model fallback, 1.5× budget",
  },
};

export async function callModel(
  input: CallModelInput,
  logger: RouterLogger,
): Promise<CallModelSuccess> {
  const prompt = input.prompt?.trim();
  if (!prompt) throw new CallModelError("prompt is required", []);
  const tier = input.tier ?? "max";
  const route = TIER_ROUTES[tier];
  const maxTokens = Math.round(
    (input.maxTokens ?? 1024) * route.tokenMultiplier,
  );
  const timeoutMs = input.timeoutMs ?? 25_000;

  logger.info(`callModel: tier route selected (${route.label})`, {
    tier,
    order: route.order,
    tokenMultiplier: route.tokenMultiplier,
  });

  const order = (
    input.providerOrder && input.providerOrder.length > 0
      ? input.providerOrder
      : route.order
  )
    .map((id) => PROVIDERS.find((p) => p.id === id))
    .filter((p): p is ProviderDef => Boolean(p));

  const attempts: AttemptTrail[] = [];

  for (let i = 0; i < order.length; i++) {
    const provider = order[i];
    const model = resolveModel(provider);
    const started = Date.now();

    if (!hasApiKey(provider)) {
      const attempt: AttemptTrail = {
        provider: provider.id,
        model,
        ok: false,
        error: `not configured (${provider.apiKeyEnv} missing)`,
        latencyMs: 0,
      };
      attempts.push(attempt);
      logger.warn(`callModel: provider ${provider.id} not configured`, {
        provider: provider.id,
      });
      continue;
    }

    const result = await callProvider(provider, {
      prompt,
      maxTokens,
      timeoutMs,
    });
    const latencyMs = Date.now() - started;
    const attempt: AttemptTrail = {
      provider: provider.id,
      model,
      ok: result.ok,
      status: result.status,
      error: result.error,
      latencyMs,
    };
    attempts.push(attempt);

    if (result.ok && result.content) {
      logger.info(
        `callModel: served by ${provider.id} (attempt ${i + 1}/${order.length})`,
        {
          provider: provider.id,
          model,
          latencyMs,
          attempt: i + 1,
          usedFallback: i > 0,
        },
      );
      return {
        ok: true,
        content: result.content,
        provider: provider.id,
        model,
        latencyMs,
        attempt: i + 1,
        attempts,
      };
    }

    // Any failure (auth / rate limit / 5xx / timeout / malformed)
    // triggers fallback to the next provider.
    logger.warn(
      `callModel: ${provider.id} failed (${attempt.error}) — falling back`,
      {
        provider: provider.id,
        model,
        status: attempt.status,
        error: attempt.error,
        latencyMs,
      },
    );
  }

  logger.error("callModel: all providers failed", {
    attempts: attempts.map((a) => ({
      provider: a.provider,
      ok: a.ok,
      error: a.error,
    })),
  });

  throw new CallModelError(
    `all providers failed: ${attempts
      .map((a) => `${a.provider}(${a.error})`)
      .join(" → ")}`,
    attempts,
  );
}
