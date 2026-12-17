import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types } from 'mongoose';
import { instructs, offeringAccess } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { Lesson } from '@/lib/models/lesson';
import { LessonQuestion } from '@/lib/models/lesson-question';
import { Membership } from '@/lib/models/membership';

// M20 (SMP-12): questions under a lesson. The asker's name is for the course's staff and the asker alone: for any
// other student the read itself leaves it out, never the page.

const PAGE = 10;

export type QuestionRow = {
  id: string;
  text: string;
  mine: boolean;
  // Who asked: for staff; null for a student (the page says "A student asked", or "You asked").
  asker: string | null;
  waiting: boolean;
  hidden: boolean;
  createdAt: Date;
  // An answer by staff names them; the asker's own follow-up is `by: null` for other students.
  replies: { staff: boolean; by: string | null; text: string; at: Date }[];
};

type Read = {
  _id: Types.ObjectId;
  text: string;
  waiting: boolean;
  hiddenAt: Date | null;
  createdAt: Date;
  mine: boolean;
  askedBy?: Types.ObjectId;
  replies: { staff: boolean; by: Types.ObjectId | null; text: string; at: Date }[];
};

const namesOf = async (ids: (Types.ObjectId | null | undefined)[]) => {
  const known = ids.flatMap((id) => (id ? [id] : []));
  const people = await Membership.find({ userId: { $in: known } }, { userId: 1, name: 1 }).lean();
  return new Map(people.map((p) => [String(p.userId), p.name]));
};

// Under a lesson, newest first: staff see every question, hidden ones too; a student sees their own and the answered
// ones, without who asked them.
export async function listLessonQuestions(
  lessonId: string,
  page: number,
): Promise<{ rows: QuestionRow[]; total: number }> {
  const viewer = await requireViewer('member');
  await db();
  const lesson = isValidObjectId(lessonId)
    ? await Lesson.findById(lessonId, { offeringId: 1, published: 1 }).lean()
    : null;
  if (!lesson) notFound();
  const access = await offeringAccess(viewer, String(lesson.offeringId));
  if (access === 'learn' && !lesson.published) notFound();
  const staff = access !== 'learn';
  const me = new Types.ObjectId(viewer.id);
  const match = staff
    ? { lessonId: lesson._id }
    : { lessonId: lesson._id, hiddenAt: null, $or: [{ askedBy: me }, { 'replies.staff': true }] };
  const [docs, total] = await Promise.all([
    LessonQuestion.aggregate<Read>([
      { $match: match },
      { $sort: { _id: -1 } },
      { $skip: (page - 1) * PAGE },
      { $limit: PAGE },
      {
        $project: {
          text: 1,
          waiting: 1,
          hiddenAt: 1,
          createdAt: 1,
          mine: { $eq: ['$askedBy', me] },
          ...(staff && { askedBy: 1 }),
          replies: {
            $map: {
              input: '$replies',
              as: 'r',
              in: {
                staff: '$$r.staff',
                text: '$$r.text',
                at: '$$r.at',
                by: staff ? '$$r.by' : { $cond: ['$$r.staff', '$$r.by', null] },
              },
            },
          },
        },
      },
    ]),
    LessonQuestion.countDocuments(match),
  ]);
  const nameOf = await namesOf(docs.flatMap((d) => [d.askedBy, ...d.replies.map((r) => r.by)]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      text: d.text,
      mine: d.mine,
      asker: d.askedBy ? (nameOf.get(String(d.askedBy)) ?? null) : null,
      waiting: d.waiting,
      hidden: d.hiddenAt !== null,
      createdAt: d.createdAt,
      replies: d.replies.map((r) => ({
        staff: r.staff,
        by: r.by ? (nameOf.get(String(r.by)) ?? null) : null,
        text: r.text,
        at: r.at,
      })),
    })),
    total,
  };
}

export type WaitingQuestion = {
  id: string;
  text: string;
  asker: string;
  lessonId: string;
  lesson: string;
  createdAt: Date;
};

// For whoever teaches or assists: the course's questions waiting for an answer, oldest first, each with its lesson.
export async function listWaitingQuestions(
  offeringId: string,
  page: number,
): Promise<{ rows: WaitingQuestion[]; total: number }> {
  const viewer = await requireViewer('member');
  if (!instructs(await offeringAccess(viewer, offeringId))) notFound();
  await db();
  const filter = { offeringId, waiting: true, hiddenAt: null };
  const [docs, total] = await Promise.all([
    LessonQuestion.find(filter, { text: 1, askedBy: 1, lessonId: 1, createdAt: 1 })
      .sort({ _id: 1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    LessonQuestion.countDocuments(filter),
  ]);
  const [nameOf, lessons] = await Promise.all([
    namesOf(docs.map((d) => d.askedBy)),
    Lesson.find({ _id: { $in: docs.map((d) => d.lessonId) } }, { title: 1 }).lean(),
  ]);
  const titleOf = new Map(lessons.map((l) => [String(l._id), l.title]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      text: d.text,
      asker: nameOf.get(String(d.askedBy)) ?? 'A student',
      lessonId: String(d.lessonId),
      lesson: titleOf.get(String(d.lessonId)) ?? '',
      createdAt: d.createdAt,
    })),
    total,
  };
}
