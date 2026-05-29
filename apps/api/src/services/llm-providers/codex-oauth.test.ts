import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/oauth-credentials.js", () => ({
  ensureFreshToken: vi.fn(),
}));

import { ensureFreshToken } from "../../db/oauth-credentials.js";
import { CodexOAuthProvider } from "./codex-oauth.js";
import type { OpenAICompatibleCredentials } from "./openai-compatible.js";

const creds: OpenAICompatibleCredentials = {
  apiKey: "",
  endpoint: "https://chatgpt.com/backend-api/codex/responses",
  model: "gpt-5.5",
};

function okResponse(content: string) {
  return new Response(
    [
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: content })}\n\n`,
      `data: ${JSON.stringify({
        type: "response.completed",
        response: {
          usage: {
            input_tokens: 11,
            output_tokens: 7,
            total_tokens: 18,
          },
        },
      })}\n\n`,
    ].join(""),
    { status: 200 }
  );
}

function okStreamResponse() {
  return new Response(
    [
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "你" })}\n\n`,
      `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "好" })}\n\n`,
      `data: ${JSON.stringify({
        type: "response.completed",
        response: {
          usage: {
            input_tokens: 11,
            output_tokens: 7,
            total_tokens: 18,
          },
        },
      })}\n\n`,
    ].join(""),
    { status: 200 }
  );
}

function bodyAt(fetchMock: ReturnType<typeof vi.fn>, index: number) {
  return JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body)) as Record<string, unknown>;
}

describe("CodexOAuthProvider", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(ensureFreshToken).mockReset();
    vi.mocked(ensureFreshToken).mockResolvedValue("oauth-access-token");
  });

  it("按 Codex Responses API 格式构造请求并读取本地 OAuth token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse("{\"ok\":true}"));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new CodexOAuthProvider();
    const result = await provider.generate(creds, {
      systemPrompt: "system",
      userMessage: "user",
      jsonMode: true,
      jsonSchema: {
        name: "result",
        schema: { type: "object", properties: { ok: { type: "boolean" } } },
      },
      temperature: 0.2,
      maxTokens: 999,
    });

    expect(result).toMatchObject({
      content: "{\"ok\":true}",
      tokensUsed: 18,
      promptTokens: 11,
      completionTokens: 7,
    });
    expect(ensureFreshToken).toHaveBeenCalledWith("openai");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(creds.endpoint);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: "Bearer oauth-access-token",
      "OpenAI-Beta": "responses=v1",
    });
    expect(bodyAt(fetchMock, 0)).toMatchObject({
      model: "gpt-5.5",
      instructions: expect.stringContaining("system"),
      input: [{ role: "user", content: [{ type: "input_text", text: "user" }] }],
      store: false,
      stream: true,
      text: {
        format: {
          type: "json_schema",
          name: "result",
          strict: true,
          schema: { type: "object", properties: { ok: { type: "boolean" } } },
        },
      },
    });
  });

  it("支持 Responses API SSE 流式响应", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okStreamResponse());
    vi.stubGlobal("fetch", fetchMock);

    const provider = new CodexOAuthProvider();
    const deltas: string[] = [];
    const result = await provider.generateStream(
      creds,
      {
        systemPrompt: "system",
        userMessage: "user",
        jsonMode: true,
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
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Accept: "text/event-stream",
      Authorization: "Bearer oauth-access-token",
      "OpenAI-Beta": "responses=v1",
    });
    expect(bodyAt(fetchMock, 0)).toMatchObject({
      stream: true,
      text: { format: { type: "json_object" } },
    });
  });

  it("未连接 OpenAI 账号时给出设置页引导", async () => {
    vi.mocked(ensureFreshToken).mockResolvedValue(null);
    const provider = new CodexOAuthProvider();

    await expect(
      provider.generate(creds, {
        systemPrompt: "system",
        userMessage: "user",
      })
    ).rejects.toThrow("尚未连接 OpenAI 账号，请到设置 → OpenAI 账号连接");
  });
});
