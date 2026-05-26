# Phase 5 报告：开源准备

## 范围

- 新增 `README_EN.md`，按中文 README 精简整理英文介绍、安装、配置、主流程、功能、验证和限制。
- 中文 README 顶部增加语言切换链接，并标注 DEMO GIF 待补。
- 新增 `LICENSE`，采用 MIT 协议。
- 新增 `CONTRIBUTING.md`，说明 clone、安装、开发、测试、提 issue、提 PR 和 commit message 规范。
- 更新 `docs/SCREENSHOTS_TODO.md`，增加 30 秒 DEMO GIF 录制指南。

## 未录制项

- 按 spec 要求，本阶段不录浏览器。README 已标注「DEMO GIF 待补」，具体录制流程写在 `docs/SCREENSHOTS_TODO.md`。

## 验证

- `pnpm typecheck`：通过。
- `pnpm --filter @local-stt/web lint`：通过。
- `pnpm test`：通过，shared 5 / api 33 / web 12。
- `pnpm build`：通过。
- `GET http://127.0.0.1:5173/`：200。
- `GET http://127.0.0.1:5173/app/projects/new`：200。
- `GET http://127.0.0.1:5174/api/health`：200。
