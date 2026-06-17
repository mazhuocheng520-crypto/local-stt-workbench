import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../personal-memory.js", () => ({
  readPersonalMemoryText: () => "",
}));

import { OpenAICompatibleProvider, type OpenAICompatibleCredentials } from "./openai-compatible.js";

const creds: OpenAICompatibleCredentials = {
  apiKey: "sk-test",
  endpoint: "https://api.example.test/v1/chat/completions",
  model: "test-model",
};

function okChatResponse(content: string) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: {
        prompt_tokens: 11,
        completion_tokens: 7,
        total_tokens: 18,
      },
    }),
    { status: 200 }
  );
}

function okStreamResponse(chunks: string[]) {
  const events = chunks.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  events.push(
    `data: ${JSON.stringify({
      choices: [{ delta: {} }],
      usage: {
        prompt_tokens: 11,
        completion_tokens: 7,
        total_tokens: 18,
      },
    })}\n\n`,
    "data: [DONE]\n\n"
  );
  return new Response(events.join(""), { status: 200 });
}

function bodyAt(fetchMock: ReturnType<typeof vi.fn>, index: number) {
  return JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body)) as Record<string, unknown>;
}

describe("OpenAICompatibleProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("按 OpenAI Chat Completions 格式构造请求", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okChatResponse("[{\"a\":1}]"));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("openai");
    const result = await provider.generate(creds, {
      systemPrompt: "system",
      userMessage: "user",
      jsonMode: true,
      jsonSchema: {
        name: "items",
        schema: { type: "array", items: { type: "object" } },
      },
      temperature: 0.2,
      maxTokens: 999,
    });

    expect(result).toMatchObject({
      content: "[{\"a\":1}]",
      tokensUsed: 18,
      promptTokens: 11,
      completionTokens: 7,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(creds.endpoint);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      "Content-Type": "application/json",
      Authorization: "Bearer sk-test",
    });
    expect(bodyAt(fetchMock, 0)).toMatchObject({
      model: "test-model",
      temperature: 0.2,
      max_tokens: 999,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "items",
          strict: true,
          schema: { type: "array", items: { type: "object" } },
        },
      },
    });
  });

  it("json_schema 不被厂商支持时降级为 json_object", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "json_schema unsupported" } }), { status: 400 }))
      .mockResolvedValueOnce(okChatResponse("{\"ok\":true}"));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("openai");
    const result = await provider.generate(creds, {
      systemPrompt: "system",
      userMessage: "user",
      jsonMode: true,
      jsonSchema: {
        name: "result",
        schema: { type: "object", properties: { ok: { type: "boolean" } } },
      },
    });

    expect(result.content).toBe("{\"ok\":true}");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyAt(fetchMock, 0).response_format).toMatchObject({ type: "json_schema" });
    expect(bodyAt(fetchMock, 1).response_format).toMatchObject({ type: "json_object" });
  });

  it("非 OpenAI 兼容厂商收到 schema 时直接降级为 json_object", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okChatResponse("{\"ok\":true}"));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("deepseek");
    await provider.generate(creds, {
      systemPrompt: "system",
      userMessage: "user json",
      jsonMode: true,
      jsonSchema: {
        name: "result",
        schema: { type: "object", properties: { ok: { type: "boolean" } } },
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyAt(fetchMock, 0).response_format).toMatchObject({ type: "json_object" });
  });

  it.each([
    [401, "bad key", "auth"],
    [429, "rate limited", "rate_limit"],
    [503, "busy", "server"],
  ])("把 HTTP %s 归类为 %s", async (status, message, kind) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message } }), { status }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("openai");
    await expect(
      provider.generate(creds, {
        systemPrompt: "system",
        userMessage: "user",
      })
    ).rejects.toMatchObject({ kind, status });
  });

  it("把 AbortError 归类为超时", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const fetchMock = vi.fn().mockRejectedValue(abortError);
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("openai");
    await expect(
      provider.generate(creds, {
        systemPrompt: "system",
        userMessage: "user",
      })
    ).rejects.toMatchObject({ kind: "timeout" });
  });

  it("能读取较长的模型正文和 token 用量", async () => {
    const longContent = "长响应".repeat(2000);
    const fetchMock = vi.fn().mockResolvedValue(okChatResponse(longContent));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("openai");
    const result = await provider.generate(creds, {
      systemPrompt: "system",
      userMessage: "user",
      maxTokens: 32000,
    });

    expect(result.content).toBe(longContent);
    expect(result.tokensUsed).toBe(18);
  });
  it("支持 OpenAI 兼容 SSE 流式响应", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okStreamResponse(["你", "好"]));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleProvider("openai");
    const deltas: string[] = [];
    const result = await provider.generateStream(
      creds,
      {
        systemPrompt: "system",
        userMessage: "user",
        jsonMode: true,
        jsonSchema: {
          name: "items",
          schema: { type: "array", items: { type: "object" } },
        },
      },
      (chunk) => {
        if (!chunk.done) {
          deltas.push(chunk.delta);
        }
      }
    );

    expect(result).toMatchObject({
      content: "你好",
      tokensUsed: 18,
      promptTokens: 11,
      completionTokens: 7,
    });
    expect(deltas).toEqual(["你", "好"]);
    expect(bodyAt(fetchMock, 0)).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: "json_schema" },
    });
  });
});
