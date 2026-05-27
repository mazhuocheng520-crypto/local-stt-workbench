---
layout: home

hero:
  name: 听课记
  text: 本地录课转写工作台
  tagline: 把课程录音、直播录屏和会议音视频整理成可校对、可导出、可同步到本地笔记的软件。
  actions:
    - theme: brand
      text: 5 分钟跑通
      link: /guide/quick-start
    - theme: alt
      text: 安装指南
      link: /guide/install

features:
  - title: 本地优先
    details: 项目、音频和转写结果默认保存在本机 SQLite 和 data 目录里，适合个人长期资料库。
  - title: 真实工作流
    details: 新建项目、上传媒体、转写、校对、AI 整理、AI 自检、导出和 Obsidian 同步都在一个工作台完成。
  - title: 面向小白
    details: 设置页保留专业术语副标题，同时用中文主名、帮助提示、大字模式和回收站降低误操作风险。
---

## 适合谁

- 老师、学生、培训讲师：把录课整理成笔记和字幕。
- 内容创作者：把访谈、播客、直播切成可编辑文字。
- 研究和运营人员：把会议、调研、材料沉淀到本地笔记。

## 最短路径

```bash
pnpm install
pnpm dev
```

打开 `http://127.0.0.1:5173/`，按首次引导完成配置。

## 常用入口

- [安装](/guide/install)
- [5 分钟跑通](/guide/quick-start)
- [配置 ASR / 云盘 / AI](/guide/configure)
- [故障排查](/guide/troubleshoot)
- [隐私说明](/privacy)
