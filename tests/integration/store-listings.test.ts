import type { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearOfferingCover, renameCourse } from '@/app/(app)/courses/actions';
import {
  publishListing,
  saveListing,
  setLessonPreview,
  unpublishListing,
} from '@/app/(app)/courses/[offeringId]/selling/actions';
import { platformRestore, platformSetModules, platformSuspend } from '@/app/(platform)/platform/actions';
import { savePolicy } from '@/app/(platform)/platform/selling/actions';
import { listCouponPages } from '@/lib/data/coupons';
import { getSellingTab } from '@/lib/data/listings';
import { db } from '@/lib/db';
import { istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import {
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M21 T7 (STO-01, STO-15, STO-16; J1): the page that sells a course, a test or a series, from the workspace's side.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];
const policy = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const written = (text: string) => ({ doc: JSON.parse(policy(text)), version: 1, updatedAt: new Date() });

let owner: Awaited<ReturnType<typeof makeUser>>;
let superadmin: Awaited<ReturnType<typeof makeUser>>;
let n = 0;

// A course of the simple kind: one course, one run, taught by `teacher`.
async function course(over: { status?: 'draft' | 'active'; teacher?: { _id: Types.ObjectId } } = {}) {
  const made = await makeCourse({ title: `Physics ${++n}` });
  const run = await makeOffering({
    courseId: made._id,
    title: made.title,
    status: over.status ?? 'active',
    ...(over.teacher && { facultyIds: [over.teacher._id] }),
  });
  return { courseId: made._id, id: String(run._id), title: made.title, slug: `physics-${n}` };
}
const page = (c: { id: string; slug: string }, over: Record<string, string> = {}) =>
  form({ item: 'course', id: c.id, pricing: 'paid', price: '499', slug: c.slug, ...over });
const listingOf = (itemId: Types.ObjectId) => Listing.findOne({ itemId }).lean();
const audits = async (entityId: Types.ObjectId | string | undefined) =>
  (await AuditLog.find({ entityId }).sort({ at: 1, _id: 1 }).lean()).map((entry) => entry.action);

async function openStore() {
  const by = newId();
  const at = new Date();
  const person = { email: 'help@example.test', phone: '+91 674 123 4567', address: 'Bhubaneswar' };
  await PlatformSetting.create([
    {
      _id: 'seller',
      value: { ...person, legalName: 'A Company', state: 'OD', gstin: '21ABCDE1234F1Z5' },
      updatedBy: by,
      updatedAt: at,
    },
    { _id: 'grievance', value: { ...person, name: 'A Person', designation: 'Officer' }, updatedBy: by, updatedAt: at },
    { _id: 'tax', value: { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' }, updatedBy: by, updatedAt: at },
    {
      _id: 'policies',
      value: { terms: written('a'), teachers: written('b'), refunds: written('c'), privacy: written('d') },
      updatedBy: by,
      updatedAt: at,
    },
  ]);
}

beforeAll(async () => {
  await db();
  await Promise.all([Listing, AuditLog].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  owner = await makeUser({ presets: ['owner'] });
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
});

afterAll(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'active', modules: MODULES } });
});

describe('saving the page (J1 step 3)', () => {
  it('makes a draft with the price in paise and copies of the title, and writes who saved what', async () => {
    await signInAs(owner);
    const c = await course();
    expect(await saveListing(page(c, { summary: ' Mechanics from the start. ' }))).toEqual({
      ok: true,
      data: undefined,
    });
    const listing = await listingOf(c.courseId);
    expect(listing).toMatchObject({
      item: 'course',
      title: c.title,
      slug: c.slug,
      pricing: 'paid',
      price: 49_900,
      summary: 'Mechanics from the start.',
      access: { kind: 'always' },
      status: 'draft',
      workspaceActive: true,
    });
    expect(String(listing?.offeringId)).toBe(c.id);

    await saveListing(page(c, { price: '1,299.50', accessKind: 'days', days: '365' }));
    const again = await listingOf(c.courseId);
    expect(again).toMatchObject({ price: 129_950, access: { kind: 'days', days: 365 }, summary: '' });
    expect(String(again?._id)).toBe(String(listing?._id));
    expect(await audits(listing?._id)).toEqual(['listing.saved', 'listing.saved']);
    const last = await AuditLog.findOne({ entityId: listing?._id }).sort({ at: -1, _id: -1 }).lean();
    expect(last).toMatchObject({ before: { price: 49_900 }, after: { price: 129_950 } });
    expect(String(last?.actorId)).toBe(String(owner._id));
  });

  it('makes a course free, whatever stands in the price box', async () => {
    await signInAs(owner);
    const c = await course();
    await saveListing(page(c, { pricing: 'free', price: 'nonsense' }));
    expect(await listingOf(c.courseId)).toMatchObject({ pricing: 'free', price: 0 });
  });

  it.each(['', '0', '0.99', '50000.01', '499.999', 'five hundred', '-499'])(
    'refuses the price "%s" beside its box',
    async (price) => {
      await signInAs(owner);
      const c = await course();
      expect(await saveListing(page(c, { price }))).toMatchObject({
        ok: false,
        code: 'VALIDATION',
        fieldErrors: { price: ['Enter an amount from ₹1 to ₹50,000, like 499.'] },
      });
      expect(await listingOf(c.courseId)).toBeNull();
    },
  );

  it('takes ₹1 and ₹50,000, the least and the most', async () => {
    await signInAs(owner);
    const [least, most] = [await course(), await course()];
    await saveListing(page(least, { price: '1' }));
    await saveListing(page(most, { price: '50,000' }));
    expect((await listingOf(least.courseId))?.price).toBe(100);
    expect((await listingOf(most.courseId))?.price).toBe(5_000_000);
  });

  it('opens until a day only if the day is still to come', async () => {
    await signInAs(owner);
    const c = await course();
    const today = istDayKey(new Date());
    expect(await saveListing(page(c, { accessKind: 'until', until: today }))).toMatchObject({
      ok: false,
      fieldErrors: { until: ['Choose a day after today.'] },
    });
    const later = istDayKey(new Date(Date.now() + 40 * 86_400_000));
    await saveListing(page(c, { accessKind: 'until', until: later }));
    expect((await listingOf(c.courseId))?.access).toMatchObject({ kind: 'until', until: later });
  });

  it('gives a web address to one page of the workspace, and offers another', async () => {
    await signInAs(owner);
    const [first, second] = [await course(), await course()];
    await saveListing(page(first));
    const message = `That web address is taken in your workspace. Try ${first.slug}-2.`;
    expect(await saveListing(page(second, { slug: first.slug }))).toEqual({
      ok: false,
      code: 'CONFLICT',
      message,
      fieldErrors: { slug: [message] },
    });
    expect(await listingOf(second.courseId)).toBeNull();
    expect(await audits(second.courseId)).toEqual([]);
  });

  it('is for whoever sells: not a teacher without the right, and no course of another workspace', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const c = await course({ teacher });
    await signInAs(teacher);
    expect(await saveListing(page(c))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await signInAs(await makeUser({ presets: ['accounts'] }));
    expect(await saveListing(page(c))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await signInAs(owner);
    await expect(saveListing(page({ id: String(newId()), slug: 'nowhere' }))).rejects.toMatchObject(NOT_FOUND);
    expect(await listingOf(c.courseId)).toBeNull();
  });

  it('is not there where the workspace does not sell', async () => {
    await signInAs(owner);
    const c = await course();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'store' } });
    const refused = await saveListing(page(c));
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
    expect(refused).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await listingOf(c.courseId)).toBeNull();
  });
});

