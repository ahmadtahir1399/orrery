/**
 * Theme palettes — the single source of truth for every color token.
 *
 * Twenty complete palettes: ten for light mode, ten for dark mode. A user picks
 * one of each; the color mode (light / dark / system) decides which is on
 * screen. Each palette is built from a handful of seeds (neutral tint, action
 * fill, secondary accent, rail) by `buildPalette`, which derives the full
 * surface ladder and *repairs* every text pairing to WCAG AA. Explicit
 * `overrides` pin exact values where a palette needs them (the Orrery defaults
 * keep their historical tokens byte-for-byte).
 *
 * `themes.generated.css` is produced from this file by
 * `pnpm --filter @orrery/web themes:gen`; a Jest contract fails when the
 * two drift or when any pairing falls below its contrast floor.
 */

import {
  contrastRatio,
  ensureContrast,
  hsl,
  isDark,
  parseTriplet,
  pickInk,
  shiftLightness,
  toHex,
  toTriplet,
  type Hsl,
} from './color';

export type ThemeMode = 'light' | 'dark';

export const LIGHT_THEME_IDS = [
  'orrery-light',
  'porcelain',
  'linen',
  'sage',
  'lavender',
  'blush',
  'glacier',
  'dune',
  'slate',
  'plum',
] as const;

export const DARK_THEME_IDS = [
  'orrery-dark',
  'midnight',
  'obsidian',
  'carbon',
  'ember',
  'fjord',
  'evergreen',
  'nebula',
  'merlot',
  'abyss',
] as const;

export type LightThemeId = (typeof LIGHT_THEME_IDS)[number];
export type DarkThemeId = (typeof DARK_THEME_IDS)[number];
export type ThemeId = LightThemeId | DarkThemeId;

export const DEFAULT_LIGHT_THEME: LightThemeId = 'orrery-light';
export const DEFAULT_DARK_THEME: DarkThemeId = 'orrery-dark';

/** Every color token a palette controls (CSS custom property names minus `--`). */
export const COLOR_TOKENS = [
  // Canvas and elevated surfaces
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'surface',
  'surface-2',
  // Workbench chrome: rail -> context panel -> command bar -> canvas
  'workbench-backdrop',
  'workbench-canvas',
  'chrome',
  'chrome-foreground',
  'context',
  'context-foreground',
  'rail',
  'rail-foreground',
  'rail-foreground-active',
  'rail-hover',
  'rail-selected',
  'rail-border',
  // Primary action
  'primary',
  'primary-foreground',
  'primary-text',
  'primary-emphasis',
  'primary-soft',
  'primary-ring',
  // Secondary accent (ambient light, charts, secondary emphasis)
  'highlight',
  'highlight-foreground',
  'highlight-soft',
  // Neutral interaction
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'state-active',
  'state-selected',
  'state-selected-foreground',
  // Edges and focus
  'border',
  'border-strong',
  'input',
  'ring',
  // Deep band (marketing night sections, terminals, closing CTA)
  'band',
  'band-foreground',
  'band-muted',
  'band-border',
  'band-raised',
  'band-accent',
  // Category accents
  'accent-blue',
  'accent-violet',
  'accent-cyan',
  'accent-emerald',
  'accent-amber',
  'accent-rose',
  'accent-indigo',
  // Status
  'success',
  'success-foreground',
  'success-soft',
  'warning',
  'warning-foreground',
  'warning-soft',
  'destructive',
  'destructive-foreground',
  'destructive-soft',
  'info',
  'info-foreground',
  'info-soft',
  // Ambient light (glass mode orbs and soft background washes)
  'orb-1',
  'orb-2',
  'orb-3',
] as const;

export type ColorToken = (typeof COLOR_TOKENS)[number];

/** Non-color tokens that still differ by palette mode (elevation, glass). */
export const EFFECT_TOKENS = [
  'shadow-xs',
  'shadow-sm',
  'shadow-md',
  'shadow-lg',
  'shadow-glow',
  'surface-highlight',
  'glass-alpha',
  'glass-alpha-strong',
  'glass-blur',
  'glass-saturate',
  'glass-edge',
  'orb-alpha',
] as const;

export type EffectToken = (typeof EFFECT_TOKENS)[number];

