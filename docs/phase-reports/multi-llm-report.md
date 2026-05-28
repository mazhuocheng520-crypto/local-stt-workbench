# 多 LLM 厂商支持报告

## 默认配置

| Provider | Endpoint | 默认模型 | 上下文估算 |
|---|---|---|---|
| DeepSeek | `https://api.deepseek.com/v1/chat/completions` | `deepseek-chat` | 128K |
| Kimi（月之暗面） | `https://api.moonshot.cn/v1/chat/completions` | `moonshot-v1-128k` | 128K |
| OpenAI | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` | 128K |
| 自定义 OpenAI 兼容 | 用户填写完整 `/chat/completions` 地址 | 用户填写 | 默认 32K |

豆包（火山引擎）仍保留独立 provider，旧配置默认继续使用 `volcengine`，不需要数据迁移。

## 长上下文测试结果

- 单元测试已覆盖 `getBatchLimits`：
  - 豆包 32K：输入预算 16,000 tokens，超过 19,200 tokens 分批。
  - DeepSeek / Kimi 128K：输入预算 64,000 tokens，超过 76,800 tokens 分批。
  - Kimi 256K：输入预算 128,000 tokens，超过 153,600 tokens 分批。
- 因此 Kimi 128K 下，约 60,000 输入 tokens 会保持单批，不再按豆包 32K 的限制拆成多批。
- 本机当前没有配置 Kimi API Key，本次没有跑真实 Kimi 长稿调用；真实复测需要先在设置页填入 Kimi key。

## 已验证

- `pnpm typecheck`
- `pnpm --filter @local-stt/web lint`
- `pnpm test`
- `pnpm build`
- dev 服务：`http://127.0.0.1:5173/` 和 `http://127.0.0.1:5174/api/health` 均返回 200。
- 设置页浏览器检查：provider 选项包含 `volcengine / deepseek / kimi / openai / custom`；Kimi、DeepSeek、OpenAI 切换后显示对应默认 Endpoint / Model；自定义模式显示 API Key、Endpoint、Model 三个输入字段。

## 下一步建议

1. 长稿优先选 Kimi：先用 `moonshot-v1-128k`；如果 10 万 token 以上仍想少分批，再改成 `moonshot-v1-256k`。
2. 成本敏感、稿子不特别长时可选 DeepSeek：默认 `deepseek-chat`。
3. 已有 OpenAI 账号时可选 OpenAI：默认 `gpt-4o-mini`，后续可按质量要求改模型代码。
4. 自定义接口只适合已经有 OpenAI 兼容网关时使用，需要填写完整 Endpoint 和 Model。
