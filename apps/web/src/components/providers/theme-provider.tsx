'use client';

import * as React from 'react';
import { flushSync } from 'react-dom';
import { useSession } from 'next-auth/react';
import { useQuery } from '@tanstack/react-query';
import { ThemeProvider as NextThemesProvider, useTheme } from 'next-themes';
import { useThemeStore, type VisualStyle } from '@/lib/stores/theme-store';
import {
  THEME_PALETTES,
  type DarkThemeId,
  type LightThemeId,
  type ThemeId,
  type ThemePalette,
} from '@/lib/theme/palettes';

/**
 * Global theme provider.
 *
 * Two independent preferences drive the look:
 *   1. Color mode — light / dark / system — owned by next-themes (the `dark`
 *      class on <html>, stored under `orrery-color-mode`).
 *   2. Appearance — a light palette, a dark palette, a visual style (Solid /
 *      Glass / Minimal), font, motion, and ambient gradients — owned by the
 *      persisted Zustand store and written to <html data-*> attributes.
 *
 * CSS (`themes.generated.css` + `globals.css`) resolves every token from those
 * attributes, so switching is instant and never reloads. The root layout's
 * inline script applies the same attributes before first paint.
 */

export type ColorMode = 'light' | 'dark' | 'system';

export interface AppThemeContextValue {
  /** The stored color-mode preference. */
  mode: ColorMode;
  /** What is on screen right now (system resolved). */
  resolvedMode: 'light' | 'dark';
  lightTheme: LightThemeId;
  darkTheme: DarkThemeId;
  /** The palette currently on screen. */
  activeTheme: ThemeId;
  activePalette: ThemePalette;
  visualStyle: VisualStyle;
  isGlass: boolean;
  setMode: (mode: ColorMode) => void;
  setLightTheme: (theme: LightThemeId) => void;
  setDarkTheme: (theme: DarkThemeId) => void;
  setVisualStyle: (style: VisualStyle) => void;
}

const AppThemeContext = React.createContext<AppThemeContextValue | null>(null);

export const COLOR_MODE_STORAGE_KEY = 'orrery-color-mode';

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolveMode(mode: ColorMode): 'light' | 'dark' {
  if (mode === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return mode;
}

interface AppearanceAttributes {
  lightTheme: LightThemeId;
  darkTheme: DarkThemeId;
  visualStyle: VisualStyle;
  enableAnimations: boolean;
  enableGradients: boolean;
}

/** Write the appearance attributes <html> is styled from. Idempotent. */
export function applyAppearanceAttributes(attrs: AppearanceAttributes) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-light-theme', attrs.lightTheme);
  root.setAttribute('data-dark-theme', attrs.darkTheme);
  root.setAttribute('data-visual', attrs.visualStyle);
  root.setAttribute('data-animations', String(attrs.enableAnimations));
  root.setAttribute('data-gradients', String(attrs.enableGradients));
}

/** Mirror next-themes' class strategy so a mode change can paint synchronously. */
function applyModeClass(resolved: 'light' | 'dark') {
  const root = document.documentElement;
  root.classList.remove('light', 'dark');
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
}

function syncThemeColorMeta(palette: ThemePalette) {
  document
    .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute('content', palette.swatches.background));
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => unknown;
};

/**
 * Run a theme change with a short crossfade. Uses the View Transitions API
 * when available (one composited snapshot fade), otherwise tweens colors for
 * a beat. Reduced motion and the animations switch make it instant.
 */
export function runThemeTransition(update: () => void) {
  if (typeof document === 'undefined') {
    update();
    return;
  }
  const root = document.documentElement;
  const reduceMotion =
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    root.getAttribute('data-animations') === 'false';
  if (reduceMotion) {
    update();
    return;
  }
  const doc = document as ViewTransitionDocument;
  if (typeof doc.startViewTransition === 'function') {
    doc.startViewTransition(() => flushSync(update));
    return;
  }
  root.classList.add('theme-transitioning');
  update();
  window.setTimeout(() => root.classList.remove('theme-transitioning'), 320);
}

interface ServerAppearanceResponse {
  settings: {
    theme: ColorMode | null;
    lightTheme: string | null;
    darkTheme: string | null;
    colorTheme: string | null;
    visualStyle: string | null;
    interfaceFont: string | null;
    animationsEnabled: boolean;
    gradientsEnabled: boolean;
    updatedAt: string | null;
  };
}

export const APPEARANCE_QUERY_KEY = ['user-appearance'] as const;

export async function fetchAppearance(errorMessage: string): Promise<ServerAppearanceResponse> {
  const res = await fetch('/api/user/appearance');
  if (!res.ok) throw new Error(errorMessage);
  return res.json();
}

