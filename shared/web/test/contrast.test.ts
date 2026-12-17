import { describe, expect, it } from "vitest";
import { contrastRatio } from "examples-page/testing/contrast";

const black = "rgb(0, 0, 0)";
const white = "rgb(255, 255, 255)";
const accent = "rgb(32, 90, 202)";
const transparent = "rgba(0, 0, 0, 0)";
const halfBlack = "rgba(0, 0, 0, 0.5)";

describe("contrastRatio", () => {
  it("gives black on white the maximum ratio", () => {
    expect(contrastRatio(black, [white])).toBe(21);
  });

  it("gives identical colors the minimum ratio", () => {
    expect(contrastRatio(accent, [accent])).toBe(1);
  });

  it("measures the primary button's blue against white in either order", () => {
    expect(contrastRatio(accent, [white])).toBeCloseTo(6.22, 2);
    expect(contrastRatio(white, [accent])).toBeCloseTo(6.22, 2);
  });

  it("composites a translucent foreground over the background", () => {
    expect(contrastRatio(halfBlack, [white])).toBeCloseTo(3.98, 2);
  });

  it("looks through transparent backgrounds and stops at the first opaque layer", () => {
    expect(contrastRatio(black, [transparent, white, black])).toBe(21);
  });

  it("composites translucent backgrounds from the opaque surface up", () => {
    expect(contrastRatio(white, [halfBlack, transparent, white])).toBeCloseTo(3.98, 2);
  });

  it("requires an opaque background", () => {
    expect(() => contrastRatio(black, [transparent, halfBlack])).toThrow("opaque");
  });

  it.each(["color(srgb 1 0 0)", "red", "rgb(256, 0, 0)", "rgba(0, 0, 0, 2)"])("refuses %s", (color) => {
    expect(() => contrastRatio(color, [white])).toThrow(color);
    expect(() => contrastRatio(black, [color])).toThrow(color);
  });
});
