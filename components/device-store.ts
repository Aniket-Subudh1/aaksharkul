'use client';

import { useSyncExternalStore } from 'react';

// TP-07: what this device keeps for whoever takes a test: answers not yet sent (a lost connection, a reload while
// offline), the reading preferences and, since M23, the language read in. A browser that refuses storage (some private
// windows) keeps them only in memory: `null` here.
export function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const STORE_EVENT = 'lms-runner-store';
const watchStore = (notify: () => void) => {
  window.addEventListener(STORE_EVENT, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(STORE_EVENT, notify);
    window.removeEventListener('storage', notify);
  };
};
export function writeStore(key: string, value: string | null) {
  const storage = deviceStorage();
  if (!storage) return;
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
  window.dispatchEvent(new Event(STORE_EVENT));
}
export function useStored(key: string): string | null {
  return useSyncExternalStore(
    watchStore,
    () => deviceStorage()?.getItem(key) ?? null,
    () => null,
  );
}
