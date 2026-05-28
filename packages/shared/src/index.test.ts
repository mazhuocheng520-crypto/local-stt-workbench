import { describe, expect, it } from "vitest";
import {
  createDictEntryRequestSchema,
  createProjectRequestSchema,
  createProjectTermsRequestSchema,
  healthResponseSchema,
  transcribeRequestSchema,
  transcriptJobStatusSchema,
} from "./index";

describe("shared schemas", () => {
  it("校验并清理创建项目输入", () => {
    const parsed = createProjectRequestSchema.parse({
      name: "  玉米课程  ",
      description: "  春季会议录音  ",
      projectType: "  课程  ",
      speaker: "  张老师  ",
    });

    expect(parsed).toEqual({
      name: "玉米课程",
      description: "春季会议录音",
      projectType: "课程",
      speaker: "张老师",
    });
  });

  it("拒绝空项目名和过长词条", () => {
    expect(() => createProjectRequestSchema.parse({ name: "   " })).toThrow("项目名称不能为空");
    expect(() =>
      createDictEntryRequestSchema.parse({
        pattern: "状元398".repeat(200),
        replacement: "状元398",
      })
    ).toThrow();
  });

  it("限制转写状态和请求枚举", () => {
    expect(transcriptJobStatusSchema.parse("running")).toBe("running");
    expect(() => transcriptJobStatusSchema.parse("done")).toThrow();
    expect(transcribeRequestSchema.parse({ transport: "flash", includeProjectTerms: true })).toEqual({
      transport: "flash",
      includeProjectTerms: true,
    });
  });

  it("要求项目术语至少提供一个词", () => {
    expect(createProjectTermsRequestSchema.parse({ term: " 京科271 " })).toEqual({ term: "京科271" });
    expect(() => createProjectTermsRequestSchema.parse({ terms: [] })).toThrow("请填写术语");
  });

  it("校验健康检查响应结果", () => {
    const response = healthResponseSchema.parse({
      ok: true,
      service: "api",
      message: "后端服务运行正常",
      timestamp: "2026-05-26T00:00:00.000Z",
      version: "0.1.0",
      db: "ok",
      ffmpegAvailable: true,
      ytDlpAvailable: false,
      ytDlpVersion: null,
      asrConfigured: false,
      tosConfigured: false,
    });

    expect(response.service).toBe("api");
    expect(response.ytDlpAvailable).toBe(false);
  });
});
