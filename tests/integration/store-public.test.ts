import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET as getPicture } from '@/app/api/video/[lessonId]/picture/route';
import { GET as getCover } from '@/app/api/covers/[listingId]/route';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { setUses } from '@/app/(app)/settings/actions';
import { setWorkspaceListings } from '@/lib/data/listings';
import {
  coverFor,
  getCoursePage,
  getMarketplace,
  getSitemap,
  getWorkspaceStore,
  listCourseReviews,
  previewFor,
} from '@/lib/data/store-public';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Offering } from '@/lib/models/offering';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { SiteDomain } from '@/lib/models/site-domain';
import { Review } from '@/lib/models/review';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import type { PlatformKey } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';
import { fillRun, form, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { MAIN_HOST, switchBrowser } from '../next-request';

// M21 T7 (STO-02, STO-03): what anyone reads signed out: the marketplace, a workspace's page, the page of one thing,
// its reviews, its cover and its free previews.

const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const written = (text: string) => ({ doc: doc(text), version: 1, updatedAt: new Date() });

let here: string;
let other: { id: string; slug: string };
let n = 0;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

// A page as the database holds it; on sale unless the test says otherwise.
const listing = (over: Record<string, unknown> = {}) => {
  const i = ++n;
  return Listing.create({
    itemId: newId(),
    slug: `page-${i}`,
    title: `Page ${i}`,
    pricing: 'paid',
    price: 49_900,
    status: 'published',
    publishedAt: minutesAgo(1_000 - i),
    ...over,
  });
};
const titles = (rows: { title: string }[]) => rows.map((row) => row.title);
// Every page of both workspaces: a delete, like any query, reaches one workspace at a time.
const wipe = async () => {
  await Listing.deleteMany({});
  await withWorkspace(other.id, () => Listing.deleteMany({}));
};

async function openStore() {
  const by = newId();
  const at = new Date();
  const person = { email: 'help@example.test', phone: '+91 674 123 4567', address: 'Bhubaneswar' };
  const kept = (_id: PlatformKey, value: unknown) => ({ _id, value, updatedBy: by, updatedAt: at });
  await PlatformSetting.create([
    kept('seller', { ...person, legalName: 'A Company', state: 'OD', gstin: '21ABCDE1234F1Z5' }),
    kept('grievance', { ...person, name: 'A Person', designation: 'Officer' }),
    kept('tax', { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' }),
    kept('policies', { terms: written('a'), teachers: written('b'), refunds: written('c'), privacy: written('d') }),
  ]);
}

beforeAll(async () => {
  await db();
  await Promise.all([Listing, Review, Lesson].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES, name: 'Asha’s Physics Classes' } });
  here = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
  const owner = await User.create({ name: 'Ravi Owner', email: `ravi.${Date.now()}@example.test`, status: 'active' });
  other = await createWorkspaceFor(
    { id: String(owner._id), name: owner.name, email: owner.email ?? '' },
    'Ravi Chemistry',
  );
});

afterAll(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'active', modules: MODULES } });
});

// What `robots.txt` and `sitemap.xml` answer, asked as a browser at that host would ask them.
const READ_NOTHING = { rules: { userAgent: '*', disallow: '/' } };
const BESIDE_PAGES = [
  '/sitemap.xml',
  '/_next/',
  '/api/covers/',
  '/api/address/logo',
  '/api/address/icon',
  '/icon.png',
  '/favicon.ico',
];
const askedAt = async (host: string) => {
  switchBrowser(new Map(), undefined, host);
  const answers = { robots: await robots(), sitemap: await sitemap() };
  switchBrowser(new Map());
  return answers;
};

describe('a search engine, while the store is closed (SIT-05)', () => {
  it('is told to read nothing, on the main site and at an address with a page on sale', async () => {
    await listing({ title: 'Too early for a search engine' });
    for (const host of [MAIN_HOST, `${here}.${MAIN_HOST}`]) {
      expect(await askedAt(host)).toEqual({ robots: READ_NOTHING, sitemap: [] });
    }
    await wipe();
  });
});

