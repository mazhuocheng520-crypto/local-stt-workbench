# Persona 9：吴编辑 · 两个窗口同时编辑同一任务

## 角色与目标
两个浏览器 tab 同时打开同一个 job，避免后保存的内容静默覆盖前一个窗口。

## 模拟操作步骤
1. tab A 和 tab B 同时打开 `/app/jobs/:id`。
2. tab A 修改第 5 段并自动保存。
3. tab B 在旧文本上也修改第 5 段。
4. 观察 tab B 是否提示冲突。

## 发现的问题
### Critical
- 分段自动保存成功回调用闭包里的 `draft`，保存期间继续输入时，错词记录可能拿到错误的“修改后文本”。位置：`apps/web/src/pages/job.tsx:1128`

### Major
- 远端文本变化时，脏草稿可能被静默覆盖。位置：`apps/web/src/pages/job.tsx:1147`

### Minor
- 目前只是基础冲突提醒，不是完整多人协作模型。

## 已修复
- `62cf79e`：分段保存改为携带 `{ beforeText, value }` 变量；检测到另一窗口更新时显示冲突提示，避免静默覆盖。

## 转入 Notes 的
- 后续可引入 segment version 字段做服务端冲突检测。