describe('putting it on sale (J1 steps 6 to 8)', () => {
  const ref = (c: { id: string }, over: Record<string, string> = {}) => form({ item: 'course', id: c.id, ...over });

  it('waits while the store is closed', async () => {
    await signInAs(owner);
    const c = await course();
    await saveListing(page(c));
    expect(await publishListing(ref(c, { acceptTerms: 'on' }))).toEqual({
      ok: false,
      code: 'CLOSED',
      message: 'Selling opens soon. Your course page is ready and will go live when it does.',
    });
    expect((await listingOf(c.courseId))?.status).toBe('draft');
    await openStore();
  });

  it('needs a price, a published course and the teacher terms, in that order', async () => {
    await signInAs(owner);
    const draft = await course({ status: 'draft' });
    expect(await publishListing(ref(draft))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: 'Set a price or make the course free first.',
    });
    await saveListing(page(draft));
    expect(await publishListing(ref(draft))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Publish the course first (Overview → Publish course).',
    });
    const c = await course();
    await saveListing(page(c));
    expect(await publishListing(ref(c))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { acceptTerms: ['Accept the teacher terms to publish.'] },
    });
    expect((await listingOf(c.courseId))?.status).toBe('draft');
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.teacherTerms).toBeUndefined();
  });

  it('goes on sale, and records the terms accepted once for the workspace', async () => {
    await signInAs(owner);
    const [first, second] = [await course(), await course()];
    await saveListing(page(first));
    await saveListing(page(second, { pricing: 'free' }));
    expect(await publishListing(ref(first, { acceptTerms: 'on' }))).toEqual({ ok: true, data: undefined });
    const listing = await listingOf(first.courseId);
    expect(listing?.status).toBe('published');
    expect(listing?.publishedAt).toBeInstanceOf(Date);
    const terms = (await Workspace.findById(TEST_WORKSPACE_ID).lean())?.teacherTerms;
    expect(terms).toMatchObject({ version: 1 });
    expect(String(terms?.acceptedBy)).toBe(String(owner._id));
    expect(await audits(listing?._id)).toEqual(['listing.saved', 'listing.published']);
    expect(await audits(TEST_WORKSPACE_ID)).toContain('store.terms_accepted');

    // The second page needs no tick: the workspace has accepted this version.
    expect(await publishListing(ref(second))).toEqual({ ok: true, data: undefined });
    expect((await listingOf(second.courseId))?.status).toBe('published');
    // Published already: nothing more is written.
    await publishListing(ref(second));
    expect(
      (await audits((await listingOf(second.courseId))?._id)).filter((a) => a === 'listing.published'),
    ).toHaveLength(1);
  });

  it('comes off sale and goes back on with the day it was first published', async () => {
    await signInAs(owner);
    const c = await course();
    await saveListing(page(c));
    await publishListing(ref(c));
    const first = (await listingOf(c.courseId))?.publishedAt;
    expect(await unpublishListing(ref(c))).toEqual({ ok: true, data: undefined });
    expect((await listingOf(c.courseId))?.status).toBe('draft');
    await unpublishListing(ref(c));
    await publishListing(ref(c));
    const listing = await listingOf(c.courseId);
    expect(listing?.status).toBe('published');
    expect(listing?.publishedAt).toEqual(first);
    expect(await audits(listing?._id)).toEqual([
      'listing.saved',
      'listing.published',
      'listing.unpublished',
      'listing.published',
    ]);
  });

  it('asks for the terms again when they have changed', async () => {
    await signInAs(superadmin);
    await savePolicy(form({ policy: 'teachers', doc: policy('New teacher terms.') }));
    await signInAs(owner);
    const c = await course();
    await saveListing(page(c));
    expect(await publishListing(ref(c))).toMatchObject({ ok: false, fieldErrors: { acceptTerms: expect.any(Array) } });
    await publishListing(ref(c, { acceptTerms: 'on' }));
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.teacherTerms).toMatchObject({ version: 2 });
  });

  it('stays off sale when the platform took it off, or its last day has passed', async () => {
    await signInAs(owner);
    const [removed, ended] = [await course(), await course()];
    await saveListing(page(removed));
    await saveListing(page(ended));
    await Listing.updateOne(
      { itemId: removed.courseId },
      { $set: { status: 'removed', removed: { reason: 'Copied', at: new Date(), by: newId() } } },
    );
    await Listing.updateOne({ itemId: ended.courseId }, { $set: { access: { kind: 'until', until: '2026-01-01' } } });
    expect(await publishListing(ref(removed))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'We took this page off sale. Write to us to put it back.',
    });
    expect(await publishListing(ref(ended))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: 'Its last day has passed. Choose a new one first.',
    });
    expect((await listingOf(removed.courseId))?.status).toBe('removed');
  });
});

