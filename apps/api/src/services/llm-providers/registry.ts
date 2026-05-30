import { volcengineLlmProvider, type LLMProvider } from "../llm-provider.js";
import { CodexOAuthProvider } from "./codex-oauth.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { getProviderPreset, type LlmProviderKind } from "./presets.js";

const openaiCompatibleProviders: Partial<Record<LlmProviderKind, OpenAICompatibleProvider>> = {
  deepseek: new OpenAICompatibleProvider("deepseek"),
  kimi: new OpenAICompatibleProvider("kimi"),
  openai: new OpenAICompatibleProvider("openai"),
  custom: new OpenAICompatibleProvider("custom"),
};
const codexOAuthProvider = new CodexOAuthProvider();

export function resolveLlmProvider(kind: LlmProviderKind): LLMProvider {
  if (kind === "volcengine") {
    return volcengineLlmProvider;
  }
  if (kind === "codex-oauth") {
    return codexOAuthProvider;
  }
  return openaiCompatibleProviders[kind] ?? openaiCompatibleProviders.custom ?? new OpenAICompatibleProvider("custom");
}

export { getProviderPreset };
export type { LlmProviderKind };
