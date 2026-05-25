import { useEffect } from "react";
import { toUserErrorMessage } from "@/lib/error-messages";

export const appTitle = "录音转写工作台";

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export function toFirstUserErrorMessage(errors: unknown[], fallback = "") {
  const first = errors.find(Boolean);
  return first ? toUserErrorMessage(first, fallback || "操作失败，请稍后重试") : fallback;
}
