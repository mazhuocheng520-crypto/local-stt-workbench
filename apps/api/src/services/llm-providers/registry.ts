import { volcengineLlmProvider } from "../llm-provider.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { getProviderPreset, type LlmProviderKind } from "./presets.js";

const openaiCompatibleProvider = new OpenAICompatibleProvider("openai-compatible");

export function resolveLlmProvider(kind: LlmProviderKind) {
  if (kind === "volcengine") {
    return volcengineLlmProvider;
  }
  return openaiCompatibleProvider;
}

export { getProviderPreset };
export type { LlmProviderKind };
