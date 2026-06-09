# 听课记 local-stt-workbench

[English version](README.en.md) · [文档站](docs-site/index.md) · [更新日志](CHANGELOG.md)

![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)
![Node.js](https://img.shields.io/badge/Node.js-20.x-339933.svg)
![pnpm](https://img.shields.io/badge/pnpm-10.x-F69220.svg)
![Tests](https://img.shields.io/badge/tests-Vitest%20%2B%20Playwright-4f46e5.svg)

听课记是一个本地优先的音视频转写、校对和笔记整理工作台。它在你的电脑里管理项目、上传录音或视频、转成 MP3、调用豆包语音识别生成逐字稿，再让你边听边改、导出笔记格式，或同步到 Obsidian 本地笔记文件夹。

![听课记校对工作台截图](docs/screenshots/workbench.png)

## 适合谁

- 老师、学生、访谈整理者：把长录音变成可校对的逐字稿。
- 内容创作者：从课程、直播、会议录屏中整理重点和复习笔记。
- 本地数据优先用户：项目、数据库、上传文件默认保存在本机。
- Obsidian 用户：导出 Markdown 时可同步到本地笔记软件。

## 核心能力

- 项目管理：按课程、访谈或会议创建项目，项目内管理媒体文件、参考资料和转写任务。
- 媒体处理：支持常见音视频上传，后端统一转码为适合转写的 MP3。
- 双通道转写：支持标准转写和极速转写，长文件走标准链路。
- 工作台校对：波形播放器、分段文本、上一段/下一段/跳到开头、重点标记、错词沉淀。
- AI 整理：生成摘要、重点、行动项、术语解释，支持 AI 自检。
- 记忆中心：维护全局词典、项目词典和参考资料，提升识别和整理质量。
- 导出与同步：导出 Markdown/TXT/SRT/VTT，也可同步到 Obsidian。
- 易用性增强：简单/标准/专家模式、大字模式、高对比文字、回收站、友好错误提示。
- 运维基础：Vitest 覆盖率、Playwright 冒烟测试、Docker、本地备份恢复脚本、VitePress 文档站。

## 系统要求

- Windows 11、macOS 或 Linux。
- Node.js 20.x，本项目启动时会硬检查 Node 主版本。
- pnpm 10.x。
- FFmpeg 和 ffprobe 已加入 PATH。
- 如使用真实转写，需要火山引擎账号，并开通豆包语音识别和 TOS 对象存储。
- 如使用 AI 整理，需要可用的大模型服务接入信息。

## 3 步启动

```bash
git clone <你的仓库地址>
cd <项目目录>
pnpm install
pnpm dev
```

打开：

- Web：<http://127.0.0.1:5173>
- API：<http://127.0.0.1:5174/api/health>

Windows 上如果 Node 版本不对：

```bash
nvm use 20.18.1
pnpm dev
```

## 配置

第一次进入工作区后，按引导打开「设置」页。普通用户只需要先填必填项：

- 豆包语音识别：应用密码、访问密码、资源编号。
- 火山云盘：访问密码、Secret、云盘名称。
- AI 服务：服务商、接入密码。

每组字段旁都有说明；不确定的高级字段先保持默认。填完后点「测试连接」，成功后再创建项目和上传文件。

更多说明见 [配置文档](docs-site/guide/configure.md)。

## Docker 启动

```bash
docker compose up --build
```

容器会暴露：

- Web：<http://127.0.0.1:5173>
- API：<http://127.0.0.1:5174>

本地 `./data` 会挂载到容器 `/app/data`，用于保留数据库和项目文件。

## 常用命令

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
pnpm build
pnpm docs:build
pnpm docs:screenshots
pnpm e2e
pnpm smoke:api
pnpm verify
pnpm verify:full
```

`pnpm verify` 是日常开发检查；发布或交付前请跑 `pnpm verify:full`，它会额外覆盖文档构建、浏览器冒烟、临时数据库 API 健康检查和依赖审计。`pnpm smoke:api` 使用临时 `DATA_DIR`，不会读写仓库里的 `data/app.db`。

数据工具：

```bash
pnpm backup
pnpm restore
pnpm check-integrity
pnpm migrate:data-dir
```

桌面壳试水：

```bash
pnpm --filter @local-stt/desktop tauri --version
cd apps/desktop/src-tauri && cargo check
```

## 项目结构

```text
apps/
  api/       Fastify API、SQLite、转写/导出/同步服务
  web/       React + Vite 前端
  desktop/   Tauri 桌面壳试水
packages/
  shared/    前后端共享类型和 zod schema
docs-site/   VitePress 文档站
docs/        审计、阶段报告、稳定性文档
scripts/     备份、恢复、完整性检查、迁移和验收脚本
```

## 开源状态

当前版本：`1.0.0`。

本仓库已经包含 MIT License、贡献指南、行为准则、Issue/PR 模板、中文和英文 README、文档站、更新日志、单元测试、覆盖率命令和 Playwright 冒烟测试。

## 截图和 DEMO

当前已放入 3 张可追踪截图，后续可运行 `pnpm docs:screenshots` 重新生成。DEMO GIF 录制步骤见 [docs/SCREENSHOTS_TODO.md](docs/SCREENSHOTS_TODO.md)。

![设置页截图](docs/screenshots/settings.png)

![项目详情截图](docs/screenshots/project-detail.png)

![校对工作台截图](docs/screenshots/workbench.png)

## 已知局限

- 当前仍是单机版，不提供账号体系和多人协作。
- Tauri 只完成开发壳试水，未发布 Windows/macOS 安装包。
- 图片参考资料当前标记为暂不提词，OCR 接入仍需后续单独做。

完整列表见 [KNOWN_ISSUES.md](KNOWN_ISSUES.md)。

## License

MIT. See [LICENSE](LICENSE).
