import { timeouts } from "../../config/timeouts.js";
import {
  appendPersonalMemoryToSystemPrompt,
  classifyLlmError,
  LlmHttpError,
  LlmProviderError,
  normalizeLlmError,
  postOpenAICompatibleStream,
  type LLMProvider,
  type LlmGenerateOptions,
  type LlmGenerateResult,
  type LlmProviderLog,
  type LlmStreamChunk,
} from "../llm-provider.js";

export interface OpenAICompatibleCredentials {
  apiKey: string;
  endpoint: string;
  model: string;
  organization?: string;
  project?: string;
  customHeaders?: Record<string, string>;
}

type OpenAIChatResponse = {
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

const llmRequestTimeoutMs = timeouts.llmRequestMs;

export class OpenAICompatibleProvider implements LLMProvider<OpenAICompatibleCredentials> {
  readonly kind: string;

  constructor(kind = "openai-compatible") {
    this.kind = kind;
  }

  async generate(creds: OpenAICompatibleCredentials, options: LlmGenerateOptions): Promise<LlmGenerateResult> {
    if (!creds.apiKey) {
      throw new Error("缺少 AI 大模型 API Key，请先到设置页填写");
    }
    if (!creds.endpoint) {
      throw new Error("缺少 AI 大模型接口网址，请先到设置页填写");
    }
    if (!creds.model) {
      throw new Error("缺少 AI 大模型代码，请先到设置页填写");
    }

    const maxTokens = Math.min(Math.max(options.maxTokens ?? 4000, 1), 32000);
    const baseBody = {
      model: creds.model,
      messages: [
        { role: "system", content: appendPersonalMemoryToSystemPrompt(options.systemPrompt) },
        { role: "user", content: options.userMessage },
      ],
      temperature: options.temperature ?? 0.1,
      max_tokens: maxTokens,
    };

    if (!options.jsonMode) {
      return this.postChat(creds, baseBody, options.log);
    }

    const jsonObjectBody = {
      ...baseBody,
      response_format: { type: "json_object" },
    };

    if (!this.supportsJsonSchema() || !options.jsonSchema) {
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
    creds: OpenAICompatibleCredentials,
    options: LlmGenerateOptions,
    onChunk: (chunk: LlmStreamChunk) => void
  ): Promise<LlmGenerateResult> {
    validateOpenAICompatibleCredentials(creds);

    const maxTokens = Math.min(Math.max(options.maxTokens ?? 4000, 1), 32000);
    const baseBody = {
      model: creds.model,
      messages: [
        { role: "system", content: appendPersonalMemoryToSystemPrompt(options.systemPrompt) },
        { role: "user", content: options.userMessage },
      ],
      temperature: options.temperature ?? 0.1,
      max_tokens: maxTokens,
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

    if (!this.supportsJsonSchema() || !options.jsonSchema) {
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

  async testConnection(creds: OpenAICompatibleCredentials) {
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

  private async postChat(creds: OpenAICompatibleCredentials, body: Record<string, unknown>, log?: LlmProviderLog) {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), llmRequestTimeoutMs);
    try {
      const response = await fetch(creds.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${creds.apiKey}`,
          ...readOptionalHeaders(creds),
        },
        body: JSON.stringify(body),
        signal: abortController.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        throw new LlmHttpError(response.status, `${response.status} ${readOpenAIError(text)}`);
      }

      let parsed: OpenAIChatResponse;
      try {
        parsed = JSON.parse(text) as OpenAIChatResponse;
      } catch {
        log?.error?.(
          {
            truncatedResponse: text.slice(0, 2000),
            responseLength: text.length,
          },
          "OpenAI compatible provider returned invalid JSON envelope"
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
    creds: OpenAICompatibleCredentials,
    body: Record<string, unknown>,
    onChunk: (chunk: LlmStreamChunk) => void
  ) {
    try {
      return await postOpenAICompatibleStream({
        endpoint: creds.endpoint,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${creds.apiKey}`,
          ...readOptionalHeaders(creds),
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

  private supportsJsonSchema() {
    return this.kind === "openai";
  }
}

function validateOpenAICompatibleCredentials(creds: OpenAICompatibleCredentials) {
  if (!creds.apiKey) {
    throw new Error("缺少 AI 大模型 API Key，请先到设置页填写");
  }
  if (!creds.endpoint) {
    throw new Error("缺少 AI 大模型接口网址，请先到设置页填写");
  }
  if (!creds.model) {
    throw new Error("缺少 AI 大模型代码，请先到设置页填写");
  }
}

function readOptionalHeaders(creds: OpenAICompatibleCredentials) {
  return {
    ...(creds.organization ? { "OpenAI-Organization": creds.organization } : {}),
    ...(creds.project ? { "OpenAI-Project": creds.project } : {}),
    ...(creds.customHeaders ?? {}),
  };
}

function isSchemaFallbackError(error: unknown) {
  if (!(error instanceof LlmHttpError)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    error.status === 422 ||
    (error.status === 400 &&
      (message.includes("schema") ||
        message.includes("strict") ||
        message.includes("response_format") ||
        message.includes("unsupported")))
  );
}

function readOpenAIError(text: string) {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string }; message?: string };
    return parsed.error?.message ?? parsed.message ?? text;
  } catch {
    return text || "AI 请求失败";
  }
}
