import { volcengineLlmProvider, type LLMProvider } from "../llm-provider.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { getProviderPreset, type LlmProviderKind } from "./presets.js";

const openaiCompatibleProvider = new OpenAICompatibleProvider("openai-compatible");

export function resolveLlmProvider(kind: LlmProviderKind): LLMProvider {
  if (kind === "volcengine") {
    return volcengineLlmProvider;
  }
  return openaiCompatibleProvider;
}

export { getProviderPreset };
export type { LlmProviderKind };