describe('a test and a series (STO-15)', () => {
  it('are sold as a course is, each once it is published', async () => {
    await signInAs(owner);
    const test = await makeAssessment({
      offeringId: null,
      mode: 'written_test',
      createdBy: owner._id,
      title: 'Mock 1',
    });
    const series = await TestSeries.create({ title: 'Mock series', createdBy: owner._id });
    await saveListing(form({ item: 'test', id: String(test._id), pricing: 'paid', price: '99', slug: 'mock-1' }));
    await saveListing(form({ item: 'series', id: String(series._id), pricing: 'paid', price: '999', slug: 'mocks' }));
    expect(await listingOf(test._id)).toMatchObject({ item: 'test', title: 'Mock 1', price: 9_900, courseId: null });
    expect(await listingOf(series._id)).toMatchObject({ item: 'series', title: 'Mock series', offeringId: null });

    expect(await publishListing(form({ item: 'test', id: String(test._id) }))).toEqual({ ok: true, data: undefined });
    expect(await publishListing(form({ item: 'series', id: String(series._id) }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Publish the series first.',
    });
    await TestSeries.updateOne({ _id: series._id }, { $set: { status: 'published' } });
    await publishListing(form({ item: 'series', id: String(series._id) }));
    expect((await listingOf(series._id))?.status).toBe('published');
  });

  it('have their own Selling screen, also where no courses are run, with no previews to choose', async () => {
    await signInAs(owner);
    const test = await makeAssessment({
      offeringId: null,
      mode: 'written_test',
      createdBy: owner._id,
      title: 'Mock 2',
      status: 'draft',
    });
    const series = await TestSeries.create({ title: 'Weekly mocks', createdBy: owner._id, status: 'published' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: ['core', 'tests', 'store'] } });
    try {
      // Before a page is saved: what a new one would start from.
      expect(await getSellingTab({ item: 'test', id: String(test._id) })).toMatchObject({
        title: 'Mock 2',
        live: false,
        page: null,
        slug: 'mock-2',
        previews: [],
      });
      await saveListing(
        form({ item: 'series', id: String(series._id), pricing: 'paid', price: '799', slug: 'weekly' }),
      );
      await publishListing(form({ item: 'series', id: String(series._id) }));
      const selling = await getSellingTab({ item: 'series', id: String(series._id) });
      expect(selling).toMatchObject({
        title: 'Weekly mocks',
        live: true,
        slug: 'weekly',
        previews: [],
        page: { status: 'published', card: { item: 'series', price: 79_900, pricing: 'paid' } },
      });
      expect(selling.link.endsWith('/c/weekly')).toBe(true);
      // A quiz of a course has none, nor has a test nobody made.
      const quiz = await makeAssessment({ offeringId: (await course()).id, createdBy: owner._id });
      await expect(getSellingTab({ item: 'test', id: String(quiz._id) })).rejects.toMatchObject(NOT_FOUND);
      await expect(getSellingTab({ item: 'series', id: String(newId()) })).rejects.toMatchObject(NOT_FOUND);
      // Someone who runs tests but may not sell is sent away.
      await signInAs(await makeUser({ presets: ['teacher'] }));
      await expect(getSellingTab({ item: 'series', id: String(series._id) })).rejects.toThrow('NEXT_REDIRECT');
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
    }
  });

  it('do not include a quiz of a course, which is sold with its course', async () => {
    await signInAs(owner);
    const c = await course();
    const quiz = await makeAssessment({ offeringId: c.id, createdBy: owner._id });
    await expect(
      saveListing(form({ item: 'test', id: String(quiz._id), pricing: 'free', slug: 'a-quiz' })),
    ).rejects.toMatchObject(NOT_FOUND);
    expect(await listingOf(quiz._id)).toBeNull();
  });
});

