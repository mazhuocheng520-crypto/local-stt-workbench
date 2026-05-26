# 已知问题

## 1. `@volcengine/tos-sdk` 传递依赖 axios 存在高危审计告警

- 发现方式：`pnpm audit --audit-level high`
- 影响范围：`apps__api > @volcengine/tos-sdk > axios`、`apps__api > @volcengine/tos-sdk > axios-adapter-uniapp > axios`
- 审计结果：共 31 个漏洞，其中 10 个 high，主要是旧版 axios 的 SSRF、原型污染、Header 注入和 DoS 告警。
- 当前处理：本轮不直接修复。用户明确要求不升级依赖版本、不改 `package.json` 依赖版本，也不引入大范围依赖变更。
- 建议后续：单独开依赖维护任务，优先确认火山引擎 TOS SDK 是否有安全新版；如果没有，需要评估用官方新版 SDK、受控 override，或替换为更薄的 TOS REST 客户端。

## 2. Phase 3 图片参考资料 OCR 暂时降级

- 发现方式：实施 spec 第 6 节「图片走 OCR」时评估依赖限制。
- 影响范围：参考资料上传已接受 PNG / JPG / JPEG / WebP，但图片解析阶段会返回清晰提示，不会生成 OCR 文本、AI 总结和关键词。
- 当前处理：没有引入 `tesseract.js`，因为本轮明确要求除 `wavesurfer.js` 和后续 `yt-dlp` 外不新增大依赖；现有火山 LLM 服务也没有已封装的图片 OCR 调用。
- 后续建议：Phase 3 后单独补一个轻量 OCR 方案，优先复用火山/豆包已有 OCR API；如果要引入本地 OCR，再评估 `tesseract.js` 包体和启动耗时。
