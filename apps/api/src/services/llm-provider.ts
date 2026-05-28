import type { VolcengineLlmCredentials } from "./settings.js";
import { timeouts } from "../config/timeouts.js";
import { readPersonalMemoryText } from "./personal-memory.js";

export type LlmProviderLog = {
  error?: (details: Record<string, unknown>, message: string) => void;
};

export interface LlmGenerateOptions {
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
  log?: LlmProviderLog;
}

export interface LlmGenerateResult {
  content: string;
  tokensUsed?: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface LlmStreamChunk {
  delta: string;
  done: boolean;
  tokensUsed?: number;
  rawJson?: unknown;
}

export interface LLMProvider<TCreds = unknown> {
  readonly kind: string;
  generate(creds: TCreds, options: LlmGenerateOptions): Promise<LlmGenerateResult>;
  generateStream(
    creds: TCreds,
    options: LlmGenerateOptions,
    onChunk: (chunk: LlmStreamChunk) => void
  ): Promise<LlmGenerateResult>;
  testConnection(creds: TCreds): Promise<{ ok: boolean; message: string }>;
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

type ChatStreamResponse = {
  choices?: Array<{
    delta?: {
      content?: string | unknown;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

export type LlmErrorKind = "timeout" | "auth" | "rate_limit" | "server" | "quota" | "unknown";

export type ClassifiedLlmError = {
  kind: LlmErrorKind;
  friendlyMessage: string;
  technicalDetail: string;
  retryable: boolean;
  status?: number;
};

// 长稿一批可能跑 2-3 分钟，设 5 分钟避免误杀。
const llmRequestTimeoutMs = timeouts.llmRequestMs;
const llmStreamIdleTimeoutMs = 60_000;

export class VolcengineLLMProvider implements LLMProvider<VolcengineLlmCredentials> {
  readonly kind = "volcengine";

  async generate(creds: VolcengineLlmCredentials, options: LlmGenerateOptions): Promise<LlmGenerateResult> {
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
      return this.postChat(creds, baseBody, options.log);
    }

    const jsonObjectBody = {
      ...baseBody,
      response_format: { type: "json_object" },
    };

    if (!options.jsonSchema) {
      return this.postChat(creds, jsonObjectBody, options.log);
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
      return await this.postChat(creds, schemaBody, options.log);
    } catch (error) {
      if (!isSchemaFallbackError(error)) {
        throw error;
      }
      return this.postChat(creds, jsonObjectBody, options.log);
    }
  }

  async generateStream(
    creds: VolcengineLlmCredentials,
    options: LlmGenerateOptions,
    onChunk: (chunk: LlmStreamChunk) => void
  ): Promise<LlmGenerateResult> {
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
      stream: true,
      stream_options: { include_usage: true },
    };

    if (!options.jsonMode) {
      return this.postChatStream(creds, baseBody, onChunk);
    }

    const jsonObjectBody = {
      ...baseBody,
      response_format: { type: "json_object" },
    };

    if (!options.jsonSchema) {
      return this.postChatStream(creds, jsonObjectBody, onChunk);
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
      return await this.postChatStream(creds, schemaBody, onChunk);
    } catch (error) {
      if (!isSchemaFallbackError(error)) {
        throw error;
      }
      return this.postChatStream(creds, jsonObjectBody, onChunk);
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

  private async postChat(creds: VolcengineLlmCredentials, body: Record<string, unknown>, log?: LlmProviderLog) {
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
        log?.error?.(
          {
            truncatedResponse: text.slice(0, 2000),
            responseLength: text.length,
          },
          "LLM provider returned invalid JSON envelope"
        );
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
      const classified = classifyLlmError(error);
      if (classified.kind !== "unknown") {
        throw new LlmProviderError(classified);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async postChatStream(
    creds: VolcengineLlmCredentials,
    body: Record<string, unknown>,
    onChunk: (chunk: LlmStreamChunk) => void
  ) {
    try {
      return await postOpenAICompatibleStream({
        endpoint: creds.endpoint,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${creds.apiKey}`,
        },
        body,
        onChunk,
      });
    } catch (error) {
      const classified = classifyLlmError(error);
      if (classified.kind !== "unknown") {
        throw new LlmProviderError(classified);
      }
      throw error;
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

export const volcengineLlmProvider = new VolcengineLLMProvider();

export class LlmHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export class LlmProviderError extends Error {
  readonly kind: LlmErrorKind;
  readonly technicalDetail: string;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(classified: ClassifiedLlmError) {
    super(classified.friendlyMessage);
    this.kind = classified.kind;
    this.technicalDetail = classified.technicalDetail;
    this.retryable = classified.retryable;
    this.status = classified.status;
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

export async function postOpenAICompatibleStream(input: {
  endpoint: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  onChunk: (chunk: LlmStreamChunk) => void;
}): Promise<LlmGenerateResult> {
  const abortController = new AbortController();
  let lastChunkAt = Date.now();
  const idleChecker = setInterval(() => {
    if (Date.now() - lastChunkAt > llmStreamIdleTimeoutMs) {
      abortController.abort();
      clearInterval(idleChecker);
    }
  }, 5_000);
  idleChecker.unref?.();

  try {
    const response = await fetch(input.endpoint, {
      method: "POST",
      headers: input.headers,
      body: JSON.stringify(input.body),
      signal: abortController.signal,
    });

    if (!response.ok) {
      throw new LlmHttpError(response.status, `${response.status} ${await response.text()}`);
    }
    if (!response.body) {
      throw new Error("AI 服务没有返回流式响应体");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let accumulated = "";
    let usage: ChatStreamResponse["usage"] | undefined;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      lastChunkAt = Date.now();
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const dataLines = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart());
        for (const data of dataLines) {
          if (!data || data === "[DONE]") {
            continue;
          }
          const parsed = JSON.parse(data) as ChatStreamResponse;
          const rawDelta = parsed.choices?.[0]?.delta?.content;
          const delta = typeof rawDelta === "string" ? rawDelta : rawDelta == null ? "" : JSON.stringify(rawDelta);
          if (delta) {
            accumulated += delta;
            input.onChunk({ delta, done: false, rawJson: parsed });
          }
          if (parsed.usage) {
            usage = parsed.usage;
          }
        }
      }
    }

    input.onChunk({ delta: "", done: true, tokensUsed: usage?.total_tokens });
    return {
      content: accumulated,
      tokensUsed: usage?.total_tokens,
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
    };
  } finally {
    clearInterval(idleChecker);
  }
}

export function normalizeLlmError(error: unknown) {
  return classifyLlmError(error).friendlyMessage;
}

export function classifyLlmError(error: unknown): ClassifiedLlmError {
  if (error instanceof LlmProviderError) {
    return {
      kind: error.kind,
      friendlyMessage: error.message,
      technicalDetail: error.technicalDetail,
      retryable: error.retryable,
      status: error.status,
    };
  }

  if (isAbortError(error)) {
    return {
      kind: "timeout",
      friendlyMessage: "AI 大模型请求超时（5 分钟没响应）。如果稿子很长可以分多次整理，或检查网络",
      technicalDetail: error instanceof Error ? error.message : String(error),
      retryable: true,
    };
  }

  if (error instanceof LlmHttpError) {
    if (error.status === 401 || error.status === 403) {
      return {
        kind: "auth",
        friendlyMessage: "AI 密钥不正确，请到设置页检查",
        technicalDetail: error.message,
        retryable: false,
        status: error.status,
      };
    }

    if (error.status === 429) {
      return {
        kind: "rate_limit",
        friendlyMessage: "AI 调用太频繁，已达限流。请稍后再试或检查豆包额度",
        technicalDetail: error.message,
        retryable: true,
        status: error.status,
      };
    }

    if (error.status >= 500) {
      return {
        kind: "server",
        friendlyMessage: `AI 服务暂时不稳定（错误 ${error.status}），已自动重试仍失败`,
        technicalDetail: error.message,
        retryable: true,
        status: error.status,
      };
    }
  }

  if (!(error instanceof Error)) {
    return {
      kind: "unknown",
      friendlyMessage: "AI 校对失败",
      technicalDetail: String(error),
      retryable: false,
    };
  }

  if (error.message.includes("401") || error.message.includes("403") || error.message.includes("Unauthorized")) {
    return {
      kind: "auth",
      friendlyMessage: "AI 密钥不正确，请到设置页检查",
      technicalDetail: error.message,
      retryable: false,
    };
  }

  if (error.message.includes("quota") || error.message.includes("余额") || error.message.includes("insufficient")) {
    return {
      kind: "quota",
      friendlyMessage: "AI 余额不足或额度受限，请检查火山引擎账户",
      technicalDetail: error.message,
      retryable: false,
    };
  }

  if (error.message.includes("超时") || error.message.includes("请稍后") || error.message.includes("网络")) {
    return {
      kind: "timeout",
      friendlyMessage: error.message,
      technicalDetail: error.message,
      retryable: true,
    };
  }

  return {
    kind: "unknown",
    friendlyMessage: error.message,
    technicalDetail: error.message,
    retryable: false,
  };
}
