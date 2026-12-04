// Server-side transport for the shared scoring adapter: a plain fetch against
// an OpenAI-compatible chat endpoint (火山方舟 Coding Plan by default).
// The batching / JSON contract / repair logic lives in shared/llm/adapter.ts.
import type { Questions, SystemOneRequest } from "@typesafe-ai/sdk";
import { evaluateWithModel, MAX_TOKENS, SYSTEM_PROMPT } from "../shared/llm/adapter";
import { ProviderError, httpError } from "../shared/llm/errors";
import { delay, type Complete } from "../shared/llm/transport";
import type { ProviderConfig } from "./provider-config";

export { normalizeDistribution } from "../shared/llm/adapter";

// Doubao's Flash model reasons before answering, and that private thinking
// dominates both latency (tens of seconds per batch) and the token bill. These
// questions are "pick one label" and "share out the probability", which gain
// nothing from a chain of thought, so thinking stays off by default.
const THINKING = process.env.ARK_THINKING === "enabled" ? "enabled" : "disabled";

function fetchComplete(
  config: ProviderConfig,
  fetchImpl: typeof fetch,
): Complete {
  const once = async (
    body: Parameters<Complete>[0],
  ): Promise<Awaited<ReturnType<Complete>>> => {
    const response = await fetchImpl(config.endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: body.user },
        ],
        response_format: { type: "json_object" },
        thinking: { type: THINKING },
        temperature: 0.2,
        max_tokens: body.maxTokens,
        stream: false,
      }),
      signal: body.signal,
    });
    if (!response.ok) {
      const retry = response.headers.get("retry-after");
      const seconds =
        retry === null || !/^\d+(\.\d+)?$/.test(retry) ? 0.5 : Number(retry);
      await response.body?.cancel();
      if ([429, 503, 529].includes(response.status) && seconds <= 3) {
        await delay(Math.max(200, seconds * 1000), body.signal);
        return once(body);
      }
      throw httpError(response.status, config.name);
    }
    const data = (await response.json().catch(() => null)) as {
      model?: string;
      choices?: { message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    } | null;
    if (!data)
      throw new ProviderError(
        502,
        `${config.name} 返回格式异常，请重试 / Invalid response`,
      );
    return {
      content: data.choices?.[0]?.message?.content ?? "",
      model: data.model || config.model,
      usage: {
        input_tokens: Math.max(0, Math.round(data.usage?.prompt_tokens ?? 0)),
        output_tokens: Math.max(
          0,
          Math.round(data.usage?.completion_tokens ?? 0),
        ),
      },
    };
  };
  return once;
}

export async function arkEvaluate(
  payload: SystemOneRequest<Questions>,
  signal?: AbortSignal,
  config?: ProviderConfig,
  fetchImpl: typeof fetch = fetch,
) {
  if (!config) throw new ProviderError(503, "缺少模型配置");
  // The published deployment answered through a gateway with a hard 60s
  // timeout, so the server-side budget stays where that gateway demands it.
  return evaluateWithModel(payload, signal, fetchComplete(config, fetchImpl), {
    label: config.name,
    budgetMs: 45000,
    singleCallCapMs: 40000,
  });
}