export interface ThemePalette {
  id: ThemeId;
  mode: ThemeMode;
  /** Color tokens as HSL triplets (`H S% L%`). */
  colors: Record<ColorToken, string>;
  effects: Record<EffectToken, string>;
  /** Hex swatches for compact previews (meta theme-color, chips). */
  swatches: {
    background: string;
    surface: string;
    rail: string;
    primary: string;
    highlight: string;
  };
}

interface PaletteSeed {
  id: ThemeId;
  mode: ThemeMode;
  /** Hue/saturation of the neutral ladder; `shift` nudges every step's lightness. */
  neutral: { h: number; s: number; shift?: number };
  primary: Hsl;
  highlight: Hsl;
  /** Global rail color; defaults to the darkest step of the neutral ladder. */
  rail?: Hsl;
  orb3?: Hsl;
  overrides?: Partial<Record<ColorToken, string>>;
}

const LIGHT_EFFECTS: Record<EffectToken, string> = {
  'shadow-xs': '0 1px 2px 0 rgb(0 0 0 / 0.04)',
  'shadow-sm': '0 1px 3px 0 rgb(0 0 0 / 0.06), 0 1px 2px -1px rgb(0 0 0 / 0.04)',
  'shadow-md': '0 8px 24px -8px rgb(0 0 0 / 0.08), 0 2px 6px -2px rgb(0 0 0 / 0.04)',
  'shadow-lg': '0 16px 48px -12px rgb(0 0 0 / 0.12), 0 6px 12px -6px rgb(0 0 0 / 0.05)',
  'shadow-glow': '0 0 0 1px hsl(var(--primary) / 0.2), 0 6px 18px -6px rgb(0 0 0 / 0.16)',
  'surface-highlight': 'rgb(255 255 255 / 0.72)',
  'glass-alpha': '0.62',
  'glass-alpha-strong': '0.82',
  'glass-blur': '22px',
  'glass-saturate': '170%',
  'glass-edge': 'rgb(255 255 255 / 0.55)',
  'orb-alpha': '0.42',
};

const DARK_EFFECTS: Record<EffectToken, string> = {
  'shadow-xs': '0 1px 2px 0 rgb(0 0 0 / 0.35)',
  'shadow-sm': '0 1px 3px 0 rgb(0 0 0 / 0.4), 0 1px 2px -1px rgb(0 0 0 / 0.3)',
  'shadow-md': '0 8px 24px -8px rgb(0 0 0 / 0.5), 0 2px 6px -2px rgb(0 0 0 / 0.35)',
  'shadow-lg': '0 16px 48px -12px rgb(0 0 0 / 0.6), 0 6px 12px -6px rgb(0 0 0 / 0.4)',
  'shadow-glow': '0 0 0 1px hsl(var(--primary) / 0.3), 0 8px 24px -6px rgb(0 0 0 / 0.5)',
  'surface-highlight': 'rgb(255 255 255 / 0.045)',
  'glass-alpha': '0.58',
  'glass-alpha-strong': '0.78',
  'glass-blur': '24px',
  'glass-saturate': '150%',
  'glass-edge': 'rgb(255 255 255 / 0.08)',
  'orb-alpha': '0.4',
};

/** Category and status hues, tuned per mode and then contrast-repaired per palette. */
const SEMANTIC_BASE: Record<ThemeMode, Record<string, Hsl>> = {
  light: {
    'accent-blue': hsl(217, 72, 46),
    'accent-violet': hsl(252, 48, 50),
    'accent-cyan': hsl(188, 82, 27),
    'accent-emerald': hsl(155, 100, 24),
    'accent-amber': hsl(30, 92, 31),
    'accent-rose': hsl(352, 72, 44),
    'accent-indigo': hsl(224, 76, 48),
    success: hsl(155, 100, 24),
    warning: hsl(30, 92, 31),
    destructive: hsl(356, 72, 45),
    info: hsl(217, 72, 46),
  },
  dark: {
    'accent-blue': hsl(217, 90, 68),
    'accent-violet': hsl(252, 70, 76),
    'accent-cyan': hsl(186, 66, 56),
    'accent-emerald': hsl(153, 60, 53),
    'accent-amber': hsl(36, 88, 62),
    'accent-rose': hsl(352, 80, 71),
    'accent-indigo': hsl(224, 85, 74),
    success: hsl(153, 60, 53),
    warning: hsl(36, 88, 58),
    destructive: hsl(356, 76, 65),
    info: hsl(217, 90, 68),
  },
};

