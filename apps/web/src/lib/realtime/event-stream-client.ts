/**
 * One `/api/events/stream` EventSource per browser tab, shared by every
 * subscriber and owned outside React.
 *
 * React effects mount and unmount for reasons unrelated to the stream (route
 * changes that remount a provider, StrictMode's double effects in
 * development, error-boundary resets). Tying the EventSource to an effect
 * meant each of those closed and reopened the stream. Here subscribers are
 * reference-counted and the last unsubscribe only closes the stream after a
 * grace period, so a remount reuses the open connection.
 *
 * The stream is also paused while the tab stays hidden, and reopened (only
 * if it is not already open) when the tab becomes visible — unless the user
 * opted into desktop notifications (`setKeepAliveWhileHidden(true)`), which
 * need a background tab to keep receiving events.
 *
 * The server ends each stream before the platform's function duration limit
 * and announces it with a `reconnect` event. The client then opens the
 * replacement immediately (no backoff) and closes the old stream only once
 * the new one is open, so the handover leaves no delivery gap. Listeners
 * only invalidate caches, so an event seen on both streams is harmless.
 */

import { STREAM_RECONNECT_EVENT } from '@/lib/realtime/stream-lifetime';

export interface RealtimeEvent {
  type: string;
  projectId?: string;
  sprintId?: string;
  issueId?: string;
  organizationId?: string;
  targetUserId?: string;
  roomId?: string;
  notification?: {
    notificationId: string;
    kind: 'chat_mention';
    link: string | null;
    actorName: string | null;
    actorImage: string | null;
    roomTitle: string | null;
    projectName: string | null;
    preview: string;
  };
  userId: string;
  timestamp: number;
}

export type RealtimeListener = (event: RealtimeEvent) => void;

export const EVENT_STREAM_URL = '/api/events/stream';
/** Keep the stream through unmount/remount cycles such as route changes. */
export const RELEASE_GRACE_MS = 5_000;
/** Brief tab switches keep the stream; a tab left in the background pauses it. */
export const HIDDEN_GRACE_MS = 60_000;
const MAX_BACKOFF_MS = 30_000;

type Timer = ReturnType<typeof setTimeout>;

class EventStreamClient {
  private source: EventSource | null = null;
  /** The previous stream, kept open until its replacement has connected. */
  private retiring: EventSource | null = null;
  private readonly listeners = new Set<RealtimeListener>();
  private userId: string | null = null;
  private retryCount = 0;
  private reconnectTimer: Timer | null = null;
  private releaseTimer: Timer | null = null;
  private hiddenTimer: Timer | null = null;
  private visibilityBound = false;
  private keepAliveWhileHidden = false;

  /** Number of EventSources opened; exposed for tests and diagnostics. */
  opened = 0;

  subscribe(userId: string, listener: RealtimeListener): () => void {
    if (this.userId !== null && this.userId !== userId) {
      // A different account signed in within this tab: never reuse the
      // previous user's stream.
      this.close();
    }
    this.userId = userId;
    this.listeners.add(listener);
    this.clearTimer('releaseTimer');
    this.bindVisibility();
    this.ensureOpen();

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.clearTimer('releaseTimer');
        this.releaseTimer = setTimeout(() => {
          this.releaseTimer = null;
          if (this.listeners.size === 0) this.close();
        }, RELEASE_GRACE_MS);
      }
    };
  }

  /**
   * Keep the stream open while the tab is hidden (desktop notifications need
   * it). Turning it off lets a hidden tab release the stream as usual.
   */
  setKeepAliveWhileHidden(enabled: boolean): void {
    if (this.keepAliveWhileHidden === enabled) return;
    this.keepAliveWhileHidden = enabled;
    if (enabled) {
      this.clearTimer('hiddenTimer');
      this.ensureOpen();
    } else if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.handleVisibility();
    }
  }

  /** Open the stream unless it is already open, connecting, or pending retry. */
  private ensureOpen(): void {
    if (this.source || this.reconnectTimer || this.listeners.size === 0) return;
    if (
      !this.keepAliveWhileHidden &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      return;
    }
    this.connect();
  }

  private connect(): void {
    this.clearTimer('reconnectTimer');
    const source = new EventSource(EVENT_STREAM_URL);
    this.source = source;
    this.opened += 1;

    source.onopen = () => {
      this.retryCount = 0;
      if (this.source === source) this.closeRetiring();
    };

    source.addEventListener(STREAM_RECONNECT_EVENT, () => {
      // Planned server-side handover: replace the stream now, keep this one
      // delivering until the replacement is open.
      if (this.source !== source) return;
      this.closeRetiring();
      this.retiring = source;
      this.source = null;
      this.connect();
    });

    source.onmessage = (message: MessageEvent<string>) => {
      let event: RealtimeEvent;
      try {
        event = JSON.parse(message.data) as RealtimeEvent;
      } catch (error) {
        console.warn('Failed to parse SSE event payload', error);
        return;
      }
      for (const listener of this.listeners) {
        try {
          listener(event);
        } catch (error) {
          console.error('Realtime listener failed', error);
        }
      }
    };

    source.onerror = () => {
      // Replace the browser's fixed retry with capped exponential backoff.
      source.close();
      if (this.retiring === source) this.retiring = null;
      if (this.source !== source) return;
      this.source = null;
      if (this.listeners.size === 0) return;
      const delay = Math.min(1000 * 2 ** this.retryCount, MAX_BACKOFF_MS);
      this.retryCount += 1;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.ensureOpen();
      }, delay);
    };
  }

  private closeRetiring(): void {
    if (this.retiring) {
      this.retiring.close();
      this.retiring = null;
    }
  }

  private close(): void {
    this.clearTimer('reconnectTimer');
    this.clearTimer('hiddenTimer');
    this.closeRetiring();
    if (this.source) {
      this.source.close();
      this.source = null;
    }
    this.retryCount = 0;
  }

  private readonly handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      this.clearTimer('hiddenTimer');
      this.ensureOpen();
      return;
    }
    if (this.hiddenTimer || this.keepAliveWhileHidden) return;
    this.hiddenTimer = setTimeout(() => {
      this.hiddenTimer = null;
      if (document.visibilityState === 'hidden' && !this.keepAliveWhileHidden) this.close();
    }, HIDDEN_GRACE_MS);
  };

  private bindVisibility(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.visibilityBound = true;
  }

  private clearTimer(name: 'reconnectTimer' | 'releaseTimer' | 'hiddenTimer'): void {
    const timer = this[name];
    if (timer) {
      clearTimeout(timer);
      this[name] = null;
    }
  }

  /** Test-only: drop every subscriber, timer and listener binding. */
  reset(): void {
    this.listeners.clear();
    this.clearTimer('releaseTimer');
    this.close();
    if (this.visibilityBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
    this.visibilityBound = false;
    this.keepAliveWhileHidden = false;
    this.userId = null;
    this.opened = 0;
  }
}

export const eventStreamClient = new EventStreamClient();

/** See `EventStreamClient.setKeepAliveWhileHidden`. */
export function setRealtimeKeepAliveWhileHidden(enabled: boolean): void {
  eventStreamClient.setKeepAliveWhileHidden(enabled);
}

/** Subscribe to the tab's shared realtime stream. Returns an unsubscribe. */
export function subscribeToRealtimeEvents(userId: string, listener: RealtimeListener): () => void {
  return eventStreamClient.subscribe(userId, listener);
}
