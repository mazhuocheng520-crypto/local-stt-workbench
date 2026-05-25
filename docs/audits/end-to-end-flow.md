# 端到端主流程审计

## 1. 首次安装到第一次转写成功
```mermaid
sequenceDiagram
  participant U as 用户
  participant W as Web
  participant A as API
  participant DB as SQLite
  U->>W: 打开 /app
  W->>A: GET /api/health
  A->>DB: 检查 DB / 设置
  A-->>W: health + 配置状态
  W-->>U: 显示 4 步新手引导
  U->>W: 进入设置并保存凭证
  W->>A: POST /api/settings
  A->>DB: 加密保存敏感字段
  A-->>W: 脱敏后的设置
```

可能失败点：后端未启动、Node 版本不对、凭证字段漏填。  
本轮修复：`62cf79e` 新手引导；`8b88033` 设置字段帮助和待补充提示。

## 2. 上传到 ASR 完成
```mermaid
sequenceDiagram
  participant U as 用户
  participant W as Web
  participant A as API
  participant FS as 本机文件
  participant ASR as 豆包 ASR/TOS
  U->>W: 拖入音视频
  W->>W: 前端检查 2GB 上限
  W->>A: POST /api/projects/:id/media
  A->>FS: 保存 raw 文件
  A->>FS: FFmpeg 转 MP3
  U->>W: 点击开始转写
  W->>A: POST /api/media/:id/transcribe
  A->>ASR: 上传 TOS 并创建 ASR 任务
  A->>DB: 写入 job 状态
```

可能失败点：上传中断、文件类型不支持、FFmpeg 不可用、TOS/ASR 失败。  
本轮修复：`62cf79e` 上传异常清理半截文件；补 MKV 支持和大文件提示。

## 3. 校对一段文本到导出
```mermaid
sequenceDiagram
  participant U as 用户
  participant W as JobPage
  participant A as API
  participant DB as SQLite
  U->>W: 编辑某个 segment
  W->>W: 800ms 防抖
  W->>A: PATCH /api/segments/:id
  A->>DB: 保存 editedText
  A-->>W: 返回更新后的 segment
  W->>U: 显示已编辑状态
  U->>W: 导出 Markdown/TXT
  W->>A: POST /api/jobs/:id/export
```

可能失败点：保存闭包过期、多窗口覆盖、导出失败。  
本轮修复：`62cf79e` 保存变量携带 before/after，检测远端变化并提示冲突。

## 4. 错误恢复
```mermaid
flowchart TD
  A["上传失败"] --> B["清理半截文件"]
  C["配置不完整"] --> D["项目详情提示去设置"]
  E["转写失败"] --> F["媒体行保留最新 job 和重新转写入口"]
  G["工作台加载失败"] --> H["显示错误状态"]
```

当前仍需增强：JobPage 失败态的一键“回设置/重新转写”。

## 5. 批量管理（多项目）
```mermaid
flowchart LR
  A["项目列表"] --> B["搜索/状态筛选/排序"]
  A --> C["最近转写"]
  B --> D["项目详情"]
  C --> E["JobPage"]
```

本轮修复：宽屏工作区扩到 `max-w-screen-2xl`，JobPage full-bleed，项目列表不再嵌套整卡按钮。