describe('free previews (J1 step 4)', () => {
  const lesson = (offeringId: string, over: Record<string, unknown> = {}) =>
    Lesson.create({
      offeringId,
      moduleId: newId(),
      order: 1,
      kind: 'video',
      title: 'Lecture',
      published: true,
      ...over,
    });

  it('are published videos, marked and unmarked by whoever sells', async () => {
    await signInAs(owner);
    const c = await course();
    const video = await lesson(c.id);
    const set = (lessonId: unknown, preview: boolean) =>
      setLessonPreview(form({ offeringId: c.id, lessonId: String(lessonId), preview: String(preview) }));
    expect(await set(video._id, true)).toEqual({ ok: true, data: undefined });
    expect((await Lesson.findById(video._id).lean())?.preview).toBe(true);
    await set(video._id, true);
    await set(video._id, false);
    expect((await Lesson.findById(video._id).lean())?.preview).toBe(false);
    expect(await audits(video._id)).toEqual(['lesson.preview', 'lesson.preview']);

    const hidden = await lesson(c.id, { published: false });
    expect(await set(hidden._id, true)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Publish the lesson first.',
    });
    const notes = await lesson(c.id, { kind: 'document' });
    expect(await set(notes._id, true)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Only a video can be a free preview.',
    });
    const elsewhere = await lesson(String(newId()));
    await expect(set(elsewhere._id, true)).rejects.toMatchObject(NOT_FOUND);
    expect(await Lesson.countDocuments({ preview: true })).toBe(0);
  });
});

