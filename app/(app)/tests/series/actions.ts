'use server';

import { refresh } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { can, requireSeries } from '@/lib/auth/access';
import { writeAudit } from '@/lib/audit';
import { assertHandRoom } from '@/lib/data/hand-limit';
import { nameGrants, studentsNamed } from '@/lib/data/test-people';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Group } from '@/lib/models/group';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { queueSeriesSummary, queueTakenOut } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { AddToSeries, GiveSeries, SaveSeries, SERIES_LIMITS, SeriesRef, TakeFromSeries } from '@/lib/schemas/series';
import { TEST_LIMITS } from '@/lib/schemas/tests';
import { workspaceInScope } from '@/lib/tenancy';

const DAY = 86_400_000;

// M20b (TST-07): test series. Whoever made a series, while they may make tests, and whoever holds `tests.manage`
// manage it (`requireSeries`); every change is in the activity log.

async function seriesOf(viewer: Parameters<typeof requireSeries>[0], seriesId: string) {
  await requireSeries(viewer, seriesId);
  const series = await TestSeries.findById(seriesId, { title: 1, line: 1, status: 1, testIds: 1, givenTo: 1 }).lean();
  if (!series) throw new AppError('NOT_FOUND', 'Series not found.');
  return series;
}

// A new series is its name, and opens on its page; an old one gets its name and its line for the students changed.
export const saveSeries = action({ input: SaveSeries, can: 'member', module: 'tests' }, async (input, viewer) => {
  const fields = { title: input.title, line: input.line };
  if (!input.seriesId) {
    if (!can(viewer, 'tests.create')) throw new AppError('FORBIDDEN', 'You do not have access to this action.');
    await limit('series', await workspaceInScope(), 50, DAY);
    await db();
    const id = await mongoose.connection.transaction(async (session) => {
      const [created] = await TestSeries.create([{ ...fields, createdBy: viewer.id }], { session });
      await writeAudit(
        { actorId: viewer.id, action: 'series.saved', entity: 'series', entityId: String(created._id), after: fields },
        session,
      );
      return String(created._id);
    });
    return { next: `/tests/series/${id}` };
  }
  const series = await seriesOf(viewer, input.seriesId);
  await mongoose.connection.transaction(async (session) => {
    await TestSeries.updateOne({ _id: series._id }, { $set: fields }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'series.saved',
        entity: 'series',
        entityId: String(series._id),
        before: { title: series.title, line: series.line ?? '' },
        after: fields,
      },
      session,
    );
  });
  refresh();
  return { next: null };
});

// The tests ticked in **Add tests**. A series lets its students into its tests, so only standalone tests of this
// workspace that whoever is adding runs: any with `tests.manage`, else their own. A published series may gain tests.
export const addToSeries = action({ input: AddToSeries, can: 'member', module: 'tests' }, async (input, viewer) => {
  const series = await seriesOf(viewer, input.seriesId);
  const fresh = input['testIds[]'].filter((id) => !series.testIds.some((have) => String(have) === id));
  const theirs = can(viewer, 'tests.manage') ? {} : { ownerIds: new Types.ObjectId(viewer.staffId) };
  if ((await Assessment.countDocuments({ _id: { $in: fresh }, offeringId: null, ...theirs })) !== fresh.length) {
    throw new AppError('VALIDATION', 'Choose tests of this workspace that you run.', {
      'testIds[]': ['Choose tests of this workspace that you run.'],
    });
  }
  if (fresh.length > 0) {
    await mongoose.connection.transaction(async (session) => {
      // The room is checked in the filter, so two people adding at once cannot pass the limit.
      const written = await TestSeries.updateOne(
        { _id: series._id, [`testIds.${SERIES_LIMITS.tests - fresh.length}`]: { $exists: false } },
        { $addToSet: { testIds: { $each: fresh } } },
        { session },
      );
      if (written.matchedCount === 0) {
        throw new AppError('CONFLICT', `A series holds at most ${SERIES_LIMITS.tests} tests.`);
      }
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'series.saved',
          entity: 'series',
          entityId: String(series._id),
          before: { tests: series.testIds.length },
          after: { tests: series.testIds.length + fresh.length },
        },
        session,
      );
    });
    if (series.status === 'published') await queueSeriesSummary(String(series._id));
  }
  refresh();
  return { added: fresh.length };
});

