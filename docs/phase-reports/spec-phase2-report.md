# Phase 2 报告：工作台体感大改

## 完成范围

- 工作台页面改为全宽布局，不再使用窄列工作台：顶栏、全文总结、音频播放器、章节横条、左右双栏、底部待确认。
- 播放器区加入 `wavesurfer.js` 波形图，点击波形会跳转音频时间。
- 当前播放段继续高亮并自动滚动；用户手动滚动原文列表后暂停自动滚动 3 秒。
- 原始转写左栏保留分段编辑能力；AI 整理右栏改为连续完整稿展示，点击整理稿片段会跳回对应原始分段。
- 全文总结生成后会把章节写入 `media_files.chapters_json`，工作台章节横条读取缓存并支持点击跳转。
- `transcript_segments` 增加 `speaker_id`，工作台展示「说话人 A/B」；旧数据和未返回说话人信息的数据显示「单说话人」。
- 疑点和高频词合并到底部「待确认」区域，保留 [加入词典] / [忽略] / [跳到那段] 操作，并记录 audit log。
- 工作台只保留播放器右侧一个「整理」入口；整理模式只显示内置两项：逐句整理、通顺流畅整理。
- 导出接口提前支持 `srt` / `vtt`，并带说话人标签。

## 数据库迁移

- `apps/api/drizzle/0003_absent_tattoo.sql`
- `media_files.chapters_json`：缓存总结模式返回的章节。
- `media_files.speaker_segments_json`：缓存 ASR 说话人时间段，旧数据为空。
- `transcript_segments.speaker_id`：每段说话人 ID，旧数据为空，UI 降级为「单说话人」。

## 降级说明

- 豆包 ASR 请求已带 `enable_speaker_info: true`，并解析 `speaker_id/speaker/spk`。如果接口未返回这些字段，V1 按 spec 降级显示「单说话人」。
- 章节自动划分依赖「全文总结」模式生成；未生成总结时不伪造章节。
- 右侧连续稿沿用现有 revision 存储结构，以 `segmentId` 作为引用来源，不再显示分段对比 UI。

## 验证

- `pnpm --filter @local-stt/api typecheck`：通过
- `pnpm --filter @local-stt/web typecheck`：通过
- `pnpm --filter @local-stt/web lint`：通过
- `pnpm typecheck`：通过
- `pnpm build`：通过
- `pnpm test`：通过，shared 5 / api 29 / web 12
- dev curl：
  - `http://127.0.0.1:5173/`：200
  - `http://127.0.0.1:5173/app`：200
  - `http://127.0.0.1:5173/app/projects/new`：200
  - `http://127.0.0.1:5173/projects/new`：200
  - `http://127.0.0.1:5174/api/health`：200
- 浏览器快照确认存在：全文总结归纳、音频播放器、章节自动划分、原始转写分段、AI 整理结果、待确认。
- 浏览器控制台 error：0 条。
