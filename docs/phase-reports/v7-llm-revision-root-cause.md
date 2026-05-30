# 第 7 批：长稿 LLM 调用根因修复报告

## 诊断结果

一次性诊断脚本：

```bash
pnpm --filter @local-stt/api exec tsx scripts/diagnose-revision-failures.ts
```

当前 `data/app.db` 里共有 `1007` 个 failed revision batch。

Top 失败原因：

1. `400 {"error":{"code":"InvalidP`：765 次。样例显示豆包返回 `Invalid decoding guidance syntax: Keyword 'minLength' is not supported for type 'string'`。
2. `AI 调用太频繁，已达限流。请稍后再试或检查豆包额度`：153 次。
3. `400 Response input messages mu`：65 次。Codex Responses API 要求启用 `json_object` 时 input message 必须包含 `json`。
4. `fetch failed`：16 次。
5. `AI 密钥不正确，请到设置页检查`：4 次。
6. `LLM 返回 JSON 格式异常，请重试。detail: 解`：4 次。

阶段一结论：

- `transcript_revision_batches` 原本只有 `error_message` 和 `retry_count`，没有结构化错误分类。
- 每批 LLM 单次请求超时来自 `timeouts.llmRequestMs = 300_000`，即 5 分钟。
- 旧重试主要靠 `runRevisionBatchWithRetry` 的通用 retryable 判断，人工重试只在 `retryFailedRevisionBatches` 里重新置 pending。
- 旧 provider 行为会把 `jsonSchema` 先传给 OpenAI 兼容接口；豆包等不完整支持 schema 的厂商会直接 400。
- summary schema 已存在并会传给 provider，但旧 provider 降级策略不够明确；summary prompt 还鼓励 200-400 字 overview。

## 改动摘要

- 新增 `apps/api/scripts/diagnose-revision-failures.ts`，只读数据库并按错误前缀聚合失败 batch。
- `transcript_revision_batches` 增加 `error_code`、`error_category`、`http_status`，并通过兼容迁移补齐新旧库。
- 新增 `classifyRevisionError`，分类为 `rate_limit / timeout / json_parse / context_length / network / unknown / model_refusal`。
- 批级重试按分类执行：限流最多 3 次指数退避；timeout 立即重试 1 次；network 重试 2 次；json_parse 重试 1 次；context_length 和 model_refusal 不重试。
- JSON parse 失败时会把上次输出预览附加进下一次 user message，明确要求重新输出合法 JSON。
- 所有 LLM user message 增加“只返回 JSON”硬提示，修复 Responses API 对 `json_object` 的输入要求。
- provider 行为收敛：只有 OpenAI Chat Completions 使用 `json_schema`；豆包、DeepSeek、Kimi、自定义、Codex OAuth 都使用 `json_object`。
- `makeBatches` 增加 base prompt 预算 sanity check 和 fastify logger 分批日志。
- doubts prompt/schema 增加后端用 `metadata.completeCheck / uncoveredReason`。
- summary prompt 将单批 overview 收紧为 80 字以内，并禁止模板开头。
- 前端 partial/failed revision 展示错误分类标签和数量，不再裸展示后端错误串。
- WaveSurfer 加 AbortController 和 AbortError 静默处理，unmount 顺序为 `abort -> unlisten -> unAll -> destroy`。

## Commit 清单

1. `2673647` 后端：新增失败批次诊断脚本
2. `4edbf32` 后端：扩展失败批次错误分类
3. `2fbfede` 后端：统一 JSON mode 降级策略
4. `b1df500` 后端：收紧疑点和总结输出约束
5. `413bcf0` 前端：展示整理失败分类标签
6. `9ec2dc9` 后端：修正失败分类兼容迁移

## 重试策略前后对比

场景：豆包返回 `Invalid decoding guidance syntax: Keyword 'minLength' is not supported`。

- 之前：provider 先发送 `json_schema`，豆包直接 400；失败只落到 `error_message`，UI 只能展示大段错误或 partial failure 文案。
- 之后：豆包不再接收 `json_schema`，统一使用 `json_object`；如果后续仍失败，会写入结构化 `error_category`，前端显示分类标签。

场景：429 限流。

- 之前：限流使用固定数组重试，最多 2 次。
- 之后：分类为 `rate_limit`，最多 3 次，延迟为 5s、10s、20s，批级失败不会拖垮整个 revision。

场景：context length。

- 之前：可能被通用重试路径误判，或者分批预算不足时继续退化。
- 之后：base prompt 已接近 budget 时直接 fail-fast；`context_length` 分类不重试，给出需要缩小输入的信号。

## 验证结果

- `pnpm install`：通过。
- 基线 `pnpm typecheck` / API test / web test / `pnpm build`：修改前通过。
- 最终 `pnpm typecheck`：通过。
- 最终 `pnpm --filter @local-stt/api test`：通过，27 个文件、137 个测试。
- 最终 `pnpm --filter @local-stt/web test`：通过，9 个文件、38 个测试。
- 最终 `pnpm build`：通过。
- `http://127.0.0.1:5173/`：200。
- `http://127.0.0.1:5174/api/health`：200。
- `artifacts/v7-error-category.jpg`：已保存，显示 partial failure 的分类标签。
- WaveSurfer 验证：打开工作台后跳转离开，浏览器 warn/error 日志中过滤 `WaveSurfer / AbortError / abort` 结果为空。

说明：截图 `artifacts/v7-error-category.jpg` 为了让页面默认选中历史 partial failure revision，临时把目标 revision 的 `created_at` 调到最新，截图后已恢复原值。没有保留业务数据改动。

## 未完成的人工项

- 没有触发真实 long-context LLM 失败。原因是这需要消耗 live LLM 调用并人为改小生产预算；本次以 `classifyRevisionError` 和 `getRevisionRetryDelayMs` 单测覆盖 `context_length` 不重试行为。
- 没有保存 `artifacts/v7-batch-log.jpg`。原因同上：真实 `batchIdx / totalEstimated / inputTokens / segmentsInBatch` 日志只会在实际 revision 跑批时产生；本次已通过代码路径和最终 typecheck/build 验证日志实现。

## 遗留风险

- 历史 failed batch 新增列默认为空；旧数据不会自动回填分类，因此旧页面可能显示 `未知` 标签。新失败会写入结构化分类。
- `json_object` 仍只能约束“返回 JSON”，不能像 `json_schema` 一样强约束字段；非 OpenAI provider 仍依赖 prompt 和解析恢复。
- Codex OAuth 的 Responses API 行为可能继续变化；当前修复避免传不支持的 schema，但仍依赖它接受 `json_object`。
- summary 单批 overview 已收紧，但历史 24 段 overview 不会被自动重写。

## 下一步建议

1. 是否要对历史 failed batch 做一次性分类回填，需要产品确认；回填后旧 partial failure 页面会更有诊断价值。
2. 是否允许在开发环境加一个 dry-run LLM provider，用于稳定复现 context_length 和 batch log，而不消耗真实模型。
3. 如果后续仍有 summary 冗余，可以补一个合并阶段的去重/压缩策略，而不是只靠单批 prompt。
