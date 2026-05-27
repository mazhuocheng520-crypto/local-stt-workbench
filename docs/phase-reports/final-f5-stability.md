# F-5 端到端真实流程 + 稳定性报告

## 范围

- F-5.1 mock 端到端流程脚本。
- F-5.2 性能基准脚本和结果文档。
- F-5.3 稳定性检查脚本和结果文档。
- F-5.4 边界场景记录。
- F-5.5 错误恢复增强。

## 提交记录

| 项 | commit | 说明 |
|---|---|---|
| mock 端到端流程 | 0a09965 | 新增 `pnpm e2e:flow`，走项目、媒体、转写、编辑、AI、导出、Obsidian、软删除恢复 |
| 性能基准 | 7100bd6 | 新增 `pnpm benchmark` 和 `docs/BENCHMARKS.md` |
| 稳定性检查 | db2eb84 | 新增 `pnpm stability:check` 和 `docs/STABILITY.md` |
| 错误恢复 | 67f47fe | ASR POST 最多 3 次重试；前端断网时显示顶部提示 |

## 实际验证

| 项 | 命令 | 结果 |
|---|---|---|
| E2E 冒烟 | `pnpm e2e` | 2 passed |
| mock 全流程 | `pnpm e2e:flow` | 通过，9 个步骤全部 ok |
| 性能基准 | `pnpm benchmark` | 通过，结果已写 `docs/BENCHMARKS.md` |
| 稳定性检查 | `pnpm stability:check -- --cycles=3 --checks=100` | 3 轮，每轮 100/100 health check |
| API 测试 | `pnpm --filter @local-stt/api test` | 17 files / 88 tests passed |
| 类型 + Lint | 提交钩子 `pnpm typecheck && pnpm lint` | 通过 |

## 说明

- 真实 ASR/TOS/LLM 没有在本阶段调用，全部用 mock 或服务层数据模拟，避免产生外部费用和不稳定依赖。
- 1 小时 soak 未在本轮实际占用执行；`docs/STABILITY.md` 已给出更长稳运行命令和记录方式。
- 边界场景与错误恢复清单见 `docs/STABILITY.md`。
