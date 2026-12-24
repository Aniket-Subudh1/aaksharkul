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

export async function lock(text: string, key: string, iv: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const data = new TextEncoder().encode(text);
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(key, 'encrypt'), data);
  const file = new Uint8Array(IV + locked.byteLength);
  file.set(iv);
  file.set(new Uint8Array(locked), IV);
  return file;
}

export async function unlock(file: Uint8Array<ArrayBuffer>, key: string): Promise<string> {
  const iv = file.subarray(0, IV);
  const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyOf(key, 'decrypt'), file.subarray(IV));
  return new TextDecoder().decode(text);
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
