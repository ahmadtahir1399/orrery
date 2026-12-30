'use client';

import { useEffect, useState } from 'react';

/**
 * Display label for the in-call mute shortcut handled by GlobalVoiceProvider
 * (Ctrl+D, or ⌘D on Apple platforms). Starts with the non-Apple label so the
 * server render and first client render match.
 */
export function useMuteShortcutLabel(): string {
  const [label, setLabel] = useState('Ctrl+D');
  useEffect(() => {
    if (typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform)) {
      setLabel('⌘D');
    }
  }, []);
  return label;
}