function softTint(base: Hsl, mode: ThemeMode, background: Hsl): Hsl {
  return mode === 'light'
    ? hsl(base.h, Math.min(base.s, 80), 95)
    : hsl(base.h, Math.min(base.s, 45) * 0.8, background.l + 5);
}

export function buildPalette(seed: PaletteSeed): ThemePalette {
  const { mode } = seed;
  const { h, s } = seed.neutral;
  const shift = seed.neutral.shift ?? 0;
  const n = (l: number, saturation = s) => hsl(h, saturation, Math.min(100, l + shift));
  const light = mode === 'light';

  // Surface ladder
  const background = light ? n(98) : n(11);
  const card = light ? hsl(h, s, Math.min(100, 100 + shift * 0.25)) : n(13);
  const popover = light ? card : n(14);
  const surface = light ? n(97) : n(14.5);
  const surface2 = light ? n(94.5) : n(17);
  const backdrop = light ? n(95) : n(8);
  const canvas = background;
  const chrome = light ? card : n(12);
  const context = light ? n(99) : n(10);
  const secondary = light ? n(94.5) : n(17);
  const muted = secondary;
  const accent = light ? n(93) : n(19);
  const stateActive = light ? n(89.5) : n(22.5);
  const border = light ? n(87.5) : n(18.5);
  const borderStrong = light ? n(78) : n(26);
  const input = light ? n(85) : n(22);

  // Ink
  const inkS = light ? Math.min(s * 0.6, 30) : Math.min(s * 0.5, 12);
  const textSurfaces = [background, card, popover, surface, muted, surface2, accent, context];
  const foreground = ensureContrast(hsl(h, inkS, light ? 9 : 93), textSurfaces, 7);
  const mutedForeground = ensureContrast(
    hsl(h, light ? Math.min(s * 0.4, 18) : Math.min(s * 0.3, 10), light ? 42 : 64),
    textSurfaces,
    4.5
  );
  const contextForeground = ensureContrast(
    hsl(h, inkS, light ? 15 : 88),
    [context, accent, surface2],
    7
  );
  const darkInk = hsl(h, Math.min(s, 30), 8);

  // Primary
  const { fill: primary, ink: primaryForeground } = pickInk(seed.primary, darkInk);
  const primarySoft = light
    ? hsl(primary.h, Math.min(primary.s, 70), 94)
    : hsl(primary.h, Math.min(primary.s, 50) * 0.6, background.l + 5.5);
  const primaryText = ensureContrast(
    primary,
    [background, card, popover, surface, muted, primarySoft, context],
    4.5
  );
  const primaryEmphasis = ensureContrast(primary, [background, card, context], 3);

  // Secondary accent
  const { fill: highlight, ink: highlightForeground } = pickInk(seed.highlight, darkInk);
  const highlightSoft = softTint(highlight, mode, background);

  // Rail
  const rail = seed.rail ?? (light ? hsl(h, Math.min(s, 20), 11) : n(6.5));
  const railIsDark = isDark(rail);
  const railHover = shiftLightness(rail, railIsDark ? 6 : -5);
  const railSelected = shiftLightness(rail, railIsDark ? 10 : -8);
  const railBorder = shiftLightness(rail, railIsDark ? 7 : -9);
  const railForeground = ensureContrast(
    hsl(rail.h, Math.min(rail.s, 18), railIsDark ? 64 : 38),
    [rail, railHover],
    4.5
  );
  const railForegroundActive = ensureContrast(
    hsl(rail.h, Math.min(rail.s, 12), railIsDark ? 98 : 9),
    [rail, railHover, railSelected],
    7
  );

  // Deep band: dark in every palette so night sections read as one family.
  const band = light ? (railIsDark ? rail : hsl(h, Math.min(s, 22), 12)) : n(13.5);
  const bandForeground = ensureContrast(hsl(band.h, Math.min(band.s, 10), 93), [band], 7);
  const bandRaised = shiftLightness(band, 3.5);
  const bandMuted = ensureContrast(hsl(band.h, Math.min(band.s, 10), 64), [band, bandRaised], 4.5);
  const bandBorder = shiftLightness(band, 8);
  const bandAccent = ensureContrast(primary, [band, bandRaised], 4.5);

  // Semantic families
  const semantic: Partial<Record<ColorToken, Hsl>> = {};
  const semanticBase = SEMANTIC_BASE[mode];
  for (const key of [
    'accent-blue',
    'accent-violet',
    'accent-cyan',
    'accent-emerald',
    'accent-amber',
    'accent-rose',
    'accent-indigo',
  ] as const) {
    semantic[key] = ensureContrast(semanticBase[key]!, [background, card, surface2, muted], 4.5);
  }
  for (const key of ['success', 'warning', 'destructive', 'info'] as const) {
    const base = semanticBase[key]!;
    const soft = softTint(base, mode, background);
    const statusInk = hsl(base.h, 45, 9);
    // The status color is both a text color (on surfaces and its soft tint)
    // and a button fill (under its ink), so repair both pairings in turn.
    const text = ensureContrast(base, [background, card, soft, muted], 4.5);
    const { fill, ink } = pickInk(text, statusInk);
    semantic[key] = ensureContrast(fill, [background, card, soft, muted], 4.5);
    semantic[`${key}-foreground` as ColorToken] =
      contrastRatio(semantic[key]!, ink) >= 4.5 ? ink : pickInk(semantic[key]!, statusInk).ink;
    semantic[`${key}-soft` as ColorToken] = soft;
  }

  const colors: Record<ColorToken, Hsl> = {
    background,
    foreground,
    card,
    'card-foreground': foreground,
    popover,
    'popover-foreground': foreground,
    surface,
    'surface-2': surface2,
    'workbench-backdrop': backdrop,
    'workbench-canvas': canvas,
    chrome,
    'chrome-foreground': foreground,
    context,
    'context-foreground': contextForeground,
    rail,
    'rail-foreground': railForeground,
    'rail-foreground-active': railForegroundActive,
    'rail-hover': railHover,
    'rail-selected': railSelected,
    'rail-border': railBorder,
    primary,
    'primary-foreground': primaryForeground,
    'primary-text': primaryText,
    'primary-emphasis': primaryEmphasis,
    'primary-soft': primarySoft,
    'primary-ring': primaryEmphasis,
    highlight,
    'highlight-foreground': highlightForeground,
    'highlight-soft': highlightSoft,
    secondary,
    'secondary-foreground': foreground,
    muted,
    'muted-foreground': mutedForeground,
    accent,
    'accent-foreground': foreground,
    'state-active': stateActive,
    'state-selected': primarySoft,
    'state-selected-foreground': primaryText,
    border,
    'border-strong': borderStrong,
    input,
    ring: primaryEmphasis,
    band,
    'band-foreground': bandForeground,
    'band-muted': bandMuted,
    'band-border': bandBorder,
    'band-raised': bandRaised,
    'band-accent': bandAccent,
    ...(semantic as Record<string, Hsl>),
    'orb-1': primary,
    'orb-2': highlight,
    'orb-3': seed.orb3 ?? hsl(highlight.h + 48, Math.min(highlight.s, 70), light ? 68 : 52),
  } as Record<ColorToken, Hsl>;

  const triplets = Object.fromEntries(
    COLOR_TOKENS.map((token) => [token, seed.overrides?.[token] ?? toTriplet(colors[token])])
  ) as Record<ColorToken, string>;

  return {
    id: seed.id,
    mode,
    colors: triplets,
    effects: light ? LIGHT_EFFECTS : DARK_EFFECTS,
    swatches: {
      background: toHex(parseTriplet(triplets.background)),
      surface: toHex(parseTriplet(triplets.card)),
      rail: toHex(parseTriplet(triplets.rail)),
      primary: toHex(parseTriplet(triplets.primary)),
      highlight: toHex(parseTriplet(triplets.highlight)),
    },
  };
}

