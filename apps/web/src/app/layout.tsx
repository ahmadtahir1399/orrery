import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { DirectionProvider } from '@/lib/i18n/direction-provider';
import { pickNamespaces } from '@/lib/i18n/scoped-intl-provider';
import { SCOPED_CLIENT_NAMESPACES } from '@/lib/i18n/scoped-namespaces.generated';
import './globals.css';
import './themes.generated.css';
import { Providers } from '@/components/providers';
import { Toaster } from '@/components/ui/toaster';
import { auth } from '@/auth';
import { AmbientBackdrop } from '@/components/layout/ambient-backdrop';
import {
  DARK_THEME_IDS,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  LEGACY_COLOR_THEME_MAP,
  LIGHT_THEME_IDS,
} from '@/lib/theme/palettes';
import {
  LOCALE_COOKIE,
  defaultLocale,
  getDirection,
  isSupportedLocale,
  type Locale,
} from '@/lib/i18n/config';

function resolveMetadataBase(): URL {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? 'http://localhost:3000';

  try {
    return new URL(appUrl);
  } catch {
    return new URL('http://localhost:3000');
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.root');

  return {
    metadataBase: resolveMetadataBase(),
    title: t('title'),
    description: t('description'),
    manifest: '/manifest.json',
    appleWebApp: {
      capable: true,
      statusBarStyle: 'default',
      title: 'Orrery',
    },
    formatDetection: {
      telephone: false,
    },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafafa' },
    { media: '(prefers-color-scheme: dark)', color: '#1c1c1c' },
  ],
};

/**
 * Pre-paint appearance script. Applies the stored light/dark palettes, visual
 * style, font, and motion preferences to <html> before first paint so there
 * is no flash of the default theme. Palette ids and the legacy accent-theme
 * mapping are interpolated from palettes.ts, keeping a single source of truth.
 * next-themes injects its own script for the light/dark class.
 */
const APPEARANCE_BOOT_SCRIPT = `
(function() {
  try {
    var storedColorMode = localStorage.getItem('orrery-color-mode');
    if (!storedColorMode) {
      var legacyColorMode = localStorage.getItem('theme');
      if (legacyColorMode === 'light' || legacyColorMode === 'dark' || legacyColorMode === 'system') {
        localStorage.setItem('orrery-color-mode', legacyColorMode);
      }
    }
    var lightIds = ${JSON.stringify(LIGHT_THEME_IDS)};
    var darkIds = ${JSON.stringify(DARK_THEME_IDS)};
    var legacy = ${JSON.stringify(LEGACY_COLOR_THEME_MAP)};
    var raw = localStorage.getItem('orrery-theme');
    var state = raw ? (JSON.parse(raw).state || {}) : {};
    var pair = legacy[state.colorTheme] || {};
    var lightTheme = lightIds.indexOf(state.lightTheme) >= 0 ? state.lightTheme : (pair.light || '${DEFAULT_LIGHT_THEME}');
    var darkTheme = darkIds.indexOf(state.darkTheme) >= 0 ? state.darkTheme : (pair.dark || '${DEFAULT_DARK_THEME}');
    var visual = state.visualStyle === 'glass' || state.visualStyle === 'minimal' ? state.visualStyle : 'modern';
    var font = state.interfaceFont === 'brand' ? 'brand' : 'figtree';
    var anims = state.enableAnimations === false ? 'false' : 'true';
    var gradients = state.enableGradients === false ? 'false' : 'true';
    var fontStacks = {
      figtree: {
        sans: "'Figtree', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
        mono: "'JetBrains Mono', ui-monospace, monospace"
      },
      brand: { sans: "'Plus Jakarta Sans'", mono: "'JetBrains Mono'" }
    };
    var activeFont = fontStacks[font] || fontStacks.figtree;
    var root = document.documentElement;
    root.setAttribute('data-light-theme', lightTheme);
    root.setAttribute('data-dark-theme', darkTheme);
    root.setAttribute('data-visual', visual);
    root.setAttribute('data-interface-font', font);
    root.setAttribute('data-animations', anims);
    root.setAttribute('data-gradients', gradients);
    root.style.setProperty('--app-font-sans', activeFont.sans);
    root.style.setProperty('--app-font-mono', activeFont.mono);
  } catch (e) {}
})();
`;

/**
 * Resolve the active locale for the request. Order of precedence:
 *  1. `x-orrery-locale` header (set by the next-intl middleware for
 *     paths under a `[locale]` segment).
 *  2. `orrery-locale` cookie (set by the language switcher).
 *  3. The default locale.
 */
async function resolveLocale(): Promise<Locale> {
  const headerStore = await headers();
  const fromHeader = headerStore.get('x-orrery-locale');
  if (isSupportedLocale(fromHeader)) return fromHeader;

  const cookieStore = await cookies();
  const fromCookie = cookieStore.get(LOCALE_COOKIE)?.value;
  if (isSupportedLocale(fromCookie)) return fromCookie;

  return defaultLocale;
}

async function loadMessages(locale: Locale): Promise<Record<string, unknown>> {
  try {
    const mod = await import(`../../messages/${locale}.json`);
    return mod.default as Record<string, unknown>;
  } catch {
    const fallback = await import(`../../messages/${defaultLocale}.json`);
    return fallback.default as Record<string, unknown>;
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await resolveLocale();
  const dir = getDirection(locale);
  const messages = await loadMessages(locale);
  const session = await auth();

  return (
    <html lang={locale} dir={dir} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOT_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <AmbientBackdrop />
        {/*
          DirectionProvider primes Radix primitives with the correct
          reading direction. NextIntlClientProvider exposes the same
          message catalog to client components outside the [locale]
          segment (e.g. /auth/signin) so the language switcher works
          everywhere. The inner [locale]/layout re-installs both with
          its own params to keep static rendering correct under that
          subtree.
        */}
        <DirectionProvider dir={dir}>
          {/* Only the shell's namespaces: each route area below installs its
              own scoped provider, and [locale] ships the full app catalog. */}
          <NextIntlClientProvider
            locale={locale}
            messages={pickNamespaces(messages, SCOPED_CLIENT_NAMESPACES.root)}
          >
            <Providers session={session}>{children}</Providers>
            <Toaster />
          </NextIntlClientProvider>
        </DirectionProvider>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (() => {
                if (!('serviceWorker' in navigator)) {
                  return;
                }

                const isLocalHost =
                  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) ||
                  window.location.hostname.endsWith('.local');
                const shouldRegister = ${process.env.NODE_ENV === 'production' ? 'true' : 'false'} && !isLocalHost;

                window.addEventListener('load', async () => {
                  try {
                    if (!shouldRegister) {
                      const registrations = await navigator.serviceWorker.getRegistrations();
                      await Promise.all(
                        registrations.map((registration) => registration.unregister().catch(() => false))
                      );

                      if ('caches' in window) {
                        const cacheKeys = await caches.keys();
                        await Promise.all(
                          cacheKeys
                            .filter((key) => key.startsWith('orrery-'))
                            .map((key) => caches.delete(key))
                        );
                      }

                      return;
                    }

                    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
                  } catch {
                    // Keep localhost and production consoles clean. The app works without SW.
                  }
                });
              })();
            `,
          }}
        />
      </body>
    </html>
  );
}
