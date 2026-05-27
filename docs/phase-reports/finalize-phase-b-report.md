# Phase B 收尾报告

## 总览

- 起点：`5e0c0f8` 前的 Phase A 结束状态
- 终点：`0b82c7a`
- 本阶段新增 commit：12 个
- 验证结果：typecheck / lint / test / build / 5173 / 5174 均通过

## FOLLOWUP 条目对账

| 条目 | 状态 | commit | 说明 |
|---|---|---|---|
| B.1 批量上传支持多文件 | 已完成 | `5e0c0f8` | 媒体页支持多文件选择和拖拽，逐个上传并显示总进度 |
| B.2 批量导出 zip 产物 + 下载入口 | 已完成 | `bbf45e3` | 后端生成 zip，批处理页显示下载按钮 |
| B.3 记忆中心参考资料上传/抽取/提词 UI | 已完成 | `1d356d5` | 复用资料抽取能力，支持创建资料集和上传文件 |
| B.4 导出 MD 写 Vault | 已完成 | `e22beac` | 已在 Phase A.1 合并为“同步到 Obsidian”按钮 |
| B.5 批量删除确认 | 已完成 | `f7569a4` / `b25861b` | 已在 Phase A.2 合并 |
| B.6 Obsidian 目录选择器 | 已完成 | `323c924` | 支持 `showDirectoryPicker`，不支持时保留手填路径 |
| B.7 AI 自检 mock fixture + 浏览器验收脚本 | 已完成 | `d143ba6` | 增加 fixture、schema 测试和可选 Playwright 验收脚本 |
| B.8 R 标记扩到整段 focus | 已完成 | `0f0069d` | 段落卡片可聚焦，非编辑状态按 R 标记 |
| B.9 真实 ASR 一次验证 | 已完成 | `6ea5190` | 标准 ASR 完整链路成功，见 `asr-smoke-2026-05-27.md` |
| B.10 batch export 结果文件 + 失败详情 | 已完成 | `bbf45e3` | zip 下载、失败明细和结果元数据已展示 |
| B.11 凭证 AES-256-GCM 加密 | 已完成 | `0c6e821` | 敏感配置保存加密，旧明文启动时迁移 |
| B.12 上传 magic bytes 校验 | 已完成 | `ce150de` | 媒体、项目资料、记忆中心资料都校验文件头 |
| B.13 OCR 接入 / 或标“暂不提词” | 已完成 | `e829503` | 图片资料保存成功，明确提示 OCR 暂未接入且暂不提词 |
| B.14 SQLite FTS 改造 | 未实施 | - | 原清单标注“可选”；本轮保留现有 LIKE 搜索，避免引入索引维护风险 |
| B.15 精华页空状态文案 | 已完成 | `ec0cb27` | 空状态改为解释 + 回工作台按钮 |
| B.16 AI 自检按钮移动端常驻 | 已完成 | `d6bacd3` | 已在 Phase A.3 合并 |
| B.17 批处理任务页状态筛选 | 已完成 | `0b82c7a` | 增加全部/等待/进行/完成/失败/取消筛选 |

## 验证矩阵

| 项 | 命令 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过 |
| Lint | `pnpm --filter @local-stt/web lint` | 通过 |
| 测试 | `pnpm test` | 通过，shared 5 / web 13 / api 38 |
| 构建 | `pnpm build` | 通过 |
| Web 启动 | `Invoke-WebRequest http://127.0.0.1:5173` | 200 |
| API 启动 | `Invoke-WebRequest http://127.0.0.1:5174/api/health` | 200，`db=ok` |
| 真实 ASR | `POST /api/media/:id/transcribe` 后轮询 | `succeeded`，1 个分段 |

## 已知说明

- `acceptance:ai-self-check` 脚本不新增 Playwright 依赖；在已安装 Playwright 的环境可直接运行。
- B.14 是可选项，本轮未做 FTS。现有搜索仍可用，后续如要做 FTS，建议作为独立迁移处理索引同步和中文分词策略。
