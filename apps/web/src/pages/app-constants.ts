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
    title: "AI 大模型",
    test: "llm" as const,
    fields: [
      { key: "llm.active", label: "大模型服务商（LLM Provider）", placeholder: "volcengine" },
      { key: "volcengine.llm.apiKey", label: "API 密钥（API Key）", secret: true },
      {
        key: "volcengine.llm.model",
        label: "模型代码（Model）",
        placeholder: "doubao-seed-1-6-251015",
        help: "短稿可用 doubao-seed-1-6-flash-250828，更快更便宜。",
      },
      {
        key: "volcengine.llm.endpoint",
        label: "接口地址（Endpoint）",
        placeholder: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
      },
      {
        key: "volcengine.llm.thinkingEnabled",
        label: "启用深度思考",
        checkbox: true,
        help: "校对默认不需要深度思考，关闭更省 token。",
      },
    ],
  },
  {
    title: "豆包 ASR · 通用凭证",
    test: "asr" as const,
    fields: [
      { key: "volcengine.asr.appId", label: "应用 ID（App ID）", secret: true },
      { key: "volcengine.asr.appKey", label: "应用密钥（App Key）", secret: true },
      { key: "volcengine.asr.accessKey", label: "访问密钥（Access Key）", secret: true },
      { key: "volcengine.asr.resourceId", label: "资源 ID（Resource ID）" },
      { key: "volcengine.asr.engineType", label: "引擎类型（Engine Type）" },
    ],
  },
  {
    title: "豆包 ASR · 新版 API Key",
    fields: [
      {
        key: "volcengine.asr.flashApiKey",
        label: "极速版 API 密钥（X-Api-Key）",
        secret: true,
        help: "新版控制台 API Key。填写后标准转写和极速转写都会优先使用它。",
      },
    ],
  },
  {
    title: "TOS 对象存储",
    test: "tos" as const,
    fields: [
      { key: "volcengine.tos.accessKey", label: "访问密钥（Access Key）", secret: true },
      { key: "volcengine.tos.secretKey", label: "访问密钥 Secret（Secret Key）", secret: true },
      { key: "volcengine.tos.region", label: "地域（Region）" },
      { key: "volcengine.tos.bucket", label: "存储桶名称（Bucket）" },
      { key: "volcengine.tos.endpoint", label: "访问域名（Endpoint）", placeholder: "留空使用 tos-{region}.volces.com" },
    ],
  },
];
