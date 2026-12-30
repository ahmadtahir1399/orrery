/**
 * Small, dependency-free color math for the theme system.
 *
 * Palettes are authored in HSL because the CSS tokens are space-separated HSL
 * triplets (`153 60% 53%`) consumed as `hsl(var(--token) / <alpha>)`. Contrast
 * is computed with the WCAG 2.x relative-luminance formula so every generated
 * text pairing can be verified (and repaired) at build time.
 */

export interface Hsl {
  /** Hue in degrees, 0–360. */
  h: number;
  /** Saturation in percent, 0–100. */
  s: number;
  /** Lightness in percent, 0–100. */
  l: number;
}

export function hsl(h: number, s: number, l: number): Hsl {
  return { h: ((h % 360) + 360) % 360, s: clamp(s, 0, 100), l: clamp(l, 0, 100) };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Serialize to the CSS token format: `H S% L%`. */
export function toTriplet(color: Hsl): string {
  return `${round(color.h)} ${round(color.s)}% ${round(color.l)}%`;
}

/** Parse the CSS token format back into an HSL object. */
export function parseTriplet(triplet: string): Hsl {
  const match = /^\s*(-?[\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*$/.exec(triplet);
  if (!match) throw new Error(`Invalid HSL triplet: ${triplet}`);
  return hsl(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function toRgb(color: Hsl): [number, number, number] {
  const s = color.s / 100;
  const l = color.l / 100;
  const k = (n: number) => (n + color.h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function toHex(color: Hsl): string {
  return `#${toRgb(color)
    .map((channel) =>
      Math.round(clamp(channel, 0, 255))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

export function relativeLuminance(color: Hsl): number {
  const [r, g, b] = toRgb(color).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Hsl, b: Hsl): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export function isDark(color: Hsl): boolean {
  return relativeLuminance(color) < 0.18;
}

export function withLightness(color: Hsl, l: number): Hsl {
  return hsl(color.h, color.s, l);
}

export function shiftLightness(color: Hsl, delta: number): Hsl {
  return hsl(color.h, color.s, color.l + delta);
}

/**
 * Move `color` away from the backgrounds (darker on light surfaces, lighter on
 * dark ones) until it reaches `min` contrast against every one of them. Hue
 * and saturation are preserved so the palette keeps its character.
 */
export function ensureContrast(color: Hsl, backgrounds: Hsl[], min: number): Hsl {
  const meets = (candidate: Hsl) =>
    backgrounds.every((background) => contrastRatio(candidate, background) >= min);
  if (meets(color)) return color;

  const averageLuminance =
    backgrounds.reduce((sum, background) => sum + relativeLuminance(background), 0) /
    backgrounds.length;
  const direction = averageLuminance > 0.18 ? -1 : 1;

  let candidate = color;
  for (let step = 0; step < 200; step += 1) {
    candidate = shiftLightness(candidate, direction * 0.5);
    if (meets(candidate)) return candidate;
    if (candidate.l <= 0 || candidate.l >= 100) break;
  }
  return candidate;
}

/**
 * Choose the ink (near-black or white) that reads best on a fill, nudging the
 * fill itself when neither reaches `min`. Returns both so callers keep the
 * pair consistent.
 */
export function pickInk(fill: Hsl, darkInk: Hsl, min = 4.5): { fill: Hsl; ink: Hsl } {
  const white = hsl(0, 0, 100);
  const darkRatio = contrastRatio(fill, darkInk);
  const whiteRatio = contrastRatio(fill, white);
  if (Math.max(darkRatio, whiteRatio) >= min) {
    return { fill, ink: darkRatio >= whiteRatio ? darkInk : white };
  }
  // Neither ink clears the bar: push the fill toward whichever side is closer.
  const ink = darkRatio >= whiteRatio ? darkInk : white;
  let adjusted = fill;
  for (let step = 0; step < 200 && contrastRatio(adjusted, ink) < min; step += 1) {
    adjusted = shiftLightness(adjusted, ink === white ? -0.5 : 0.5);
  }
  return { fill: adjusted, ink };
}
