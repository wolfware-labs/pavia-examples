type Color = { red: number; green: number; blue: number; alpha: number };

function parseColor(value: string): Color {
  const match = /^rgb(a?)\((\d+),\s*(\d+),\s*(\d+)(?:,\s*(\d+(?:\.\d+)?))?\)$/.exec(value);
  if (match && (match[1] === "a") === (match[5] !== undefined)) {
    const red = Number(match[2]);
    const green = Number(match[3]);
    const blue = Number(match[4]);
    const alpha = Number(match[5] ?? 1);
    if (Math.max(red, green, blue) <= 255 && alpha <= 1) return { red, green, blue, alpha };
  }
  throw new Error("Unsupported computed color: " + value);
}

function over(top: Color, opaque: Color): Color {
  const blend = (front: number, back: number) => front * top.alpha + back * (1 - top.alpha);
  return {
    red: blend(top.red, opaque.red),
    green: blend(top.green, opaque.green),
    blue: blend(top.blue, opaque.blue),
    alpha: 1,
  };
}

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance({ red, green, blue }: Color): number {
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/**
 * WCAG contrast from computed colors, with backgrounds ordered from the element to the root.
 * Throws for unsupported colors or if no opaque background backs the element.
 */
export function contrastRatio(foreground: string, backgrounds: readonly string[]): number {
  const layers: Color[] = [];
  for (const value of backgrounds) {
    const layer = parseColor(value);
    if (layer.alpha === 1) {
      const background = layers.reduceRight((back, front) => over(front, back), layer);
      const a = luminance(over(parseColor(foreground), background));
      const b = luminance(background);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }
    if (layer.alpha > 0) layers.push(layer);
  }
  throw new Error("Expected an opaque background");
}
