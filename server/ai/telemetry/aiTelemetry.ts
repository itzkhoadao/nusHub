import { count, observe } from "../../observability/metrics";
import type { AiProviderErrorCode } from "../domain/errors";

export type AiTelemetryEvent = {
  durationMs: number;
  errorCode?: AiProviderErrorCode;
  inputTokens?: number;
  model: string;
  operation: "generate_answer";
  outcome: "success" | "error";
  outputTokens?: number;
  providerStatus?: number;
  transportMs?: number;
  validationMs?: number;
  provider: "gemini";
  requestId: string;
};

export type AiTelemetryRecorder = (event: AiTelemetryEvent) => void;

export const recordAiTelemetry: AiTelemetryRecorder = (event) => {
  // Deliberately excludes prompts, responses, user IDs, secrets, and headers.
  observe("ai.generation",event.durationMs);
  count("ai.generation."+event.outcome);
  count("ai.tokens.input",event.inputTokens??0);
  count("ai.tokens.output",event.outputTokens??0);
  console.info("AI telemetry", event);
};

