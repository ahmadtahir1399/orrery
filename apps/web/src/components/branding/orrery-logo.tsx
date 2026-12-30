import type { SVGProps } from 'react';

/** Faceted "O" letterform from the Orrery logo kit (76 × 84 inside a 128 grid). */
const O_PATH = 'M14 12H63L76 25V83L63 96H14L1 83V25Z M22 29L18 33V75L22 79H55L59 75V33L55 29Z';
const R_PATH = 'M3 12H59L72 25V54L60 66L76 96H56L41 67H20V96H3Z M20 29V51H50L55 46V34L50 29Z';
const E_PATH = 'M4 12H69V29H21V46H62V62H21V79H69V96H4Z';
const Y_PATH = 'M0 12H21L39 43L57 12H78L47 62V96H30V62Z';

type OrreryLogoProps = SVGProps<SVGSVGElement> & {
  compact?: boolean;
  /**
   * `brand` (default) — near-black app tile with an emerald "O", theme-agnostic.
   * `mono` — the bare "O" letterform driven by `currentColor`.
   */
  variant?: 'brand' | 'mono';
};

/**
 * Orrery mark: a faceted emerald "O" on a near-black rounded tile.
 *
 * Hex literals (`#141414` tile, `#3FCF8E` mark) come from the Orrery logo kit
 * and are intentional so the mark stays stable across `data-theme` palettes and
 * light/dark mode.
 *
 * Geometry must stay in sync with the static assets in `public/icon.svg`,
 * `public/icons/*` and `src/app/{favicon.ico,apple-icon.png,opengraph-image.png}`.
 */
export function OrreryLogo({
  compact = false,
  variant = 'brand',
  className,
  ...props
}: OrreryLogoProps) {
  const size = compact ? 28 : 36;

  if (variant === 'mono') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        aria-hidden="true"
        className={className}
        {...props}
      >
        <path d={O_PATH} fill="currentColor" fillRule="evenodd" transform="translate(25.5 10)" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect width="128" height="128" rx="23" fill="#141414" />
      <path d={O_PATH} fill="#3FCF8E" fillRule="evenodd" transform="translate(25.5 10)" />
    </svg>
  );
}

type OrreryWordmarkProps = SVGProps<SVGSVGElement> & {
  /** `auto` (default) follows the theme; `on-dark` is for always-dark bands. */
  tone?: 'auto' | 'on-dark';
};

/**
 * Full "ORRERY" wordmark from the Orrery logo kit. The two "R"s after the "O"
 * carry the emerald accent; the rest follows the theme (near-black on light,
 * off-white on dark), matching the kit's `orrery-full-on-{light,dark}` files.
 * The viewBox is cropped tight to the letterforms so height classes size it.
 */
export function OrreryWordmark({ tone = 'auto', className, ...props }: OrreryWordmarkProps) {
  const onDark = tone === 'on-dark';
  const ink = onDark ? 'fill-[#F1F4EF]' : 'fill-[#141414] dark:fill-[#F1F4EF]';
  const accent = onDark ? 'fill-[#3FCF8E]' : 'fill-[#176A47] dark:fill-[#3FCF8E]';

  return (
    <svg
      width={117}
      height={20}
      viewBox="17 27 492 84"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d={O_PATH} className={ink} fillRule="evenodd" transform="translate(16 15)" />
      <path d={R_PATH} className={accent} fillRule="evenodd" transform="translate(99 15)" />
      <path d={R_PATH} className={accent} fillRule="evenodd" transform="translate(182 15)" />
      <path d={E_PATH} className={ink} fillRule="evenodd" transform="translate(265 15)" />
      <path d={R_PATH} className={ink} fillRule="evenodd" transform="translate(348 15)" />
      <path d={Y_PATH} className={ink} fillRule="evenodd" transform="translate(431 15)" />
    </svg>
  );
}
