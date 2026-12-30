import {
  COLOR_TOKENS,
  DARK_THEME_IDS,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  EFFECT_TOKENS,
  LIGHT_THEME_IDS,
  THEME_PALETTES,
  type ThemeId,
} from './palettes';

/**
 * Selector that activates a palette.
 *
 * - The defaults live on `:root` / `.dark`, so pages render correctly before
 *   any preference is known.
 * - Other palettes activate from `<html data-light-theme>` / `data-dark-theme>`
 *   together with the next-themes `dark` class, so switching the color mode is
 *   a pure class change and "system" mode keeps working without JavaScript.
 * - `[data-theme-scope]` paints any subtree with a palette regardless of the
 *   active mode; Settings uses it for live, token-accurate previews.
 *
 * Root selectors are wrapped in `:where()` (zero specificity) so source order
 * alone picks the palette, and visual styles such as `[data-visual='minimal']`
 * can override effect tokens with an ordinary attribute selector.
 */
export function paletteSelector(id: ThemeId): string {
  const scope = `[data-theme-scope='${id}']`;
  if (id === DEFAULT_LIGHT_THEME) return `:where(:root),\n${scope}`;
  if (id === DEFAULT_DARK_THEME) return `:where(.dark),\n${scope}`;
  const palette = THEME_PALETTES[id];
  return palette.mode === 'light'
    ? `:where(html:not(.dark)[data-light-theme='${id}']),\n${scope}`
    : `:where(html.dark[data-dark-theme='${id}']),\n${scope}`;
}

export function buildThemeCss(): string {
  const header = [
    '/* ============================================================================',
    '   GENERATED FILE — do not edit by hand.',
    '   Source: src/lib/theme/palettes.ts',
    '   Regenerate: pnpm --filter @orrery/web themes:gen',
    '   ============================================================================ */',
    '',
  ].join('\n');

  const blocks = [...LIGHT_THEME_IDS, ...DARK_THEME_IDS].map((id) => {
    const palette = THEME_PALETTES[id];
    const lines = [
      `  color-scheme: ${palette.mode};`,
      ...COLOR_TOKENS.map((token) => `  --${token}: ${palette.colors[token]};`),
      ...EFFECT_TOKENS.map((token) => `  --${token}: ${palette.effects[token]};`),
    ];
    return `/* ${id} (${palette.mode}) */\n${paletteSelector(id)} {\n${lines.join('\n')}\n}\n`;
  });

  return `${header}\n${blocks.join('\n')}`;
}
