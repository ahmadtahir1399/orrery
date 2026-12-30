'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Per-device alert preferences (sound, desktop banners). These live in the
 * browser rather than the account because they describe this device: a user
 * may want sound on their laptop and silence on a shared screen.
 */
export interface NotificationAlertState {
  /** Play a tone for mentions and other personal notifications. */
  soundEnabled: boolean;
  /** Also play a softer tone for new chat messages in the open project chat. */
  chatMessageSounds: boolean;
  /** 0–1 */
  volume: number;
  /** Show OS-level notifications while the tab is in the background. */
  desktopEnabled: boolean;
  /** Alert (toast + chime) when a teammate starts a call you can join. */
  callAlerts: boolean;
  /** Soft tones when people join or leave the call you are in. */
  callSounds: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  setChatMessageSounds: (enabled: boolean) => void;
  setVolume: (volume: number) => void;
  setDesktopEnabled: (enabled: boolean) => void;
  setCallAlerts: (enabled: boolean) => void;
  setCallSounds: (enabled: boolean) => void;
}

const safeStorage = createJSONStorage(() => {
  try {
    return window.localStorage;
  } catch {
    const memory = new Map<string, string>();
    return {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
      removeItem: (key: string) => void memory.delete(key),
    };
  }
});

export const useNotificationAlertStore = create<NotificationAlertState>()(
  persist(
    (set) => ({
      soundEnabled: true,
      chatMessageSounds: true,
      volume: 0.6,
      desktopEnabled: false,
      callAlerts: true,
      callSounds: true,
      setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
      setChatMessageSounds: (chatMessageSounds) => set({ chatMessageSounds }),
      setVolume: (volume) => set({ volume: Math.max(0, Math.min(1, volume)) }),
      setDesktopEnabled: (desktopEnabled) => set({ desktopEnabled }),
      setCallAlerts: (callAlerts) => set({ callAlerts }),
      setCallSounds: (callSounds) => set({ callSounds }),
    }),
    {
      name: 'orrery-notification-alerts',
      version: 1,
      storage: safeStorage,
      partialize: (state) => ({
        soundEnabled: state.soundEnabled,
        chatMessageSounds: state.chatMessageSounds,
        volume: state.volume,
        desktopEnabled: state.desktopEnabled,
        callAlerts: state.callAlerts,
        callSounds: state.callSounds,
      }),
    }
  )
);
