-- Independent light and dark color themes.
--
-- Appearance used to store one accent-only `color_theme`. The theme system now
-- lets each user pick a complete light palette and a complete dark palette and
-- switch between them with the color mode (light / dark / system). Both
-- columns are nullable: readers derive a pair from the legacy `color_theme`
-- when they are empty, so existing rows keep their look. Re-running this
-- migration is a no-op.

ALTER TABLE "user_appearance_settings" ADD COLUMN IF NOT EXISTS "light_theme" text;
ALTER TABLE "user_appearance_settings" ADD COLUMN IF NOT EXISTS "dark_theme" text;
