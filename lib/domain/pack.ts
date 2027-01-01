import { inOrder } from '@/lib/domain/papers';
import { seededShuffle } from '@/lib/domain/shuffle';
import { EDGE_ITEM_TYPES, type Pack, type PackedItem, type PaperOrder } from '@/lib/schemas/sitting';

// M20c (EXM-01): which tests are taken at the edge, and the lock on a paper that a device holds before the start.

// A test with a code question or a file to hand in needs our server while it is taken, and a proctored one writes its
// beats and photos to the attempt (Q8). A course's test without a time limit keeps its way too (Q3).
export const sitsAtEdge = (test: {
  offeringId?: unknown;
  durationMin?: number | null;
  proctoring?: unknown;
  items: readonly { type: string }[];
}): boolean =>
  !test.proctoring &&
  !(test.offeringId && !test.durationMin) &&
  test.items.every((item) => EDGE_ITEM_TYPES.some((type) => type === item.type));

// AES-256-GCM. The first twelve bytes are the lock's own number, new each time; the end of the file is a seal, so a
// changed file does not open.
const IV = 12;
const keyOf = (key: string, use: 'encrypt' | 'decrypt') => {
  const raw = Uint8Array.from({ length: 32 }, (_, i) => Number.parseInt(key.slice(i * 2, i * 2 + 2), 16));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);
};

type Bytes = Uint8Array<ArrayBuffer>;

// M27 (EXM-10): given as gzip makes them, the words are locked small. What is locked cannot be made smaller.
export async function lock(words: string | Bytes, key: string, iv: Bytes): Promise<Bytes> {
  const data = typeof words === 'string' ? new TextEncoder().encode(words) : words;
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(key, 'encrypt'), data);
  const file = new Uint8Array(IV + locked.byteLength);
  file.set(iv);
  file.set(new Uint8Array(locked), IV);
  return file;
}

// The words of a locked file, squeezed or not. What is squeezed begins with gzip's own two bytes, as no text of ours does.
export async function unlock(file: Bytes, key: string): Promise<string> {
  const iv = file.subarray(0, IV);
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyOf(key, 'decrypt'), file.subarray(IV));
  const words = new Uint8Array(data);
  if (words[0] !== 0x1f || words[1] !== 0x8b) return new TextDecoder().decode(words);
  return new Response(new Blob([words]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

// What a phone fetches before a test, in bytes, and how long that takes on a slow line (slow 4G, 1.6 Mbit a second). The
// teacher is asked to look at a heavy one.
const HEAVY = { words: 300_000, pictures: 1_000_000 };
const SLOW = 1_600_000 / 8;
export function paperWeight(words: number, pictures: number): { bytes: number; seconds: number; heavy: boolean } {
  const bytes = words + pictures;
  const heavy = words > HEAVY.words || pictures > HEAVY.pictures;
  return { bytes, seconds: Math.ceil(bytes / SLOW), heavy };
}

// The questions of one attempt as its student is shown them, on the device: the pack's own and the ones drawn at the
// start, in the order our server worked out (`PaperOrder`); the right sides of a matching question shuffled as
// `toStudentItem` does. A question the order names and nobody sent is a fault: nothing is left out silently.
export function itemsOf(
  pack: Pick<Pack, 'items'>,
  drawn: readonly PackedItem[],
  order: PaperOrder,
  attemptId: string,
): PackedItem[] {
  const known = new Map([...pack.items, ...drawn].map((item) => [item.id, item]));
  return order.map(({ id, order: places }) => {
    const item = known.get(id);
    if (!item) throw new Error(`Question ${id} is not in the paper.`);
    const { options, pairs } = item;
    return {
      ...item,
      options: options && inOrder(options, places),
      pairs: pairs && { ...pairs, rights: seededShuffle(pairs.rights, `${attemptId}:${id}:rights`) },
    };
  });
}
