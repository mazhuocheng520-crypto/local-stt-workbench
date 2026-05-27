import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { StorageClassType, TosClient } from "@volcengine/tos-sdk";
import { timeouts } from "../config/timeouts.js";
import type {
  TranscriptCredentials,
  TranscriptProvider,
  TranscriptSegment,
  TranscriptTransport,
} from "./transcript-provider.js";

const standardSubmitUrl = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit";
const standardQueryUrl = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/query";
const flashUrl = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash";
const successCode = "20000000";
const runningCodes = new Set(["20000001", "20000002"]);

export class VolcengineProvider implements TranscriptProvider {
  readonly name = "volcengine";

  async testConnection(creds: TranscriptCredentials) {
    const requestId = randomUUID();

    try {
      const response = await postJsonWithRetry(
        standardQueryUrl,
        buildStandardHeaders(creds, requestId),
        {},
        timeouts.asrRequestMs
      );

      if (response.httpStatus === 401 || response.httpStatus === 403) {
        return { ok: false, message: "凭证错误，请检查 ASR 设置" };
      }

      return { ok: true, message: "ASR 接口可访问" };
    } catch (error) {
      return { ok: false, message: normalizeAsrError(error) };
    }
  }

  async testTos(creds: TranscriptCredentials) {
    const client = buildTosClient(creds);
    const bucket = requireValue(creds.tosBucket, "TOS bucket 未配置");
    const key = `asr-temp/test-${randomUUID()}.bin`;

    try {
      await client.putObject({
        bucket,
        key,
        body: Buffer.alloc(1024, 1),
        contentType: "application/octet-stream",
        storageClass: StorageClassType.StorageClassStandard,
      });
      await client.deleteObject({ bucket, key });
      return { ok: true, message: "TOS 上传和删除测试成功" };
    } catch {
      await safeDeleteTosObject(client, bucket, key);
      return { ok: false, message: "音频上传 TOS 失败，请检查 TOS 桶配置" };
    }
  }

  async submit(
    creds: TranscriptCredentials,
    input: {
      audioFilePath: string;
      durationSec: number;
      sizeBytes: number;
      transport: TranscriptTransport;
      hotwords?: string[];
    }
  ) {
    if (input.transport === "flash") {
      return this.submitFlash(creds, input.audioFilePath, input.hotwords ?? []);
    }

    return this.submitStandard(creds, input.audioFilePath, input.hotwords ?? []);
  }

  async query(creds: TranscriptCredentials, providerTaskId: string, transport: TranscriptTransport) {
    if (transport === "flash") {
      return {
        status: "failed" as const,
        errorMessage: "flash 转写是同步任务，不支持异步查询",
      };
    }

    const response = await postJsonWithRetry(
      standardQueryUrl,
      buildStandardHeaders(creds, providerTaskId),
      {},
      timeouts.asrRequestMs
    );
    const providerStatus = response.statusCode;

    if (providerStatus === successCode) {
      await this.cleanupStandardObject(creds, providerTaskId);
      return {
        status: "succeeded" as const,
        segments: parseSegments(response.body),
        rawResult: response.body,
      };
    }

    if (runningCodes.has(providerStatus)) {
      return { status: "running" as const, rawResult: response.body };
    }

    await this.cleanupStandardObject(creds, providerTaskId);
    return {
      status: "failed" as const,
      errorMessage: extractProviderMessage(response.body) || `转写失败：${providerStatus || response.httpStatus}`,
      rawResult: response.body,
    };
  }

  private async submitFlash(creds: TranscriptCredentials, audioFilePath: string, hotwords: string[]) {
    const providerTaskId = randomUUID();
    const file = await readFile(audioFilePath);
    const response = await postJsonWithRetry(
      flashUrl,
      buildFlashHeaders(creds, providerTaskId),
      {
        audio: {
          data: file.toString("base64"),
          format: "mp3",
        },
        request: buildAsrRequest(creds, hotwords),
      },
      timeouts.asrRequestMs
    );

    if (response.httpStatus === 401 || response.httpStatus === 403) {
      throw new Error("凭证错误，请检查 ASR 设置");
    }

    if (response.statusCode !== successCode) {
      throw new Error(extractProviderMessage(response.body) || `极速转写失败：${response.statusCode || response.httpStatus}`);
    }

    return {
      providerTaskId,
      transport: "flash" as const,
      syncSegments: parseSegments(response.body),
      syncRawResult: response.body,
    };
  }

  private async submitStandard(creds: TranscriptCredentials, audioFilePath: string, hotwords: string[]) {
    const client = buildTosClient(creds);
    const bucket = requireValue(creds.tosBucket, "TOS bucket 未配置");
    const requestId = randomUUID();
    const key = getStandardObjectKey(requestId);

    try {
      await client.putObjectFromFile({
        bucket,
        key,
        filePath: audioFilePath,
        contentType: "audio/mpeg",
        storageClass: StorageClassType.StorageClassStandard,
      });

      const url = client.getPreSignedUrl({
        bucket,
        key,
        method: "GET",
        expires: 3600,
      });

      const response = await postJsonWithRetry(
        standardSubmitUrl,
        buildStandardHeaders(creds, requestId),
        {
          audio: {
            url,
            format: "mp3",
          },
          request: buildAsrRequest(creds, hotwords),
        },
        timeouts.asrRequestMs
      );

      if (response.httpStatus === 401 || response.httpStatus === 403) {
        throw new Error("凭证错误，请检查 ASR 设置");
      }

      if (![successCode, ...runningCodes].includes(response.statusCode)) {
        throw new Error(extractProviderMessage(response.body) || `转写提交失败：${response.statusCode || response.httpStatus}`);
      }

      return {
        providerTaskId: requestId,
        transport: "standard" as const,
      };
    } catch (error) {
      await safeDeleteTosObject(client, bucket, key);
      throw error;
    }
  }

