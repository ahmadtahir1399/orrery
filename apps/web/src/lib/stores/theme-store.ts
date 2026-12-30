'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  LEGACY_COLOR_THEME_MAP,
  isDarkThemeId,
  isLightThemeId,
  type DarkThemeId,
  type LightThemeId,
} from '@/lib/theme/palettes';

export type { DarkThemeId, LightThemeId } from '@/lib/theme/palettes';

/**
 * Surface style. `modern` is the default Solid style; `glass` is the opt-in
 * Glass Mode (translucent, blurred surfaces over ambient light); `minimal`
 * flattens elevation and geometry.
 */
export type VisualStyle = 'modern' | 'minimal' | 'glass';
export type InterfaceFont = 'figtree' | 'brand';

export interface ServerAppearanceSettings {
  lightTheme?: string | null;
  darkTheme?: string | null;
  /** Retired accent-only theme; used only to derive a pair for old rows. */
  colorTheme?: string | null;
  visualStyle?: VisualStyle | string | null;
  interfaceFont?: InterfaceFont | string | null;
  animationsEnabled?: boolean | null;
  gradientsEnabled?: boolean | null;
}

interface ThemeState {
  lightTheme: LightThemeId;
  darkTheme: DarkThemeId;
  visualStyle: VisualStyle;
  interfaceFont: InterfaceFont;
  enableAnimations: boolean;
  enableGradients: boolean;
  hydrated: boolean;
  setLightTheme: (theme: LightThemeId) => void;
  setDarkTheme: (theme: DarkThemeId) => void;
  setVisualStyle: (style: VisualStyle) => void;
  setInterfaceFont: (font: InterfaceFont) => void;
  setEnableAnimations: (enabled: boolean) => void;
  setEnableGradients: (enabled: boolean) => void;
  setHydrated: (hydrated: boolean) => void;
  hydrateFromServer: (settings: ServerAppearanceSettings) => void;
  reset: () => void;
}

export const THEME_STORAGE_KEY = 'orrery-theme';

const VALID_VISUAL_STYLES: VisualStyle[] = ['modern', 'minimal', 'glass'];
const VALID_INTERFACE_FONTS: InterfaceFont[] = ['figtree', 'brand'];

export function isVisualStyle(value: unknown): value is VisualStyle {
  return typeof value === 'string' && (VALID_VISUAL_STYLES as string[]).includes(value);
}

/**
 * Resolve a stored or server-provided font id. `ibm` was the retired IBM Plex
 * default; it maps to the current default so existing users move with it.
 */
export function normalizeInterfaceFont(value: unknown): InterfaceFont | null {
  if (value === 'ibm') return 'figtree';
  return typeof value === 'string' && (VALID_INTERFACE_FONTS as string[]).includes(value)
    ? (value as InterfaceFont)
    : null;
}

/**
 * Resolve the light/dark palette pair from explicit ids, falling back to the
 * pair a retired accent-only `colorTheme` maps to.
 */
export function resolveThemePair(input: {
  lightTheme?: unknown;
  darkTheme?: unknown;
  colorTheme?: unknown;
}): { lightTheme: LightThemeId | null; darkTheme: DarkThemeId | null } {
  const legacy =
    typeof input.colorTheme === 'string' ? LEGACY_COLOR_THEME_MAP[input.colorTheme] : undefined;
  return {
    lightTheme: isLightThemeId(input.lightTheme) ? input.lightTheme : (legacy?.light ?? null),
    darkTheme: isDarkThemeId(input.darkTheme) ? input.darkTheme : (legacy?.dark ?? null),
  };
}

const INTERFACE_FONT_STACKS: Record<InterfaceFont, { sans: string; mono: string }> = {
  figtree: {
    sans: "'Figtree', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, monospace",
  },
  brand: {
    sans: "'Plus Jakarta Sans'",
    mono: "'JetBrains Mono'",
  },
};

