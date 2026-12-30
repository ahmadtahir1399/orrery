import { pgTable, text, timestamp, boolean } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * User Appearance Settings - per-user cross-device theme preferences
 *
 * One row per user. Mirrors the fields in the client-side Zustand theme store
 * (`apps/web/src/lib/stores/theme-store.ts`) plus the next-themes color mode
 * (`theme`, e.g. 'light' | 'dark' | 'system'). All preference fields are
 * nullable so the client can leave them unset and fall back to its own
 * defaults; `animationsEnabled` and `gradientsEnabled` default to true because
 * they reflect explicit user toggles with boolean semantics.
 */
export const userAppearanceSettings = pgTable('user_appearance_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),

  // next-themes color mode: 'light' | 'dark' | 'system'
  theme: text('theme'),

  // Legacy accent-only theme ('default' | 'ocean' | 'forest' | 'sunset' |
  // 'purple' | 'rose'). No longer written; read only to derive a light/dark
  // pair for rows saved before `light_theme` / `dark_theme` existed.
  colorTheme: text('color_theme'),

  // Theme palette ids (apps/web/src/lib/theme/palettes.ts). The color mode
  // above decides which of the two is on screen.
  lightTheme: text('light_theme'),
  darkTheme: text('dark_theme'),

  // Zustand store: VisualStyle ('modern' | 'minimal' | 'glass')
  visualStyle: text('visual_style'),

  // Zustand store: InterfaceFont ('brand' | 'ibm')
  interfaceFont: text('interface_font'),

  // Zustand store: enableAnimations
  animationsEnabled: boolean('animations_enabled').notNull().default(true),

  // Zustand store: enableGradients
  gradientsEnabled: boolean('gradients_enabled').notNull().default(true),

  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export type UserAppearanceSettings = typeof userAppearanceSettings.$inferSelect;
export type NewUserAppearanceSettings = typeof userAppearanceSettings.$inferInsert;