/**
 * Apply the signed-in user's saved appearance on every device, not only once
 * they open Settings. Runs once per page load; local edits after that stay
 * authoritative until they sync.
 */
function ServerAppearanceSync() {
  const { status } = useSession();
  const { setTheme } = useTheme();
  const hydrateFromServer = useThemeStore((s) => s.hydrateFromServer);
  const hydratedRef = React.useRef(false);
  const { data } = useQuery({
    queryKey: APPEARANCE_QUERY_KEY,
    queryFn: () => fetchAppearance('appearance'),
    enabled: status === 'authenticated',
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  React.useEffect(() => {
    if (hydratedRef.current || !data?.settings?.updatedAt) return;
    hydratedRef.current = true;
    hydrateFromServer(data.settings);
    // Adopt the saved color mode only on a browser that never chose one;
    // an explicit local choice is synced by Settings instead.
    const serverMode = data.settings.theme;
    let hasLocalMode = true;
    try {
      hasLocalMode = window.localStorage.getItem(COLOR_MODE_STORAGE_KEY) !== null;
    } catch {
      // Storage can be blocked; keep the current mode.
    }
    if (!hasLocalMode && (serverMode === 'light' || serverMode === 'dark')) {
      setTheme(serverMode);
    }
  }, [data, hydrateFromServer, setTheme]);

  return null;
}

function AppThemeBridge({ children }: { children: React.ReactNode }) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const lightTheme = useThemeStore((s) => s.lightTheme);
  const darkTheme = useThemeStore((s) => s.darkTheme);
  const visualStyle = useThemeStore((s) => s.visualStyle);
  const enableAnimations = useThemeStore((s) => s.enableAnimations);
  const enableGradients = useThemeStore((s) => s.enableGradients);
  const storeSetLightTheme = useThemeStore((s) => s.setLightTheme);
  const storeSetDarkTheme = useThemeStore((s) => s.setDarkTheme);
  const storeSetVisualStyle = useThemeStore((s) => s.setVisualStyle);

  // next-themes resolves the mode from storage/media queries on the client's
  // first render, which the server cannot know. Report the neutral defaults
  // until mount so server and client markup agree, then the real values.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const mode: ColorMode = mounted && (theme === 'light' || theme === 'dark') ? theme : 'system';
  const resolvedMode: 'light' | 'dark' = mounted && resolvedTheme === 'dark' ? 'dark' : 'light';
  const activeTheme: ThemeId = resolvedMode === 'dark' ? darkTheme : lightTheme;
  const activePalette = THEME_PALETTES[activeTheme];

  React.useLayoutEffect(() => {
    applyAppearanceAttributes({
      lightTheme,
      darkTheme,
      visualStyle,
      enableAnimations,
      enableGradients,
    });
  }, [lightTheme, darkTheme, visualStyle, enableAnimations, enableGradients]);

  React.useEffect(() => {
    syncThemeColorMeta(activePalette);
  }, [activePalette]);

  const value = React.useMemo<AppThemeContextValue>(() => {
    const current = () => useThemeStore.getState();
    return {
      mode,
      resolvedMode,
      lightTheme,
      darkTheme,
      activeTheme,
      activePalette,
      visualStyle,
      isGlass: visualStyle === 'glass',
      setMode: (next) =>
        runThemeTransition(() => {
          applyModeClass(resolveMode(next));
          setTheme(next);
        }),
      setLightTheme: (next) =>
        runThemeTransition(() => {
          applyAppearanceAttributes({ ...current(), lightTheme: next });
          storeSetLightTheme(next);
        }),
      setDarkTheme: (next) =>
        runThemeTransition(() => {
          applyAppearanceAttributes({ ...current(), darkTheme: next });
          storeSetDarkTheme(next);
        }),
      setVisualStyle: (next) =>
        runThemeTransition(() => {
          applyAppearanceAttributes({ ...current(), visualStyle: next });
          storeSetVisualStyle(next);
        }),
    };
  }, [
    mode,
    resolvedMode,
    lightTheme,
    darkTheme,
    activeTheme,
    activePalette,
    visualStyle,
    setTheme,
    storeSetLightTheme,
    storeSetDarkTheme,
    storeSetVisualStyle,
  ]);

  return (
    <AppThemeContext.Provider value={value}>
      <ServerAppearanceSync />
      {children}
    </AppThemeContext.Provider>
  );
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      storageKey={COLOR_MODE_STORAGE_KEY}
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange={false}
    >
      <AppThemeBridge>{children}</AppThemeBridge>
    </NextThemesProvider>
  );
}

export function useAppTheme(): AppThemeContextValue {
  const context = React.useContext(AppThemeContext);
  if (!context) throw new Error('useAppTheme must be used inside <ThemeProvider>');
  return context;
}
