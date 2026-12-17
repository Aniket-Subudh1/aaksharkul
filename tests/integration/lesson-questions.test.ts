import { beforeAll, describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askQuestion,
  hideQuestion,
  showQuestion,
  takeBackQuestion,
} from '@/app/(app)/courses/[offeringId]/content/actions';
import { listLessonQuestions, listWaitingQuestions } from '@/lib/data/lesson-questions';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Lesson } from '@/lib/models/lesson';
import { LessonQuestion } from '@/lib/models/lesson-question';
import { Notification } from '@/lib/models/notification';
import { enroll, form, makeOffering, makeUser, newId, signInAs } from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';

beforeAll(async () => {
  await db();
});

async function world() {
  const teacher = await makeUser({ presets: ['teacher'], name: 'Meera Iyer' });
  const riya = await makeUser({ presets: ['student'], name: 'Riya Patel' });
  const asha = await makeUser({ presets: ['student'], name: 'Asha Rao' });
  const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  await enroll(offering._id, riya._id);
  await enroll(offering._id, asha._id);
  const lesson = await Lesson.create({
    offeringId: offering._id,
    moduleId: newId(),
    order: 0,
    kind: 'link',
    title: 'Lesson 4',
    url: 'https://example.com/4',
    published: true,
  });
  return { teacher, riya, asha, offering, offeringId: String(offering._id), lessonId: String(lesson._id) };
}

const ask = (lessonId: string, text: string) => askQuestion(form({ lessonId, text }));

// M20 T11d (SMP-12).
describe('a question under a lesson', () => {
  it('reaches the course’s teachers, and shows to other students once answered, without the asker’s name', async () => {
    const w = await world();
    await signInAs(w.riya);
    expect(await ask(w.lessonId, 'Why does the loop stop at n - 1?')).toEqual({ ok: true, data: undefined });
    const asked = await LessonQuestion.findOne({ lessonId: w.lessonId }).lean();
    expect(
      await Notification.exists({
        userId: w.teacher._id,
        kind: 'question.asked',
        title: 'Riya Patel asked about Lesson 4',
      }),
    ).toBeTruthy();
    await signInAs(w.asha);
    expect((await listLessonQuestions(w.lessonId, 1)).total).toBe(0);

    await signInAs(w.teacher);
    expect((await listWaitingQuestions(w.offeringId, 1)).rows).toMatchObject([
      { asker: 'Riya Patel', lesson: 'Lesson 4' },
    ]);
    expect(await answerQuestion(form({ questionId: String(asked?._id), text: 'It starts at 0.' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect((await listWaitingQuestions(w.offeringId, 1)).total).toBe(0);
    expect(await Notification.exists({ userId: w.riya._id, kind: 'question.answered' })).toBeTruthy();
    expect((await listLessonQuestions(w.lessonId, 1)).rows[0]).toMatchObject({ asker: 'Riya Patel', mine: false });

    await signInAs(w.asha);
    const seen = await listLessonQuestions(w.lessonId, 1);
    expect(seen.rows[0]).toMatchObject({ asker: null, mine: false, replies: [{ staff: true, by: 'Meera Iyer' }] });
    expect(JSON.stringify(seen)).not.toContain('Riya');
    expect(JSON.stringify(seen)).not.toContain(String(w.riya._id));

    await signInAs(w.riya);
    expect(await askQuestion(form({ questionId: String(asked?._id), text: 'And at the end?' }))).toEqual({
      ok: true,
      data: undefined,
    });
    await signInAs(w.asha);
    expect((await listLessonQuestions(w.lessonId, 1)).rows[0].replies.at(-1)).toMatchObject({ staff: false, by: null });
    await signInAs(w.riya);
    expect((await listLessonQuestions(w.lessonId, 1)).rows[0]).toMatchObject({ mine: true, waiting: true });
  });

  it('is taken back only before an answer, hidden by a teacher, and answered by no other course’s teacher', async () => {
    const w = await world();
    await signInAs(w.riya);
    await ask(w.lessonId, 'First question here');
    await ask(w.lessonId, 'Second question here');
    const [first, second] = await LessonQuestion.find({ lessonId: w.lessonId }).sort({ _id: 1 }).lean();
    expect(await takeBackQuestion(form({ questionId: String(second._id) }))).toEqual({ ok: true, data: undefined });
    await signInAs(w.teacher);
    await answerQuestion(form({ questionId: String(first._id), text: 'Yes.' }));
    await signInAs(w.riya);
    expect(await takeBackQuestion(form({ questionId: String(first._id) }))).toMatchObject({ code: 'CONFLICT' });
    await signInAs(w.teacher);
    expect(await hideQuestion(form({ questionId: String(first._id) }))).toEqual({ ok: true, data: undefined });
    await signInAs(w.asha);
    expect((await listLessonQuestions(w.lessonId, 1)).total).toBe(0);
    await signInAs(w.teacher);
    expect(await showQuestion(form({ questionId: String(first._id) }))).toEqual({ ok: true, data: undefined });
    expect(
      await AuditLog.countDocuments({
        action: { $in: ['question.hidden', 'question.shown'] },
        entityId: String(first._id),
      }),
    ).toBe(2);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(answerQuestion(form({ questionId: String(first._id), text: 'Not mine' }))).rejects.toThrow(NOT_FOUND);
  });

  it('is ten a day for a student in a course', async () => {
    const w = await world();
    await signInAs(w.asha);
    const answers = [];
    for (let i = 0; i < 11; i++) answers.push(await ask(w.lessonId, `Question number ${i}`));
    expect(answers.at(-1)).toMatchObject({ code: 'RATE_LIMITED' });
    await signInAs(w.teacher);
    expect(await ask(w.lessonId, 'From a teacher')).toMatchObject({ code: 'FORBIDDEN' });
  });
});
