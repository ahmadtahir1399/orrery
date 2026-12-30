'use client';

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

type InViewTag = 'div' | 'section' | 'ul' | 'ol' | 'li' | 'figure';

interface InViewProps {
  as?: InViewTag;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  /** Keep toggling so looping visuals pause when they leave the viewport. */
  live?: boolean;
  /**
   * On devices without hover, mark the element `data-active` while it is mostly
   * on screen so hover-driven illustrations still play.
   */
  activate?: boolean;
  /** Hide purely decorative illustrations from assistive technology. */
  decorative?: boolean;
  threshold?: number;
  id?: string;
}

type ArmableNode = HTMLElement & { __lpArmed?: number; __lpDisarm?: () => void };

declare global {
  interface Window {
    __lpArm?: (node: HTMLElement) => void;
  }
}

/**
 * Marks an element for scroll-linked landing motion. The inline
 * <LandingMotionScript> arms it while the HTML is parsed (before first paint),
 * setting `data-armed`, `data-inview` while in view, and a one-shot
 * `data-seen`. CSS in globals.css (`.lp-reveal`, `.lp-live`, `.lp-card`,
 * `.lp-slab`, `.lp-line`, `.lp-hero-enter`) keys off those attributes, so a
 * failed script never hides content.
 *
 * Arming before paint is what keeps entrances from playing twice; this
 * component only arms nodes the script has not seen (client navigations and
 * late mounts) and disarms on unmount.
 */
export function InView({
  as: Tag = 'div',
  className,
  style,
  children,
  live = false,
  activate = false,
  decorative = false,
  threshold = 0.2,
  id,
}: InViewProps) {
  const ref = useRef<ArmableNode | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (!node.__lpArmed) window.__lpArm?.(node);
    return () => node.__lpDisarm?.();
  }, []);

  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        ref.current = node as ArmableNode | null;
      }}
      id={id}
      className={className}
      style={style}
      aria-hidden={decorative ? true : undefined}
      data-lp-observe=""
      data-lp-live={live ? '' : undefined}
      data-lp-activate={activate ? '' : undefined}
      data-lp-threshold={threshold}
      // The motion script adds data-armed/inview/seen before hydration.
      suppressHydrationWarning
    >
      {children}
    </Tag>
  );
}
