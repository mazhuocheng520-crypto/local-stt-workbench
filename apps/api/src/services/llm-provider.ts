import type { VolcengineLlmCredentials } from "./settings.js";
import { timeouts } from "../config/timeouts.js";
import { readPersonalMemoryText } from "./personal-memory.js";

export interface LLMProvider {
  readonly name: string;
  generate(
    creds: VolcengineLlmCredentials,
    options: {
      systemPrompt: string;
      userMessage: string;
      jsonMode?: boolean;
      jsonSchema?: {
        name: string;
        schema: Record<string, unknown>;
      };
      temperature?: number;
      maxTokens?: number;
      thinkingEnabled?: boolean;
    }
  ): Promise<{ content: string; tokensUsed?: number; promptTokens?: number; completionTokens?: number }>;
}

type ArkChatResponse = {
  choices?: Array<{
    message?: {
      content?: string | unknown;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

// 长稿一批可能跑 2-3 分钟，设 5 分钟避免误杀。
const llmRequestTimeoutMs = timeouts.llmRequestMs;

export class VolcengineLLMProvider implements LLMProvider {
  readonly name = "volcengine";

  async generate(
    creds: VolcengineLlmCredentials,
    options: Parameters<LLMProvider["generate"]>[1]
  ): Promise<{ content: string; tokensUsed?: number; promptTokens?: number; completionTokens?: number }> {
    if (!creds.apiKey) {
      throw new Error("缺少豆包大模型 API Key，请先到设置页填写");
    }

    const maxTokens = Math.min(Math.max(options.maxTokens ?? 4000, 1), 32000);
    const thinkingEnabled = options.thinkingEnabled ?? creds.thinkingEnabled;
    const baseBody = {
      model: creds.model,
      messages: [
        { role: "system", content: appendPersonalMemoryToSystemPrompt(options.systemPrompt) },
        { role: "user", content: options.userMessage },
      ],
      temperature: options.temperature ?? 0.1,
      max_tokens: maxTokens,
      thinking: { type: thinkingEnabled ? "enabled" : "disabled" },
    };

    if (!options.jsonMode) {
      return this.postChat(creds, baseBody);
    }

    const jsonObjectBody = {
      ...baseBody,
      response_format: { type: "json_object" },
    };

    if (!options.jsonSchema) {
      return this.postChat(creds, jsonObjectBody);
    }

    const schemaBody = {
      ...baseBody,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: options.jsonSchema.name,
          strict: true,
          schema: options.jsonSchema.schema,
        },
      },
    };

    try {
      return await this.postChat(creds, schemaBody);
    } catch (error) {
      if (!isSchemaFallbackError(error)) {
        throw error;
      }
      return this.postChat(creds, jsonObjectBody);
    }
  }

  async testConnection(creds: VolcengineLlmCredentials) {
    try {
      await this.generate(creds, {
        systemPrompt: "你只需要返回 JSON。",
        userMessage: "{\"ok\":true}",
        jsonMode: true,
        temperature: 0.1,
        maxTokens: 16,
      });
      return { ok: true, message: "AI 大模型连接正常" };
    } catch (error) {
      return { ok: false, message: normalizeLlmError(error) };
    }
  }

  private async postChat(creds: VolcengineLlmCredentials, body: Record<string, unknown>) {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), llmRequestTimeoutMs);
    try {
      const response = await fetch(creds.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${creds.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: abortController.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        throw new LlmHttpError(response.status, `${response.status} ${readArkError(text)}`);
      }

      let parsed: ArkChatResponse;
      try {
        parsed = JSON.parse(text) as ArkChatResponse;
      } catch {
        throw new Error("AI 返回内容不是合法 JSON");
      }

      const content = parsed.choices?.[0]?.message?.content;
      const normalizedContent = typeof content === "string" ? content : JSON.stringify(content ?? "");
      return {
        content: normalizedContent,
        tokensUsed: parsed.usage?.total_tokens,
        promptTokens: parsed.usage?.prompt_tokens,
        completionTokens: parsed.usage?.completion_tokens,
      };
    } catch (error) {
      if (isAbortError(error)) {
        throw new Error("AI 大模型请求超时，请稍后重试或检查网络");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function appendPersonalMemoryToSystemPrompt(systemPrompt: string, content = readPersonalMemoryText()) {
  const memory = content.trim();
  if (!memory) {
    return systemPrompt;
  }
  return `${systemPrompt}\n\n## 用户个人背景\n${memory}`;
}

export class OpenAIProvider implements LLMProvider {
  readonly name = "openai";
  async generate(): Promise<{ content: string }> {
    throw new Error("OpenAIProvider 暂未实现");
  }
}

export class ClaudeProvider implements LLMProvider {
  readonly name = "claude";
  async generate(): Promise<{ content: string }> {
    throw new Error("ClaudeProvider 暂未实现");
  }
}

export const volcengineLlmProvider = new VolcengineLLMProvider();

export class LlmHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function isSchemaFallbackError(error: unknown) {
  if (!(error instanceof LlmHttpError)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return error.status === 422 || (error.status === 400 && (message.includes("schema") || message.includes("response_format")));
}

function readArkError(text: string) {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string }; message?: string };
    return parsed.error?.message ?? parsed.message ?? text;
  } catch {
    return text || "AI 请求失败";
  }
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

export function normalizeLlmError(error: unknown) {
  if (!(error instanceof Error)) {
    return "AI 校对失败";
  }

  if (error.message.includes("401") || error.message.includes("403") || error.message.includes("Unauthorized")) {
    return "AI 凭证错误，请检查豆包大模型 API Key";
  }

  if (error.message.includes("quota") || error.message.includes("余额") || error.message.includes("insufficient")) {
    return "AI 余额不足或额度受限，请检查火山引擎账户";
  }

  return error.message;
}
