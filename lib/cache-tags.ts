import 'server-only';
import { nearRedis } from '@/lib/queue';

// M18 T2: the tags of the server-side cached reads, and how code outside a Server Action expires one.
// An action calls `updateTag(tag)` from `next/cache`; the cache handler (`cache-handler.mjs`) then tells every web
// process. The worker and the route handlers cannot call that, so they call `expireTags`, which says the same thing on
// the same channel.
// M19: a tag names its workspace unless it names a record whose id is unique on the whole platform.
export const cacheTags = {
  // Terms, departments, batches and schools: the lists in filters and forms, and their counts.
  structure: (workspaceId: string) => `structure:${workspaceId}`,
  // Programmes and the courses they list, as forms and filters offer them.
  catalog: (workspaceId: string) => `catalog:${workspaceId}`,
  // A workspace's settings of one key.
  settings: (workspaceId: string, key: string) => `settings:${workspaceId}:${key}`,
  // An offering's modules and lessons: the lesson tree, and the lesson totals in the classroom header.
  content: (offeringId: string) => `content:${offeringId}`,
  // The rest of the classroom header: the count of students.
  classroom: (offeringId: string) => `classroom:${offeringId}`,
  // A catalogue course's code, title and coordinator, shown on each of its offerings.
  course: (courseId: string) => `course:${courseId}`,
  // M21: one of the platform's own settings for selling (the seller, the tax, a policy): the store's gate and the
  // legal pages.
  platform: (key: string) => `platform:${key}`,
  // M21: the page that sells one thing; a workspace's own page of what it sells; the marketplace.
  listing: (listingId: string) => `listing:${listingId}`,
  storeWorkspace: (workspaceId: string) => `store:ws:${workspaceId}`,
  market: () => 'store:market',
  // M25: the workspace a name of somebody else's is the own domain of.
  siteHost: (host: string) => `site-host:${host}`,
  // M20b: the questions a test asked, kept once (`papers`). A paper never changes, so nothing expires this.
  paper: (paperId: string) => `paper:${paperId}`,
  // Every Server Action expires this one (`lib/action.ts`), for the person acting: their browser drops the page regions
  // it holds, and the page that comes back with the answer reads anew who they are (`readViewer`). Nothing kept on a
  // server carries it, so the cache handler does not pass it on to other processes.
  screens: (userId: string) => `${BROWSER_ONLY}${userId}`,
};

// The same three values as in `cache-handler.mjs`, which cannot import from the app (`lib/cache-tags.test.ts` holds
// them together).
export const BROWSER_ONLY = 'screens:';
export const CHANNEL = 'lms:cache:expired';
export const TAG_KEY = 'lms:cache:tag:';
export const TAG_TTL_SECONDS = 2 * 60 * 60;

export async function expireTags(tags: string[]): Promise<void> {
  if (tags.length === 0) return;
  const at = Date.now();
  const batch = nearRedis().multi();
  for (const tag of tags) batch.set(`${TAG_KEY}${tag}`, String(at), 'EX', TAG_TTL_SECONDS);
  batch.publish(CHANNEL, JSON.stringify({ tags, at }));
  await batch.exec();
}
