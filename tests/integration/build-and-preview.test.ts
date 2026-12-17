import mongoose from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { gradePreview } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { publishCourse } from '@/app/(app)/courses/actions';
import { saveModule } from '@/app/(app)/courses/[offeringId]/content/actions';
import { getBank } from '@/lib/data/bank';
import { getClassroom, listRoster, readProgressRows } from '@/lib/data/classroom';
import { getContent } from '@/lib/data/content';
import { listWaitingQuestions } from '@/lib/data/lesson-questions';
import { listSessions } from '@/lib/data/live';
import { db } from '@/lib/db';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { enroll, form, makeAssessment, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

beforeAll(async () => {
  await db();
});

// M20 T11d (§6.6).
describe('building a course without seeing its people', () => {
  it('lets a content editor change the lessons and the question bank, and finds them nothing about students', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const student = await makeUser({ presets: ['student'], name: 'Riya Patel' });
    const offering = await makeOffering({ facultyIds: [teacher._id], status: 'draft' });
    await enroll(offering._id, student._id);
    const offeringId = String(offering._id);
    await signInAs(await makeUser({ presets: ['content'] }));
    expect(await getContent(offeringId)).toMatchObject({ access: 'build', canTeach: true });
    expect(await saveModule(form({ offeringId, moduleId: '', title: 'Unit 2' }))).toMatchObject({ ok: true });
    expect((await Offering.findById(offeringId).lean())?.modules.map((m) => m.title)).toContain('Unit 2');
    expect((await getBank(offeringId, {}, 1)).canEdit).toBe(true);
    const header = await getClassroom(offeringId);
    expect(header).toMatchObject({ access: 'build', canTeach: false, stats: { students: 0 } });
    expect(JSON.stringify(header)).not.toContain('Riya');
    for (const read of [
      () => listRoster(offeringId, 1),
      () => listSessions(offeringId, 1),
      () => readProgressRows(offeringId),
      () => listWaitingQuestions(offeringId, 1),
    ]) {
      await expect(read()).rejects.toThrow(NOT_FOUND);
    }
    // Publishing stays with whoever leads the course (checked where the catalogue does not make courses).
    const stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
    await Workspace.updateOne(
      { _id: TEST_WORKSPACE_ID },
      { $set: { modules: stored.filter((k) => k !== 'structure') } },
    );
    await expect(publishCourse(form({ offeringId }))).rejects.toThrow(NOT_FOUND);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
  });
});

// M20 T11d (SMP-13).
describe('gradePreview', () => {
  it('marks a teacher’s own answers to their test and keeps nothing; a student may not ask', async () => {
    const owner = await makeUser({ presets: ['teacher'] });
    const right = newId();
    const pick = {
      _id: newId(),
      type: 'mcq',
      prompt: doc('Pick B.'),
      maxMarks: 2,
      coIds: [],
      options: [
        { _id: newId(), text: 'A' },
        { _id: right, text: 'B' },
      ],
      answer: { optionId: right },
    };
    const essay = { _id: newId(), type: 'text', prompt: doc('Explain.'), maxMarks: 5, coIds: [] };
    const test = await makeAssessment({ offeringId: null, ownerIds: [owner._id], items: [pick, essay], maxMarks: 7 });
    await signInAs(owner);
    const counts = async () =>
      Promise.all(
        ((await mongoose.connection.db?.collections()) ?? []).map(async (c) => [
          c.collectionName,
          await c.countDocuments(),
        ]),
      );
    const before = await counts();
    expect(
      await gradePreview({
        assessmentId: String(test._id),
        answers: [
          { itemId: String(pick._id), answer: { type: 'mcq', optionId: String(right) } },
          { itemId: String(essay._id), answer: { type: 'text', text: JSON.stringify(doc('Because.')) } },
        ],
      }),
    ).toEqual({
      ok: true,
      data: {
        scores: [
          { itemId: String(pick._id), marks: 2 },
          { itemId: String(essay._id), marks: null },
        ],
        marks: 2,
        maxMarks: 7,
        toMark: 1,
      },
    });
    expect(await counts()).toEqual(before);
    await signInAs(await makeUser({ presets: ['student'] }));
    await expect(gradePreview({ assessmentId: String(test._id), answers: [] })).rejects.toThrow(NOT_FOUND);
  });
});
