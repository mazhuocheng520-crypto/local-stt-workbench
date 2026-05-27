# F-3 早期 backlog 中优 + 长期可维护性报告

## 范围

- F-3.1 Playwright E2E：已完成。
- F-3.2 i18n 基础设施：已完成。
- F-3.3 Docker 化：已完成并本机验证。
- F-3.4 Tauri 桌面打包试水：已完成最小壳验证，未做 exe 打包。
- F-3.5 数据目录迁移工具：已完成。

## 提交记录

| 项 | commit | 说明 |
|---|---|---|
| Playwright E2E | 424dcb9 | 新增 `playwright.config.ts` 和 2 个 smoke，`pnpm e2e` 通过 |
| i18n 基础 | abc1468 | 新增 `react-i18next` / `i18next`、中英文资源、语言切换入口 |
| Docker | 558f346 | 新增 Dockerfile / docker-compose，本机 build + 临时启动验证通过 |
| Tauri 试水 | 413ba0f | 新增 `apps/desktop` 最小 Tauri 壳，`cargo check` 通过 |
| 数据迁移 | 4d223c2 | 新增 `pnpm migrate:data-dir`，默认只复制不删除旧数据 |

## 实际验证

| 项 | 命令 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过 |
| Lint | `pnpm --filter @local-stt/web lint` | 通过 |
| E2E | `pnpm e2e` | 2 passed |
| Docker 构建 | `docker compose build` | 通过，容器内 `pnpm build` 通过 |
| Docker 启动 | `docker compose up -d` + curl 5173/5174 | 200 / 200，随后已 `docker compose down` |
| Tauri Rust 校验 | `cargo check`（`apps/desktop/src-tauri`） | 通过 |
| Tauri CLI | `pnpm --filter @local-stt/desktop tauri --version` | `tauri-cli 2.11.2` |
| 数据迁移脚本冒烟 | `pnpm migrate:data-dir -- --from=.codex-run\missing-data-dir` | 正常提示未发现旧数据目录 |

## 留意点

- Tauri 只做到开发壳和 Rust 侧编译校验，未进行 Windows 安装包产物验证。
- Docker 当前以 `pnpm dev:docker` 运行，适合本地开源体验；后续若要做真正生产镜像，可再拆成静态 Web 服务 + API 服务。