// M21 T17 (J1 steps 2, 4 and 7): what the Selling tab reads.
describe('the Selling tab', () => {
  it('starts from the course’s title with no page yet, and says what publishing still asks', async () => {
    await signInAs(owner);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $unset: { teacherTerms: '' } });
    const c = await course({ status: 'draft' });
    const tab = await getSellingTab({ item: 'course', id: c.id });
    const address = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug;
    expect(tab).toMatchObject({
      title: c.title,
      live: false,
      storeOpen: true,
      asksTerms: true,
      fees: { ownPct: 5, marketPct: 20 },
      page: null,
      slug: c.slug,
      previews: [],
    });
    expect(tab.workspace.slug).toBe(address);
    expect(tab.link).toMatch(new RegExp(`^http://${address}\\.[^/]+/c/${c.slug}$`));
  });

  it('shows the page as saved and as on sale, with its previews in the course’s order', async () => {
    await signInAs(owner);
    const c = await course();
    await saveListing(
      page(c, { summary: 'Mechanics from the first idea.', accessKind: 'days', days: '90', slug: 'my-page' }),
    );
    const lesson = (order: number, over: Record<string, unknown> = {}) =>
      Lesson.create({
        offeringId: c.id,
        moduleId: newId(),
        order,
        kind: 'video',
        title: `Lecture ${order}`,
        published: true,
        durationSec: 600 + order,
        preview: true,
        ...over,
      });
    const [second, first] = [await lesson(2), await lesson(1)];
    await lesson(3, { preview: false });
    await lesson(4, { published: false });
    const draft = await getSellingTab({ item: 'course', id: c.id });
    expect(draft.page).toMatchObject({
      status: 'draft',
      access: { kind: 'days', days: 90 },
      card: {
        item: 'course',
        slug: 'my-page',
        title: c.title,
        summary: 'Mechanics from the first idea.',
        pricing: 'paid',
        price: 49_900,
        cover: false,
        rating: { avg: 0, count: 0 },
      },
    });
    expect(draft.slug).toBe('my-page');
    expect(draft.link.endsWith('/c/my-page')).toBe(true);
    expect(draft.previews).toEqual([
      { id: String(first._id), title: 'Lecture 1', durationSec: 601 },
      { id: String(second._id), title: 'Lecture 2', durationSec: 602 },
    ]);
    await publishListing(form({ item: 'course', id: c.id, acceptTerms: 'true' }));
    const live = await getSellingTab({ item: 'course', id: c.id });
    expect(live).toMatchObject({ live: true, asksTerms: false, page: { status: 'published' } });
  });

  it('is for whoever may sell that course, in a workspace that sells', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const c = await course({ teacher });
    // Its teacher, without the permission: sent home. Another workspace's course: not found.
    await signInAs(teacher);
    await expect(getSellingTab({ item: 'course', id: c.id })).rejects.toThrow('NEXT_REDIRECT');
    await signInAs(owner);
    await expect(getSellingTab({ item: 'course', id: String(newId()) })).rejects.toMatchObject(NOT_FOUND);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'store' } });
    await signInAs(owner);
    await expect(getSellingTab({ item: 'course', id: c.id })).rejects.toMatchObject(NOT_FOUND);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  });
});

