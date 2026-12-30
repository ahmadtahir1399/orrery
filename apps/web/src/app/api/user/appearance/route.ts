/**
 * User Appearance Settings API
 *
 * GET  /api/user/appearance  - Fetch current user's appearance settings row,
 *                              or server-side defaults if no row exists yet.
 * PUT  /api/user/appearance  - Upsert a partial patch of the current user's
 *                              appearance settings.
 *
 * Schema: packages/db/src/schema/user-appearance.ts
 */

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { db, userAppearanceSettings, eq } from '@orrery/db';
import { z } from 'zod';
import {
  DARK_THEME_IDS,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  LEGACY_COLOR_THEME_MAP,
  LIGHT_THEME_IDS,
  isDarkThemeId,
  isLightThemeId,
} from '@/lib/theme/palettes';

export const dynamic = 'force-dynamic';

// Enum values mirror the client Zustand store. Kept permissive with nullable
// so the client can clear a preference and fall back to its own defaults.
const themeEnum = z.enum(['light', 'dark', 'system']);
const lightThemeEnum = z.enum(LIGHT_THEME_IDS);
const darkThemeEnum = z.enum(DARK_THEME_IDS);
// Retired accent-only themes. Older clients may still send one; it is
// translated into the matching light/dark pair and never stored again.
const legacyColorThemeEnum = z.enum(['default', 'ocean', 'forest', 'sunset', 'purple', 'rose']);
const visualStyleEnum = z.enum(['modern', 'minimal', 'glass']);
// `ibm` is the retired IBM Plex default. Older clients may still send it, so it
// is accepted and stored as the current default face.
const interfaceFontEnum = z
  .enum(['figtree', 'brand', 'ibm'])
  .transform((font) => (font === 'ibm' ? 'figtree' : font));

const updateAppearanceSchema = z.object({
  theme: themeEnum.nullable().optional(),
  lightTheme: lightThemeEnum.nullable().optional(),
  darkTheme: darkThemeEnum.nullable().optional(),
  colorTheme: legacyColorThemeEnum.nullable().optional(),
  visualStyle: visualStyleEnum.nullable().optional(),
  interfaceFont: interfaceFontEnum.nullable().optional(),
  animationsEnabled: z.boolean().optional(),
  gradientsEnabled: z.boolean().optional(),
});

// Server-side defaults — mirror the Zustand store's `defaultState` so that an
// unauthenticated first-time load and a signed-in first-time load agree.
const DEFAULT_APPEARANCE = {
  theme: 'system' as const,
  lightTheme: DEFAULT_LIGHT_THEME,
  darkTheme: DEFAULT_DARK_THEME,
  visualStyle: 'modern' as const,
  interfaceFont: 'figtree' as const,
  animationsEnabled: true,
  gradientsEnabled: true,
};

/** Resolve the stored palette pair, deriving it from a legacy accent theme. */
function resolveStoredThemes(row: {
  lightTheme: string | null;
  darkTheme: string | null;
  colorTheme: string | null;
}) {
  const legacy = row.colorTheme ? LEGACY_COLOR_THEME_MAP[row.colorTheme] : undefined;
  return {
    lightTheme: isLightThemeId(row.lightTheme) ? row.lightTheme : (legacy?.light ?? null),
    darkTheme: isDarkThemeId(row.darkTheme) ? row.darkTheme : (legacy?.dark ?? null),
  };
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const [row] = await db
      .select()
      .from(userAppearanceSettings)
      .where(eq(userAppearanceSettings.userId, session.user.id))
      .limit(1);

    if (!row) {
      return NextResponse.json({
        settings: {
          userId: session.user.id,
          ...DEFAULT_APPEARANCE,
          updatedAt: null,
        },
      });
    }

    return NextResponse.json({
      settings: {
        ...row,
        ...resolveStoredThemes(row),
        interfaceFont: row.interfaceFont === 'ibm' ? 'figtree' : row.interfaceFont,
      },
    });
  } catch (error) {
    console.error('Error fetching user appearance settings:', error);
    return NextResponse.json({ error: 'Failed to fetch appearance settings' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = updateAppearanceSchema.parse(body);
    const { colorTheme: legacyColorTheme, ...patch } = parsed;
    if (legacyColorTheme) {
      const pair = LEGACY_COLOR_THEME_MAP[legacyColorTheme];
      if (pair && !('lightTheme' in patch)) patch.lightTheme = pair.light;
      if (pair && !('darkTheme' in patch)) patch.darkTheme = pair.dark;
    }

    // Upsert against the user_id primary key. `set` only touches fields that
    // were actually provided so a partial PUT doesn't clobber other columns.
    const updateSet: Record<string, unknown> = { updatedAt: new Date() };
    if ('theme' in patch) updateSet.theme = patch.theme ?? null;
    if ('lightTheme' in patch) updateSet.lightTheme = patch.lightTheme ?? null;
    if ('darkTheme' in patch) updateSet.darkTheme = patch.darkTheme ?? null;
    if ('visualStyle' in patch) updateSet.visualStyle = patch.visualStyle ?? null;
    if ('interfaceFont' in patch) updateSet.interfaceFont = patch.interfaceFont ?? null;
    if ('animationsEnabled' in patch && patch.animationsEnabled !== undefined) {
      updateSet.animationsEnabled = patch.animationsEnabled;
    }
    if ('gradientsEnabled' in patch && patch.gradientsEnabled !== undefined) {
      updateSet.gradientsEnabled = patch.gradientsEnabled;
    }

    const [result] = await db
      .insert(userAppearanceSettings)
      .values({
        userId: session.user.id,
        theme: patch.theme ?? DEFAULT_APPEARANCE.theme,
        lightTheme: patch.lightTheme ?? DEFAULT_APPEARANCE.lightTheme,
        darkTheme: patch.darkTheme ?? DEFAULT_APPEARANCE.darkTheme,
        visualStyle: patch.visualStyle ?? DEFAULT_APPEARANCE.visualStyle,
        interfaceFont: patch.interfaceFont ?? DEFAULT_APPEARANCE.interfaceFont,
        animationsEnabled: patch.animationsEnabled ?? DEFAULT_APPEARANCE.animationsEnabled,
        gradientsEnabled: patch.gradientsEnabled ?? DEFAULT_APPEARANCE.gradientsEnabled,
      })
      .onConflictDoUpdate({
        target: userAppearanceSettings.userId,
        set: updateSet,
      })
      .returning();

    return NextResponse.json({ settings: result });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid request data', details: error.errors },
        { status: 400 }
      );
    }
    console.error('Error updating user appearance settings:', error);
    return NextResponse.json({ error: 'Failed to update appearance settings' }, { status: 500 });
  }
}
