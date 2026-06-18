import { defineConfig } from "vitepress";

export default defineConfig({
  title: "听课记",
  description: "本地录课转写、校对、整理和导出工作台",
  lang: "zh-CN",
  cleanUrls: true,
  vite: {
    build: {
      target: "es2022",
    },
  },
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      { text: "指南", link: "/guide/install" },
      { text: "参考", link: "/reference/project" },
      { text: "高级", link: "/advanced/architecture" },
      { text: "隐私", link: "/privacy" },
    ],
    sidebar: [
      {
        text: "上手指南",
        items: [
          { text: "安装", link: "/guide/install" },
          { text: "5 分钟跑通", link: "/guide/quick-start" },
          { text: "配置 ASR / 云盘 / AI", link: "/guide/configure" },
          { text: "多套 AI 服务", link: "/guide/llm-profiles" },
          { text: "完整工作流", link: "/guide/workflow" },
          { text: "备份恢复", link: "/guide/backup" },
          { text: "快捷键", link: "/guide/keyboard" },
          { text: "故障排查", link: "/guide/troubleshoot" },
        ],
      },
      {
        text: "功能参考",
        items: [
          { text: "项目", link: "/reference/project" },
          { text: "参考资料", link: "/reference/reference-material" },
          { text: "转写和校对", link: "/reference/transcript" },
          { text: "后端 API", link: "/reference/api" },
        ],
      },
      {
        text: "进阶",
        items: [
          { text: "架构", link: "/advanced/architecture" },
          { text: "参与贡献", link: "/advanced/contributing" },
          { text: "开发", link: "/advanced/development" },
          { text: "部署", link: "/advanced/deployment" },
        ],
      },
      {
        text: "其他",
        items: [
          { text: "FAQ", link: "/faq" },
          { text: "更新记录", link: "/changelog" },
          { text: "隐私", link: "/privacy" },
        ],
      },
    ],
    search: {
      provider: "local",
    },
    socialLinks: [],
  },
  head: [["meta", { name: "theme-color", content: "#4f46e5" }]],
});
