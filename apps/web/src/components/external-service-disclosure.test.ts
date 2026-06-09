import { describe, expect, it } from "vitest";
import { buildExternalServiceDisclosure, type ExternalServiceDisclosureKind } from "./external-service-disclosure-copy";

const disclosureKinds: ExternalServiceDisclosureKind[] = ["media-ingest", "transcription", "ai-revision", "ai-estimate"];

function disclosureText(kind: ExternalServiceDisclosureKind) {
  const copy = buildExternalServiceDisclosure(kind);
  return [copy.title, copy.lead, ...copy.items].join("\n");
}

describe("external service disclosure copy", () => {
  it("keeps every disclosure explicit about cost or billing risk", () => {
    for (const kind of disclosureKinds) {
      expect(disclosureText(kind)).toMatch(/费用|计费|扣费|账单/);
      expect(disclosureText(kind)).not.toMatch(/免费|不会收费|永不收费/);
    }
  });

  it("explains URL import cookies and transcription upload before users start media processing", () => {
    const text = disclosureText("media-ingest");

    expect(text).toContain("yt-dlp");
    expect(text).toContain("cookies");
    expect(text).toContain("音频会上传");
    expect(text).toContain("API Key");
  });

  it("explains AI revision payload, model ownership, and estimate limits before users create model calls", () => {
    const text = disclosureText("ai-revision");

    expect(text).toContain("逐字稿");
    expect(text).toContain("参考资料摘要");
    expect(text).toContain("当前模型");
    expect(text).toContain("实际账单");
  });

  it("keeps the final AI confirmation clear that the external call starts only after confirmation", () => {
    const text = disclosureText("ai-estimate");

    expect(text).toContain("确认生成");
    expect(text).toContain("当前模型服务");
    expect(text).toContain("预计花费只是估算");
  });
});
