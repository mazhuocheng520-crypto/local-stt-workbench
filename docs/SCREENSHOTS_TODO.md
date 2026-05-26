# 截图 / DEMO 待补清单

本项目需要 3 张截图和 1 个 30 秒 DEMO GIF 用于 README 文档。

## 操作步骤

1. 启动项目：
```bash
cd "C:/Users/Admin/Documents/New project 6"
pnpm dev
```

2. 访问 http://127.0.0.1:5173

3. 截取以下 3 张页面，保存到 `docs/screenshots/` 目录：

### settings.png - 设置页
- 访问路径：http://127.0.0.1:5173/settings
- 内容：展示 ASR 和 TOS 配置区域
- 建议：截取完整表单区域

### project-detail.png - 项目详情页
- 先创建一个测试项目
- 访问项目详情页
- 内容：展示媒体文件列表、转写按钮
- 建议：截取包含上传和转写功能的区域

### workbench.png - 校对工作台
- 上传一个测试音频并完成转写
- 进入工作台
- 内容：展示音频播放器和分段编辑区
- 建议：截取包含播放器和文本编辑器的区域

## 快捷键

- Windows: `Win + Shift + S` 截图
- 保存为 PNG 格式

## DEMO GIF

- 文件位置：`docs/screenshots/demo.gif`
- 时长：约 30 秒
- 建议流程：
  1. 打开 `/app`，展示左侧「我的项目 / 最近转写 / 记忆中心」。
  2. 进入一个项目，展开「新增媒体」下拉，展示「本地上传 / 从链接导入」。
  3. 打开工作台，展示波形图、全文总结、原始分段、AI 整理稿和待确认列表。
  4. 打开导出下拉，展示 MD / TXT / SRT / VTT 和内容选项。
- 建议工具：ScreenToGif 或 OBS 录屏后转 GIF。
