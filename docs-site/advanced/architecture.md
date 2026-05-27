# 架构

听课记是本地优先的 monorepo。

## 目录

```text
apps/web       React + Vite 前端
apps/api       Fastify 后端
packages/shared 共享类型和校验
docs-site      VitePress 文档站
data           本地数据库和文件
```

## 数据流

1. 前端上传媒体到 API。
2. API 保存文件并用 FFmpeg 转 MP3。
3. API 调用火山引擎语音识别。
4. 转写结果写入 SQLite。
5. 前端工作台读取分段并提供校对。
6. 导出或同步到本地笔记文件夹。

## 设计边界

- 不做多用户权限。
- 不把用户数据上传到自己的云服务。
- 外部 ASR / LLM 只在用户主动配置后调用。
- 删除默认先进回收站。