  private async cleanupStandardObject(creds: TranscriptCredentials, providerTaskId: string) {
    const bucket = creds.tosBucket;
    if (!bucket) {
      return;
    }

    await safeDeleteTosObject(buildTosClient(creds), bucket, getStandardObjectKey(providerTaskId));
  }
}

type ProviderResponse = {
  httpStatus: number;
  statusCode: string;
  body: unknown;
};

function buildStandardHeaders(creds: TranscriptCredentials, requestId: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-Resource-Id": creds.resourceId || "volc.seedasr.auc",
    "X-Api-Request-Id": requestId,
    "X-Api-Sequence": "-1",
  };

  if (creds.flashApiKey) {
    headers["X-Api-Key"] = creds.flashApiKey;
    return headers;
  }

  headers["X-Api-App-Key"] = requireValue(creds.appKey, "ASR App Key 未配置");
  headers["X-Api-Access-Key"] = requireValue(creds.accessKey, "ASR Access Key 未配置");
  return headers;
}

function buildFlashHeaders(creds: TranscriptCredentials, requestId: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-Resource-Id": "volc.bigasr.auc_turbo",
    "X-Api-Request-Id": requestId,
    "X-Api-Sequence": "-1",
  };

  if (creds.flashApiKey) {
    headers["X-Api-Key"] = creds.flashApiKey;
    return headers;
  }

  headers["X-Api-App-Key"] = requireValue(creds.appKey, "ASR App Key 未配置");
  headers["X-Api-Access-Key"] = requireValue(creds.accessKey, "ASR Access Key 未配置");
  return headers;
}

export function buildAsrRequest(creds: TranscriptCredentials, hotwords: string[] = []) {
  const request: Record<string, unknown> = {
    model_name: creds.engineType || "bigmodel",
    enable_itn: true,
    enable_punc: true,
    enable_ddc: true,
    enable_speaker_info: true,
  };

  if (hotwords.length > 0) {
    request.corpus = {
      context: JSON.stringify({
        hotwords: hotwords.map((word) => ({ word })),
      }),
    };
  }

  return request;
}

function buildTosClient(creds: TranscriptCredentials) {
  const region = creds.tosRegion || "cn-beijing";
  return new TosClient({
    accessKeyId: requireValue(creds.tosAccessKey, "TOS Access Key 未配置"),
    accessKeySecret: requireValue(creds.tosSecretKey, "TOS Secret Key 未配置"),
    region,
    endpoint: creds.tosEndpoint || `tos-${region}.volces.com`,
    bucket: creds.tosBucket,
  });
}

function getStandardObjectKey(providerTaskId: string) {
  return `asr-temp/${providerTaskId}.mp3`;
}

function parseSegments(body: unknown): TranscriptSegment[] {
  const utterances = getNestedArray(body, ["result", "utterances"]);
  return utterances.map((utterance, index) => {
    const record = utterance as Record<string, unknown>;
    return {
      idx: index,
      startMs: toNumber(record.start_time),
      endMs: toNumber(record.end_time),
      text: typeof record.text === "string" ? record.text : "",
      speakerId: normalizeSpeakerId(record.speaker_id ?? record.speaker ?? record.spk),
    };
  });
}

function normalizeSpeakerId(value: unknown) {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return `S${value}`;
  }
  return null;
}

function getNestedArray(value: unknown, path: string[]) {
  let cursor: unknown = value;
  for (const key of path) {
    if (!cursor || typeof cursor !== "object") {
      return [];
    }
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return Array.isArray(cursor) ? cursor : [];
}

function toNumber(value: unknown) {
  const numberValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numberValue) ? numberValue : 0;
}

async function postJsonWithRetry(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await postJson(url, headers, body, timeoutMs);
      if (response.httpStatus < 500 || attempt === maxAttempts) {
        return response;
      }
    } catch (error) {
      if (!isRetryable(error) || attempt === maxAttempts) {
        throw error;
      }
    }
    await delay(1000 * attempt);
  }
  return postJson(url, headers, body, timeoutMs);
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<ProviderResponse> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: abortController.signal,
    });
    const text = await response.text();
    const parsed = safeJsonParse(text);
    return {
      httpStatus: response.status,
      statusCode: response.headers.get("X-Api-Status-Code") ?? response.headers.get("x-api-status-code") ?? "",
      body: parsed,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function safeDeleteTosObject(client: InstanceType<typeof TosClient>, bucket: string, key: string) {
  try {
    await client.deleteObject({ bucket, key });
  } catch {
    // Best-effort cleanup. Do not mask the transcription outcome.
  }
}

function extractProviderMessage(body: unknown) {
  if (!body || typeof body !== "object") {
    return "";
  }

  const record = body as Record<string, unknown>;
  const candidates = [record.message, record.error, record.error_message, record.msg];
  return candidates.find((value): value is string => typeof value === "string") ?? "";
}

function safeJsonParse(value: string) {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function isRetryable(error: unknown) {
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  return error instanceof TypeError;
}

function normalizeAsrError(error: unknown) {
  if (error instanceof Error && error.message.includes("凭证错误")) {
    return error.message;
  }
  return error instanceof Error ? error.message : "ASR 测试失败";
}

function requireValue(value: string | undefined, message: string) {
  if (!value) {
    throw new Error(message);
  }
  return value;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
