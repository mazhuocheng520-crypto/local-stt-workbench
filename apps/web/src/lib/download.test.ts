import { afterEach, describe, expect, it, vi } from "vitest";
import { triggerBrowserDownload } from "./download";

describe("triggerBrowserDownload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("创建临时链接触发下载并释放 object URL", () => {
    vi.useFakeTimers();
    const remove = vi.fn();
    const click = vi.fn();
    const appendChild = vi.fn();
    const link = { href: "", download: "", click, remove };
    const createObjectURL = vi.fn(() => "blob:mock");
    const revokeObjectURL = vi.fn();

    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.stubGlobal("document", {
      createElement: vi.fn(() => link),
      body: { appendChild },
    });
    vi.stubGlobal("window", { setTimeout });

    triggerBrowserDownload(new Blob(["hello"]), "转写稿.txt");
    vi.advanceTimersByTime(1000);

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(link).toMatchObject({ href: "blob:mock", download: "转写稿.txt" });
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });
});