function applyInterfaceFont(font: InterfaceFont) {
  if (typeof document === 'undefined') return;
  const stack = INTERFACE_FONT_STACKS[font] ?? INTERFACE_FONT_STACKS.figtree;
  const root = document.documentElement;
  root.setAttribute('data-interface-font', font);
  root.style.setProperty('--app-font-sans', stack.sans);
  root.style.setProperty('--app-font-mono', stack.mono);
}

const defaultState = {
  lightTheme: DEFAULT_LIGHT_THEME as LightThemeId,
  darkTheme: DEFAULT_DARK_THEME as DarkThemeId,
  visualStyle: 'modern' as VisualStyle,
  interfaceFont: 'figtree' as InterfaceFont,
  enableAnimations: true,
  enableGradients: true,
  hydrated: false,
};

export const DEFAULT_APPEARANCE_STATE = defaultState;

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      ...defaultState,
      setLightTheme: (theme) => set({ lightTheme: theme }),
      setDarkTheme: (theme) => set({ darkTheme: theme }),
      setVisualStyle: (style) => set({ visualStyle: style }),
      setInterfaceFont: (font) => {
        applyInterfaceFont(font);
        set({ interfaceFont: font });
      },
      setEnableAnimations: (enabled) => set({ enableAnimations: enabled }),
      setEnableGradients: (enabled) => set({ enableGradients: enabled }),
      setHydrated: (hydrated) => set({ hydrated }),
      hydrateFromServer: (settings) => {
        // Server wins on load, but only apply fields that are actually present
        // and valid — unknown/null fields leave the existing local value alone
        // so a partial server row doesn't wipe user choices.
        const patch: Partial<ThemeState> = {};
        const pair = resolveThemePair(settings);
        if (pair.lightTheme) patch.lightTheme = pair.lightTheme;
        if (pair.darkTheme) patch.darkTheme = pair.darkTheme;
        if (isVisualStyle(settings.visualStyle)) {
          patch.visualStyle = settings.visualStyle;
        }
        const serverFont = normalizeInterfaceFont(settings.interfaceFont);
        if (serverFont) {
          patch.interfaceFont = serverFont;
          applyInterfaceFont(serverFont);
        }
        if (typeof settings.animationsEnabled === 'boolean') {
          patch.enableAnimations = settings.animationsEnabled;
        }
        if (typeof settings.gradientsEnabled === 'boolean') {
          patch.enableGradients = settings.gradientsEnabled;
        }
        set(patch);
      },
      reset: () => {
        applyInterfaceFont(defaultState.interfaceFont);
        set({ ...defaultState, hydrated: true });
      },
    }),
    {
      name: THEME_STORAGE_KEY,
      // v1: IBM Plex (`ibm`) retired in favour of Figtree as the default face.
      // v2: accent-only `colorTheme` replaced by complete light/dark palettes.
      version: 2,
      migrate: (persisted) => {
        const state = (persisted ?? {}) as Partial<ThemeState> & {
          interfaceFont?: unknown;
          colorTheme?: unknown;
        };
        const pair = resolveThemePair(state);
        const { colorTheme: _legacy, ...rest } = state;
        void _legacy;
        return {
          ...rest,
          lightTheme: pair.lightTheme ?? defaultState.lightTheme,
          darkTheme: pair.darkTheme ?? defaultState.darkTheme,
          visualStyle: isVisualStyle(state.visualStyle)
            ? state.visualStyle
            : defaultState.visualStyle,
          interfaceFont: normalizeInterfaceFont(state.interfaceFont) ?? defaultState.interfaceFont,
        } as ThemeState;
      },
      partialize: (state) => ({
        lightTheme: state.lightTheme,
        darkTheme: state.darkTheme,
        visualStyle: state.visualStyle,
        interfaceFont: state.interfaceFont,
        enableAnimations: state.enableAnimations,
        enableGradients: state.enableGradients,
      }),
      skipHydration: false,
      onRehydrateStorage: () => (state) => {
        if (state) {
          const font = normalizeInterfaceFont(state.interfaceFont) ?? defaultState.interfaceFont;
          applyInterfaceFont(font);
          if (font !== state.interfaceFont) {
            state.setInterfaceFont(font);
          }
          state.setHydrated(true);
        }
      },
    }
  )
);