describe('the marketplace (STO-03)', () => {
  it('shows nothing while the store is closed', async () => {
    await listing({ title: 'Too early' });
    expect(await getMarketplace({ q: '', order: 'newest', page: 1 })).toEqual({ open: false, rows: [], total: 0 });
    await openStore();
    await wipe();
  });

  it('lists what is on sale in every workspace, newest first, and nothing else', async () => {
    await listing({ title: 'Older', publishedAt: minutesAgo(30), summary: 'From the start.', coverKey: 'a/cover.jpg' });
    await withWorkspace(other.id, () =>
      listing({ title: 'Newer', publishedAt: minutesAgo(5), pricing: 'free', price: 0 }),
    );
    await listing({ title: 'A draft', status: 'draft' });
    await listing({ title: 'Taken off', status: 'removed' });
    await listing({ title: 'Out of sight', workspaceActive: false });
    const market = await getMarketplace({ q: '', order: 'newest', page: 1 });
    expect(market).toMatchObject({ open: true, total: 2 });
    expect(market.rows).toMatchObject([
      {
        title: 'Newer',
        pricing: 'free',
        price: 0,
        cover: false,
        workspace: { slug: other.slug, name: 'Ravi Chemistry' },
      },
      {
        title: 'Older',
        summary: 'From the start.',
        price: 49_900,
        cover: true,
        rating: { avg: 0, count: 0 },
        workspace: { slug: here, name: 'Asha’s Physics Classes' },
      },
    ]);
    // A card says there is a cover; where it is kept is nobody's to read.
    expect(JSON.stringify(market)).not.toContain('a/cover.jpg');
  });

  it('orders the best rated first, among those with at least five ratings', async () => {
    await listing({ title: 'Four stars', ratingCount: 5, ratingSum: 20, ratingAvg: 4 });
    await listing({ title: 'Nearly five', ratingCount: 12, ratingSum: 58, ratingAvg: 58 / 12 });
    await listing({ title: 'Five, from four people', ratingCount: 4, ratingSum: 20, ratingAvg: 5 });
    const { rows, total } = await getMarketplace({ q: '', order: 'rated', page: 1 });
    expect(titles(rows)).toEqual(['Nearly five', 'Four stars']);
    expect(total).toBe(2);
  });

  it('searches titles before summaries, among what is on sale', async () => {
    await listing({ title: 'Organic chemistry', summary: 'Carbon and its friends.' });
    await listing({ title: 'Class 12 revision', summary: 'With organic chemistry problems.' });
    await listing({ title: 'Organic chemistry, unfinished', status: 'draft' });
    const found = await getMarketplace({ q: ' organic chem ', order: 'rated', page: 1 });
    expect(titles(found.rows)).toEqual(['Organic chemistry', 'Class 12 revision']);
    expect(found.total).toBe(2);
    expect((await getMarketplace({ q: 'astrophysics', order: 'newest', page: 1 })).rows).toEqual([]);
  });

  it('gives 12 a page, each page once', async () => {
    await wipe();
    const at = minutesAgo(10);
    // Published in the same instant: the order still holds from page to page.
    for (let i = 0; i < 14; i++) await listing({ publishedAt: at });
    const [first, second, third] = await Promise.all(
      [1, 2, 3].map((page) => getMarketplace({ q: '', order: 'newest', page })),
    );
    expect([first.rows.length, second.rows.length, third.rows.length]).toEqual([12, 2, 0]);
    expect(first.total).toBe(14);
    expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(14);
  });
});

describe('a workspace’s own page (STO-02)', () => {
  it('lists what that workspace sells, under its name', async () => {
    await wipe();
    await listing({ title: 'Mechanics' });
    await listing({ title: 'Optics, unfinished', status: 'draft' });
    await withWorkspace(other.id, () => listing({ title: 'Acids and bases' }));
    const store = await getWorkspaceStore(here, 1);
    expect(store?.workspace).toMatchObject({
      id: TEST_WORKSPACE_ID,
      slug: here,
      brand: { name: 'Asha’s Physics Classes' },
    });
    expect(titles(store?.rows ?? [])).toEqual(['Mechanics']);
    expect(store?.total).toBe(1);
    expect(titles((await getWorkspaceStore(other.slug, 1))?.rows ?? [])).toEqual(['Acids and bases']);
    // The Owner's own e-mail is no part of a public page.
    expect((await getWorkspaceStore(other.slug, 1))?.workspace.brand.email).toBeNull();
  });

  it('is not there at an address nobody has, or where the workspace does not sell or is suspended', async () => {
    expect(await getWorkspaceStore('nobody-here', 1)).toBeNull();
    expect(await getWorkspaceStore('Not A Slug', 1)).toBeNull();
    await Workspace.updateOne({ _id: other.id }, { $pull: { modules: 'store' } });
    expect(await getWorkspaceStore(other.slug, 1)).toBeNull();
    await Workspace.updateOne({ _id: other.id }, { $set: { modules: MODULES, status: 'suspended' } });
    expect(await getWorkspaceStore(other.slug, 1)).toBeNull();
    await Workspace.updateOne({ _id: other.id }, { $set: { status: 'active' } });
    expect(await getWorkspaceStore(other.slug, 1)).not.toBeNull();
  });
});

