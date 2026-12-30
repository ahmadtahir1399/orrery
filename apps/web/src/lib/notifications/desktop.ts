'use client';

/**
 * Browser-side delivery helpers: OS notifications via the Notification API and
 * a cross-tab claim so a notification is only announced once per browser even
 * when several tabs of the app are open.
 */

export type DesktopPermission = NotificationPermission | 'unsupported';

export function getDesktopPermission(): DesktopPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return window.Notification.permission;
}

export async function requestDesktopPermission(): Promise<DesktopPermission> {
  if (getDesktopPermission() === 'unsupported') return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return getDesktopPermission();
  }
}

export function showDesktopNotification(options: {
  title: string;
  body: string;
  tag: string;
  icon?: string | null;
  onClick?: () => void;
}): boolean {
  if (getDesktopPermission() !== 'granted') return false;
  try {
    const notification = new window.Notification(options.title, {
      body: options.body,
      tag: options.tag,
      ...(options.icon ? { icon: options.icon } : {}),
    });
    notification.onclick = () => {
      window.focus();
      options.onClick?.();
      notification.close();
    };
    return true;
  } catch {
    // Some mobile browsers expose the API but only allow service-worker
    // notifications; the in-app toast still covers those.
    return false;
  }
}

const CLAIM_PREFIX = 'orrery-alert:';
const CLAIM_TTL_MS = 10 * 60 * 1000;

function pruneClaims(storage: Storage, now: number) {
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (!key?.startsWith(CLAIM_PREFIX)) continue;
    const at = Number(storage.getItem(key));
    if (!Number.isFinite(at) || now - at > CLAIM_TTL_MS) storage.removeItem(key);
  }
}

/**
 * Resolve to true in exactly one tab (best effort) for a given alert id. The
 * visible tab claims immediately; background tabs wait briefly so a visible
 * tab wins the race and announces in-app instead of via the OS.
 */
export async function claimAlert(alertId: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (document.visibilityState !== 'visible') {
    await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 200));
  }
  try {
    const storage = window.localStorage;
    const key = `${CLAIM_PREFIX}${alertId}`;
    if (storage.getItem(key)) return false;
    const now = Date.now();
    storage.setItem(key, String(now));
    if (Math.random() < 0.1) pruneClaims(storage, now);
    return true;
  } catch {
    return true;
  }
}

/** Prefix the tab title with an unread count, e.g. `(3) Orrery`. 0 restores it. */
export function setTitleUnreadCount(count: number) {
  if (typeof document === 'undefined') return;
  const stripped = document.title.replace(/^\(\d+\+?\)\s+/, '');
  document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${stripped}` : stripped;
}
