import { timeouts } from "../../config/timeouts.js";
import { ensureFreshToken } from "../../db/oauth-credentials.js";
import {
  appendPersonalMemoryToSystemPrompt,
  classifyLlmError,
  LlmHttpError,
  LlmProviderError,
  normalizeLlmError,
  type LLMProvider,
  type LlmGenerateOptions,
  type LlmGenerateResult,
  type LlmStreamChunk,
} from "../llm-provider.js";
import type { OpenAICompatibleCredentials } from "./openai-compatible.js";

type ResponsesResponse = {
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: unknown;
    }>;
  }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  } | null;
  error?: {
    message?: string;
  } | null;
};

type ResponsesStreamEvent = {
  type?: string;
  delta?: unknown;
  text?: unknown;
  part?: {
    type?: string;
    text?: unknown;
  };
  response?: ResponsesResponse;
};

const codexResponsesUrl = "https://chatgpt.com/backend-api/codex/responses";
const llmRequestTimeoutMs = timeouts.llmRequestMs;
const llmStreamIdleTimeoutMs = 60_000;

export class CodexOAuthProvider implements LLMProvider<OpenAICompatibleCredentials> {
  readonly kind = "codex-oauth";

  async generate(creds: OpenAICompatibleCredentials, options: LlmGenerateOptions): Promise<LlmGenerateResult> {
    validateCodexCredentials(creds);
    const baseBody = buildResponsesBody(creds, options, false);

    if (!options.jsonMode) {
      return this.postResponses(creds, baseBody, options.log);
    }

    const jsonObjectBody = withResponsesTextFormat(baseBody, { type: "json_object" });
    if (!options.jsonSchema) {
      return this.postResponses(creds, jsonObjectBody, options.log);
    }

    const schemaBody = withResponsesTextFormat(baseBody, {
      type: "json_schema",
      name: options.jsonSchema.name,
      strict: true,
      schema: options.jsonSchema.schema,
    });

    try {
      return await this.postResponses(creds, schemaBody, options.log);
    } catch (error) {
      if (!isSchemaFallbackError(error)) {
        throw error;
      }
      return this.postResponses(creds, jsonObjectBody, options.log);
    }
  }

  async generateStream(
    creds: OpenAICompatibleCredentials,
    options: LlmGenerateOptions,
    onChunk: (chunk: LlmStreamChunk) => void
  ): Promise<LlmGenerateResult> {
    validateCodexCredentials(creds);
    const baseBody = { ...buildResponsesBody(creds, options, true), stream: true };

    if (!options.jsonMode) {
      return this.postResponsesStream(creds, baseBody, onChunk);
    }

    const jsonObjectBody = withResponsesTextFormat(baseBody, { type: "json_object" });
    if (!options.jsonSchema) {
      return this.postResponsesStream(creds, jsonObjectBody, onChunk);
    }

    const schemaBody = withResponsesTextFormat(baseBody, {
      type: "json_schema",
      name: options.jsonSchema.name,
      strict: true,
      schema: options.jsonSchema.schema,
    });

    try {
      return await this.postResponsesStream(creds, schemaBody, onChunk);
    } catch (error) {
      if (!isSchemaFallbackError(error)) {
        throw error;
      }
      return this.postResponsesStream(creds, jsonObjectBody, onChunk);
    }
  }

  async testConnection(creds: OpenAICompatibleCredentials) {
    try {
      const result = await this.generate(creds, {
        systemPrompt: "回复 OK。",
        userMessage: "ping",
        temperature: 0.1,
        maxTokens: 10,
      });
      return { ok: true, message: `Codex OAuth 连接正常（${result.content.slice(0, 30)}）` };
    } catch (error) {
      return { ok: false, message: normalizeLlmError(error) };
    }
  }

  private async postResponses(
    creds: OpenAICompatibleCredentials,
    body: Record<string, unknown>,
    log?: LlmGenerateOptions["log"]
  ) {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), llmRequestTimeoutMs);
    try {
      const token = await readOpenAIAccessToken();
      const response = await fetch(readEndpoint(creds), {
        method: "POST",
        headers: buildHeaders(token, "application/json"),
        body: JSON.stringify(body),
        signal: abortController.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        throwHttpError(response.status, text);
      }

      let parsed: ResponsesResponse;
      try {
        parsed = JSON.parse(text) as ResponsesResponse;
      } catch {
        log?.error?.({ truncatedResponse: text.slice(0, 2000), responseLength: text.length }, "Codex OAuth provider returned invalid JSON envelope");
        throw new Error("AI 返回内容不是合法 JSON");
      }

      return responseToGenerateResult(parsed);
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

  private async postResponsesStream(
    creds: OpenAICompatibleCredentials,
    body: Record<string, unknown>,
    onChunk: (chunk: LlmStreamChunk) => void
  ) {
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
      const token = await readOpenAIAccessToken();
      const response = await fetch(readEndpoint(creds), {
        method: "POST",
        headers: buildHeaders(token, "text/event-stream"),
        body: JSON.stringify(body),
        signal: abortController.signal,
      });

      if (!response.ok) {
        throwHttpError(response.status, await response.text());
      }
      if (!response.body) {
        throw new Error("AI 服务没有返回流式响应体");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      let usage: ResponsesResponse["usage"] | undefined | null;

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
          for (const parsed of readSseDataLines(event)) {
            const delta = readResponsesDelta(parsed, accumulated.length === 0);
            if (delta) {
              accumulated += delta;
              onChunk({ delta, done: false, rawJson: parsed });
            }
            if (parsed.response?.usage) {
              usage = parsed.response.usage;
            }
            if (parsed.type === "response.failed") {
              throw new Error(parsed.response?.error?.message ?? "Codex OAuth 调用失败");
            }
          }
        }
      }

      onChunk({ delta: "", done: true, tokensUsed: usage?.total_tokens });
      return {
        content: accumulated,
        tokensUsed: usage?.total_tokens,
        promptTokens: usage?.input_tokens,
        completionTokens: usage?.output_tokens,
      };
    } catch (error) {
      const classified = classifyLlmError(error);
      if (classified.kind !== "unknown") {
        throw new LlmProviderError(classified);
      }
      throw error;
    } finally {
      clearInterval(idleChecker);
    }
  }
}

