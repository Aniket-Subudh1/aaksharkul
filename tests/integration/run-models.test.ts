import { beforeAll, describe, expect, it } from 'vitest';
import type { Query } from 'mongoose';
import { Assessment } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LiveSession } from '@/lib/models/live-session';
import { Offering } from '@/lib/models/offering';
import { RunInvite } from '@/lib/models/run-invite';
import { TestSeries } from '@/lib/models/test-series';
import { acrossWorkspaces } from '@/lib/tenancy';
import { makeAssessment, newId } from '../factories';

// M23: what batches add to the data.

beforeAll(async () => {
  const models = [Assessment, BankItem, Enrollment, Lesson, LiveSession, Offering, RunInvite, TestSeries];
  await Promise.all(models.map((model) => model.createIndexes()));
});

// The way the database chose for a read, without those it turned down.
async function planOf(read: Query<unknown, unknown>): Promise<string> {
  const [chosen] = JSON.stringify(await read.explain('queryPlanner')).split('"rejectedPlans"');
  return chosen;
}
const indexOf = async (read: Query<unknown, unknown>) =>
  /"indexName":"([^"]+)"/.exec(await planOf(read))?.[1] ?? 'none';

describe('the indexes of batches', () => {
  it('find the lessons that share a picture or a note', async () => {
    expect(await indexOf(Lesson.find({ thumbKey: 'a/cover.jpg' }))).toBe('workspaceId_1_thumbKey_1_set');
    expect(await indexOf(Lesson.find({ 'attachments.key': { $in: ['a/n.pdf', 'a/m.pdf'] } }))).toBe(
      'workspaceId_1_attachments.key_1_set',
    );
  });

  it('read a page of a run’s students, the latest first, without sorting', async () => {
    const page = Enrollment.find({ offeringId: newId(), status: 'active' }).sort({ _id: -1 }).skip(50).limit(25);
    const plan = await planOf(page);
    expect(plan).toContain('"indexName":"workspaceId_1_offeringId_1_status_1__id_-1"');
    expect(plan).not.toContain('"stage":"SORT"');
  });

  it('list a course’s batches and find the tests and series given to one', async () => {
    expect(await indexOf(Offering.find({ courseId: newId() }).sort({ startsOn: -1, _id: -1 }))).toBe(
      'courseId_1_startsOn_-1__id_-1',
    );
    expect(await indexOf(Assessment.find({ 'givenTo.batchIds': newId() }).sort({ closesAt: -1 }))).toBe(
      'workspaceId_1_givenTo.batchIds_1_closesAt_-1',
    );
    expect(await indexOf(TestSeries.find({ 'givenTo.batchIds': newId() }))).toBe('workspaceId_1_givenTo.batchIds_1');
  });

  it('find what is about to start in every workspace', async () => {
    const soon = { $gt: new Date(), $lte: new Date(Date.now() + 900_000) };
    await acrossWorkspaces(async () => {
      expect(await indexOf(LiveSession.find({ status: 'scheduled', scheduledStart: soon }))).toBe(
        'status_1_scheduledStart_1',
      );
      expect(await indexOf(Assessment.find({ status: 'published', opensAt: soon }))).toBe('status_1_opensAt_1');
    });
  });
});

describe('a question in two languages', () => {
  const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const options = [
    { _id: newId(), text: 'Force' },
    { _id: newId(), text: 'Mass' },
  ];
  const question = {
    type: 'mcq' as const,
    prompt: doc('What is F in F = ma?'),
    maxMarks: 4,
    options,
    answer: { optionId: options[0]._id },
    second: {
      first: 'en' as const,
      language: 'hi' as const,
      prompt: doc('F = ma में F क्या है?'),
      options: [
        { optionId: options[0]._id, text: 'बल' },
        { optionId: options[1]._id, text: 'द्रव्यमान' },
      ],
    },
  };

  it('is kept whole by a test and by the bank', async () => {
    const test = await makeAssessment({ items: [question] });
    const kept = await Assessment.findById(test._id, { items: 1 }).lean();
    expect(kept?.items[0]?.second).toMatchObject(question.second);
    const banked = await BankItem.create({ ...question, courseId: newId(), createdBy: newId() });
    expect((await BankItem.findById(banked._id).lean())?.second).toMatchObject(question.second);
  });

  it('is refused in a language we do not know', async () => {
    const second = { ...question.second, language: 'fr' };
    await expect(makeAssessment({ items: [{ ...question, second }] })).rejects.toThrow(/second.language/);
  });

  it('may have one language alone, as every question before', async () => {
    const test = await makeAssessment({ items: [{ ...question, second: undefined }] });
    const kept = await Assessment.findById(test._id, { items: 1 }).lean();
    expect(kept?.items[0]?.second).toBeUndefined();
  });
});
