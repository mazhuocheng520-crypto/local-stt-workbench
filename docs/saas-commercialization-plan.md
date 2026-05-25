# 录音转写工作台 SaaS 化改造清单

本文档用于把当前本地版录音转写工作台，改造成一个可对外收费的网页产品。当前结论：优先用 NEXTY.DEV 作为 SaaS 外壳，保留本项目的转写、校对、AI 整理和导出能力。

## 1. 当前项目定位

当前项目已经有一套可用的核心功能：

- 前端：React 18、Vite、Tailwind、shadcn/ui、React Query、React Router。
- 后端：Fastify、Drizzle、SQLite、FFmpeg、火山引擎 ASR、火山 TOS。
- 数据：项目、媒体文件、转写任务、转写分段、AI 整理、词库、项目术语、个人记忆。
- 工作流：创建项目，上传音视频，转 MP3，发起转写，轮询任务，编辑分段，导出 Markdown/TXT。

这部分是产品的“核心生产力”，不要推倒重写。SaaS 化主要补商业外壳和多人隔离。

## 2. 推荐选型

首选：NEXTY.DEV。

选择原因：

- 有中文站点和文档，对国内开发更顺手。
- 已包含登录、用户管理、Stripe/Creem 支付、积分系统、文件存储、CMS、后台管理。
- 内置积分系统，适合把“转写分钟数”包装成“积分/额度”。
- 技术栈是 Next.js、Better Auth、Drizzle、PostgreSQL、shadcn/ui，和当前项目的 TypeScript、Drizzle、shadcn 思路接近。
- 比从零接登录、订单、积分、后台更省时间。

备选：

- MkSaaS：功能也接近，但我把它排第二。
- Open SaaS：免费开源，适合学习或省钱，但需要适应 Wasp 框架。
- nextjs/saas-starter：免费开源，适合参考 Stripe 和基础 SaaS 结构，但功能没有 NEXTY.DEV 完整。

## 3. 最终产品结构

建议拆成两层：

```text
NEXTY.DEV SaaS 外壳
负责：官网、登录、注册、套餐、订单、积分、用户中心、后台管理

当前转写工作台
负责：音视频上传、FFmpeg 转码、火山 ASR、校对工作台、AI 整理、导出
```

上线初期可以有两种结合方式。

方式 A：单体合并，适合长期正式产品。

```text
Next.js App
  app/(marketing)      官网、价格页、登录页
  app/(dashboard)      用户后台
  app/api              订单、积分、转写接口
  features/transcript  当前项目核心逻辑迁移进去
```

优点是用户、订单、积分、转写任务都在一个应用里，后期维护清楚。缺点是迁移工作量较大。

方式 B：双服务桥接，适合最快验证付费。

```text
NEXTY.DEV Web/App
  登录、支付、积分、用户中心

本项目 Fastify API
  保留 5174 后端核心转写能力

中间通过内部 API 调用
```

优点是最快，不破坏当前项目。缺点是后面要处理两套服务部署、鉴权和内部通信。

我建议先走方式 B 做商业验证，等有人真实付费后，再合并成方式 A。

## 4. 国内友好的部署路线

如果主要客户在国内，不建议一开始押 Vercel。

推荐正式部署：

- Web/API：阿里云、腾讯云、火山云任意一台云服务器，用 Docker Compose 部署。
- 数据库：PostgreSQL，优先云数据库，预算紧张就先同机 Docker。
- 文件存储：继续用火山 TOS，国内访问稳定。
- 后台任务：先用本机进程 + 数据库状态轮询；后期改 Redis 队列。
- 域名备案：如果面向国内公网访问，准备备案。
- HTTPS：Nginx / Caddy 反向代理。

开发和早期演示仍然可以本地跑：

```text
Web: http://127.0.0.1:5173
API: http://127.0.0.1:5174
```

## 5. 国内支付路线

现实路线分三步。

第一步：人工开通额度。

- 用户微信转账或对公收款。
- 管理员在后台给用户加分钟数。
- 不接支付 API，先验证有没有人愿意买。

第二步：半自动支付。

- 接一个订单表。
- 用户提交购买申请。
- 管理员确认收款后点“发放额度”。

第三步：正式自动支付。

- 国内：微信支付、支付宝。
- 海外：Stripe / Creem。
- 支付成功后 Webhook 自动发放积分。

不要一开始就被支付卡住。这个产品真正要验证的是“客户愿不愿意为转写和校对效率付钱”。

## 6. 计费模型

建议按分钟卖，不直接卖“软件月费”。

```text
1 分钟音频 = 1 积分
标准转写：按音频分钟扣积分
极速转写：可按 1.2 倍或 1.5 倍扣积分
AI 整理：按 token 成本另扣少量积分，或先免费包含
```

初始套餐：

| 套餐 | 内容 | 用途 |
|---|---:|---|
| 免费体验 | 30 分钟 | 让用户试一次完整流程 |
| 标准包 | 1000 分钟 | 个人、小团队 |
| 专业包 | 5000 分钟 | 培训机构、直播团队 |
| 企业包 | 人工开通 | 大客户、长期合作 |

后端扣费原则：

- 上传不扣费。
- 转 MP3 不扣费。
- 点击“开始转写”前检查余额。
- 转写任务创建成功后先冻结额度。
- 转写成功后确认扣费。
- 转写失败后释放冻结额度。

## 7. 数据库改造

当前 SQLite 表适合单机版。SaaS 版需要 PostgreSQL，并增加用户和计费字段。

需要新增的核心表：

