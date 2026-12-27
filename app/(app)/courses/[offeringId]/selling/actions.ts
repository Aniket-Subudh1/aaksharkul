'use server';

import { refresh, updateTag } from 'next/cache';
import { notFound } from 'next/navigation';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { cacheTags } from '@/lib/cache-tags';
import { sellableFor, type Sellable } from '@/lib/data/listings';
import { getPlatformSetting, getStoreState } from '@/lib/data/platform-settings';
import { db, isDuplicateKey } from '@/lib/db';
import { toPaise, validPrice } from '@/lib/domain/money';
import { istDayKey } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Workspace } from '@/lib/models/workspace';
import { ListingRef, PublishListing, SaveListing, SetLessonPreview } from '@/lib/schemas/store';
import { workspaceInScope } from '@/lib/tenancy';

// M21 (STO-01, STO-15, STO-16; J1): the page that sells a course, a test or a series. The same four actions serve
// the Selling tab of a course and the Selling section of a test and of a series.

const WORDS = { course: 'course', test: 'test', series: 'series' } as const;
const fieldError = (field: string, message: string) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', { [field]: [message] });

async function expire(listingId: string): Promise<void> {
  updateTag(cacheTags.listing(listingId));
  updateTag(cacheTags.storeWorkspace(await workspaceInScope()));
  updateTag(cacheTags.market());
  refresh();
}

const entry = (thing: Sellable, listingId: string) => ({
  entity: 'listing',
  entityId: listingId,
  ...(thing.offeringId && { offeringId: thing.offeringId }),
});

export const saveListing = action(
  { input: SaveListing, can: 'store.manage', module: 'store' },
  async ({ item, id, price: typed, ...input }, viewer) => {
    const thing = await sellableFor(viewer, { item, id });
    const price = input.pricing === 'free' ? 0 : toPaise(typed);
    if (price === null || !validPrice(input.pricing, price)) {
      throw fieldError('price', 'Enter an amount from ₹1 to ₹50,000, like 499.');
    }
    if (input.access.kind === 'until' && input.access.until <= istDayKey(new Date())) {
      throw fieldError('until', 'Choose a day after today.');
    }
    const fields = { ...input, price };
    const before = await Listing.findOne(
      { itemId: thing.itemId },
      { pricing: 1, price: 1, access: 1, summary: 1, slug: 1 },
    ).lean();
    const { _id = new mongoose.Types.ObjectId(), ...was } = before ?? {};
    try {
      await mongoose.connection.transaction(async (session) => {
        if (before) await Listing.updateOne({ _id }, { $set: fields }, { session });
        else {
          const { title, coverKey, courseId, offeringId, itemId } = thing;
          const copy = { _id, item, itemId, courseId, offeringId, title, ...(coverKey && { coverKey }) };
          await Listing.create([{ ...copy, ...fields }], { session });
        }
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'listing.saved',
            ...entry(thing, String(_id)),
            before: was,
            after: fields,
          },
          session,
        );
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const message = `That web address is taken in your workspace. Try ${input.slug}-2.`;
      throw new AppError('CONFLICT', message, { slug: [message] });
    }
    await expire(String(_id));
  },
);

