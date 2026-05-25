# 已知问题

## 1. `@volcengine/tos-sdk` 传递依赖 axios 存在高危审计告警

- 发现方式：`pnpm audit --audit-level high`
- 影响范围：`apps__api > @volcengine/tos-sdk > axios`、`apps__api > @volcengine/tos-sdk > axios-adapter-uniapp > axios`
- 审计结果：共 31 个漏洞，其中 10 个 high，主要是旧版 axios 的 SSRF、原型污染、Header 注入和 DoS 告警。
- 当前处理：本轮不直接修复。用户明确要求不升级依赖版本、不改 `package.json` 依赖版本，也不引入大范围依赖变更。
- 建议后续：单独开依赖维护任务，优先确认火山引擎 TOS SDK 是否有安全新版；如果没有，需要评估用官方新版 SDK、受控 override，或替换为更薄的 TOS REST 客户端。

