// Server-side entry point. The scoring pipeline itself lives in
// shared/analysis.ts so the same code can run in the browser against the cloud
// LLM; this file only binds it to a server-side model transport.
import { analyzeWith } from "../shared/analysis";
import type { AnalysisRequest, AnalysisResponse } from "../shared/types";
import { evaluate } from "./provider";

export { buildRequest, requestSchema } from "../shared/analysis";

export function analyze(
  input: AnalysisRequest,
  signal?: AbortSignal,
): Promise<AnalysisResponse> {
  return analyzeWith(input, signal, evaluate);
}
