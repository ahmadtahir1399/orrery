'use client';

import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ThemeId, ThemeMode, ThemePalette } from '@/lib/theme/palettes';
import type { VisualStyle } from '@/lib/stores/theme-store';

/** Translation key for a palette's display name (`theme_name_<id>`). */
export function themeNameKey(id: ThemeId): string {
  return `appearance.theme_name_${id.replace(/-/g, '_')}`;
}

/**
 * A miniature workbench — rail, context panel, canvas, card, actions — painted
 * by `data-theme-scope`, so it renders with the palette's real tokens rather
 * than an approximation. Purely presentational.
 */
export function ThemeMiniature({ themeId, className }: { themeId?: ThemeId; className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-theme-scope={themeId}
      className={cn(
        'bg-workbench-backdrop text-foreground flex h-[84px] overflow-hidden rounded-md',
        className
      )}
    >
      <div className="bg-rail flex w-4 shrink-0 flex-col items-center gap-1.5 py-2">
        <span className="bg-primary h-1.5 w-1.5 rounded-full" />
        <span className="bg-rail-foreground/70 h-1 w-1 rounded-full" />
        <span className="bg-rail-foreground/70 h-1 w-1 rounded-full" />
        <span className="bg-rail-foreground/70 h-1 w-1 rounded-full" />
      </div>
      <div className="bg-context border-border flex w-11 shrink-0 flex-col gap-1 border-e px-1.5 py-2">
        <span className="bg-context-foreground/70 h-1 w-6 rounded-full" />
        <span className="bg-state-selected flex h-2.5 items-center rounded-sm px-1">
          <span className="bg-state-selected-foreground h-0.5 w-4 rounded-full" />
        </span>
        <span className="bg-muted-foreground/40 h-1 w-7 rounded-full" />
        <span className="bg-muted-foreground/40 h-1 w-5 rounded-full" />
      </div>
      <div className="bg-workbench-canvas flex min-w-0 flex-1 flex-col gap-1.5 p-2">
        <span className="bg-foreground/80 h-1.5 w-1/2 rounded-full" />
        <div className="border-border bg-card shadow-xs flex flex-col gap-1 rounded-sm border p-1.5">
          <span className="bg-card-foreground/60 h-1 w-4/5 rounded-full" />
          <span className="bg-muted-foreground/40 h-1 w-3/5 rounded-full" />
          <span className="flex gap-1">
            <span className="bg-primary-soft h-1.5 w-5 rounded-sm" />
            <span className="bg-highlight-soft h-1.5 w-4 rounded-sm" />
          </span>
        </div>
        <span className="mt-auto flex gap-1">
          <span className="bg-primary h-2.5 w-7 rounded-sm" />
          <span className="border-border bg-card h-2.5 w-5 rounded-sm border" />
        </span>
      </div>
    </div>
  );
}

interface ThemeGalleryProps {
  mode: ThemeMode;
  palettes: ThemePalette[];
  selected: ThemeId;
  /** Whether this gallery's mode is the one currently on screen. */
  onScreen: boolean;
  onSelect: (id: ThemeId) => void;
  onShowMode: () => void;
}