// M21 T18: what a new coupon can be for.
describe('the pages a coupon can be for', () => {
  it('are the workspace’s own, saved or on sale, newest first; not one the platform took off sale', async () => {
    await signInAs(owner);
    const [first, second, taken] = [await course(), await course(), await course()];
    for (const c of [first, second, taken]) await saveListing(page(c));
    await Listing.updateOne({ itemId: taken.courseId }, { $set: { status: 'removed' } });
    const pages = await listCouponPages();
    expect(pages.slice(0, 2).map((p) => p.title)).toEqual([second.title, first.title]);
    expect(pages.map((p) => p.title)).not.toContain(taken.title);
    expect(Object.keys(pages[0] ?? {}).sort()).toEqual(['id', 'title']);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(listCouponPages()).rejects.toThrow('NEXT_REDIRECT');
  });
});

describe('what the page copies and follows', () => {
  it('takes the course’s new title, and loses its cover with the course', async () => {
    await signInAs(owner);
    const c = await course();
    await saveListing(page(c));
    await Listing.updateOne({ itemId: c.courseId }, { $set: { coverKey: 'a/cover.jpg' } });
    await renameCourse(form({ offeringId: c.id, title: 'Physics for everyone' }));
    expect((await listingOf(c.courseId))?.title).toBe('Physics for everyone');
    await clearOfferingCover(form({ offeringId: c.id }));
    expect((await listingOf(c.courseId))?.coverKey).toBeUndefined();
  });

  it('is out of sight while the workspace is suspended or does not sell, and back as it was after', async () => {
    await signInAs(owner);
    const c = await course();
    await saveListing(page(c));
    await publishListing(form({ item: 'course', id: c.id, acceptTerms: 'on' }));
    const active = async () => (await listingOf(c.courseId))?.workspaceActive;

    await signInAs(superadmin);
    await platformSuspend(form({ workspaceId: TEST_WORKSPACE_ID, reason: 'A report to look at', students: 'refund' }));
    expect(await active()).toBe(false);
    await platformRestore(form({ workspaceId: TEST_WORKSPACE_ID }));
    expect(await active()).toBe(true);

    const without = MODULES.filter((key) => key !== 'store');
    await platformSetModules(form({ workspaceId: TEST_WORKSPACE_ID, 'modules[]': without }));
    expect(await active()).toBe(false);
    await platformSetModules(form({ workspaceId: TEST_WORKSPACE_ID, 'modules[]': MODULES }));
    expect(await active()).toBe(true);
    expect((await listingOf(c.courseId))?.status).toBe('published');
  });
});
