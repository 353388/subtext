// Model transport for the browser: the cloud LLM, keyless. The scoring logic
// stays in shared/analysis.ts + shared/llm/adapter.ts — this file only turns a
// prompt into a streamed completion and maps cloud errors to readable Chinese.
import type { Questions, SystemOneRequest } from "@typesafe-ai/sdk";
import { evaluateWithModel } from "../shared/llm/adapter";
import { ProviderError } from "../shared/llm/errors";
import type { Complete } from "../shared/llm/transport";
import { cloud } from "./cloud";

const LABEL = "云服务模型";

// The directory lists 30+ models and the first entry is a router (`auto`) that
// always reasons at high effort — a 7-message example took over two minutes on
// it. These are the fallbacks we actually want: fast, and for deepseek we can
// also pin reasoning_effort low, because every question here is "pick one label
// or share out the probability" and gains nothing from a chain of thought.
const PREFERRED = [
  "deepseek-v4.1-flash",
  "glm-5.3-flash",
  "deepseek-v4-flash",
  "minimax-m3.1-flash",
];

type ModelEntry = Awaited<ReturnType<typeof cloud.llm.models.list>>[number];

let cachedPick: Promise<{ id: string; effort?: "minimal" | "low" | "medium" | "high" }> | null =
  null;

async function pickModel() {
  const models = await cloud.llm.models.list();
  const usable = models.filter((item) => item.disabled !== true);
  const named = (id: string) => usable.find((item) => item.id === id);
  const chosen: ModelEntry | undefined =
    PREFERRED.map(named).find(Boolean) ??
    usable.find((item) => !item.onlyReasoning) ??
    usable.find((item) => item.id !== "auto");
  if (!chosen) {
    throw new ProviderError(
      503,
      "云服务当前没有可用模型，请稍后重试。 / No model available",
    );
  }
  const efforts = chosen.reasoning?.supportedEfforts;
  const effort = efforts?.includes("low")
    ? ("low" as const)
    : efforts?.includes("minimal")
      ? ("minimal" as const)
      : undefined;
  return { id: chosen.id, effort };
}

function modelChoice() {
  cachedPick ??= pickModel().catch((error) => {
    cachedPick = null;
    throw readable(error);
  });
  return cachedPick;
}

function readable(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const detail = error as {
    error?: { code?: string | null; message?: string };
    message?: string;
  };
  const code = detail?.error?.code ?? "";
  if (code.startsWith("quota_"))
    return new ProviderError(
      429,
      "云服务额度暂时用完了，请稍后再试。 / Quota exhausted",
    );
  if (code.startsWith("auth_"))
    return new ProviderError(
      403,
      "云服务鉴权失败，请从正式链接打开本页面后重试。 / Auth failed",
    );
  if (code.startsWith("gateway_") || code.startsWith("model_"))
    return new ProviderError(
      502,
      "模型服务暂时不可用，请点击重试。 / Model unavailable",
    );
  if (code === "request_stream_required")
    return new ProviderError(400, "请求参数不完整，请刷新页面重试。");
  return new ProviderError(
    502,
    "分析失败，请点击重试；若持续失败请缩小聊天范围。 / Request failed",
  );
}

const completeOnCloud: Complete = async ({ system, user, maxTokens, signal }) => {
  const { id: model, effort } = await modelChoice();
  let content = "";
  let used = model;
  const usage = { input_tokens: 0, output_tokens: 0 };
  try {
    for await (const chunk of cloud.llm.chat.completions.create({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.2,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      ...(effort ? { reasoning_effort: effort } : {}),
      signal,
    })) {
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) content += delta.content;
      if (chunk.model) used = chunk.model;
      if (chunk.usage) {
        usage.input_tokens = chunk.usage.prompt_tokens ?? 0;
        usage.output_tokens = chunk.usage.completion_tokens ?? 0;
      }
    }
  } catch (error) {
    throw readable(error);
  }
  return { content, model: used, usage };
};

export function evaluateOnCloud(
  payload: SystemOneRequest<Questions>,
  signal?: AbortSignal,
) {
  return evaluateWithModel(payload, signal, completeOnCloud, {
    label: LABEL,
    // No gateway in front of the browser, so one long batch is allowed to run;
    // the per-call cap still stops a stuck stream from hanging the UI.
    budgetMs: 240000,
    singleCallCapMs: 120000,
  });
}
