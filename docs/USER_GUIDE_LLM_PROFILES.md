# 多套 AI 服务和工作台切换指南

## 1. 什么时候需要多套 AI 服务

你可以把不同模型分别保存成不同名字，例如：

- `Kimi 长稿`：适合长录音、长会议。
- `豆包 日常整理`：适合平时便宜快速整理。
- `OpenAI 备用`：适合需要 OpenAI 模型时临时切换。

每一套 AI 服务会单独保存服务商、API Key、接口网址、模型代码和备注。

## 2. 添加第一个 AI 服务

1. 打开设置页。
2. 找到 `AI 服务（可保存多套）`。
3. 点 `添加`。
4. 填名字、服务商、接入密码、模型代码。
5. 点 `测试连接`。
6. 测试通过后点 `保存`。
7. 需要默认使用它时，勾选 `设为默认 AI 服务`，或保存后点 `设为默认`。

API Key 只保存在本机数据库里。列表页只显示脱敏结果，不会显示完整 key。

## 3. 工作台怎么切换模型

1. 打开某个转写任务的工作台。
2. 在 `AI 整理结果` 上方找到 `模型` 下拉框。
3. 不选时使用默认 AI 服务。
4. 选中某一套服务后，本次 `开始整理` 会用这套服务。
5. 这个选择会保存在本机 `workbench.lastUsedProfileId`，下次进入工作台会自动恢复。

这不会修改全局默认服务。全局默认只在设置页里改。

## 4. OpenAI / Codex 订阅用户怎么处理

现在有两条路径：`OpenAI` 用官方 API Key；`Codex (OpenAI OAuth)` 在本软件里用 ChatGPT 账号登录。不要把 ChatGPT 网页 token 粘贴到 API Key 输入框里。

### 路径 A：OpenAI API Key

1. 终端运行：

```bash
npm install -g @openai/codex
```

2. 到 `https://platform.openai.com/api-keys` 创建 `sk-...` API Key。
3. 在本软件里添加 AI 服务，服务商选 `OpenAI（GPT-4o 等）`。
4. 把 API Key 粘到 `接入密码`，确认 `接口网址` 是 `https://api.openai.com/v1/chat/completions`。
5. 点 `测试连接`，通过后保存。

### 路径 B：Codex (OpenAI OAuth)

1. 打开设置页，找到 `OpenAI 账号连接`。
2. 点 `登录 OpenAI 账号`。
3. 浏览器弹窗打开后，用 ChatGPT 账号完成登录。
4. 登录完成后会回到本机 `localhost:1455` 回调页，设置页会自动显示 `已连接`。
5. 回到 `AI 服务（可保存多套）`，添加服务商 `Codex (OpenAI OAuth)`。
6. 不需要填 `接入密码`，也不需要填接口网址；在模型下拉框里选择即可。
7. 默认接口网址是 `https://chatgpt.com/backend-api/codex/responses`，默认模型是 `gpt-5.5`。
8. 当前已在 ChatGPT 账号通道实测通过的模型：
   - `gpt-5.5`：推荐用于长稿精修、复杂课程整理、质量优先任务。
   - `gpt-5.4`：推荐用于日常整理、会议纪要、批量处理，质量和速度均衡。
   - `gpt-5.4-mini`：推荐用于短稿、初稿、低风险批量预处理，速度优先。
9. `gpt-5.4-nano`、`gpt-5.2-codex`、`codex-mini` 当前会被 Codex 后端拒绝，所以没有放入下拉框。
10. 如果测试连接提示 `gpt-5-codex` 不支持，这是 ChatGPT 账号通道的模型白名单限制；本软件会把旧值自动兼容为 `gpt-5.5`。
11. 如果测试连接提示授权失效，先在 `OpenAI 账号连接` 里断开，再重新登录。

OAuth token 会加密保存在本机 SQLite 数据库的 `oauth_credentials` 表里。回调端口固定是 `1455`；如果提示端口占用，请先关闭正在执行登录的 Codex CLI 或其他占用 1455 的程序。

注意：`OpenAI` API Key 和 `Codex (OpenAI OAuth)` 是两套不同路径，额度、权限和可用模型可能不同。不要把 ChatGPT 网页登录 token 当 API Key 使用。

## 5. 常见错误

### API Key 错

表现：测试连接失败，提示认证失败、401 或密钥不正确。

处理：重新创建 API Key，粘贴完整内容，不要多空格。

### 余额不足

表现：测试失败或整理失败，提示 quota、billing、余额不足。

处理：到服务商后台确认余额、账单和额度。

### 限流

表现：提示 429、rate limit、请求太频繁。

处理：等一会儿重试，或切换到另一套 AI 服务。

### 选中的服务被删除

工作台会回退到默认 AI 服务。下拉框里重新选择即可。
