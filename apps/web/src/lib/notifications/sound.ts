'use client';

/**
 * Notification sounds synthesised with the Web Audio API — no audio assets to
 * ship, cache or license, and the tones stay short and quiet.
 *
 * Browsers only let audio start after a user gesture, so the AudioContext is
 * created lazily and resumed on the first pointer/key interaction
 * (`primeNotificationAudio`). Until then `playNotificationSound` is a no-op.
 */

export type NotificationSound = 'mention' | 'message' | 'call' | 'join' | 'leave';

type Note = { frequency: number; start: number; duration: number };

const SOUNDS: Record<NotificationSound, Note[]> = {
  // Two rising notes: noticeable without being alarming.
  mention: [
    { frequency: 880, start: 0, duration: 0.13 },
    { frequency: 1318.5, start: 0.11, duration: 0.22 },
  ],
  // A single soft blip for ordinary chat activity.
  message: [{ frequency: 740, start: 0, duration: 0.12 }],
  // A teammate started a call: a rising triad, played twice like a soft ring.
  call: [
    { frequency: 659.25, start: 0, duration: 0.14 },
    { frequency: 830.6, start: 0.13, duration: 0.14 },
    { frequency: 987.75, start: 0.26, duration: 0.24 },
    { frequency: 659.25, start: 0.75, duration: 0.14 },
    { frequency: 830.6, start: 0.88, duration: 0.14 },
    { frequency: 987.75, start: 1.01, duration: 0.28 },
  ],
  // Someone joined / left the call you are in.
  join: [
    { frequency: 523.25, start: 0, duration: 0.1 },
    { frequency: 783.99, start: 0.08, duration: 0.16 },
  ],
  leave: [
    { frequency: 783.99, start: 0, duration: 0.1 },
    { frequency: 523.25, start: 0.08, duration: 0.18 },
  ],
};

/** Never play the same sound more often than this, so bursts stay calm. */
const MIN_INTERVAL_MS = 1_200;

/** How long an ordinary message tone waits for a possible mention chime. */
const MESSAGE_DEFER_MS = 600;

let pendingMessageTimer: ReturnType<typeof setTimeout> | null = null;
let context: AudioContext | null = null;
let primed = false;
const lastPlayedAt: Record<NotificationSound, number> = {
  mention: 0,
  message: 0,
  call: 0,
  join: 0,
  leave: 0,
};

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  return w.AudioContext || w.webkitAudioContext || null;
}

function ensureContext(): AudioContext | null {
  if (context) return context;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    context = new Ctor();
  } catch {
    context = null;
  }
  return context;
}

/** Resume audio on the first user gesture. Safe to call repeatedly. */
export function primeNotificationAudio(): () => void {
  if (typeof window === 'undefined' || primed) return () => {};
  const unlock = () => {
    const ctx = ensureContext();
    if (!ctx) return;
    void ctx.resume().then(() => {
      primed = ctx.state === 'running';
      if (primed) cleanup();
    });
  };
  const cleanup = () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  return cleanup;
}

/**
 * Play a notification tone at `volume` (0–1). Returns false when audio is not
 * available yet (no gesture, unsupported browser) or the call was throttled.
 */
export function playNotificationSound(
  sound: NotificationSound,
  volume = 0.6,
  options: { force?: boolean } = {}
): boolean {
  if (sound === 'mention' && pendingMessageTimer) {
    clearTimeout(pendingMessageTimer);
    pendingMessageTimer = null;
  }
  if (sound === 'message' && !options.force) {
    // A mention for the same message arrives a moment later over a separate
    // event; wait briefly so the mention chime replaces this blip.
    if (pendingMessageTimer) return false;
    pendingMessageTimer = setTimeout(() => {
      pendingMessageTimer = null;
      if (Date.now() - lastPlayedAt.mention < MESSAGE_DEFER_MS * 2) return;
      playTone(sound, volume, false);
    }, MESSAGE_DEFER_MS);
    return true;
  }
  return playTone(sound, volume, Boolean(options.force));
}

function playTone(sound: NotificationSound, volume: number, force: boolean): boolean {
  const options = { force };
  const now = Date.now();
  if (!options.force && now - lastPlayedAt[sound] < MIN_INTERVAL_MS) return false;

  const ctx = ensureContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    // A forced play comes from a click (e.g. "Test sound"), which may resume.
    if (!options.force) return false;
    void ctx.resume();
  }

  const level = Math.max(0, Math.min(1, volume)) * 0.18;
  if (level <= 0) return false;
  lastPlayedAt[sound] = now;

  const startAt = ctx.currentTime + 0.01;
  for (const note of SOUNDS[sound]) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(note.frequency, startAt + note.start);
    gain.gain.setValueAtTime(0.0001, startAt + note.start);
    gain.gain.exponentialRampToValueAtTime(level, startAt + note.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + note.start + note.duration);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(startAt + note.start);
    oscillator.stop(startAt + note.start + note.duration + 0.02);
  }
  return true;
}
