/**
 * @jest-environment node
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildThemeCss } from '../css';
import {
  COLOR_TOKENS,
  CONTRAST_PAIRS,
  DARK_PALETTES,
  DARK_THEME_IDS,
  LEGACY_COLOR_THEME_MAP,
  LIGHT_PALETTES,
  LIGHT_THEME_IDS,
  THEME_PALETTES,
  isDarkThemeId,
  isLightThemeId,
  paletteContrast,
} from '../palettes';
import { parseTriplet, relativeLuminance } from '../color';

describe('theme palettes', () => {
  it('ships ten light and ten dark palettes', () => {
    expect(LIGHT_PALETTES).toHaveLength(10);
    expect(DARK_PALETTES).toHaveLength(10);
    expect(new Set([...LIGHT_THEME_IDS, ...DARK_THEME_IDS]).size).toBe(20);
    LIGHT_PALETTES.forEach((palette) => expect(palette.mode).toBe('light'));
    DARK_PALETTES.forEach((palette) => expect(palette.mode).toBe('dark'));
  });

  it('defines every color token as a valid HSL triplet', () => {
    for (const palette of Object.values(THEME_PALETTES)) {
      for (const token of COLOR_TOKENS) {
        expect(() => parseTriplet(palette.colors[token])).not.toThrow();
      }
    }
  });

  it('keeps light canvases light and dark canvases dark', () => {
    LIGHT_PALETTES.forEach((palette) =>
      expect(relativeLuminance(parseTriplet(palette.colors.background))).toBeGreaterThan(0.75)
    );
    DARK_PALETTES.forEach((palette) =>
      expect(relativeLuminance(parseTriplet(palette.colors.background))).toBeLessThan(0.05)
    );
  });

  it.each(Object.values(THEME_PALETTES).map((palette) => [palette.id, palette] as const))(
    '%s meets every WCAG contrast floor',
    (_id, palette) => {
      const failures = CONTRAST_PAIRS.flatMap(([fg, bg, min]) => {
        const ratio = paletteContrast(palette, fg, bg);
        return ratio + 1e-6 >= min ? [] : [`${fg} on ${bg}: ${ratio.toFixed(2)} < ${min}`];
      });
      expect(failures).toEqual([]);
    }
  );

  it('maps every retired accent theme to a valid light/dark pair', () => {
    for (const pair of Object.values(LEGACY_COLOR_THEME_MAP)) {
      expect(isLightThemeId(pair.light)).toBe(true);
      expect(isDarkThemeId(pair.dark)).toBe(true);
    }
  });

  it('keeps themes.generated.css in sync with the palette source', () => {
    const generated = readFileSync(
      resolve(__dirname, '../../../app/themes.generated.css'),
      'utf8'
    ).replace(/\r\n/g, '\n');
    expect(generated).toBe(buildThemeCss());
  });
});
