'use client';

import { useEffect, useState } from 'react';

/** `m:ss`, or `h:mm:ss` once the call passes an hour. Negative input clamps to 0. */
export function formatCallDuration(totalMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(totalMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

/** Live elapsed time since `startedAt`, ticking once a second. */
export function CallTimer({
  startedAt,
  className,
}: {
  startedAt: string | Date | null | undefined;
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [startedAt]);

  if (!startedAt) return null;
  const started = new Date(startedAt).getTime();
  if (!Number.isFinite(started)) return null;

  return (
    <time
      className={className ? `tabular-nums ${className}` : 'tabular-nums'}
      dateTime={new Date(started).toISOString()}
    >
      {formatCallDuration(now - started)}
    </time>
  );
}
