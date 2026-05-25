# Persona 10：郑同学 · 小屏、全屏和宽屏

## 角色与目标
在 13 寸笔记本、27 寸显示器、F11 全屏、iPad、手机上都能使用主要路由。

## 模拟操作步骤
1. grep 全站 `max-w-`，确认哪些页面被宽度限制。
2. 检查 `/app/jobs/:id` 工作台主容器是否 full-bleed。
3. 检查工作台三栏在 `xl` 以上是否真实展开。
4. 检查分段行在手机宽度下是否仍使用固定三列。

## 发现的问题
### Critical
- JobPage 在 `AppLayout` 的 `max-w-7xl` 内，F11 全屏仍被卡在中间。位置：`apps/web/src/components/app-layout.tsx:122`

### Major
- JobPage 原布局只有两列，播放器跨两列占上方，不能形成“左播放器 / 中文本 / 右工具”的工作台。位置：`apps/web/src/pages/job.tsx:699`
- 分段行固定 `84px + 1fr + 86px`，手机宽度下容易拥挤。位置：`apps/web/src/pages/job.tsx:1166`

### Minor
- 还没有真正用浏览器截图验证 375/1024/1920 三档。

## 已修复
- `62cf79e`：工作台 route 使用 `max-w-none`；JobPage 改成响应式三栏；分段行在小屏改为单栏，`sm` 以上恢复三列。

## 转入 Notes 的
- 后续用浏览器截图补视觉验收。
