import { describe, expect, it } from "vitest";
import {
  transcriptJobSchema,
  transcriptRevisionSchema,
  transcriptSegmentSchema,
} from "@local-stt/shared";
import fixture from "./ai-self-check-fixture.json";

describe("AI 自检浏览器验收 fixture", () => {
  it("符合工作台接口 schema，并且包含一条高风险自检段落", () => {
    const job = transcriptJobSchema.parse(fixture.job);
    const segments = transcriptSegmentSchema.array().parse(fixture.segments);
    const revisions = transcriptRevisionSchema.array().parse(fixture.revisions);

    expect(job.status).toBe("succeeded");
    expect(segments).toHaveLength(3);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]?.hallucinationSegments).toEqual([
      expect.objectContaining({
        segmentId: segments[1]?.id,
        severity: "high",
      }),
    ]);
  });
});