/**
 * The historical Orrery tokens (Supabase-inspired neutrals + emerald). Pinned
 * so the default look is unchanged by the palette builder.
 */
const ORRERY_LIGHT_TOKENS: Partial<Record<ColorToken, string>> = {
  background: '0 0% 98%',
  foreground: '0 0% 9%',
  card: '0 0% 100%',
  'card-foreground': '0 0% 9%',
  popover: '0 0% 100%',
  'popover-foreground': '0 0% 9%',
  surface: '0 0% 97%',
  'surface-2': '0 0% 94.5%',
  'workbench-backdrop': '0 0% 95%',
  'workbench-canvas': '0 0% 98%',
  chrome: '0 0% 100%',
  'chrome-foreground': '0 0% 9%',
  context: '0 0% 99%',
  'context-foreground': '0 0% 15%',
  rail: '0 0% 11%',
  'rail-foreground': '0 0% 64%',
  primary: '153 60% 53%',
  'primary-foreground': '0 0% 9%',
  'primary-text': '155 100% 24%',
  'primary-emphasis': '153 65% 36%',
  'primary-soft': '150 60% 94%',
  'primary-ring': '153 65% 36%',
  secondary: '0 0% 94.5%',
  'secondary-foreground': '0 0% 12%',
  muted: '0 0% 94.5%',
  'muted-foreground': '0 0% 42%',
  accent: '0 0% 93%',
  'accent-foreground': '0 0% 12%',
  border: '0 0% 87.5%',
  'border-strong': '0 0% 78%',
  input: '0 0% 85%',
  ring: '153 65% 36%',
  success: '155 100% 24%',
  'success-foreground': '0 0% 100%',
  'success-soft': '150 60% 94%',
  warning: '30 92% 31%',
  'warning-foreground': '0 0% 100%',
  'warning-soft': '38 90% 94%',
  destructive: '356 72% 45%',
  'destructive-foreground': '0 0% 100%',
  'destructive-soft': '356 80% 96%',
  info: '217 72% 46%',
  'info-foreground': '0 0% 100%',
  'info-soft': '214 80% 95%',
};