// A test out of a series. The test stays, with what its students did; the series' summary is worked out without it.
export const takeFromSeries = action(
  { input: TakeFromSeries, can: 'member', module: 'tests' },
  async (input, viewer) => {
    const series = await seriesOf(viewer, input.seriesId);
    await mongoose.connection.transaction(async (session) => {
      const written = await TestSeries.updateOne(
        { _id: series._id, testIds: input.testId },
        { $pull: { testIds: input.testId } },
        { session },
      );
      if (written.modifiedCount === 0) throw new AppError('NOT_FOUND', 'That test is not in this series.');
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'series.saved',
          entity: 'series',
          entityId: String(series._id),
          before: { tests: series.testIds.length },
          after: { tests: series.testIds.length - 1 },
        },
        session,
      );
    });
    if (series.status === 'published') {
      await queueSeriesSummary(String(series._id));
      await queueTakenOut({ assessmentIds: [input.testId] });
    }
    refresh();
  },
);

// Who takes a series, and so every test of it: every student of the workspace, or the groups and people chosen.
// Groups and people are this workspace's, found by the query and never taken from the form's word. The series' own
// line and the grants by name are written together.
export const giveSeries = action({ input: GiveSeries, can: 'member', module: 'tests' }, async (input, viewer) => {
  const series = await seriesOf(viewer, input.seriesId);
  const chosen = input.to === 'chosen';
  const groupIds = chosen ? input['groupIds[]'] : [];
  if (groupIds.length > 0 && (await Group.countDocuments({ _id: { $in: groupIds } })) !== groupIds.length) {
    throw new AppError('VALIDATION', 'Choose groups of this workspace.', {
      'groupIds[]': ['Choose groups of this workspace.'],
    });
  }
  const people = chosen ? await studentsNamed(input['userIds[]'], input.names) : [];
  if (people.length > TEST_LIMITS.named) {
    const message = `Name at most ${TEST_LIMITS.named} people, or give it to a group.`;
    throw new AppError('VALIDATION', message, { names: [message] });
  }
  // M21 (STO-19): someone given a test by name counts as added by hand.
  await assertHandRoom(people);
  const after = { everyone: input.to === 'everyone', groups: groupIds.length, people: people.length };
  await mongoose.connection.transaction(async (session) => {
    const before = await nameGrants({ seriesId: series._id }, people, viewer.id, new Date(), session);
    await TestSeries.updateOne(
      { _id: series._id },
      { $set: { 'givenTo.everyone': after.everyone, 'givenTo.groupIds': groupIds } },
      { session },
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'series.given',
        entity: 'series',
        entityId: String(series._id),
        before: {
          everyone: Boolean(series.givenTo?.everyone),
          groups: series.givenTo?.groupIds?.length ?? 0,
          people: before,
        },
        after,
      },
      session,
    );
  });
  if (series.status === 'published') {
    await queueSeriesSummary(String(series._id));
    await queueTakenOut({ assessmentIds: series.testIds.map(String) });
  }
  refresh();
  return after;
});

// From here its students see it, with its timetable; a series with no test has nothing to show them.
export const publishSeries = action({ input: SeriesRef, can: 'member', module: 'tests' }, async (input, viewer) => {
  const series = await seriesOf(viewer, input.seriesId);
  if (series.status === 'published') throw new AppError('CONFLICT', 'This series is already published.');
  if (series.testIds.length === 0) throw new AppError('VALIDATION', 'Add a test before you publish the series.');
  await mongoose.connection.transaction(async (session) => {
    const written = await TestSeries.updateOne(
      { _id: series._id, status: 'draft', 'testIds.0': { $exists: true } },
      { $set: { status: 'published' } },
      { session },
    );
    if (written.modifiedCount === 0) throw new AppError('CONFLICT', 'This series changed. Reload the page.');
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'series.published',
        entity: 'series',
        entityId: String(series._id),
        after: { tests: series.testIds.length },
      },
      session,
    );
  });
  await queueSeriesSummary(String(series._id));
  refresh();
});

// The series goes, with the grants in its name; its tests stay, each with what its students did. The standings are
// cleared by the job, which finds no series.
export const deleteSeries = action({ input: SeriesRef, can: 'member', module: 'tests' }, async (input, viewer) => {
  const series = await seriesOf(viewer, input.seriesId);
  await mongoose.connection.transaction(async (session) => {
    await TestSeries.deleteOne({ _id: series._id }, { session });
    await TestGrant.deleteMany({ seriesId: series._id }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'series.deleted',
        entity: 'series',
        entityId: String(series._id),
        before: { title: series.title, status: series.status, tests: series.testIds.length },
      },
      session,
    );
  });
  await queueSeriesSummary(String(series._id));
  if (series.status === 'published') await queueTakenOut({ assessmentIds: series.testIds.map(String) });
  return { next: '/tests/series' };
});