describe('what a search engine may list of an address (SIT-05)', () => {
  it('names every page on sale there, newest first, and nothing of a draft or of another workspace', async () => {
    await wipe();
    const [older, newer] = [await listing({ title: 'Older' }), await listing({ title: 'Newer' })];
    await listing({ title: 'A draft', status: 'draft' });
    await withWorkspace(other.id, () => listing({ title: 'Theirs' }));
    const pages = await getSitemap(here);
    expect(pages).toEqual([
      { slug: newer.slug, changedAt: newer.updatedAt },
      { slug: older.slug, changedAt: older.updatedAt },
    ]);
  });

  it('is not there at an address nobody has, or where the workspace does not sell', async () => {
    expect(await getSitemap('nobody-here')).toBeNull();
    await Workspace.updateOne({ _id: other.id }, { $pull: { modules: 'store' } });
    expect(await getSitemap(other.slug)).toBeNull();
    await Workspace.updateOne({ _id: other.id }, { $addToSet: { modules: 'store' } });
    expect(await getSitemap(other.slug)).not.toBeNull();
  });
});

describe('a search engine, once the store is open (SIT-05)', () => {
  it('may read the marketplace and the legal pages of the main site, and is given their list', async () => {
    expect(await askedAt(MAIN_HOST)).toEqual({
      robots: {
        rules: { userAgent: '*', allow: ['/explore', '/legal/', ...BESIDE_PAGES], disallow: '/' },
        sitemap: `http://${MAIN_HOST}/sitemap.xml`,
      },
      sitemap: ['explore', 'legal/terms', 'legal/teachers', 'legal/refunds', 'legal/privacy', 'legal/contact'].map(
        (path) => ({ url: `http://${MAIN_HOST}/${path}` }),
      ),
    });
  });

  it('may read an address’s own page and its pages on sale, never a checkout, and is given their list', async () => {
    await wipe();
    const page = await listing({ title: 'On sale' });
    const address = `http://${here}.${MAIN_HOST}`;
    expect(await askedAt(`${here}.${MAIN_HOST}`)).toEqual({
      robots: {
        rules: {
          userAgent: '*',
          allow: ['/$', '/?', '/c/', '/art/tile-', ...BESIDE_PAGES],
          disallow: ['/', '/c/*/buy'],
        },
        sitemap: `${address}/sitemap.xml`,
      },
      sitemap: [{ url: `${address}/` }, { url: `${address}/c/${page.slug}`, lastModified: page.updatedAt }],
    });

    // With its own domain connected the list is the domain's: every page of the address leads there.
    const domain = 'learn.listed.test';
    await withWorkspace(TEST_WORKSPACE_ID, () =>
      SiteDomain.create([
        { host: domain, token: '7f3c2a9b1d4e5f60', status: 'active', waitingSince: new Date(), createdBy: newId() },
      ]),
    );
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { domain, modules: [...MODULES, 'site'] } });
    expect((await askedAt(`${here}.${MAIN_HOST}`)).sitemap).toEqual([]);
    expect((await askedAt(`${domain}:3000`)).sitemap).toEqual([
      { url: `http://${domain}:3000/` },
      { url: `http://${domain}:3000/c/${page.slug}`, lastModified: page.updatedAt },
    ]);
    await withWorkspace(TEST_WORKSPACE_ID, () => SiteDomain.deleteMany({}));
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { domain: null, modules: MODULES } });
  });

  it('reads nothing at an address that sells nothing, at one nobody has, and at a host that is none of ours', async () => {
    await wipe();
    for (const host of [`${other.slug}.${MAIN_HOST}`, `nobody-here.${MAIN_HOST}`, '127.0.0.1:3000', 'school.example']) {
      expect(await askedAt(host)).toEqual({ robots: READ_NOTHING, sitemap: [] });
    }
  });
});