const ORRERY_DARK_TOKENS: Partial<Record<ColorToken, string>> = {
  background: '0 0% 11%',
  foreground: '0 0% 93%',
  card: '0 0% 13%',
  'card-foreground': '0 0% 93%',
  popover: '0 0% 14%',
  'popover-foreground': '0 0% 93%',
  surface: '0 0% 14.5%',
  'surface-2': '0 0% 17%',
  'workbench-backdrop': '0 0% 8%',
  'workbench-canvas': '0 0% 11%',
  chrome: '0 0% 12%',
  'chrome-foreground': '0 0% 93%',
  context: '0 0% 10%',
  'context-foreground': '0 0% 88%',
  rail: '0 0% 6.5%',
  'rail-foreground': '0 0% 62%',
  primary: '153 60% 53%',
  'primary-foreground': '0 0% 9%',
  'primary-text': '153 60% 53%',
  'primary-emphasis': '153 60% 53%',
  'primary-soft': '153 30% 16%',
  'primary-ring': '153 60% 53%',
  secondary: '0 0% 17%',
  'secondary-foreground': '0 0% 93%',
  muted: '0 0% 17%',
  'muted-foreground': '0 0% 64%',
  accent: '0 0% 19%',
  'accent-foreground': '0 0% 93%',
  border: '0 0% 18%',
  'border-strong': '0 0% 25%',
  input: '0 0% 21%',
  ring: '153 60% 53%',
  success: '153 60% 53%',
  'success-foreground': '0 0% 9%',
  'success-soft': '153 30% 16%',
  warning: '36 88% 58%',
  'warning-foreground': '28 45% 10%',
  'warning-soft': '36 40% 15%',
  destructive: '356 76% 65%',
  'destructive-foreground': '356 55% 8%',
  'destructive-soft': '356 35% 17%',
  info: '217 90% 68%',
  'info-foreground': '217 45% 10%',
  'info-soft': '217 40% 17%',
};

