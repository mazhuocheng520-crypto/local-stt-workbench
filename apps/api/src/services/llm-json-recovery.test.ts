import { describe, expect, it } from "vitest";
import { recoverJsonFromLlmResponse } from "./llm-json-recovery.js";

describe("recoverJsonFromLlmResponse", () => {
  it("正常 JSON 直接解析成功", () => {
    expect(recoverJsonFromLlmResponse('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  it("markdown 代码块包裹的 JSON 能剥出", () => {
    expect(recoverJsonFromLlmResponse('```json\n[{"a":1}]\n```')).toEqual([{ a: 1 }]);
  });

  it("前后混入解释文字时能按 JSON 边界裁剪", () => {
    expect(recoverJsonFromLlmResponse('这里是结果：\n[{"a":1}]\n处理完毕')).toEqual([{ a: 1 }]);
  });

  it("截断数组能回退到最后一个完整元素并补齐", () => {
    expect(recoverJsonFromLlmResponse('[{"a":1},{"b":')).toEqual([{ a: 1 }]);
  });

  it("对象里的截断数组也能补齐外层括号", () => {
    expect(recoverJsonFromLlmResponse('{"items":[{"a":1},{"b":')).toEqual({ items: [{ a: 1 }] });
  });

  it("完全垃圾会抛出可识别错误", () => {
    expect(() => recoverJsonFromLlmResponse("not json at all")).toThrow("LLM 返回 JSON 格式异常，请重试");
  });
});
