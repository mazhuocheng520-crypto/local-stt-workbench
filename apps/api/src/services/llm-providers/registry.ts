import { volcengineLlmProvider, type LLMProvider } from "../llm-provider.js";
import { CodexOAuthProvider } from "./codex-oauth.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { getProviderPreset, type LlmProviderKind } from "./presets.js";

const openaiCompatibleProvider = new OpenAICompatibleProvider("openai-compatible");
const codexOAuthProvider = new CodexOAuthProvider();

export function resolveLlmProvider(kind: LlmProviderKind): LLMProvider {
  if (kind === "volcengine") {
    return volcengineLlmProvider;
  }
  if (kind === "codex-oauth") {
    return codexOAuthProvider;
  }
  return openaiCompatibleProvider;
}

export { getProviderPreset };
export type { LlmProviderKind };