const SEEDS: PaletteSeed[] = [
  // ── Light ────────────────────────────────────────────────────────────────
  {
    id: 'orrery-light',
    mode: 'light',
    neutral: { h: 0, s: 0 },
    primary: hsl(153, 60, 53),
    highlight: hsl(188, 70, 42),
    overrides: ORRERY_LIGHT_TOKENS,
  },
  {
    // Cool porcelain white, restrained blue, a light rail — desktop-tool calm.
    id: 'porcelain',
    mode: 'light',
    neutral: { h: 214, s: 24 },
    primary: hsl(212, 92, 45),
    highlight: hsl(262, 60, 62),
    rail: hsl(214, 28, 94),
  },
  {
    // Warm paper and terracotta, an editorial reading surface.
    id: 'linen',
    mode: 'light',
    neutral: { h: 38, s: 30, shift: -1 },
    primary: hsl(16, 62, 48),
    highlight: hsl(36, 80, 52),
    rail: hsl(30, 12, 14),
  },
  {
    id: 'sage',
    mode: 'light',
    neutral: { h: 110, s: 12, shift: -0.5 },
    primary: hsl(152, 48, 32),
    highlight: hsl(84, 45, 48),
    rail: hsl(150, 22, 15),
  },
  {
    id: 'lavender',
    mode: 'light',
    neutral: { h: 255, s: 32 },
    primary: hsl(258, 68, 56),
    highlight: hsl(300, 58, 62),
    rail: hsl(258, 28, 17),
  },
  {
    id: 'blush',
    mode: 'light',
    neutral: { h: 345, s: 30 },
    primary: hsl(342, 74, 48),
    highlight: hsl(18, 85, 62),
    rail: hsl(340, 22, 16),
  },
  {
    id: 'glacier',
    mode: 'light',
    neutral: { h: 196, s: 36 },
    primary: hsl(190, 86, 32),
    highlight: hsl(220, 75, 60),
    rail: hsl(198, 42, 15),
  },
  {
    // Sun-bleached sand with an ochre fill that carries dark ink.
    id: 'dune',
    mode: 'light',
    neutral: { h: 36, s: 36, shift: -1.5 },
    primary: hsl(34, 92, 46),
    highlight: hsl(12, 72, 56),
    rail: hsl(28, 24, 14),
  },
  {
    id: 'slate',
    mode: 'light',
    neutral: { h: 220, s: 14 },
    primary: hsl(234, 68, 56),
    highlight: hsl(190, 70, 46),
    rail: hsl(222, 24, 14),
  },
  {
    // Light workspace under a deep aubergine sidebar.
    id: 'plum',
    mode: 'light',
    neutral: { h: 290, s: 14 },
    primary: hsl(292, 52, 40),
    highlight: hsl(330, 68, 58),
    rail: hsl(290, 42, 19),
  },
  // ── Dark ─────────────────────────────────────────────────────────────────
  {
    id: 'orrery-dark',
    mode: 'dark',
    neutral: { h: 0, s: 0 },
    primary: hsl(153, 60, 53),
    highlight: hsl(186, 66, 50),
    overrides: ORRERY_DARK_TOKENS,
  },
  {
    // Deep blue-violet night with a soft periwinkle action.
    id: 'midnight',
    mode: 'dark',
    neutral: { h: 230, s: 24, shift: 1 },
    primary: hsl(235, 86, 68),
    highlight: hsl(282, 72, 70),
  },
  {
    // OLED black, monochrome: a white action fill and nothing else.
    id: 'obsidian',
    mode: 'dark',
    neutral: { h: 0, s: 0, shift: -6 },
    primary: hsl(0, 0, 94),
    highlight: hsl(220, 10, 62),
    orb3: hsl(0, 0, 40),
  },
  {
    // Dimmed graphite with a clear blue — long-session comfort.
    id: 'carbon',
    mode: 'dark',
    neutral: { h: 215, s: 14, shift: 4 },
    primary: hsl(212, 88, 64),
    highlight: hsl(140, 46, 54),
  },
  {
    id: 'ember',
    mode: 'dark',
    neutral: { h: 24, s: 12, shift: 0.5 },
    primary: hsl(22, 90, 60),
    highlight: hsl(42, 88, 58),
  },
  {
    // Arctic blue-grey with frost cyan.
    id: 'fjord',
    mode: 'dark',
    neutral: { h: 220, s: 17, shift: 7 },
    primary: hsl(193, 46, 64),
    highlight: hsl(212, 36, 66),
  },
  {
    id: 'evergreen',
    mode: 'dark',
    neutral: { h: 160, s: 20, shift: -1.5 },
    primary: hsl(158, 62, 52),
    highlight: hsl(88, 48, 56),
  },
  {
    id: 'nebula',
    mode: 'dark',
    neutral: { h: 266, s: 26 },
    primary: hsl(268, 84, 74),
    highlight: hsl(322, 78, 70),
  },
  {
    id: 'merlot',
    mode: 'dark',
    neutral: { h: 345, s: 20, shift: -0.5 },
    primary: hsl(346, 84, 70),
    highlight: hsl(20, 84, 66),
  },
  {
    id: 'abyss',
    mode: 'dark',
    neutral: { h: 202, s: 36, shift: -1.5 },
    primary: hsl(176, 68, 48),
    highlight: hsl(205, 84, 64),
  },
];