export function ThemeGallery({
  mode,
  palettes,
  selected,
  onScreen,
  onSelect,
  onShowMode,
}: ThemeGalleryProps) {
  const t = useTranslations('settingsConfig');
  const headingId = `${mode}-themes-heading`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-sm font-semibold">
          {t(
            mode === 'light' ? 'appearance.light_themes_heading' : 'appearance.dark_themes_heading'
          )}
        </h3>
        {onScreen ? (
          <span className="bg-primary-soft text-primary inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium">
            <span className="bg-primary h-1.5 w-1.5 rounded-full" aria-hidden="true" />
            {t('appearance.themes_on_screen')}
          </span>
        ) : (
          <button
            type="button"
            onClick={onShowMode}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded-sm text-xs font-medium underline-offset-4 transition-colors duration-150 hover:underline focus-visible:outline-none focus-visible:ring-2"
          >
            {t(mode === 'light' ? 'appearance.switch_to_light' : 'appearance.switch_to_dark')}
          </button>
        )}
      </div>
      <div
        role="group"
        aria-labelledby={headingId}
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      >
        {palettes.map((palette) => {
          const isActive = palette.id === selected;
          const name = t(themeNameKey(palette.id));
          return (
            <button
              key={palette.id}
              type="button"
              aria-pressed={isActive}
              aria-label={name}
              data-testid={`theme-option-${palette.id}`}
              onClick={() => onSelect(palette.id)}
              className={cn(
                'group flex flex-col gap-2 rounded-lg border p-1.5 text-start',
                'ease-snap transition-[border-color,box-shadow,background-color] duration-150',
                'focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
                isActive
                  ? 'border-primary bg-primary-soft/40 ring-primary/30 ring-2'
                  : 'border-border hover:border-border-strong hover:bg-accent/40'
              )}
            >
              <ThemeMiniature
                themeId={palette.id}
                className="border-border/60 border transition-transform duration-200 group-hover:scale-[1.015] motion-reduce:transform-none"
              />
              <span className="flex items-center justify-between gap-2 px-1 pb-0.5">
                <span className="truncate text-xs font-medium">{name}</span>
                <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                  {isActive ? (
                    <Check className="text-primary h-3.5 w-3.5" />
                  ) : (
                    <>
                      <span
                        className="border-border h-2.5 w-2.5 rounded-full border"
                        style={{ background: palette.swatches.primary }}
                      />
                      <span
                        className="border-border h-2.5 w-2.5 rounded-full border"
                        style={{ background: palette.swatches.highlight }}
                      />
                    </>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const STYLE_OPTIONS: { value: VisualStyle; labelKey: string; descKey: string }[] = [
  { value: 'modern', labelKey: 'appearance.style_modern', descKey: 'appearance.style_modern_desc' },
  { value: 'glass', labelKey: 'appearance.style_glass', descKey: 'appearance.style_glass_desc' },
  {
    value: 'minimal',
    labelKey: 'appearance.style_minimal',
    descKey: 'appearance.style_minimal_desc',
  },
];

/** Surface-style picker (Solid / Glass / Minimal) with a preview of each treatment. */
export function VisualStylePicker({
  value,
  onChange,
}: {
  value: VisualStyle;
  onChange: (style: VisualStyle) => void;
}) {
  const t = useTranslations('settingsConfig');

  return (
    <div
      role="group"
      aria-labelledby="visual-style-heading"
      className="grid grid-cols-1 gap-3 sm:grid-cols-3"
    >
      <span id="visual-style-heading" className="sr-only">
        {t('appearance.visual_style_sr')}
      </span>
      {STYLE_OPTIONS.map((option) => {
        const isActive = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isActive}
            data-testid={`visual-style-${option.value}`}
            onClick={() => onChange(option.value)}
            className={cn(
              'flex flex-col gap-3 rounded-lg border p-2 text-start',
              'ease-snap transition-[border-color,box-shadow,background-color] duration-150',
              'focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
              isActive
                ? 'border-primary bg-primary-soft/40 ring-primary/30 ring-2'
                : 'border-border hover:border-border-strong hover:bg-accent/40'
            )}
          >
            <StylePreview style={option.value} />
            <span className="flex items-start justify-between gap-2 px-1 pb-1">
              <span>
                <span className="block text-sm font-semibold">{t(option.labelKey)}</span>
                <span className="text-muted-foreground mt-0.5 block text-xs leading-5">
                  {t(option.descKey)}
                </span>
              </span>
              {/* Always laid out so selecting a card never re-wraps its text. */}
              <Check
                className={cn('text-primary mt-0.5 h-4 w-4 shrink-0', !isActive && 'invisible')}
                aria-hidden="true"
              />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function StylePreview({ style }: { style: VisualStyle }) {
  if (style === 'glass') {
    return (
      <div
        aria-hidden="true"
        className="bg-workbench-backdrop relative h-20 overflow-hidden rounded-md"
      >
        <span
          className="absolute -start-6 -top-8 h-24 w-24 rounded-full"
          style={{
            background: 'radial-gradient(circle, hsl(var(--orb-1) / 0.55), transparent 68%)',
          }}
        />
        <span
          className="absolute -bottom-10 -end-6 h-28 w-28 rounded-full"
          style={{
            background: 'radial-gradient(circle, hsl(var(--orb-2) / 0.5), transparent 68%)',
          }}
        />
        <div
          className="absolute inset-x-4 inset-y-3 flex flex-col gap-1.5 rounded-md border p-2 backdrop-blur-md"
          style={{
            background: 'hsl(var(--card) / 0.55)',
            borderColor: 'var(--glass-edge)',
            boxShadow: 'inset 0 1px 0 var(--surface-highlight), var(--shadow-md)',
          }}
        >
          <span className="bg-foreground/70 h-1.5 w-1/2 rounded-full" />
          <span className="bg-muted-foreground/50 h-1 w-3/4 rounded-full" />
          <span className="bg-primary mt-auto h-2.5 w-8 rounded-sm" />
        </div>
      </div>
    );
  }

  const minimal = style === 'minimal';
  return (
    <div
      aria-hidden="true"
      className="bg-workbench-backdrop flex h-20 items-center justify-center rounded-md px-4"
    >
      <div
        className={cn(
          'bg-card border-border flex w-full flex-col gap-1.5 border p-2',
          minimal ? 'rounded-sm' : 'rounded-md shadow-md'
        )}
        style={
          minimal
            ? undefined
            : { boxShadow: 'inset 0 1px 0 var(--surface-highlight), var(--shadow-md)' }
        }
      >
        <span className="bg-foreground/70 h-1.5 w-1/2 rounded-full" />
        <span className="bg-muted-foreground/50 h-1 w-3/4 rounded-full" />
        <span className={cn('bg-primary h-2.5 w-8', minimal ? 'rounded-[2px]' : 'rounded-sm')} />
      </div>
    </div>
  );
}
