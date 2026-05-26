export const flashMaxDurationSec = 90 * 60;
export const flashMaxBytes = 80 * 1024 * 1024;
export const flashTooltip = "极速转写返回更快，仅支持 ≤90分钟 且 ≤80MB 的 MP3；重要内容建议使用标准转写。";
export const appTitle = "录音转写工作台";
export const professionalWordLimit = 5000;
export const professionalWordMaxLength = 10;
export const professionalWordPunctuationPattern = /[\p{P}\p{S}]/u;
export const suggestedDictionaryCategories = ["农资品牌词", "玉米品种词", "农药肥料词", "人名地名", "直播口头词"];

export const personalMemorySections = [
  { key: "who", title: "我是谁 / 公司是谁", heading: "我是谁" },
  { key: "business", title: "我的业务领域", heading: "业务领域" },
  { key: "products", title: "常用产品 / 品种 / 品牌", heading: "常用产品、品种、品牌" },
  { key: "customers", title: "常见客户 / 地区", heading: "常见客户和地区" },
  { key: "style", title: "AI 整理时要注意的表达习惯", heading: "表达习惯" },
  { key: "protected", title: "不要乱改的词", heading: "不要乱改的词" },
  { key: "free", title: "自由补充", heading: "自由补充" },
] as const;

export type PersonalMemorySectionKey = (typeof personalMemorySections)[number]["key"];
export type PersonalMemoryForm = Record<PersonalMemorySectionKey, string>;

export type SettingField = {
  key: string;
  label: string;
  technicalTerm?: string;
  secret?: boolean;
  checkbox?: boolean;
  help?: string;
  placeholder?: string;
};

export type SettingGroup = {
  title: string;
  test?: "asr" | "tos" | "llm";
  fields: SettingField[];
};

export const settingGroups: SettingGroup[] = [
  {
    title: "AI 服务",
    test: "llm" as const,
    fields: [
      { key: "llm.active", label: "AI 服务商", technicalTerm: "LLM Provider", placeholder: "volcengine" },
      { key: "volcengine.llm.apiKey", label: "接入密码", technicalTerm: "API Key", secret: true },
      {
        key: "volcengine.llm.model",
        label: "模型代码（Model）",
        placeholder: "doubao-seed-1-6-251015",
        help: "短稿可用 doubao-seed-1-6-flash-250828，更快更便宜。",
      },
      {
        key: "volcengine.llm.endpoint",
        label: "接口网址",
        technicalTerm: "Endpoint",
        placeholder: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
      },
      {
        key: "volcengine.llm.thinkingEnabled",
        label: "慢想模式（更准但更慢）",
        technicalTerm: "thinking",
        checkbox: true,
        help: "校对通常不用打开；关闭会更快，也更省费用。",
      },
    ],
  },
  {
    title: "豆包语音识别 · 通用接入信息",
    test: "asr" as const,
    fields: [
      { key: "volcengine.asr.appId", label: "应用编号", technicalTerm: "App ID", secret: true },
      { key: "volcengine.asr.appKey", label: "应用密码", technicalTerm: "App Key", secret: true },
      { key: "volcengine.asr.accessKey", label: "访问密码", technicalTerm: "Access Key", secret: true },
      { key: "volcengine.asr.resourceId", label: "资源编号", technicalTerm: "Resource ID" },
      { key: "volcengine.asr.engineType", label: "识别引擎", technicalTerm: "Engine Type" },
    ],
  },
  {
    title: "豆包语音识别 · 极速版接入密码",
    fields: [
      {
        key: "volcengine.asr.flashApiKey",
        label: "极速版接入密码",
        technicalTerm: "X-Api-Key",
        secret: true,
        help: "新版控制台接入密码。填写后标准转写和极速转写都会优先使用它。",
      },
    ],
  },
  {
    title: "火山云盘",
    test: "tos" as const,
    fields: [
      { key: "volcengine.tos.accessKey", label: "访问密码", technicalTerm: "Access Key", secret: true },
      { key: "volcengine.tos.secretKey", label: "访问密码 Secret", technicalTerm: "Secret Key", secret: true },
      { key: "volcengine.tos.region", label: "数据中心地区", technicalTerm: "Region" },
      { key: "volcengine.tos.bucket", label: "云盘名称", technicalTerm: "Bucket" },
      { key: "volcengine.tos.endpoint", label: "云盘网址", technicalTerm: "Endpoint", placeholder: "留空使用 tos-{region}.volces.com" },
    ],
  },
];