export const THEME_PALETTES: Record<ThemeId, ThemePalette> = Object.fromEntries(
  SEEDS.map((seed) => [seed.id, buildPalette(seed)])
) as Record<ThemeId, ThemePalette>;

export const LIGHT_PALETTES: ThemePalette[] = LIGHT_THEME_IDS.map((id) => THEME_PALETTES[id]);
export const DARK_PALETTES: ThemePalette[] = DARK_THEME_IDS.map((id) => THEME_PALETTES[id]);

export function isLightThemeId(value: unknown): value is LightThemeId {
  return typeof value === 'string' && (LIGHT_THEME_IDS as readonly string[]).includes(value);
}

export function isDarkThemeId(value: unknown): value is DarkThemeId {
  return typeof value === 'string' && (DARK_THEME_IDS as readonly string[]).includes(value);
}

/**
 * The retired accent-only themes map to the closest light/dark pair so users
 * who picked one keep a recognisable look after the upgrade.
 */
export const LEGACY_COLOR_THEME_MAP: Record<string, { light: LightThemeId; dark: DarkThemeId }> = {
  default: { light: 'orrery-light', dark: 'orrery-dark' },
  ocean: { light: 'glacier', dark: 'abyss' },
  forest: { light: 'sage', dark: 'evergreen' },
  sunset: { light: 'dune', dark: 'ember' },
  purple: { light: 'lavender', dark: 'nebula' },
  rose: { light: 'blush', dark: 'merlot' },
};

/** Text pairings every palette must satisfy (foreground, background, minimum ratio). */
export const CONTRAST_PAIRS: Array<[ColorToken, ColorToken, number]> = [
  ['foreground', 'background', 7],
  ['foreground', 'card', 7],
  ['foreground', 'popover', 7],
  ['foreground', 'accent', 4.5],
  ['muted-foreground', 'background', 4.5],
  ['muted-foreground', 'card', 4.5],
  ['muted-foreground', 'muted', 4.5],
  ['muted-foreground', 'surface-2', 4.5],
  ['context-foreground', 'context', 4.5],
  ['chrome-foreground', 'chrome', 4.5],
  ['rail-foreground', 'rail', 4.5],
  ['rail-foreground', 'rail-hover', 4.5],
  ['rail-foreground-active', 'rail-selected', 4.5],
  ['primary-foreground', 'primary', 4.5],
  ['primary-text', 'background', 4.5],
  ['primary-text', 'card', 4.5],
  ['primary-text', 'primary-soft', 4.5],
  ['state-selected-foreground', 'state-selected', 4.5],
  ['highlight-foreground', 'highlight', 4.5],
  ['band-foreground', 'band', 4.5],
  ['band-muted', 'band', 4.5],
  ['band-muted', 'band-raised', 4.5],
  ['band-accent', 'band', 4.5],
  ['band-accent', 'band-raised', 4.5],
  ['success', 'card', 4.5],
  ['success', 'success-soft', 4.5],
  ['success-foreground', 'success', 4.5],
  ['warning', 'card', 4.5],
  ['warning', 'warning-soft', 4.5],
  ['warning-foreground', 'warning', 4.5],
  ['destructive', 'card', 4.5],
  ['destructive', 'destructive-soft', 4.5],
  ['destructive-foreground', 'destructive', 4.5],
  ['info', 'card', 4.5],
  ['info', 'info-soft', 4.5],
  ['info-foreground', 'info', 4.5],
  ['accent-blue', 'card', 4.5],
  ['accent-violet', 'card', 4.5],
  ['accent-cyan', 'card', 4.5],
  ['accent-emerald', 'card', 4.5],
  ['accent-amber', 'card', 4.5],
  ['accent-rose', 'card', 4.5],
  ['accent-indigo', 'card', 4.5],
  // Non-text UI (focus rings, emphasized borders): WCAG 1.4.11 asks for 3:1.
  ['ring', 'background', 3],
  ['primary-emphasis', 'card', 3],
];

export function paletteContrast(palette: ThemePalette, fg: ColorToken, bg: ColorToken): number {
  return contrastRatio(parseTriplet(palette.colors[fg]), parseTriplet(palette.colors[bg]));
}
