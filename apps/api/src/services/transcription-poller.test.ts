import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  allQueue: [] as unknown[][],
  updates: [] as unknown[],
}));

vi.mock("../db/client.js", () => {
  const createSelectBuilder = () => {
    const builder: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "innerJoin", "groupBy", "limit"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.all = vi.fn(() => state.allQueue.shift() ?? []);
    builder.get = vi.fn(() => undefined);
    return builder;
  };
  const createUpdateBuilder = () => {
    const builder: Record<string, unknown> = {};
    builder.set = vi.fn((value: unknown) => {
      state.updates.push(value);
      return builder;
    });
    builder.where = vi.fn(() => builder);
    builder.run = vi.fn(() => undefined);
    return builder;
  };
  return {
    db: {
      delete: vi.fn(() => createUpdateBuilder()),
      insert: vi.fn(() => createUpdateBuilder()),
      select: vi.fn(() => createSelectBuilder()),
      update: vi.fn(() => createUpdateBuilder()),
    },
  };
});

const { startTranscriptJobPoller } = await import("./transcription.js");

describe("transcription poller", () => {
  beforeEach(() => {
    state.allQueue = [];
    state.updates = [];
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  it("启动后立即把缺少 providerTaskId 的 running job 标为失败", async () => {
    state.allQueue.push([{ id: "job-1", providerTaskId: null, provider: "test", rawResultJson: null, progressPercent: 5 }]);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const timer = startTranscriptJobPoller(logger);
    clearInterval(timer);
    await new Promise((resolve) => setImmediate(resolve));

    expect(state.updates.at(-1)).toMatchObject({
      status: "failed",
      progressPercent: 100,
    });
  });
});
