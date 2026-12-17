import { useSyncExternalStore } from 'react';
import type { IdSheet } from '../actions';

// J10 step 1: the slips an action has just answered with, held in this tab's memory on the way to the page that prints
// them. Reloading or closing the tab forgets them; the server keeps only hashes.
let kept: IdSheet | null = null;
const noSubscription = () => () => {};

export function keepSheet(sheet: IdSheet) {
  kept = sheet;
}

export const useKeptSheet = () =>
  useSyncExternalStore(
    noSubscription,
    () => kept,
    () => null,
  );
