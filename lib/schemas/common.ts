import { z } from 'zod';

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

// M24: the key that marks of one part of a marking policy are kept under. `none` is a form's word for no part, and the
// names every object has already would be found in one that holds no marks at all.
const PART_KEY = /^[a-z][a-zA-Z0-9]{0,23}$/;
export const isPartKey = (key: string) => PART_KEY.test(key) && key !== 'none' && !(key in {});
// The last page a list opens; what stands after it is found by searching (`PageNav` offers no page beyond it).
export const LAST_PAGE = 10_000;
export const page = z.coerce.number().int().min(1).max(LAST_PAGE).default(1);
export const pageSize = 10;

// Boxes that share one name, which ends in []: one of them, several, or none.
export const list = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess((value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]), z.array(item).max(max));

// A form sends an empty box as '': nothing was typed.
export const blankIsMissing = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

// Rows of boxes (components/rows-input.tsx): row 3's boxes are `name_3` and `code_3`, for the rows below the number posted
// as `rows`. A row with nothing in it is left out, so a number may be missing.
export const rowCount = (most: number) => z.coerce.number().int().min(0).max(most);
export const cell = (raw: Record<string, unknown>, box: string, i: number) => String(raw[`${box}_${i}`] ?? '').trim();
export const MOST_ROWS = 200;

// The rows that hold something, each with its number `i`. What is wrong is said under the box's own name, so that the
// window marks that box.
export function readRows<T extends z.ZodObject>(
  row: T,
  raw: Record<string, unknown>,
  ctx: z.RefinementCtx,
  count = 'rows',
): (z.output<T> & { i: number })[] {
  const boxes = Object.keys(row.shape);
  const rows: (z.output<T> & { i: number })[] = [];
  let filled = 0;
  // A window numbers its rows on, so one that lost many has numbers beyond the most it may hold.
  const posted = rowCount(10 * MOST_ROWS).safeParse(raw[count]).data ?? 0;
  for (let i = 0; i < posted; i++) {
    const values = Object.fromEntries(boxes.map((box) => [box, cell(raw, box, i)]));
    if (Object.values(values).every((value) => value === '')) continue;
    filled += 1;
    const read = row.safeParse(values);
    if (read.success) rows.push({ ...read.data, i });
    else {
      for (const { path, message } of read.error.issues) {
        ctx.addIssue({ code: 'custom', path: [`${String(path[0] ?? boxes[0])}_${i}`], message });
      }
    }
  }
  if (filled === 0) ctx.addIssue({ code: 'custom', message: 'Fill in at least one row.' });
  if (filled > MOST_ROWS) ctx.addIssue({ code: 'custom', message: `Add up to ${MOST_ROWS} at a time.` });
  return rows;
}

// What is one person's or one thing's alone (an e-mail, a roll number) is on one row; the later one is told.
export function onceEach<T extends { i: number }>(
  rows: readonly T[],
  boxes: readonly (keyof T & string)[],
  ctx: z.RefinementCtx,
) {
  for (const box of boxes) {
    const above = new Set<unknown>();
    for (const { i, [box]: value } of rows) {
      const message = `${String(value)} is on a row above already.`;
      if (value && above.has(value)) ctx.addIssue({ code: 'custom', path: [`${box}_${i}`], message });
      above.add(value);
    }
  }
}

// M19b (02 §6.5): the `Cache-Tag` of what the CDN keeps until a deploy clears it (`next.config.ts`, `scripts/clear-edge.ts`).
export const DEPLOY_TAG = 'deploy';

// Rich text is Tiptap JSON from StarterKit (ADR-11). Only these node and mark types are stored, so a document
// that passes this schema always renders with @tiptap/html (which throws on an unknown type).
const RICH_TEXT_NODES = [
  'paragraph',
  'text',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'hardBreak',
  'horizontalRule',
] as const;
const RICH_TEXT_MARKS = ['bold', 'italic', 'underline', 'strike', 'code', 'link'] as const;
const MAX_RICH_TEXT_BYTES = 100 * 1024;
const unsupported = { error: 'Unsupported content.' };
const attrs = z.record(z.string(), z.json()).optional();

const RichTextNode = z.object({
  type: z.enum(RICH_TEXT_NODES, unsupported),
  attrs,
  text: z.string().optional(),
  marks: z.array(z.object({ type: z.enum(RICH_TEXT_MARKS, unsupported), attrs })).optional(),
  get content() {
    return z.array(RichTextNode).optional();
  },
});
type RichTextNode = z.infer<typeof RichTextNode>;

export const RichTextDoc = z.object(
  { type: z.literal('doc', unsupported), content: z.array(RichTextNode).optional() },
  unsupported,
);
export type RichTextDoc = z.infer<typeof RichTextDoc>;

const hasText = (node: RichTextNode): boolean => Boolean(node.text?.trim()) || (node.content ?? []).some(hasText);

// A rich-text form field: the editor's hidden input holds the JSON ('' when empty). A document with no text becomes
// null, so an untouched editor stores nothing and a required plan that is empty counts as missing.
export const richText = z
  .string()
  .default('')
  .refine((value) => new TextEncoder().encode(value).length <= MAX_RICH_TEXT_BYTES, 'Use 100 KB or less.')
  .transform((value, ctx) => {
    if (!value.trim()) return null;
    try {
      return JSON.parse(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Unsupported content.' });
      return z.NEVER;
    }
  })
  .pipe(RichTextDoc.nullable())
  .transform((doc) => (doc && (doc.content ?? []).some(hasText) ? doc : null));

// A calendar date typed into <input type="date">; the action turns it into 00:00 IST with istDateToDate.
export const istDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.')
  .refine((value) => {
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, 'Enter a real date.');

// A wall-clock time typed into <input type="time"> (HH:mm); the action reads it as IST with parseIstLocal.
export const istTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time.');

// <input type="datetime-local"> sends no time zone; the action reads it as IST with parseIstLocal. Two of these
// compare as strings in the same order as the times they name.
export const istDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Enter a date and time.');

// Hand-entered marks; the action rounds them to 2 decimals with roundHalfUp.
export const marks = z.coerce
  .number({ error: 'Enter a number.' })
  .min(0, 'Marks cannot be negative.')
  .max(1000, 'Use at most 1000 marks.');

// The product's name everywhere, in the UI, emails, files and metadata, and its wordmark (Aniket, 15 Dec 2026; it was
// "Devsomeware LMS" from M13). Devsomeware Private Limited publishes it.
export const BRAND = {
  product: 'Aaksharkul',
  legal: 'Devsomeware Private Limited',
} as const;
