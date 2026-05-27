# F-4 开源发布准备报告

## 范围

- 英文 README 完整版。
- MIT License。
- CONTRIBUTING / CODE_OF_CONDUCT。
- GitHub Issue / PR 模板。
- CHANGELOG 完整化并标记 `1.0.0`。
- README badges、文档站入口、更新日志入口和截图入口。
- DEMO GIF 录制说明。

## 提交记录

| 项 | commit | 说明 |
|---|---|---|
| README | 9b2f59c | 更新中文 README，新增 `README.en.md`，旧 `README_EN.md` 保留跳转 |
| 开源协作文件 | 37fca10 | 补 LICENSE、CONTRIBUTING、CODE_OF_CONDUCT、Issue/PR 模板 |
| 版本与日志 | aca31c4 | 所有 package 版本同步到 `1.0.0`，更新 CHANGELOG 和文档站 changelog |

## 验证

| 项 | 命令 | 结果 |
|---|---|---|
| 提交钩子 | `pnpm typecheck && pnpm lint` | 通过 |
| 文档站 | `pnpm docs:build` | 通过 |
| 版本核对 | `package.json` / apps / packages / docs-site | 均为 `1.0.0` |

## 备注

- README 已引用现有 `artifacts/m6-home-desktop.png`。
- DEMO GIF 仍按用户要求保留为人工录制清单，位置：`docs/SCREENSHOTS_TODO.md`。
