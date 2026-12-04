import type { Questions, SystemOneRequest } from "@typesafe-ai/sdk";
import { setTimeout as delay } from "node:timers/promises";
import { arkEvaluate } from "./ark-adapter";
import { ProviderError, httpError } from "./errors";
import { getProviderConfig, type ProviderConfig } from "./provider-config";
import { validateResult } from "./result-schema";

export { ProviderError, providerErrorMessage } from "./errors";
export { validateResult } from "./result-schema";

// Native contracts: docs.typesafe.ai/api, Vercel's /sdks-and-apis/typesafe,
// and OpenRouter's /api/alpha/decisions. These are NOT chat/completions APIs.
export async function evaluate(
  payload: SystemOneRequest<Questions>,
  signal?: AbortSignal,
  config: ProviderConfig = getProviderConfig(),
  fetchImpl: typeof fetch = fetch,
) {
  // Chat-model providers are translated by their own adapter; the answer still
  // goes through the same Jev-shaped validation below.
  if (config.provider === "ark")
    return arkEvaluate(payload, signal, config, fetchImpl);
  const deadline = AbortSignal.timeout(45000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  for (let attempt = 0; ; attempt++) {
    requestSignal.throwIfAborted();
    const response = await fetchImpl(config.endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...payload, model: config.model }),
      signal: AbortSignal.any([requestSignal, AbortSignal.timeout(30000)]),
    });
    if (!response.ok) {
      // Do not surface provider bodies: they may echo credentials or chat text.
      if (config.provider === "vercel" && response.status === 403) {
        const details = await response.json().catch(() => null);
        if (details?.error?.type === "customer_verification_required") {
          throw new ProviderError(
            403,
            "Vercel AI Gateway：账号需要先绑定有效信用卡才能调用（包括免费额度）。请在 Vercel 控制台完成验证后重试。 / Add a valid credit card in Vercel to enable AI Gateway.",
          );
        }
      } else {
        await response.body?.cancel();
      }
      const retry = response.headers.get("retry-after");
      const seconds =
        retry === null
          ? 0.4
          : /^\d+(\.\d+)?$/.test(retry)
            ? Number(retry)
            : Math.max(0, (Date.parse(retry) - Date.now()) / 1000);
      if (
        attempt === 0 &&
        [429, 503, 529].includes(response.status) &&
        Number.isFinite(seconds) &&
        seconds <= 3
      ) {
        await delay(Math.max(100, seconds * 1000), undefined, {
          signal: requestSignal,
        });
        continue;
      }
      throw httpError(response.status, config.name);
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ProviderError(
        502,
        `${config.name} 返回格式异常，请重试 / Invalid response`,
      );
    }
    return validateResult(data, payload.questions);
  }
}

export async function checkProvider(
  config: ProviderConfig = getProviderConfig(),
  signal?: AbortSignal,
) {
  const result = await evaluate(
    {
      state: "This is a connection test. The sky is blue.",
      questions: {
        color: {
          type: "choice",
          instructions: "What color is the sky in the text?",
          criteria: { blue: null, red: null },
        },
        clarity: {
          type: "score",
          instructions: "How explicit is the sky color?",
          criteria: ["Not mentioned", "Implied", "Explicitly stated"],
        },
        mentioned: {
          type: "noul",
          instructions: "Does the text mention the sky?",
        },
      },
    },
    signal,
    config,
  );
  return {
    provider: config.provider,
    model: result.model,
    usage: result.usage,
  };
}
