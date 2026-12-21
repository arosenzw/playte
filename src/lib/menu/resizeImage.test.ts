import { describe, expect, it } from "vitest";
import { fitWithin } from "./resizeImage";

describe("fitWithin", () => {
  it("shrinks the long edge to 2576 and never scales up", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2576, height: 1932 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1932, height: 2576 });
    expect(fitWithin(1200, 800)).toEqual({ width: 1200, height: 800 });
  });
});
