export const timeouts = {
  llmRequestMs: 300_000, // LLM 单次请求（5 分钟）
  llmRetryDelays: [5_000, 15_000], // LLM 重试间隔
  llmRetryDelaysRateLimit: [10_000, 30_000], // 限流时的间隔
  asrRequestMs: 60_000, // ASR 单次请求
  asrRetryDelays: [5_000, 15_000],
  urlImportMs: 90 * 60 * 1000, // URL 下载总超时
  urlImportRequestMs: 90_000, // URL 单请求超时
} as const;