function validateCodexCredentials(creds: OpenAICompatibleCredentials) {
  if (!creds.model) {
    throw new Error("缺少 Codex OAuth 模型代码，请先到设置页填写");
  }
}

function buildResponsesBody(creds: OpenAICompatibleCredentials, options: LlmGenerateOptions, stream: boolean) {
  const maxTokens = Math.min(Math.max(options.maxTokens ?? 4000, 1), 32000);
  return {
    model: creds.model,
    input: [
      {
        role: "system",
        content: [{ type: "input_text", text: appendPersonalMemoryToSystemPrompt(options.systemPrompt) }],
      },
      {
        role: "user",
        content: [{ type: "input_text", text: options.userMessage }],
      },
    ],
    temperature: options.temperature ?? 0.1,
    max_output_tokens: maxTokens,
    ...(stream ? { stream: true } : {}),
  };
}

function withResponsesTextFormat(body: Record<string, unknown>, format: Record<string, unknown>) {
  return {
    ...body,
    text: { format },
  };
}

async function readOpenAIAccessToken() {
  const token = await ensureFreshToken("openai");
  if (!token) {
    throw new Error("尚未连接 OpenAI 账号，请到设置 → OpenAI 账号连接");
  }
  return token;
}

function readEndpoint(creds: OpenAICompatibleCredentials) {
  return creds.endpoint?.trim() || codexResponsesUrl;
}

function buildHeaders(token: string, accept: string) {
  return {
    "Content-Type": "application/json",
    Accept: accept,
    Authorization: `Bearer ${token}`,
    "OpenAI-Beta": "responses=v1",
  };
}

function responseToGenerateResult(response: ResponsesResponse): LlmGenerateResult {
  if (response.error?.message) {
    throw new Error(response.error.message);
  }
  return {
    content: extractResponseContent(response),
    tokensUsed: response.usage?.total_tokens,
    promptTokens: response.usage?.input_tokens,
    completionTokens: response.usage?.output_tokens,
  };
}

function extractResponseContent(response: ResponsesResponse) {
  if (typeof response.output_text === "string") {
    return response.output_text;
  }

  const parts: string[] = [];
  for (const item of response.output ?? []) {
    for (const content of item.content ?? []) {
      if ((content.type === "output_text" || content.type === "text") && typeof content.text === "string") {
        parts.push(content.text);
      }
    }
  }
  return parts.join("");
}

function readSseDataLines(event: string) {
  return event
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .filter((data) => data && data !== "[DONE]")
    .map((data) => JSON.parse(data) as ResponsesStreamEvent);
}

function readResponsesDelta(parsed: ResponsesStreamEvent, allowFinalText: boolean) {
  if (parsed.type === "response.output_text.delta" && typeof parsed.delta === "string") {
    return parsed.delta;
  }
  if (allowFinalText && parsed.type === "response.output_text.done" && typeof parsed.text === "string") {
    return parsed.text;
  }
  if (allowFinalText && parsed.type === "response.content_part.done" && parsed.part?.type === "output_text" && typeof parsed.part.text === "string") {
    return parsed.part.text;
  }
  if (allowFinalText && parsed.type === "response.completed" && parsed.response) {
    return extractResponseContent(parsed.response);
  }
  return "";
}

function throwHttpError(status: number, text: string): never {
  if (status === 401 || status === 403) {
    throw new Error("OpenAI 账号授权失效，请重新连接");
  }
  if (status === 429) {
    throw new Error("请求过于频繁，请稍后重试");
  }
  throw new LlmHttpError(status, `${status} ${readResponseError(text)}`);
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

function readResponseError(text: string) {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string }; message?: string };
    return parsed.error?.message ?? parsed.message ?? text;
  } catch {
    return text || "AI 请求失败";
  }
}