describe('the page of one thing (STO-02)', () => {
  async function coursePage() {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [first, second] = [new Types.ObjectId(), new Types.ObjectId()];
    const run = await makeOffering({ facultyIds: [teacher._id] });
    await Workspace.db.collection('offerings').updateOne(
      { _id: run._id },
      {
        $set: {
          modules: [
            { _id: second, title: 'Waves', order: 2 },
            { _id: first, title: 'Motion', order: 1 },
          ],
        },
      },
    );
    const lesson = (moduleId: Types.ObjectId, order: number, title: string, over: Record<string, unknown> = {}) =>
      Lesson.create({
        offeringId: run._id,
        moduleId,
        order,
        kind: 'video',
        title,
        published: true,
        durationSec: 600,
        ...over,
      });
    const stream = { ladder: 'v1', status: 'ready', heights: [240, 360, 480] };
    const intro = await lesson(first, 1, 'What is motion?', { preview: true, fileKey: 'a/intro.mp4', stream });
    await lesson(first, 2, 'Speed and velocity', { fileKey: 'a/speed.mp4' });
    await lesson(first, 3, 'Not ready', { published: false });
    await lesson(second, 1, 'Taken down', { hiddenByPlatform: { reason: 'Copied', at: new Date() } });
    const page = await listing({
      title: 'Physics Basics',
      slug: `physics-basics-${++n}`,
      offeringId: run._id,
      courseId: run.courseId,
      access: { kind: 'days', days: 365 },
      coverKey: 'a/cover.jpg',
    });
    return { run, page, teacher, intro };
  }
  const post = (page: { _id: Types.ObjectId }, i: number, over: Record<string, unknown> = {}) =>
    Review.create({
      listingId: page._id,
      userId: newId(),
      orderId: newId(),
      name: `Learner ${i}`,
      rating: 5,
      text: `Review ${i}`,
      postedAt: minutesAgo(100 - i),
      ...over,
    });

  it('shows the course’s published lessons by module, its teachers and its newest reviews', async () => {
    const { page, teacher, intro } = await coursePage();
    for (let i = 1; i <= 12; i++) await post(page, i);
    await post(page, 13, { status: 'held', text: 'Call 98765 43210' });
    await post(page, 14, { status: 'hidden' });
    const found = await getCoursePage(here, page.slug);
    expect(found?.workspace.slug).toBe(here);
    expect(found?.page).toMatchObject({
      id: String(page._id),
      item: 'course',
      title: 'Physics Basics',
      price: 49_900,
      cover: true,
      access: { kind: 'days', days: 365 },
      teachers: [teacher.name],
      outline: [
        {
          title: 'Motion',
          lessons: [
            { title: 'What is motion?', kind: 'video', durationSec: 600, preview: true },
            { title: 'Speed and velocity', preview: false },
          ],
        },
      ],
    });
    // M22: a free preview is offered once its video can play.
    await Lesson.updateOne({ _id: intro._id }, { $set: { 'stream.status': 'pending' } });
    expect((await getCoursePage(here, page.slug))?.page.outline[0].lessons[0].preview).toBe(false);
    expect(found?.page.reviews.map((review) => review.text)).toEqual(
      [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((i) => `Review ${i}`),
    );
    const all = JSON.stringify(found);
    for (const secret of ['Not ready', 'Taken down', 'a/cover.jpg', 'a/intro.mp4', 'a/speed.mp4', '98765'])
      expect(all).not.toContain(secret);
  });

  // M23: a page sells one batch, which may end or fill up while the page stays.
  it('says whether the batch it sells still takes anyone', async () => {
    const { page, run } = await coursePage();
    const joining = async () => (await getCoursePage(here, page.slug))?.page.joining;
    expect(await joining()).toBe('open');
    await Offering.updateOne({ _id: run._id }, { $set: { endsOn: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await joining()).toBe('ended');
    await Offering.updateOne({ _id: run._id }, { $unset: { endsOn: 1 } });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...MODULES, 'live'] } });
    await fillRun(run._id, 1_000);
    expect(await joining()).toBe('full');
    await Enrollment.deleteOne({ offeringId: run._id });
    expect(await joining()).toBe('open');
    await Enrollment.deleteMany({ offeringId: run._id });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  });

  it('is not there for a draft, an address of another workspace, or a slug that is not one', async () => {
    const { page } = await coursePage();
    expect(await getCoursePage(other.slug, page.slug)).toBeNull();
    expect(await getCoursePage(here, 'no-such-page')).toBeNull();
    expect(await getCoursePage(here, '../etc')).toBeNull();
    await Listing.updateOne({ _id: page._id }, { $set: { status: 'draft' } });
    expect(await getCoursePage(here, page.slug)).toBeNull();
  });

  it('gives every published review ten at a time, and none of a page that is not on sale', async () => {
    const { page } = await coursePage();
    for (let i = 1; i <= 12; i++) await post(page, i);
    await post(page, 13, { status: 'hidden' });
    const first = await listCourseReviews(String(page._id), 1);
    const second = await listCourseReviews(String(page._id), 2);
    expect([first?.rows.length, second?.rows.length, first?.total]).toEqual([10, 2, 12]);
    expect(second?.rows.map((review) => review.name)).toEqual(['Learner 2', 'Learner 1']);
    await Listing.updateOne({ _id: page._id }, { $set: { status: 'draft' } });
    expect(await listCourseReviews(String(page._id), 1)).toBeNull();
    expect(await listCourseReviews('not-an-id', 1)).toBeNull();
  });

  it('serves the cover and a free preview of a page on sale, and of no other', async () => {
    const { page, intro, run } = await coursePage();
    const ask = (id: unknown) => ({ params: Promise.resolve({ listingId: String(id), lessonId: String(id) }) });
    expect(await coverFor(String(page._id))).toBe('a/cover.jpg');
    const cover = await getCover(new Request('http://localhost:3000/'), ask(page._id));
    expect(cover.status).toBe(302);
    expect(cover.headers.get('location')).toContain('a/cover.jpg');
    expect(cover.headers.get('cache-control')).toBe('public, max-age=300');
    expect((await getCover(new Request('http://localhost:3000/'), ask(newId()))).status).toBe(404);
    expect((await getCover(new Request('http://localhost:3000/'), ask('nonsense'))).status).toBe(404);

    const playing = { workspaceId: TEST_WORKSPACE_ID, fileKey: 'a/intro.mp4', stream: { status: 'ready' } };
    expect(await previewFor(String(intro._id))).toMatchObject({ ...playing, picture: null });
    // M22: the picture it shows before it plays is there for anyone too.
    const picture = () => getPicture(new Request('http://localhost:3000/'), ask(intro._id));
    expect((await picture()).status).toBe(404);
    await Lesson.updateOne({ _id: intro._id }, { $set: { frameKey: 'a/intro-frame.jpg' } });
    const shown = await picture();
    expect(shown.status).toBe(302);
    expect(shown.headers.get('location')).toContain('a/intro-frame.jpg');
    expect(shown.headers.get('cache-control')).toBe('public, max-age=300');

    const paid = await Lesson.findOne({ offeringId: run._id, title: 'Speed and velocity' }).lean();
    expect(await previewFor(String(paid?._id))).toBeNull();
    for (const change of [{ published: false }, { hiddenByPlatform: { reason: 'Copied', at: new Date() } }]) {
      await Lesson.updateOne({ _id: intro._id }, { $set: change });
      expect(await previewFor(String(intro._id))).toBeNull();
      await Lesson.updateOne({ _id: intro._id }, { $set: { published: true }, $unset: { hiddenByPlatform: 1 } });
    }
    expect(await previewFor(String(intro._id))).not.toBeNull();
    await Listing.updateOne({ _id: page._id }, { $set: { status: 'draft' } });
    expect(await previewFor(String(intro._id))).toBeNull();
    expect(await coverFor(String(page._id))).toBeNull();
    expect((await picture()).status).toBe(404);
  });
});

