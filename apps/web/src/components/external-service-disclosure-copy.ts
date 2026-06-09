export type ExternalServiceDisclosureKind = "media-ingest" | "transcription" | "ai-revision" | "ai-estimate";

type ExternalServiceDisclosureCopy = {
  title: string;
  lead: string;
  items: string[];
};

const disclosureCopy: Record<ExternalServiceDisclosureKind, ExternalServiceDisclosureCopy> = {
  "media-ingest": {
    title: "上传和链接导入会牵涉外部服务",
    lead: "本地文件会先留在本机；只有开始转写或链接下载时才进入外部服务链路。",
    items: [
      "URL 导入会用 yt-dlp 访问原平台；若你配置了 cookies，会把相应登录态用于下载请求。",
      "开始标准/极速转写后，音频会上传到已配置的云盘和语音识别服务，可能按时长、文件量或服务商套餐计费。",
      "API Key、OAuth 和 cookies 保存在本机设置中；不要导入无授权或含敏感第三方内容的链接。",
    ],
  },
  transcription: {
    title: "开始转写前请确认外部调用",
    lead: "这一步会离开纯本地处理，进入你在设置页配置的语音识别链路。",
    items: [
      "标准/极速转写会把音频和热词提交到配置的语音识别服务。",
      "服务商可能按音频时长或调用量计费；失败后可重试，但已发生的外部调用不一定退费。",
      "请先确认录音内容允许上传到该服务商，尤其是课堂、客户会议和含个人信息的素材。",
    ],
  },
  "ai-revision": {
    title: "AI 整理会发送文本到当前模型服务",
    lead: "开始前会先估算 token 和费用；确认后才创建模型调用。",
    items: [
      "逐字稿、已选词库、参考资料摘要、个人记忆和当前模板可能进入提示词。",
      "当前模型由设置页或本页下拉框决定；切换模型会影响可用额度、速度、费用和数据处理方。",
      "预计费用只是估算，实际账单以服务商最终 token 消耗为准。",
    ],
  },
  "ai-estimate": {
    title: "确认后才会创建 AI 调用",
    lead: "这个弹窗只是估算和确认，不会自动开始扣费任务。",
    items: [
      "确认生成会把本次文本、上下文和模板发送给当前模型服务。",
      "预计花费只是估算，实际费用以服务商 token 消耗为准。",
      "若内容含个人信息或商业机密，请先确认当前模型服务允许处理。",
    ],
  },
};

export function buildExternalServiceDisclosure(kind: ExternalServiceDisclosureKind) {
  return disclosureCopy[kind];
}
