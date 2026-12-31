import 'server-only';
import { leads, offeringAccess, offeringFacts } from '@/lib/auth/access';
import { requireModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { Enrollment } from '@/lib/models/enrollment';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';

export type ClassSurvey = {
  // Whether the viewer opens and closes it.
  canRun: boolean;
  // A class that is not open to its students yet has nobody to ask.
  draft: boolean;
  survey: { open: boolean; closesAt: Date; answered: number; students: number } | null;
};

// UNI-04: how a class's survey goes, for whoever teaches or oversees it: how many answered, never who or what. What the
// class said comes with its attainment, once the survey is over. Null for a student.
export async function getClassSurvey(offeringId: string): Promise<ClassSurvey | null> {
  const viewer = await requireViewer('member');
  await requireModule('outcomes');
  const access = await offeringAccess(viewer, offeringId);
  if (access === 'learn') return null;
  const survey = await Survey.findOne({ offeringId }, { closesAt: 1 }).lean();
  const of = { canRun: leads(access), draft: (await offeringFacts(offeringId))?.status === 'draft' };
  if (!survey) return { ...of, survey: null };
  const [answered, students] = await Promise.all([
    SurveyResponse.countDocuments({ surveyId: survey._id }),
    Enrollment.countDocuments({ offeringId, status: 'active' }),
  ]);
  const { closesAt } = survey;
  return { ...of, survey: { open: closesAt > new Date(), closesAt, answered, students } };
}

export type MySurvey = {
  closesAt: Date;
  // When they answered; null while they have not.
  answeredAt: Date | null;
  cos: { id: string; code: string; statement: string }[];
};

// The survey a student can answer now, or has answered while it runs; null without one.
export async function getMySurvey(offeringId: string): Promise<MySurvey | null> {
  const viewer = await requireViewer('member');
  if (!viewerHas(viewer, 'outcomes') || (await offeringAccess(viewer, offeringId)) !== 'learn') return null;
  const survey = await Survey.findOne({ offeringId, closesAt: { $gt: new Date() } }, { closesAt: 1, cos: 1 }).lean();
  if (!survey) return null;
  const mine = await SurveyResponse.findOne({ surveyId: survey._id, studentId: viewer.id }, { answeredAt: 1 }).lean();
  return {
    closesAt: survey.closesAt,
    answeredAt: mine?.answeredAt ?? null,
    cos: survey.cos.map(({ coId, code, statement }) => ({ id: String(coId), code, statement })),
  };
}
