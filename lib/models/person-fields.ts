// M19 T8 (WSP-17, §8.11): every field that names a student, in one place, for moving their records to another account.
// person-fields.test.ts fails when a tenant model gains such a field and neither list has it.
//
// `own`: a record of one person; `thing` is the rest of its unique indexes, so two records with the same thing clash.
// Attempts are kept together: a test is one thing, whatever the attempt's number. A grant is for a test or for a
// series (M20b), each with a unique index of its own. `idsInRows`: a list of accounts inside each row of a list (the
// people of each second chance, M20b). `ids`: a list of accounts. `rows`: a
// list of rows that name one each.
export type PersonField =
  | { model: string; field: string; shape: 'own'; thing: readonly string[] }
  | { model: string; field: string; shape: 'ids' | 'rows' | 'idsInRows' };

export const PERSON_FIELDS: readonly PersonField[] = [
  { model: 'Enrollment', field: 'studentId', shape: 'own', thing: ['offeringId'] },
  { model: 'TestGrant', field: 'userId', shape: 'own', thing: ['assessmentId', 'seriesId'] },
  { model: 'Submission', field: 'studentId', shape: 'own', thing: ['assessmentId'] },
  { model: 'Assessment', field: 'extraTime.userId', shape: 'rows' },
  { model: 'Assessment', field: 'chances.userIds', shape: 'idsInRows' },
  { model: 'InternalMark', field: 'studentId', shape: 'own', thing: ['offeringId'] },
  { model: 'RubricMark', field: 'studentId', shape: 'own', thing: ['offeringId', 'component'] },
  { model: 'EndSemMark', field: 'studentId', shape: 'own', thing: ['offeringId'] },
  { model: 'GradeSheet', field: 'studentId', shape: 'own', thing: ['termId'] },
  { model: 'Attendance', field: 'studentId', shape: 'own', thing: ['sessionId'] },
  { model: 'LessonProgress', field: 'studentId', shape: 'own', thing: ['lessonId'] },
  { model: 'EngagementDaily', field: 'studentId', shape: 'own', thing: ['offeringId', 'day'] },
  { model: 'SurveyResponse', field: 'studentId', shape: 'own', thing: ['surveyId'] },
  { model: 'PollAnswer', field: 'userId', shape: 'own', thing: ['pollId'] },
  { model: 'LiveSession', field: 'meeting.memberIds', shape: 'ids' },
  { model: 'LiveSession', field: 'removed.userId', shape: 'rows' },
  { model: 'LiveSession', field: 'breakout.assignments.userId', shape: 'rows' },
  { model: 'Project', field: 'memberIds', shape: 'ids' },
  { model: 'ProjectTask', field: 'assigneeId', shape: 'own', thing: [] },
  { model: 'ProjectReview', field: 'marks.studentId', shape: 'rows' },
  { model: 'Commit', field: 'studentId', shape: 'own', thing: [] },
  { model: 'Notification', field: 'userId', shape: 'own', thing: [] },
  // M21: who learns from an order, and a buyer's review; `buyerId`, the account that paid, stays where it is.
  { model: 'Order', field: 'learnerId', shape: 'own', thing: [] },
  { model: 'Review', field: 'userId', shape: 'own', thing: ['listingId'] },
];

// Fields of the same names that are not moved, and why.
export const NOT_MOVED: Readonly<Record<string, string>> = {
  'Membership.userId': 'the two memberships are changed when the move is confirmed',
  'TestStats.leaderboard.studentId': 'worked out again from the hand-ins',
  'SeriesResult.studentId': 'worked out again from the hand-ins',
  'Upload.userId': 'a teacher’s, who sent the video; the file’s own name carries the account',
};
