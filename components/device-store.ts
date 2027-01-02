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
const onlineEvents = (notify: () => void) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
};
// Whether the device says it has a connection.
export const useOnline = (): boolean =>
  useSyncExternalStore(
    onlineEvents,
    () => navigator.onLine,
    () => true,
  );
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
// Answers not yet sent, under these and the attempt's id: of a test at the edge (M27, `edge-sitting`), and of one taken
// through our own server.
export const OWED = 'lms-owed-';
export const OWED_TO_US = 'lms-attempt-';
export function keysUnder(prefix: string): string[] {
  const storage = deviceStorage();
  return storage ? Object.keys(storage).filter((key) => key.startsWith(prefix)) : [];
}
// All that is kept under a prefix, as the text of `[key, value][]`.
export function useStoredUnder(prefix: string): string {
  return useSyncExternalStore(
    watchStore,
    () => JSON.stringify(keysUnder(prefix).map((key) => [key, deviceStorage()?.getItem(key)])),
    () => '[]',
  );
}
export function useStored(key: string): string | null {
  return useSyncExternalStore(
    watchStore,
    () => deviceStorage()?.getItem(key) ?? null,
    () => null,
  );
}
