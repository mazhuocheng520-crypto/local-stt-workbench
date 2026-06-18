# 截图 / DEMO 维护说明

README 当前使用 3 张可追踪 PNG：

- `docs/screenshots/settings.png`：设置页，展示豆包语音识别和火山云盘配置入口。
- `docs/screenshots/project-detail.png`：项目详情页，展示上传区、流程进度和媒体任务。
- `docs/screenshots/workbench.png`：校对工作台，展示全文总结、导出入口、播放器和分段上下文。

## 重新生成截图

```bash
cd "C:/Users/Admin/Documents/New project 6"
pnpm docs:screenshots
```

脚本会自动寻找空闲端口启动 Web 端，并用 Playwright mock 演示 API 数据，不会读取或修改 `data/app.db`。如果 `5173` 已被其他项目占用，脚本会改用 `58173` 往后的空闲端口。

## DEMO GIF

- 建议文件位置：`docs/screenshots/demo.gif`
- 建议时长：约 30 秒
- 建议流程：
  1. 打开 `/app`，展示左侧「我的项目 / 最近转写 / 记忆中心」。
  2. 进入一个项目，展开「新增媒体」下拉，展示「本地上传 / 从链接导入」。
  3. 打开工作台，展示波形图、全文总结、原始分段、AI 整理稿和待确认列表。
  4. 打开导出下拉，展示 MD / TXT / SRT / VTT 和内容选项。
- 建议工具：ScreenToGif 或 OBS 录屏后转 GIF。

GIF 暂不由脚本生成，避免引入额外录屏和转码依赖。