// A page goes on sale when the store is open, its price is set, students can already open the thing, and the
// workspace has accepted the teacher terms as they stand. A page the platform took off sale stays off.
export const publishListing = action(
  { input: PublishListing, can: 'store.manage', module: 'store' },
  async ({ item, id, acceptTerms }, viewer) => {
    const thing = await sellableFor(viewer, { item, id });
    const word = WORDS[item];
    if (!(await getStoreState()).open) {
      throw new AppError('CLOSED', `Selling opens soon. Your ${word} page is ready and will go live when it does.`);
    }
    const listing = await Listing.findOne(
      { itemId: thing.itemId },
      { pricing: 1, price: 1, access: 1, status: 1, publishedAt: 1 },
    ).lean();
    if (!listing || !validPrice(listing.pricing, listing.price)) {
      throw new AppError('VALIDATION', `Set a price or make the ${word} free first.`);
    }
    if (!thing.live) {
      throw new AppError(
        'CONFLICT',
        item === 'course' ? 'Publish the course first (Overview → Publish course).' : `Publish the ${word} first.`,
      );
    }
    if (listing.status === 'removed') {
      throw new AppError('CONFLICT', 'We took this page off sale. Write to us to put it back.');
    }
    if (listing.access.kind === 'until' && (listing.access.until ?? '') <= istDayKey(new Date())) {
      throw new AppError('VALIDATION', 'Its last day has passed. Choose a new one first.');
    }
    if (listing.status === 'published') return;

    const workspaceId = await workspaceInScope();
    const [{ teachers }, workspace] = await Promise.all([
      getPlatformSetting('policies'),
      Workspace.findById(workspaceId, { teacherTerms: 1 }).lean(),
    ]);
    if (!workspace) notFound();
    const accepts = workspace.teacherTerms?.version !== teachers.version;
    if (accepts && !acceptTerms) throw fieldError('acceptTerms', 'Accept the teacher terms to publish.');

    const now = new Date();
    await mongoose.connection.transaction(async (session) => {
      const published = await Listing.updateOne(
        { _id: listing._id, status: 'draft' },
        { $set: { status: 'published', publishedAt: listing.publishedAt ?? now } },
        { session },
      );
      if (published.modifiedCount === 0) return;
      if (accepts) {
        const teacherTerms = { version: teachers.version, acceptedAt: now, acceptedBy: viewer.id };
        await Workspace.updateOne({ _id: workspaceId }, { $set: { teacherTerms } }, { session });
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'store.terms_accepted',
            entity: 'workspace',
            entityId: workspaceId,
            after: { version: teachers.version },
          },
          session,
        );
      }
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'listing.published',
          ...entry(thing, String(listing._id)),
          after: { pricing: listing.pricing, price: listing.price },
        },
        session,
      );
    });
    await expire(String(listing._id));
  },
);

// Off sale again; whoever bought keeps what they have.
export const unpublishListing = action(
  { input: ListingRef, can: 'store.manage', module: 'store' },
  async (ref, viewer) => {
    const thing = await sellableFor(viewer, ref);
    const listing = await Listing.findOne({ itemId: thing.itemId }, { status: 1 }).lean();
    if (!listing || listing.status !== 'published') return;
    await mongoose.connection.transaction(async (session) => {
      const changed = await Listing.updateOne(
        { _id: listing._id, status: 'published' },
        { $set: { status: 'draft' } },
        { session },
      );
      if (changed.modifiedCount === 0) return;
      await writeAudit(
        { actorId: viewer.id, action: 'listing.unpublished', ...entry(thing, String(listing._id)) },
        session,
      );
    });
    await expire(String(listing._id));
  },
);

// STO-01: a published video lesson that anyone may watch on the course page before buying.
export const setLessonPreview = action(
  { input: SetLessonPreview, can: 'store.manage', module: 'store' },
  async ({ offeringId, lessonId, preview }, viewer) => {
    const thing = await sellableFor(viewer, { item: 'course', id: offeringId });
    await db();
    const lesson = await Lesson.findOne({ _id: lessonId, offeringId }, { kind: 1, published: 1, preview: 1 }).lean();
    if (!lesson) notFound();
    if (Boolean(lesson.preview) === preview) return;
    if (preview && lesson.kind !== 'video') throw new AppError('CONFLICT', 'Only a video can be a free preview.');
    if (preview && !lesson.published) throw new AppError('CONFLICT', 'Publish the lesson first.');
    await mongoose.connection.transaction(async (session) => {
      await Lesson.updateOne({ _id: lessonId }, { $set: { preview } }, { session, timestamps: false });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'lesson.preview',
          entity: 'lesson',
          entityId: lessonId,
          offeringId,
          before: { preview: !preview },
          after: { preview },
        },
        session,
      );
    });
    updateTag(cacheTags.content(offeringId));
    const listing = await Listing.findOne({ itemId: thing.itemId }, { _id: 1 }).lean();
    if (listing) updateTag(cacheTags.listing(String(listing._id)));
    refresh();
  },
);
