# 已知问题

## 1. Phase 3 图片参考资料 OCR 暂时降级

- 发现方式：实施 spec 第 6 节「图片走 OCR」时评估依赖限制。
- 影响范围：参考资料上传已接受 PNG / JPG / JPEG / WebP，但图片解析阶段会返回清晰提示，不会生成 OCR 文本、AI 总结和关键词。
- 当前处理：没有引入 `tesseract.js`，因为本轮明确要求除 `wavesurfer.js` 和后续 `yt-dlp` 外不新增大依赖；现有火山 LLM 服务也没有已封装的图片 OCR 调用。
- 后续建议：Phase 3 后单独补一个轻量 OCR 方案，优先复用火山/豆包已有 OCR API；如果要引入本地 OCR，再评估 `tesseract.js` 包体和启动耗时。

## 已修复记录

- `@volcengine/tos-sdk` 传递 axios 高危审计告警已通过 pnpm 精确 override 修复；当前依赖树中相关 axios 均为 `0.32.0`。
- 开发/文档工具链的 Vite / esbuild 中危审计告警已通过精确 override 修复；当前 `pnpm audit` 已无已知漏洞。
