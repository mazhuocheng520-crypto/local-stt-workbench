import { toUserErrorMessage } from "@/lib/error-messages";

type LandingBackendStatusInput = {
  isError: boolean;
  isFetching: boolean;
  error?: unknown;
};

export function buildLandingBackendStatus(input: LandingBackendStatusInput) {
  if (!input.isError) {
    return null;
  }

  const detail = input.error ? toUserErrorMessage(input.error, "后端服务不可用") : "后端服务不可用";
  return {
    title: "后端服务不可用",
    detail,
    description: "桌面版需要本地 API 后端配合运行。请先重新检查；如果仍失败，打开设置页复制诊断信息给维护者。",
    retryLabel: input.isFetching ? "检查中" : "重新检查",
    settingsLabel: "打开设置",
  };
}
