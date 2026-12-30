import {
  eventStreamClient,
  HIDDEN_GRACE_MS,
  RELEASE_GRACE_MS,
  subscribeToRealtimeEvents,
} from '../event-stream-client';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  private readonly handlers = new Map<string, Array<() => void>>();
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, handler: () => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }
  dispatch(type: string) {
    for (const handler of this.handlers.get(type) ?? []) handler();
  }
  close() {
    this.closed = true;
  }
}

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

function openSources() {
  return FakeEventSource.instances.filter((source) => !source.closed);
}

beforeAll(() => {
  (globalThis as unknown as { EventSource: typeof FakeEventSource }).EventSource = FakeEventSource;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  visibility = 'visible';
  FakeEventSource.instances = [];
  eventStreamClient.reset();
});

afterEach(() => {
  eventStreamClient.reset();
  jest.useRealTimers();
});

describe('event stream client', () => {
  it('shares one EventSource between subscribers and fans events out', () => {
    const first = jest.fn();
    const second = jest.fn();
    subscribeToRealtimeEvents('user-1', first);
    subscribeToRealtimeEvents('user-1', second);

    expect(FakeEventSource.instances).toHaveLength(1);
    FakeEventSource.instances[0]!.onmessage?.({
      data: JSON.stringify({ type: 'issue.updated', userId: 'u', timestamp: 1 }),
    });
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ type: 'issue.updated' }));
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('keeps the stream across an unmount/remount such as a route change', () => {
    const unsubscribe = subscribeToRealtimeEvents('user-1', jest.fn());
    unsubscribe();
    jest.advanceTimersByTime(RELEASE_GRACE_MS - 1);
    subscribeToRealtimeEvents('user-1', jest.fn());
    jest.advanceTimersByTime(RELEASE_GRACE_MS * 2);

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(openSources()).toHaveLength(1);
  });

  it('closes the stream once the last subscriber has been gone for the grace period', () => {
    const unsubscribe = subscribeToRealtimeEvents('user-1', jest.fn());
    unsubscribe();
    unsubscribe();
    jest.advanceTimersByTime(RELEASE_GRACE_MS);

    expect(openSources()).toHaveLength(0);
  });

  it('does not reopen an open stream when the tab becomes visible again', () => {
    subscribeToRealtimeEvents('user-1', jest.fn());
    setVisibility('hidden');
    setVisibility('visible');
    setVisibility('visible');

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(openSources()).toHaveLength(1);
  });

  it('pauses a tab left hidden and reconnects when it is shown', () => {
    subscribeToRealtimeEvents('user-1', jest.fn());
    setVisibility('hidden');
    jest.advanceTimersByTime(HIDDEN_GRACE_MS);
    expect(openSources()).toHaveLength(0);

    setVisibility('visible');
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(openSources()).toHaveLength(1);
  });

  it('keeps a hidden tab connected while keep-alive is on, then releases it', () => {
    subscribeToRealtimeEvents('user-1', jest.fn());
    eventStreamClient.setKeepAliveWhileHidden(true);
    setVisibility('hidden');
    jest.advanceTimersByTime(HIDDEN_GRACE_MS * 2);
    expect(openSources()).toHaveLength(1);

    eventStreamClient.setKeepAliveWhileHidden(false);
    jest.advanceTimersByTime(HIDDEN_GRACE_MS);
    expect(openSources()).toHaveLength(0);
  });

  it('reconnects with backoff after an error, without a second parallel stream', () => {
    subscribeToRealtimeEvents('user-1', jest.fn());
    FakeEventSource.instances[0]!.onerror?.();
    setVisibility('visible');
    expect(FakeEventSource.instances).toHaveLength(1);

    jest.advanceTimersByTime(1000);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(openSources()).toHaveLength(1);
  });

  it('never reuses a stream across different users', () => {
    subscribeToRealtimeEvents('user-1', jest.fn());
    subscribeToRealtimeEvents('user-2', jest.fn());

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
  });

  it('hands over to a replacement stream on a planned server reconnect without a gap', () => {
    const listener = jest.fn();
    subscribeToRealtimeEvents('user-1', listener);
    const original = FakeEventSource.instances[0]!;
    original.onopen?.();

    original.dispatch('reconnect');
    // The replacement opens immediately, with no backoff delay.
    expect(FakeEventSource.instances).toHaveLength(2);
    const replacement = FakeEventSource.instances[1]!;
    // The old stream keeps delivering until the replacement has connected.
    expect(original.closed).toBe(false);
    original.onmessage?.({
      data: JSON.stringify({ type: 'issue.updated', userId: 'u', timestamp: 1 }),
    });
    expect(listener).toHaveBeenCalledTimes(1);

    replacement.onopen?.();
    expect(original.closed).toBe(true);
    expect(openSources()).toEqual([replacement]);

    // The old stream's closing error must not schedule a backoff reconnect.
    original.onerror?.();
    jest.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('falls back to backoff when the replacement fails, then closes everything on release', () => {
    const unsubscribe = subscribeToRealtimeEvents('user-1', jest.fn());
    const original = FakeEventSource.instances[0]!;
    original.dispatch('reconnect');
    const replacement = FakeEventSource.instances[1]!;

    replacement.onerror?.();
    expect(replacement.closed).toBe(true);
    jest.advanceTimersByTime(1000);
    expect(FakeEventSource.instances).toHaveLength(3);

    unsubscribe();
    jest.advanceTimersByTime(RELEASE_GRACE_MS);
    expect(openSources()).toHaveLength(0);
  });

  it('ignores a reconnect announcement from a stream that is already retired', () => {
    subscribeToRealtimeEvents('user-1', jest.fn());
    const original = FakeEventSource.instances[0]!;
    original.dispatch('reconnect');
    original.dispatch('reconnect');

    expect(FakeEventSource.instances).toHaveLength(2);
  });
});
