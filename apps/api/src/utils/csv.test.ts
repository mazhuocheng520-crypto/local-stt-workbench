import { describe, expect, it } from "vitest";
import { escapeCsvCell } from "./csv.js";

describe("csv utils", () => {
  it("escapes quotes and prefixes formula-like cells", () => {
    expect(escapeCsvCell('a"b')).toBe('"a""b"');
    expect(escapeCsvCell("=danger")).toBe('"\'=danger"');
  });
});