```text
users
  id
  email
  name
  role
  created_at

workspaces
  id
  name
  owner_user_id
  created_at

workspace_members
  workspace_id
  user_id
  role

credit_accounts
  id
  workspace_id
  balance_minutes
  frozen_minutes
  updated_at

credit_ledger
  id
  workspace_id
  user_id
  type
  amount_minutes
  ref_type
  ref_id
  note
  created_at

orders
  id
  workspace_id
  provider
  provider_order_id
  plan_id
  amount
  currency
  status
  created_at
  paid_at

plans
  id
  name
  minutes
  price
  currency
  enabled
```

当前表需要增加的字段：

```text
projects
  workspace_id
  created_by_user_id

media_files
  workspace_id
  storage_provider
  storage_key
  original_url
  audio_url

transcript_jobs
  workspace_id
  user_id
  billing_status
  frozen_minutes
  charged_minutes
  credit_ledger_id

transcript_revisions
  workspace_id
  user_id
  charged_credits
```

关键约束：

- 所有查询都必须带 `workspace_id` 或 `user_id`。
- 用户不能访问别人的项目、媒体、任务、分段、导出文件。
- 管理员后台可以跨用户查询。

## 8. API 改造

当前接口基本都是单机无登录模式，需要加鉴权和额度检查。

需要改造的接口：

```text
POST /api/projects
  从当前登录用户拿 workspace_id，不再创建匿名项目。

GET /api/projects
  只返回当前 workspace 的项目。

POST /api/projects/:id/media
  检查项目归属；文件上传到对象存储或服务端临时盘。

POST /api/media/:id/transcribe
  检查媒体归属；检查余额；冻结分钟数；创建任务。

GET /api/jobs/:id
  检查任务归属。

GET /api/jobs/:id/segments
  检查任务归属。

PATCH /api/segments/:id
  检查分段归属。

POST /api/jobs/:id/export
  检查任务归属。
```

新增接口：

```text
GET /api/billing/credits
  查询当前余额、冻结额度、累计消耗。

GET /api/billing/ledger
  查询积分流水。

POST /api/admin/credits/grant
  管理员人工发放分钟数。

POST /api/admin/credits/revoke
  管理员扣回分钟数。

POST /api/payments/webhook
  支付平台回调后发放额度。
```

## 9. 文件存储改造

当前本地文件路径在 SaaS 环境不够稳，需要抽象成存储服务。

建议新增统一接口：

```ts
type StorageObject = {
  provider: "local" | "tos" | "r2" | "s3";
  key: string;
  url?: string;
  sizeBytes: number;
};

interface StorageProvider {
  put(input: { key: string; filePath: string; contentType: string }): Promise<StorageObject>;
  getSignedUrl(key: string, expiresInSec: number): Promise<string>;
  delete(key: string): Promise<void>;
}
```

本地开发继续用 `data/projects`。正式部署用火山 TOS。

## 10. 队列改造

当前转码和转写是进程内任务，单机可用，但 SaaS 版需要更稳。

第一阶段可以保留：

- FFmpeg 转码继续在 API 服务里跑。
- ASR 标准版继续用数据库状态轮询。

第二阶段再升级：

- Redis + BullMQ / pg-boss。
- 单独 worker 服务跑 FFmpeg、TOS 上传、ASR 轮询。
- API 只负责创建任务和查状态。

## 11. 最小可收费版本

最小可收费版本不需要一次做完所有 SaaS 能力。只做这些：

1. 登录。
2. 每个用户只能看自己的项目。
3. 用户有分钟余额。
4. 管理员可以手动给用户加分钟。
5. 开始转写前检查余额。
6. 转写成功后扣分钟，失败不扣。
7. 用户能看到余额和消耗记录。

这 7 个完成，就可以开始给真实用户试用。

## 12. 里程碑

### M6：SaaS 方案落地

产出：

- 确认 NEXTY.DEV / 自建 SaaS 外壳的最终路线。
- 明确单体合并或双服务桥接。
- 输出数据库和接口改造清单。

当前文档就是 M6 的第一版。

### M7：账号和数据隔离

目标：

- 引入用户和 workspace。
- 所有项目、媒体、任务都绑定 workspace。
- 前后端所有查询只看当前用户数据。

验收：

- A 用户创建的项目，B 用户看不到。
- 直接访问别人的项目 ID 会返回 404 或 403。

### M8：分钟余额和人工开通

目标：

- 增加 credit_accounts 和 credit_ledger。
- 管理员可以给用户加分钟。
- 用户可以看到余额。

验收：

- 余额不足不能开始转写。
- 转写成功扣分钟。
- 转写失败退回冻结分钟。

### M9：对象存储正式化

目标：

- 抽象 storage provider。
- 本地开发走 local。
- 生产环境走火山 TOS。

验收：

- 原始文件和 MP3 都能进 TOS。
- 转写任务能拿到可访问的音频 URL。
- 删除项目时同步清理对象存储。

### M10：支付接入

目标：

- 先做人工订单和后台发放。
- 再接微信支付/支付宝或 Stripe/Creem。

验收：

- 支付成功或管理员确认后自动/手动发放分钟。
- 订单、余额、流水能对上。

### M11：生产部署

目标：

- Docker Compose 部署 Web、API、PostgreSQL、Worker。
- 域名、HTTPS、日志、备份。

验收：

- 云服务器访问稳定。
- 数据库有备份。
- 大文件上传和长任务不会中断。

## 13. 下一步建议

下一步不要直接接支付。先做 M7 和 M8：

1. 新增用户/workspace/分钟余额数据结构。
2. 给现有项目和转写任务补 owner 字段。
3. 在转写入口加余额检查和扣费流水。
4. 做一个很简单的管理员发放分钟接口。

这样最快能从“本地工具”变成“能给别人开账号试用的工具”。
