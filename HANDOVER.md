# local-stt-workbench 交接记录

生成时间：2026-05-25

## 完成范围

本轮完成了剩余拆分、功能丰富、后端小修、最终验证。没有 push 到远端，没有 amend，没有跳过 hooks。

## 拆分批次与提交

| 批次 | commit | 结果 | App.tsx 行数 |
| --- | --- | --- | --- |
| 首页去营销化 | `848502a` | 首页改成单机工具入口 | 5629 |
| Batch 1 | `22927b8` | 拆出 `NewProjectPage`、`NewDictionaryPage` | 5470 |
| Batch 2 | `78b83de` | 拆出 `SettingsPage` | 5213 |
| Batch 3a | `b32212e` | 抽出共享弹窗和下载工具 | 5082 |
| Batch 3b | `30dd7fd` | 拆出 `DictionaryListPage` | 4296 |
| 类型修复 | `9802a13` | 修复拆分后暴露的类型检查问题 | 4295 |
| Batch 4 | `2f00be5` | 拆出 `ProjectListPage` | 3696 |
| Batch 5 | `059c065` | 拆出 `ProjectDetailPage` | 2524 |
| Batch 6 | `75139f5` | 拆出 `DictionaryDetailPage` | 1904 |
| Batch 7 | `8180476` | 拆出 `JobPage`，删除 `App.tsx` | 已删除 |

当前 `apps/web/src/pages/`：

| 文件 | 行数 |
| --- | ---: |
| `_dictionary-shared.ts` | 37 |
| `_shared.tsx` | 103 |
| `app-constants.ts` | 97 |
| `app-helpers.tsx` | 12 |
| `dictionary-detail.tsx` | 590 |
| `dictionary-list.tsx` | 1094 |
| `job.tsx` | 1903 |
| `new-dictionary.tsx` | 26 |
| `new-project.tsx` | 117 |
| `project-detail.tsx` | 1176 |
| `project-list.tsx` | 550 |
| `settings.tsx` | 264 |

## 功能丰富与修复

| 项目 | commit | 内容 |
| --- | --- | --- |
| 错词本数据记录 | `173f2f1` | 新增 `error_corrections` 表、后端接口、校对修改时自动记录原文和改后文本 |
| 错词本和项目词典界面 | `f7db5d3` | 词典页新增「错词本」「项目词典」tab，支持加入词典、忽略、编辑、启用、导出 |
| 健康检查 | `a689e61` | `/api/health` 返回数据库、FFmpeg、ASR、TOS 状态；首页系统状态改用该接口 |
| 后端定时器和审计 | `c380eb0` | 清理日志轮询、转写轮询、WAL checkpoint timer；补充设置、词典、上传、转写、项目资料等 audit 记录 |
| 上传和错误体验 | `0b2954a` | 前端上传前拦截超大文件；错误 toast 5 秒自动消失；首页记忆入口增加 tooltip |
| 截图文档 | `b793ad2` | README 改成截图待补说明；`SCREENSHOTS_GUIDE.md` 改为 `SCREENSHOTS_TODO.md` |
| UI 一致性 | `831a67d` | 项目详情页头部按钮改为首页一致的 ghost + icon 样式 |

## 验证记录

环境：

```text
node --version  => v20.18.1
pnpm --version  => 10.12.1
```

已通过：

```text
pnpm typecheck
pnpm build
```

运行态验证：

```text
GET http://127.0.0.1:5174/api/health             => 200, db=ok, ffmpeg=true, asr=true, tos=true
GET http://127.0.0.1:5174/api/error-corrections  => 200
GET http://127.0.0.1:5174/api/audit-logs/stats   => 200
```

前端路由验证：

```text
/                                                  => 200
/projects/new                                      => 200
/dictionaries                                      => 200
/dictionaries/new                                  => 200
/settings                                          => 200
/projects/3f539a2c-60cc-4a98-aa32-1aa6376e9d83     => 200
/jobs/0e1e9701-19fa-4a84-a637-373dbabed72a         => 200
```

静态检查：

```text
apps/web/src/App.tsx 不存在
没有页面 import ./App / ../App / @/App
apps 和 packages 下没有 console.log
```

## 跳过事项

- 没有创建 `BLOCKED.md`：本轮没有不可继续的阻塞。
- 没有补真实截图：交接要求明确写了不要尝试自己启动浏览器截图；现在只保留 `docs/SCREENSHOTS_TODO.md`。
- 没有 push：按要求只做本地提交。

## 建议下一步

1. 你醒来后先跑一次 `pnpm dev`，用真实浏览器完整点一遍：上传、转写、改稿、加入错词本、导出。
2. 如果准备长期使用，建议补 3 张真实截图到 `docs/screenshots/`。
3. 真实用几条录音后，再根据操作历史和错词本记录决定下一轮优化，不要再凭想象加大功能。