describe('a workspace that stops having courses or tests (M20b)', () => {
  it('keeps on sale only the kind of thing it still has', async () => {
    await wipe();
    const course = await listing({ title: 'A course', item: 'course' });
    const test = await listing({ title: 'A test', item: 'test' });
    const on = async () => titles((await getWorkspaceStore(here, 1))?.rows ?? []).sort();
    await setWorkspaceListings(TEST_WORKSPACE_ID, { status: 'active', modules: ['core', 'tests', 'store'] });
    expect(await on()).toEqual(['A test']);
    await setWorkspaceListings(TEST_WORKSPACE_ID, { status: 'active', modules: ['core', 'courses', 'store'] });
    expect(await on()).toEqual(['A course']);
    await setWorkspaceListings(TEST_WORKSPACE_ID, { status: 'suspended', modules: MODULES });
    expect(await on()).toEqual([]);
    await setWorkspaceListings(TEST_WORKSPACE_ID, { status: 'active', modules: MODULES });
    expect(await on()).toEqual(['A course', 'A test']);
    expect((await Listing.findById(course._id).lean())?.status).toBe('published');
    expect((await Listing.findById(test._id).lean())?.status).toBe('published');
  });

  it('follows the Owner’s own change of what the workspace is for', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await setUses(form({ uses: 'tests' }))).toMatchObject({ ok: true });
    expect(titles((await getWorkspaceStore(here, 1))?.rows ?? [])).toEqual(['A test']);
    expect(await setUses(form({ uses: 'both' }))).toMatchObject({ ok: true });
    expect(titles((await getWorkspaceStore(here, 1))?.rows ?? []).sort()).toEqual(['A course', 'A test']);
  });
});
