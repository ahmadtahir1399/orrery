import {
  DEFAULT_STREAM_LIFETIME_MS,
  MIN_STREAM_LIFETIME_MS,
  STREAM_HANDOVER_GRACE_MS,
  jitterStreamLifetimeMs,
  resolveStreamLifetimeMs,
} from '../stream-lifetime';

describe('stream lifetime', () => {
  it('defaults to a lifetime that ends, grace included, under a 300s function limit', () => {
    expect(resolveStreamLifetimeMs(undefined)).toBe(DEFAULT_STREAM_LIFETIME_MS);
    expect(DEFAULT_STREAM_LIFETIME_MS + STREAM_HANDOVER_GRACE_MS).toBeLessThan(300_000);
  });

  it('accepts a configured value and rejects invalid ones', () => {
    expect(resolveStreamLifetimeMs('50000')).toBe(50_000);
    expect(resolveStreamLifetimeMs('')).toBe(DEFAULT_STREAM_LIFETIME_MS);
    expect(resolveStreamLifetimeMs('abc')).toBe(DEFAULT_STREAM_LIFETIME_MS);
    expect(resolveStreamLifetimeMs('-5')).toBe(DEFAULT_STREAM_LIFETIME_MS);
    expect(resolveStreamLifetimeMs('1000')).toBe(MIN_STREAM_LIFETIME_MS);
  });

  it('only ever shortens the lifetime when jittering', () => {
    expect(jitterStreamLifetimeMs(100_000, () => 0)).toBe(100_000);
    expect(jitterStreamLifetimeMs(100_000, () => 1)).toBe(90_000);
    expect(jitterStreamLifetimeMs(100_000, () => 0.5)).toBe(95_000);
  });
});
