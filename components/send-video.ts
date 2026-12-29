'use client';

import { z } from 'zod';
import { partRange } from '@/lib/domain/uploads';
import { LINKS_AT_ONCE, PartLinks, PartsLeft, type UploadedFile, type UploadStep } from '@/lib/schemas/uploads';

// M22b (VID-12): a lesson's video on its way from this browser to storage, in parts. What is lost on the way goes again,
// and without a connection it waits for as long as it takes. What the store has never travels twice, also when the tab was
// closed and the file is chosen again.

const PARTS_AT_ONCE = 3;
// Rounds in a row in which nothing arrived although our own site answers.
const TRIES = 8;
// A part that has moved no byte for so long is given up. Its last bytes wait in the line's buffer, on a slow one for long.
const STILL_MS = 120_000;
const MB = 1024 * 1024;

const DROPPED = 'The connection dropped during the upload. Try again.';
const REFUSED = 'The upload was refused. Reload the page and try again.';

export type Sending = {
  // Ends it, with the reason as its error. What has arrived of a video stays until `dropVideo`.
  signal?: AbortSignal;
  onProgress: (pct: number) => void;
  // True while our site cannot be reached.
  onWaiting?: (waiting: boolean) => void;
  // The upload's name on the server, once it has one.
  onKey?: (key: string) => void;
};

// What our server refused for a reason that asking again does not change.
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function ask<T>(step: UploadStep, answer: z.ZodType<T>): Promise<T> {
  const response = await fetch('/api/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(step),
    signal: AbortSignal.timeout(60_000),
  }).catch(() => null);
  const body: unknown = await response?.json().catch(() => null);
  const right = answer.safeParse(body);
  if (response?.ok && right.success) return right.data;
  const said = z.object({ message: z.string() }).safeParse(body).data?.message;
  if (response && response.status >= 400 && response.status < 500) {
    throw new Refused(response.status, said ?? REFUSED);
  }
  throw new Error(said ?? DROPPED);
}

// Fails for a file that was moved, changed or is still being written since it was chosen.
const read = (blob: Blob) =>
  blob.arrayBuffer().catch(() => {
    throw new Error('This file could not be read. Choose it again.');
  });

// Tells this file from another when it is chosen again: all of 10 GB would take longer to read than its first parts to
// send.
async function markOf(file: File): Promise<string> {
  const from = [0, Math.floor(file.size / 2), Math.max(0, file.size - MB)];
  const some = new Blob([String(file.size), ...from.map((at) => file.slice(at, at + MB))]);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await read(some)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const siteAnswers = () =>
  fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).then(
    ({ ok }) => ok,
    () => false,
  );

// After so many seconds, or as soon as the device is online again.
function pause(seconds: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const over = new AbortController();
    const end = () => {
      clearTimeout(timer);
      over.abort();
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    const timer = setTimeout(end, seconds * 1000);
    window.addEventListener('online', end, { signal: over.signal });
    signal.addEventListener('abort', end, { signal: over.signal });
  });
}

// A phone that goes to sleep sends nothing: its screen stays on until `over`, where the browser can do that. The lock
// ends by itself when the page is left, and is asked for again on the way back.
function stayAwake(over: AbortSignal) {
  const hold = async () => {
    if (document.visibilityState !== 'visible') return;
    const lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (over.aborted) void lock?.release();
    else over.addEventListener('abort', () => void lock?.release());
  };
  void hold();
  document.addEventListener('visibilitychange', hold, { signal: over });
}

// Every tab of this browser can see by its lock that an upload is on its way, so none names it as stopped. A lock ends
// with its tab.
function holdLock(key: string, over: AbortSignal) {
  const held = () => over.aborted || new Promise((resolve) => over.addEventListener('abort', resolve));
  void navigator.locks.request(key, { mode: 'shared' }, held);
}
export const keysOnTheWay = async () => new Set((await navigator.locks.query()).held?.map(({ name }) => name));

