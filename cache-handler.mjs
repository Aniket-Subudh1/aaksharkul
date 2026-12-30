// @ts-check
import { Redis } from 'ioredis';
import { tagsManifest } from 'next/dist/server/lib/incremental-cache/tags-manifest.external.js';

// M18 T2 (ADR-24): the store behind `'use cache'` (`cacheHandlers.default` in next.config.ts).
//
// Entries stay in this process's memory, so a hit costs no network. What is shared is the fact that a tag was expired:
// every web process, and the worker through `lib/cache-tags.ts`, publishes it on a Redis channel, and every web process
// listens. So a change made through one process is forgotten by all of them at once, which is what kept `'use cache'`
// to three reference readers before (ADR-15: "in-memory caches on several web instances drift apart").
//
// The same fact is also written as a key that lives two hours. A process that lost its connection reads those keys when
// it is back, so a message it missed is not lost. Nothing here reads Redis on a request, and Redis holds only these
// small keys (it is `noeviction`, and it is not a cache).
//
// The interface is the one documented in the bundled
// `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/cacheHandlers.md`.

const MAX_BYTES = 64 * 1024 * 1024;
export const CHANNEL = 'lms:cache:expired';
export const TAG_KEY = 'lms:cache:tag:';
export const TAG_TTL_SECONDS = 2 * 60 * 60;
// Tags that nothing kept here carries: every action expires one so that the acting person's browser drops the screens it
// holds (`lib/action.ts`). They are not passed on to other processes.
export const BROWSER_ONLY = 'screens:';

/**
 * @typedef {{ value: Uint8Array, tags: string[], stale: number, timestamp: number, expire: number, revalidate: number }} Stored
 * @typedef {{ tags: string[], at: number, expire?: number, serveStale?: boolean }} Expiry
 */

/** @type {Map<string, Stored>} most recently used last */
const entries = new Map();
let bytes = 0;
/** @type {Map<string, Promise<void>>} */
const pendingSets = new Map();
// Next's own list, as its built-in handler uses it: the finished pages Next keeps (a route with `s-maxage`) are checked
// against it. With a list of our own, a tag expired by another process, the worker or `expireTags` would leave such a
// page as it was for its `revalidate` seconds, and once more for whoever opens it next: a page taken off sale included.
const tagTimes = tagsManifest;

/** @param {Expiry} expiry */
function mark({ tags, at, expire, serveStale }) {
  for (const tag of tags) {
    const times = tagTimes.get(tag) ?? {};
    if (serveStale) {
      // Served while a fresh one is made, and gone after `expire` seconds.
      times.stale = at;
      if (expire !== undefined) times.expired = at + expire * 1000;
    } else {
      times.expired = at;
    }
    tagTimes.set(tag, times);
  }
}

/** @param {string} cacheKey */
function drop(cacheKey) {
  const entry = entries.get(cacheKey);
  if (!entry) return;
  bytes -= entry.value.byteLength + cacheKey.length;
  entries.delete(cacheKey);
}

/** @param {unknown} error */
function report(error) {
  console.error(JSON.stringify({ level: 'error', msg: 'cache tags: redis', error: String(error) }));
}

/** @type {Redis | null} */
let publisher = null;
let linked = false;

// On first use, not at import: the build imports this file with no environment.
function link() {
  if (linked) return;
  linked = true;
  // The one beside the server where there is one (M18b): a mark is published on the path of the action that made it.
  const url = process.env.REDIS_FAST_URL || process.env.REDIS_URL;
  if (!url) return;
  publisher = new Redis(url, { maxRetriesPerRequest: 2 });
  const subscriber = new Redis(url, { maxRetriesPerRequest: null });
  publisher.on('error', report);
  subscriber.on('error', report);
  subscriber.on('message', (_channel, message) => mark(JSON.parse(message)));
  subscriber.subscribe(CHANNEL).catch(report);
  let wasReady = false;
  subscriber.on('ready', () => {
    // Back after a break: whatever was published meanwhile is in the keys.
    if (wasReady) void resync().catch(report);
    wasReady = true;
  });
}

async function resync() {
  if (!publisher) return;
  let cursor = '0';
  do {
    const [next, keys] = await publisher.scan(cursor, 'MATCH', `${TAG_KEY}*`, 'COUNT', 500);
    cursor = next;
    if (keys.length === 0) continue;
    const values = await publisher.mget(keys);
    keys.forEach((key, i) => {
      const at = Number(values[i]);
      if (at > 0) mark({ tags: [key.slice(TAG_KEY.length)], at });
    });
  } while (cursor !== '0');
}

/** @type {import('next/cache').CacheHandler} */
const handler = {
  async get(cacheKey) {
    link();
    await pendingSets.get(cacheKey);
    const entry = entries.get(cacheKey);
    if (!entry) return undefined;
    // Next compares `timestamp` with `expire` itself; soft tags come through `getExpiration`.
    let revalidate = entry.revalidate;
    const now = Date.now();
    for (const tag of entry.tags) {
      const { stale = 0, expired = 0 } = tagTimes.get(tag) ?? {};
      if (expired > entry.timestamp && expired <= now) {
        drop(cacheKey);
        return undefined;
      }
      if (stale > entry.timestamp) revalidate = -1;
    }
    entries.delete(cacheKey);
    entries.set(cacheKey, entry);
    const { value } = entry;
    return {
      ...entry,
      revalidate,
      // A stream can be read once, so every hit gets its own over the stored bytes.
      value: new ReadableStream({
        start(controller) {
          controller.enqueue(value);
          controller.close();
        },
      }),
    };
  },

  async set(cacheKey, pendingEntry) {
    link();
    /** @type {() => void} */
    let done = () => {};
    pendingSets.set(
      cacheKey,
      new Promise((resolve) => {
        done = resolve;
      }),
    );
    try {
      const entry = await pendingEntry;
      // Kept as bytes: holding the stream would hold the request that produced it.
      const value = new Uint8Array(await new Response(entry.value).arrayBuffer());
      drop(cacheKey);
      entries.set(cacheKey, { ...entry, value });
      bytes += value.byteLength + cacheKey.length;
      for (const oldest of entries.keys()) {
        if (bytes <= MAX_BYTES) break;
        drop(oldest);
      }
    } finally {
      done();
      pendingSets.delete(cacheKey);
    }
  },

  // Tag state arrives by message, so there is nothing to fetch before a request.
  async refreshTags() {
    link();
  },

  async getExpiration(tags) {
    return Math.max(...tags.map((tag) => tagTimes.get(tag)?.expired ?? 0), 0);
  },

  async updateTags(tags, durations) {
    link();
    /** @type {Expiry} */
    const expiry = { tags, at: Date.now(), expire: durations?.expire, serveStale: durations !== undefined };
    mark(expiry);
    const shared = tags.filter((tag) => !tag.startsWith(BROWSER_ONLY));
    if (!publisher || shared.length === 0) return;
    const batch = publisher.multi();
    // The keys record immediate expiry only: a tag that may still be served stale needs no catching up.
    if (!expiry.serveStale)
      for (const tag of shared) batch.set(`${TAG_KEY}${tag}`, String(expiry.at), 'EX', TAG_TTL_SECONDS);
    batch.publish(CHANNEL, JSON.stringify({ ...expiry, tags: shared }));
    // If Redis cannot be reached the write that caused this has already happened and this process has forgotten the
    // entry, so the action must not fail: the other processes catch up from the keys, or when the entry's life ends.
    await batch.exec().catch(report);
  },
};

export default handler;
