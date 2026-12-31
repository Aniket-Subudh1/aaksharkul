'use server';

import { refresh } from 'next/cache';
import { notFound } from 'next/navigation';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { offeringAccess, requireInstructor, requireTeach } from '@/lib/auth/access';
import { notify } from '@/lib/data/notify';
import { db, isDuplicateKey } from '@/lib/db';
import { lastDayOf } from '@/lib/domain/membership';
import { surveyEnd } from '@/lib/domain/surveys';
import { istDateToDate } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Offering } from '@/lib/models/offering';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';
import { queueAttainment, queueAttainmentAfter } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { OfferingRef } from '@/lib/schemas/marks';
import { AnswerSurvey, SURVEY_LIMITS, SurveyDay, SurveyRef } from '@/lib/schemas/surveys';

// M09 T2: "Work it out again" on the Outcomes tab, for whoever teaches the class and admins, once a minute per class at
// most; the record names who asked.
export const requestAttainment = action(
  { input: OfferingRef, can: 'member', module: 'outcomes' },
  async ({ offeringId }, viewer) => {
    await requireInstructor(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { category: 1 }).lean();
    if (offering?.category !== 'ugc') throw new AppError('CONFLICT', 'Only credit courses have attainment.');
    await limit('attainment', offeringId, 1, 60_000);
    await queueAttainment(offeringId, viewer.id);
    refresh();
  },
);

const day = (closesAt: Date) => formatDate(istDateToDate(lastDayOf(closesAt)));

function endOf(closesOn: string): Date {
  const closesAt = surveyEnd(closesOn, new Date());
  if (closesAt) return closesAt;
  const wrong = `Choose a day 1 to ${SURVEY_LIMITS.days} days ahead.`;
  throw new AppError('VALIDATION', wrong, { closesOn: [wrong] });
}

// UNI-04: a class's one survey. Its students are asked about the outcomes as they are now, and its attainment is worked out
// once more when it closes.
export const openSurvey = action(
  { input: SurveyDay, can: 'member', module: 'outcomes' },
  async ({ offeringId, closesOn }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { category: 1, courseId: 1, status: 1 }).lean();
    if (offering?.category !== 'ugc') throw new AppError('CONFLICT', 'Only credit courses have attainment.');
    if (offering.status === 'draft') throw new AppError('CONFLICT', 'Open the class to its students first.');
    const course = await Course.findById(offering.courseId, { title: 1, cos: 1 }).lean();
    if (!course || course.cos.length === 0) {
      throw new AppError('CONFLICT', 'This class has no course outcomes yet.');
    }
    const closesAt = endOf(closesOn);
    const survey = new Survey({
      offeringId,
      cos: course.cos.map(({ _id, code, statement }) => ({ coId: _id, code, statement })),
      closesAt,
      openedBy: viewer.id,
    });
    try {
      await mongoose.connection.transaction(async (session) => {
        await survey.save({ session });
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'survey.opened',
            entity: 'offering',
            entityId: offeringId,
            after: { closesAt },
          },
          session,
        );
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw new AppError('CONFLICT', 'The survey was already opened.');
      throw error;
    }
    await queueAttainmentAfter(offeringId, closesAt);
    const students = await Enrollment.distinct('studentId', { offeringId, status: 'active' });
    await notify(students.map(String), {
      kind: 'survey.opened',
      title: `Rate how well ${course.title} met its outcomes`,
      href: `/courses/${offeringId}`,
    });
    refresh();
  },
);

// Another day, or now: only while it is open, as nobody is asked twice. Answers the survey's id.
async function endSurvey(viewerId: string, offeringId: string, to: { closesAt: Date; closedBy?: Types.ObjectId }) {
  return mongoose.connection.transaction(async (session) => {
    const before = await Survey.findOneAndUpdate(
      { offeringId, closesAt: { $gt: new Date() } },
      { $set: to },
      { session, projection: { closesAt: 1 } },
    ).lean();
    if (!before) throw new AppError('CONFLICT', 'This survey is closed. Reload the page.');
    await writeAudit(
      {
        actorId: viewerId,
        action: to.closedBy ? 'survey.closed' : 'survey.day_changed',
        entity: 'offering',
        entityId: offeringId,
        before: { closesAt: before.closesAt },
        after: { closesAt: to.closesAt },
      },
      session,
    );
    return before._id;
  });
}

export const changeSurveyDay = action(
  { input: SurveyDay, can: 'member', module: 'outcomes' },
  async ({ offeringId, closesOn }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    const closesAt = endOf(closesOn);
    await endSurvey(viewer.id, offeringId, { closesAt });
    await queueAttainmentAfter(offeringId, closesAt);
    refresh();
  },
);

export const closeSurvey = action(
  { input: SurveyRef, can: 'member', module: 'outcomes' },
  async ({ offeringId }, viewer) => {
    await requireTeach(viewer, offeringId);
    await db();
    const by = new Types.ObjectId(viewer.id);
    const surveyId = await endSurvey(viewer.id, offeringId, { closesAt: new Date(), closedBy: by });
    await queueAttainment(offeringId);
    const counts = (await SurveyResponse.countDocuments({ surveyId })) >= SURVEY_LIMITS.leastAnswers;
    refresh();
    // The button goes with the open survey, so what it did is said by itself.
    return {
      message: `The survey is closed.${counts ? ' What the class said shows here within a minute.' : ''}`,
    };
  },
);

// A student's own answers, once. Not in the activity log: what someone thinks of a course is nobody else's to read.
export const answerSurvey = action(
  { input: AnswerSurvey, can: 'member', module: 'outcomes' },
  async ({ offeringId, ratings }, viewer) => {
    if ((await offeringAccess(viewer, offeringId)) !== 'learn') notFound();
    const survey = await Survey.findOne({ offeringId }, { cos: 1, closesAt: 1 }).lean();
    if (!survey) notFound();
    const answeredAt = new Date();
    if (survey.closesAt <= answeredAt) {
      throw new AppError('CLOSED', `This survey closed on ${day(survey.closesAt)}.`);
    }
    const answers = survey.cos.map(({ coId }) => ({ coId, rating: ratings.get(String(coId)) }));
    const left = answers.filter((one) => one.rating === undefined);
    if (left.length > 0) {
      const boxes = Object.fromEntries(left.map(({ coId }) => [`rating_${String(coId)}`, ['Choose one.']]));
      throw new AppError('VALIDATION', 'Choose one answer for each outcome.', boxes);
    }
    try {
      await SurveyResponse.create({
        surveyId: survey._id,
        offeringId,
        studentId: viewer.id,
        ratings: answers,
        answeredAt,
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw new AppError('CONFLICT', 'You have already answered.');
      throw error;
    }
    refresh();
  },
);