// Sends one part to its link. XMLHttpRequest, as `fetch` does not say how much has gone.
function sendPart(url: string, part: Blob, signal: AbortSignal, onSent: (bytes: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const stop = () => xhr.abort();
    let still = setTimeout(stop, STILL_MS);
    xhr.open('PUT', url);
    xhr.upload.onprogress = ({ loaded }) => {
      clearTimeout(still);
      still = setTimeout(stop, STILL_MS);
      onSent(loaded);
    };
    // Whether it arrived, was refused (its link has expired) or was cut off.
    xhr.onloadend = () => {
      clearTimeout(still);
      signal.removeEventListener('abort', stop);
      const arrived = xhr.status >= 200 && xhr.status < 300;
      onSent(arrived ? part.size : 0);
      resolve(arrived);
    };
    signal.addEventListener('abort', stop);
    xhr.send(part);
  });
}

export async function sendVideo(
  file: File,
  { contextId: offeringId, durationSec }: { contextId: string; durationSec?: number },
  { signal = new AbortController().signal, onProgress, onWaiting, onKey }: Sending,
): Promise<UploadedFile> {
  const { name: fileName, type: contentType, size } = file;
  const mark = await markOf(file);
  const bytesOf = (part: number) => {
    const { start, end } = partRange(size, part);
    return file.slice(start, end);
  };
  // The last share told, in tenths of a per cent.
  let shown = 0;

  // Sends the next parts and answers how many arrived. After one that did not, no other begins: what is missing is asked
  // of the store again, and the next links are new.
  async function sendSome({ key, left }: PartsLeft): Promise<number> {
    const parts = left.slice(0, LINKS_AT_ONCE);
    const { urls } = await ask({ step: 'links', key, parts }, PartLinks);
    const total = (bytes: Iterable<number>) => [...bytes].reduce((sum, some) => sum + some, 0);
    const before = size - total(left.map((part) => bytesOf(part).size));
    const sent = new Map<number, number>();
    const tell = () => {
      const pct = Math.floor((1000 * (before + total(sent.values()))) / size) / 10;
      if (pct !== shown) onProgress((shown = pct));
    };
    tell();
    const queue = parts.map((part, i) => ({ part, url: urls[i] }));
    let arrived = 0;
    let lost = false;
    const lane = async () => {
      for (let next = queue.shift(); next && !lost && !signal.aborted; next = queue.shift()) {
        const { part, url } = next;
        const whole = await sendPart(url, bytesOf(part), signal, (bytes) => {
          sent.set(part, bytes);
          tell();
        });
        if (whole) arrived += 1;
        else lost = true;
      }
    };
    await Promise.all(Array.from({ length: PARTS_AT_ONCE }, lane));
    signal.throwIfAborted();
    return arrived;
  }

  const over = new AbortController();
  signal.addEventListener('abort', () => over.abort(), { signal: over.signal });
  stayAwake(over.signal);
  try {
    let key = '';
    let at: PartsLeft | null = null;
    let problem = new Error(DROPPED);
    let tries = 0;
    for (;;) {
      let arrived = 0;
      try {
        signal.throwIfAborted();
        at ??= await ask({ step: 'start', offeringId, fileName, contentType, size, mark }, PartsLeft);
        if (at.key !== key) {
          key = at.key;
          holdLock(key, over.signal);
          onKey?.(key);
        }
        if (at.left.length > 0) arrived = await sendSome(at);
        at = await ask({ step: 'finish', key: at.key }, PartsLeft);
        if (at.left.length === 0) return { key: at.key, fileName, contentType, size, durationSec };
      } catch (error) {
        signal.throwIfAborted();
        // A 404 once it has begun: another tab finished this file, or let go of it. Beginning again finds out.
        if (error instanceof Refused && (error.status !== 404 || at === null)) throw error;
        if (error instanceof Error) problem = error;
        at = null;
      }
      tries = arrived > 0 ? 0 : tries + 1;
      if (tries === 0) continue;
      if (tries === TRIES) throw problem;
      await read(file.slice(0, 1));
      // Without a limit: a power cut of an hour ends no upload.
      for (let wait = 1; !(await siteAnswers()); wait = Math.min(30, wait * 2)) {
        onWaiting?.(true);
        await pause(wait, signal);
      }
      onWaiting?.(false);
      await pause(Math.min(30, 2 ** (tries - 1)), signal);
    }
  } finally {
    over.abort();
  }
}

// Taken off a list before it was whole: the store lets go of what it has. Nobody waits for this; if it is lost, the parts
// go a week after they began.
export function dropVideo(key: string): void {
  navigator.sendBeacon('/api/uploads', JSON.stringify({ step: 'drop', key } satisfies UploadStep));
}
