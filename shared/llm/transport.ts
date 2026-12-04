import type { Questions, SystemOneRequest } from "@typesafe-ai/sdk";

/** What a scoring backend returns: raw answers keyed by question id. */
export type JudgeResult = {
  model: string;
  answers: Record<string, unknown>;
  usage: { input_tokens: number; output_tokens: number };
};

/**
 * The single seam between the scoring pipeline and wherever the model actually
 * lives: a server-side fetch to a provider, or the cloud LLM called from the
 * browser. Everything else in the pipeline is transport-agnostic.
 */
export type Evaluate = (
  payload: SystemOneRequest<Questions>,
  signal?: AbortSignal,
) => Promise<JudgeResult>;

/** One JSON-mode completion: prompt in, raw assistant text out. */
export type CompletionInput = {
  system: string;
  user: string;
  maxTokens: number;
  signal?: AbortSignal;
};

export type CompletionOutput = {
  content: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number };
};

export type Complete = (input: CompletionInput) => Promise<CompletionOutput>;

/** Abort-aware sleep that works in both Node and the browser. */
export function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener("abort", abort);
      resolve();
    }
    function abort() {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

