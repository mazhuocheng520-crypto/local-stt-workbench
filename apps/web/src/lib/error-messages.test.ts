import { describe, expect, it } from "vitest";
import { readFriendlyResponseError, readFriendlyXhrError, toUserErrorMessage } from "./error-messages";

describe("error message helpers", () => {
  it("把网络错误转换成人能看懂的文案", () => {
    expect(toUserErrorMessage(new Error("Failed to fetch"))).toBe("网络异常，请检查连接后重试");
  });

  it("隐藏技术性错误细节", () => {
    expect(toUserErrorMessage("ZodError: expected string received number")).toBe("操作失败，请稍后重试");
    expect(toUserErrorMessage("项目名称不能为空")).toBe("请填写项目名称");
  });

  it("从 fetch Response 读取友好错误", async () => {
    const response = new Response(JSON.stringify({ error: { message: "403 forbidden" } }), { status: 403 });

    await expect(readFriendlyResponseError(response)).resolves.toBe("接入密码不对，请到设置检查");
  });

  it("从 XHR 文本读取友好错误", () => {
    const xhr = {
      responseText: JSON.stringify({ message: "Unsupported media type" }),
      status: 400,
    } as XMLHttpRequest;

    expect(readFriendlyXhrError(xhr)).toBe("暂不支持这个文件格式，请上传 MP3 / MP4 / WAV / M4A");
  });
});
