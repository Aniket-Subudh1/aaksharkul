import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import mongoose, { type AnyKeys, type Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from '@/lib/audit';
import { buildKey } from '@/lib/domain/uploads';
import { requireViewer, setWorkspace, signIn } from '@/lib/auth/session';
import * as activity from '@/lib/data/activity';
import * as announcements from '@/lib/data/announcements';
import * as assessments from '@/lib/data/assessments';
import * as attainment from '@/lib/data/attainment';
import * as attainmentViews from '@/lib/data/attainment-views';
import * as attempts from '@/lib/data/attempts';
import * as audit from '@/lib/data/audit';
import * as bank from '@/lib/data/bank';
import * as checkout from '@/lib/data/checkout';
import * as bounces from '@/lib/data/bounces';
import * as brand from '@/lib/data/brand';
import * as classes from '@/lib/data/classes';
import * as classroom from '@/lib/data/classroom';
import * as code from '@/lib/data/code';
import * as completion from '@/lib/data/completion';
import * as content from '@/lib/data/content';
import * as coupons from '@/lib/data/coupons';
import * as corrections from '@/lib/data/corrections';
import * as courses from '@/lib/data/courses';
import * as earnings from '@/lib/data/earnings';
import * as engagement from '@/lib/data/engagement';
import * as engagementViews from '@/lib/data/engagement-views';
import * as exams from '@/lib/data/exams';
import * as exportFiles from '@/lib/data/exports';
import * as gradeSheets from '@/lib/data/grade-sheets';
import * as groups from '@/lib/data/groups';
import * as handover from '@/lib/data/handover';
import * as home from '@/lib/data/home';
import * as integrations from '@/lib/data/integrations';
import * as internalMarks from '@/lib/data/internal-marks';
import * as invitations from '@/lib/data/invitations';
import * as join from '@/lib/data/join';
import * as lateAnswers from '@/lib/data/late-answers';
import * as learning from '@/lib/data/learning';
import * as lessonQuestions from '@/lib/data/lesson-questions';
import * as listings from '@/lib/data/listings';
import * as live from '@/lib/data/live';
import * as locks from '@/lib/data/locks';
import * as markingPolicies from '@/lib/data/marking-policies';
import * as marks from '@/lib/data/marks';
import * as meetings from '@/lib/data/meetings';
import * as members from '@/lib/data/members';
import * as notifications from '@/lib/data/notifications';
import * as notifyModule from '@/lib/data/notify';
import * as offerings from '@/lib/data/offerings';
import * as orders from '@/lib/data/orders';
import * as ownership from '@/lib/data/ownership';
import * as papers from '@/lib/data/papers';
import * as pastFilesOf from '@/lib/data/past-files';
import * as payouts from '@/lib/data/payouts';
import * as enrolment from '@/lib/data/enrolment';
import * as handLimit from '@/lib/data/hand-limit';
import * as people from '@/lib/data/people';
import * as takedowns from '@/lib/data/takedowns';
import * as platform from '@/lib/data/platform';
import * as platformRules from '@/lib/data/platform-rules';
import * as platformStore from '@/lib/data/platform-store';
import * as platformSettings from '@/lib/data/platform-settings';
import * as projects from '@/lib/data/projects';
import * as purchases from '@/lib/data/purchases';
import * as questions from '@/lib/data/questions';
import * as ratings from '@/lib/data/ratings';
import * as recordings from '@/lib/data/recordings';
import * as reminders from '@/lib/data/reminders';
import * as results from '@/lib/data/results';
import * as reviews from '@/lib/data/reviews';
import * as roles from '@/lib/data/roles';
import * as runInvites from '@/lib/data/run-invites';
import * as runs from '@/lib/data/runs';
import * as series from '@/lib/data/series';
import * as settings from '@/lib/data/settings';
import * as sittings from '@/lib/data/sittings';
import * as storePublic from '@/lib/data/store-public';
import * as structure from '@/lib/data/structure';
import * as studentIds from '@/lib/data/student-ids';
import * as surveys from '@/lib/data/surveys';
import * as terms from '@/lib/data/terms';
import * as testHome from '@/lib/data/test-home';
import * as sites from '@/lib/data/sites';
import * as testLinks from '@/lib/data/test-links';
import * as testPeople from '@/lib/data/test-people';
import * as uploads from '@/lib/data/uploads';
import * as users from '@/lib/data/users';
import * as video from '@/lib/data/video';
import * as workspaces from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { istDayKey } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Intake } from '@/lib/models/intake';
import { Coupon } from '@/lib/models/coupon';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Earning } from '@/lib/models/earning';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { ExportFile } from '@/lib/models/export-file';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { LiveSession } from '@/lib/models/live-session';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Order } from '@/lib/models/order';
import { Paper, type PaperDoc } from '@/lib/models/paper';
import { Payout } from '@/lib/models/payout';
import { PayoutAccount } from '@/lib/models/payout-account';
import { Review } from '@/lib/models/review';
import { Role } from '@/lib/models/role';
import { RubricMark } from '@/lib/models/rubric-mark';
import { School } from '@/lib/models/school';
import { Submission } from '@/lib/models/submission';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { SeriesResult } from '@/lib/models/series-result';
import { TestLink } from '@/lib/models/test-link';
import { TestSeries } from '@/lib/models/test-series';
import { Upload } from '@/lib/models/upload';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { CorrectItem } from '@/lib/schemas/assessment';
import { FIRST_RULES } from '@/lib/schemas/marking';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import type { PresetKey } from '@/lib/schemas/permissions';
import { setFallbackWorkspace, withWorkspace } from '@/lib/tenancy';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  newId,
  outcome,
  recordsOf,
  recordText as text,
  TEST_WORKSPACE_ID,
} from '../factories';
import { switchBrowser } from '../next-request';

// M19 T10 (§15.2, AC-M19-01): two workspaces built alike, with the same course, department and programme codes, roll
// numbers and role names, and one account in both (a Student of each, and a Teacher in A). Every exported function of
// lib/data is called as A's members, with A's records and with B's: nothing of B may come back, and nothing of B may
// change. The tests' own fallback workspace is switched off, so each call finds its workspace from the signed-in viewer,
// as a page does.

const run = Date.now();
const DAY = 86_400_000;
const later = new Date(Date.now() + 30 * DAY);
// The shared account's APAAR id, which only B was told.
const APAAR = '210987654321';

type Doc = { _id: Types.ObjectId };
type World = Awaited<ReturnType<typeof world>>;
type Ctx = { A: World; B: World; shared: Doc & { name: string; email: string } };
// `a` runs with A's records, `b` with B's; `own` marks a view of the account's own places in every workspace (its
// workspaces, My learning, its notifications: M19 J6, J7, A3), where its own records in B may appear and nothing else.
// A function that answers no viewer says why it is left out, and which test covers it.
type Entry = { a?: (c: Ctx) => Promise<unknown>; b?: (c: Ctx) => Promise<unknown>; own?: true } | { skip: string };

const id = (doc: Doc) => String(doc._id);
const noParams = { programId: null, intakeId: null, termId: null, offeringId: null };

async function world(name: string, shared: Ctx['shared'], sharedAs: PresetKey) {
  const ownerEmail = `owner.${name}.${run}@example.test`;
  const owner = await User.create({ name: `${name} Owner`, email: ownerEmail, status: 'active' });
  const made = await workspaces.createWorkspaceFor(
    { id: id(owner), name: owner.name, email: ownerEmail },
    `${name} School ${run}`,
    'university',
  );
  await Workspace.updateOne({ _id: made.id }, { $set: { modules: [...MODULE_KEYS] } });
  return withWorkspace(made.id, async () => {
    const held = await Role.find({ preset: { $in: [sharedAs, 'student'] } }, { _id: 1 }).lean();
    const sharedMember = await Membership.create({
      userId: shared._id,
      name: shared.name,
      email: shared.email,
      roleIds: held.map((role) => role._id),
      addedBy: owner._id,
      rollNo: 'R001',
      ...(sharedAs === 'student' && { apaarId: APAAR }),
    });
    const teacher = sharedAs === 'teacher' ? shared : await makeUser({ presets: ['teacher'] });
    const student = await makeUser({ rollNo: 'R002' });
    const studentMember = await Membership.findOne({ userId: student._id }, { _id: 1 }).lean();
    const school = await School.create({ code: 'SOE', name: 'Engineering', status: 'active' });
    const department = await Department.create({
      code: 'CSE',
      name: 'Computer Science',
      status: 'active',
      schoolId: school._id,
    });
    const program = await makeProgram({
      code: 'BTECH',
      departmentId: department._id,
      outcomes: [outcome('PO1', `What ${name} teaches`)],
    });
    const intake = await Intake.create({ programId: program._id, name: '2025', startYear: 2025, status: 'active' });
    // Their slip is not printed yet (M24).
    const waiting = { programId: program._id, intakeId: intake._id, loginId: 'R002' };
    await Membership.updateOne({ userId: student._id }, { $set: waiting });
    const term = await Term.create({
      code: '2026-ODD',
      name: 'Odd 2026',
      academicYear: '2026-27',
      startsOn: new Date('2026-07-01'),
      endsOn: new Date('2027-06-30'),
    });
    const course = await makeCourse({ code: 'CS101', title: 'Programming' });
    // M24: the programme lists the course, and whoever teaches it is of the programme's department.
    await CurriculumEntry.create({ programId: program._id, courseId: course._id, courseCode: 'CS101', semester: 1 });
    await Membership.updateOne({ userId: teacher._id }, { $set: { departmentId: department._id } });
    const offering = await makeOffering({
      courseId: course._id,
      termId: term._id,
      intakeId: intake._id,
      programId: program._id,
      departmentId: department._id,
      facultyIds: [teacher._id],
      title: 'CS101 · Programming · A',
    });
    const enrolment = await enroll(offering._id, student._id);
    // M24: the rules it marks by, and a mark someone typed for the student.
    const policy = await MarkingPolicy.create({ name: 'Same rules', rules: FIRST_RULES, updatedBy: owner._id });
    await RubricMark.create({
      offeringId: offering._id,
      studentId: student._id,
      component: 'practice',
      criteria: { lab: 41 },
      updatedBy: teacher._id,
    });
    // M24: a class nobody teaches yet, the run that made it, with one it could not make, and a student who kept a class.
    const place = { programId: program._id, intakeId: intake._id, departmentId: department._id };
    const draft = await makeOffering({
      ...place,
      courseId: course._id,
      termId: term._id,
      section: 'B',
      title: 'CS101 · Programming · B',
      facultyIds: [],
      status: 'draft',
    });
    // M24: a class whose marks are locked, and the student's mark in its exam.
    const locked = await makeOffering({
      ...place,
      courseId: course._id,
      termId: term._id,
      section: 'C',
      title: 'CS101 · Programming · C',
      lockedAt: new Date(),
    });
    await enroll(locked._id, student._id);
    await EndSemMark.create({
      offeringId: locked._id,
      studentId: student._id,
      externals: [{ component: 'theory', marks: 41, max: 60, absent: false }],
      source: 'typed',
      importedAt: new Date(),
    });
    const partly = { status: 'partial', startedAt: new Date() } as const;
    await SyncRun.create({
      ...partly,
      kind: 'classes_make',
      termId: term._id,
      actorId: teacher._id,
      failures: [{ key: 'CS101 · Programming · C', message: 'A class holds at most 1,000 students.' }],
    });
    await SyncRun.create({
      ...partly,
      kind: 'policy_give',
      termId: term._id,
      policyId: policy._id,
      actorId: owner._id,
      failures: [{ key: 'CS101 · Programming · A', message: 'Someone has more than this policy gives.' }],
    });
    const seatRun = await SyncRun.create({
      ...partly,
      kind: 'classes_seat',
      actorId: owner._id,
      failures: [{ key: student.name, message: 'stays in CS101 · Programming · A.' }],
    });
    if (sharedAs === 'student') await enroll(offering._id, shared._id);
    const lesson = await Lesson.create({
      offeringId: offering._id,
      moduleId: newId(),
      order: 0,
      kind: 'link',
      title: 'Introduction',
      url: 'https://example.com',
      published: true,
    });
    // M24: a file the shared account took out.
    await ExportFile.create({
      kind: 'coMap',
      params: { programId: program._id },
      format: 'csv',
      apaar: false,
      requestedBy: shared._id,
      requestedAt: new Date(),
      status: 'ready',
      rows: 1,
      key: `${made.id}/export/file.csv`,
      fileName: `${name} outcomes.csv`,
    });
    const upload = await Upload.create({
      key: buildKey(made.id, 'lesson-video', id(offering), id(shared), crypto.randomUUID(), 'video/mp4'),
      offeringId: offering._id,
      userId: shared._id,
      mark: 'c'.repeat(64),
      fileName: `${name}.mp4`,
      contentType: 'video/mp4',
      size: 9,
      uploadId: 'stopped',
      startedAt: new Date(),
    });
    const assessment = await makeAssessment({ offeringId: offering._id, title: 'Quiz 1', createdBy: teacher._id });
    const submission = await Submission.create({
      assessmentId: assessment._id,
      offeringId: offering._id,
      studentId: student._id,
      attemptNo: 1,
      status: 'graded',
      total: 7,
      startedAt: new Date(),
      deadlineAt: new Date(),
    });
    const kept: AnyKeys<PaperDoc> = {
      assessmentId: assessment._id,
      hash: `hash-${name}`,
      items: [{ _id: newId(), type: 'text', prompt: { type: 'doc', content: [] }, maxMarks: 5 }],
    };
    const paper = await Paper.create(kept);
    const sessionId = newId();
    const session = await LiveSession.create({
      _id: sessionId,
      offeringId: offering._id,
      title: 'Pointers',
      scheduledStart: new Date(Date.now() - 2 * DAY),
      scheduledEnd: new Date(Date.now() - 2 * DAY + 3_600_000),
      startedAt: new Date(Date.now() - 2 * DAY),
      status: 'ended',
      roomName: `ls-${String(sessionId)}`,
      attendanceMode: 'derived',
      createdBy: teacher._id,
    });
    const meetingId = newId();
    const meeting = await LiveSession.create({
      _id: meetingId,
      kind: 'meeting',
      title: 'Staff meeting',
      scheduledStart: new Date(Date.now() + DAY),
      scheduledEnd: new Date(Date.now() + DAY + 3_600_000),
      roomName: `ls-${String(meetingId)}`,
      attendanceMode: 'derived',
      createdBy: teacher._id,
      meeting: { hostIds: [teacher._id], memberIds: [student._id] },
    });
    const notification = await Notification.create({
      userId: shared._id,
      kind: 'plan.requested',
      title: `From ${name}`,
      href: '/home',
      expiresAt: later,
    });
    const custom = await Role.create({
      name: 'Reviewer',
      description: 'Reads every course',
      permissions: ['courses.view'],
      createdBy: owner._id,
    });
    await writeAudit({ actorId: id(owner), action: 'course.create', entity: 'course', entityId: id(course) });
    await EngagementDaily.create({
      offeringId: offering._id,
      studentId: student._id,
      day: istDayKey(new Date()),
      videoSec: 600,
      expiresAt: later,
    });
    const link = await TestLink.create({
      assessmentId: assessment._id,
      token: `token-${name}-${run}`,
      label: 'Class link',
      audience: 'class',
      uses: 0,
      active: true,
      createdBy: teacher._id,
    });
    // M20b: a published series for every student, with one standing worked out.
    const mockTest = await makeAssessment({
      offeringId: null,
      ownerIds: [teacher._id],
      mode: 'written_test',
      title: 'Mock Test 1',
      status: 'results_published',
      createdBy: teacher._id,
    });
    const testSeries = await TestSeries.create({
      title: 'Sunday Mock Tests',
      testIds: [mockTest._id],
      givenTo: { everyone: true },
      status: 'published',
      createdBy: teacher._id,
    });
    await SeriesResult.create({
      seriesId: testSeries._id,
      studentId: student._id,
      released: 1,
      taken: 0,
      scored: 0,
      maxMarks: 10,
      overallPct: 0,
      of: 0,
      computedAt: new Date(),
    });
    const sharedEnrollment = await Enrollment.findOne({ studentId: shared._id }, { _id: 1 }).lean();
    // M21: each sells its course on a page of the same address, with a coupon of the same code, and has one paid order.
    const listing = await Listing.create({
      item: 'course',
      itemId: course._id,
      courseId: course._id,
      offeringId: offering._id,
      slug: 'same-page',
      title: 'Same page',
      pricing: 'paid',
      price: 49_900,
      status: 'published',
      publishedAt: new Date(),
    });
    const coupon = await Coupon.create({ code: 'SAME20', percent: 20, createdBy: owner._id });
    const order = await Order.create({
      ref: `${name.toUpperCase().slice(0, 5)}-${String(run).slice(-5)}`,
      listingId: listing._id,
      item: 'course',
      itemId: course._id,
      offeringId: offering._id,
      access: { kind: 'always' },
      title: 'Same page',
      buyerId: student._id,
      learnerId: student._id,
      buyer: { name: student.name, email: `buyer.${name}.${run}@example.test`, state: 'OD' },
      source: 'link',
      price: 49_900,
      discount: 0,
      amount: 49_900,
      gstBps: 1_800,
      feeBps: 500,
      taxable: 42_288,
      gst: 7_612,
      fee: 2_114,
      share: 40_174,
      status: 'paid',
      paidAt: new Date(),
      gateway: { orderId: `order_Of${name}000001` },
      consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
    });
    const review = await Review.create({
      listingId: listing._id,
      userId: student._id,
      orderId: order._id,
      name: student.name,
      rating: 4,
      text: 'Same words',
      postedAt: new Date(),
    });
    // Each has a bank account, a payout waiting to be paid, and a line due in its ledger.
    const bank = { holder: `${name} Owner`, last4: '0123', ifsc: 'HDFC0001234', sealed: `sealed-of-${name}` };
    await PayoutAccount.create({
      ...bank,
      panLast4: '234F',
      changedAt: new Date(),
      changedBy: owner._id,
      holdUntil: new Date(),
    });
    const payout = await Payout.create({
      batch: '2026-12-21',
      gross: 40_174,
      tdsBps: 0,
      tds: 0,
      net: 40_174,
      account: bank,
    });
    await Earning.create({
      kind: 'sale',
      orderId: order._id,
      amount: 49_900,
      gst: 7_612,
      taxable: 42_288,
      fee: 2_114,
      share: 40_174,
      source: 'link',
      payableAt: new Date(Date.now() - 1_000),
      at: new Date(),
    });
    return {
      ...made,
      listing,
      coupon,
      order,
      review,
      payout,
      owner,
      teacher,
      student,
      studentMember: studentMember ?? { _id: newId() },
      sharedMember,
      sharedEnrollment,
      school,
      department,
      program,
      intake,
      term,
      course,
      offering,
      policy,
      draft,
      locked,
      seatRun,
      enrolment,
      lesson,
      upload,
      assessment,
      series: testSeries,
      submission,
      paper,
      session,
      meeting,
      notification,
      custom,
      link,
    };
  });
}

const pure = 'pure: computes from what it is given and reads nothing';
const viewer = () => requireViewer('member');

const TABLE: Record<string, Entry> = {
  'activity.rollUpWorkspaceDay': { skip: 'a job: counts the workspace in scope only (activity.test.ts)' },
  'activity.rollUpPlatformDay': { skip: 'platform-wide by design: the superadmin’s summary (activity.test.ts)' },
  'assessments.listOfferingAssessments': {
    a: (c) => assessments.listOfferingAssessments(id(c.A.offering), {}, 1),
    b: (c) => assessments.listOfferingAssessments(id(c.B.offering), {}, 1),
  },
  'assessments.listTests': {
    a: async () => [await assessments.listTests('own', {}, 1), await assessments.listTests('take', {}, 1)],
  },
  'assessments.testsOpening': {
    a: () => assessments.testsOpening(new Date(Date.now() - 40 * 86_400_000), new Date(Date.now() + 40 * 86_400_000)),
  },
  'announcements.listNotices': { a: () => announcements.listNotices({ page: 1, size: 10 }) },
  'groups.listGroups': { a: () => groups.listGroups() },
  'groups.listGroupMembers': {
    skip: 'a group of the workspace in scope, by its id; another workspace’s is not found (groups-notices.test.ts)',
  },
  'announcements.listAnnouncements': {
    a: (c) => announcements.listAnnouncements(id(c.A.offering), { page: 1, size: 10 }),
    b: (c) => announcements.listAnnouncements(id(c.B.offering), { page: 1, size: 10 }),
  },
  'assessments.stateOf': { skip: pure },
  'assessments.takesAnyTest': { a: async () => assessments.takesAnyTest(await viewer()) },
  'assessments.papersInMemory': { b: (c) => assessments.papersInMemory()([id(c.B.paper)]) },
  'assessments.ownPaperId': { b: (c) => assessments.ownPaperId(id(c.B.assessment), new Date()) },
  'assessments.packInMemory': { skip: 'reads a file of the bucket named by its workspace, for a test read in scope' },
  'assessments.publishAssessmentRecord': {
    skip: 'publishes an assessment its caller has read in scope and checked (quiz-steps.test.ts, assessments.test.ts)',
  },
  'assessments.teacherItemOf': { skip: pure },
  'assessments.listTestParts': {
    a: (c) => assessments.listTestParts(id(c.A.offering)),
    b: (c) => assessments.listTestParts(id(c.B.offering)),
  },
  'assessments.getBuilder': {
    a: (c) => assessments.getBuilder(id(c.A.assessment)),
    b: (c) => assessments.getBuilder(id(c.B.assessment)),
  },
  'assessments.getAssessmentPage': {
    a: (c) => assessments.getAssessmentPage(id(c.A.assessment)),
    b: (c) => assessments.getAssessmentPage(id(c.B.assessment)),
  },
  'assessments.getAttemptForStudent': {
    a: (c) => assessments.getAttemptForStudent(id(c.A.assessment)),
    b: (c) => assessments.getAttemptForStudent(id(c.B.assessment)),
  },
  'assessments.getPreviewAttempt': {
    a: (c) => assessments.getPreviewAttempt(id(c.A.assessment)),
    b: (c) => assessments.getPreviewAttempt(id(c.B.assessment)),
  },
  'assessments.listSubmissions': {
    a: (c) => assessments.listSubmissions(id(c.A.assessment), {}, 1),
    b: (c) => assessments.listSubmissions(id(c.B.assessment), {}, 1),
  },
  'assessments.getSubmissionForGrading': {
    a: (c) => assessments.getSubmissionForGrading(id(c.A.assessment), id(c.A.submission)),
    b: async (c) => [
      await settle(() => assessments.getSubmissionForGrading(id(c.B.assessment), id(c.B.submission))),
      await settle(() => assessments.getSubmissionForGrading(id(c.A.assessment), id(c.B.submission))),
    ],
  },
  'assessments.getTestResults': {
    a: (c) => assessments.getTestResults(id(c.A.assessment)),
    b: (c) => assessments.getTestResults(id(c.B.assessment)),
  },
  'assessments.getMonitor': {
    a: (c) => assessments.getMonitor(id(c.A.assessment), 1),
    b: (c) => assessments.getMonitor(id(c.B.assessment), 1),
  },
  'assessments.getRecordsGrid': {
    a: (c) => assessments.getRecordsGrid(id(c.A.offering), 1),
    b: (c) => assessments.getRecordsGrid(id(c.B.offering), 1),
  },
  'assessments.listDueSoon': { a: () => assessments.listDueSoon() },
  'assessments.listToGrade': { a: () => assessments.listToGrade() },
  'attainment-views.getOfferingAttainment': {
    a: (c) => attainmentViews.getOfferingAttainment(id(c.A.offering)),
    b: (c) => attainmentViews.getOfferingAttainment(id(c.B.offering)),
  },
  'attainment-views.getProgramAttainment': {
    a: (c) => attainmentViews.getProgramAttainment({ programId: id(c.A.program), intakeId: id(c.A.intake) }),
    b: (c) => attainmentViews.getProgramAttainment({ programId: id(c.B.program), intakeId: id(c.B.intake) }),
  },
  'attainment-views.getAttainmentFilters': {
    a: (c) => attainmentViews.getAttainmentFilters({ programId: id(c.A.program) }),
    b: (c) => attainmentViews.getAttainmentFilters({ programId: id(c.B.program), intakeId: id(c.B.intake) }),
  },
  'attainment.attainmentSettings': { a: () => attainment.attainmentSettings() },
  'attainment.programmeAttainment': {
    a: (c) => attainment.programmeAttainment(c.A.program, id(c.A.intake)),
    b: (c) => attainment.programmeAttainment({ ...c.A.program, _id: c.B.program._id }, id(c.B.intake)),
  },
  'attainment.recomputeAttainment': { b: (c) => attainment.recomputeAttainment(id(c.B.offering), new Date()) },
  'attempts.gradableOf': { skip: pure },
  'attempts.givenOf': { skip: pure },
  'attempts.totalOf': { skip: pure },
  'attempts.correctionFor': { skip: pure },
  'attempts.uncorrected': { skip: pure },
  'attempts.settle': { skip: pure },
  'attempts.windowsOf': { skip: pure },
  'attempts.storedAnswer': { skip: pure },
  'attempts.handedInWith': { skip: pure },
  'attempts.extraMinOf': { skip: pure },
  'attempts.countHandIns': { skip: 'counts hand-ins their caller writes in the same transaction (sittings.test.ts)' },
  'attempts.handInAttempts': { b: (c) => attempts.handInAttempts([id(c.B.submission)], new Date()) },
  'audit.getAuditStats': { a: () => audit.getAuditStats() },
  'audit.listAuditEntities': { a: () => audit.listAuditEntities() },
  'audit.listAudit': { a: () => audit.listAudit(1, {}) },
  'bank.getBank': {
    a: (c) => bank.getBank(id(c.A.offering), {}, 1),
    b: (c) => bank.getBank(id(c.B.offering), {}, 1),
  },
  'bank.getBankItem': { b: (c) => bank.getBankItem(id(c.B.offering), String(newId())) },
  'bank.pickFromBank': {
    a: (c) => bank.pickFromBank(id(c.A.offering), ['mcq'], {}),
    b: (c) => bank.pickFromBank(id(c.B.offering), ['mcq'], {}),
  },
  'classroom.listMyOfferings': { a: () => classroom.listMyOfferings(1, {}) },
  'classroom.getViewerFacts': { a: () => classroom.getViewerFacts() },
  'classroom.getHomeSummary': { a: () => classroom.getHomeSummary() },
  'classroom.listClassLabels': { a: () => classroom.listClassLabels() },
  'classroom.getClassroom': {
    a: (c) => classroom.getClassroom(id(c.A.offering)),
    b: (c) => classroom.getClassroom(id(c.B.offering)),
  },
  'classroom.listPlanRequests': { a: () => classroom.listPlanRequests() },
  'classroom.getPlanView': {
    a: (c) => classroom.getPlanView(id(c.A.offering)),
    b: (c) => classroom.getPlanView(id(c.B.offering)),
  },
  'classroom.readProgressRows': {
    // Its parts are read while the file is sent, so they are read here too.
    a: async (c) => {
      const file = await classroom.readProgressRows(id(c.A.offering));
      const rows = [];
      for await (const part of file?.parts() ?? []) rows.push(...part);
      return { title: file?.title, rows };
    },
    b: (c) => classroom.readProgressRows(id(c.B.offering)),
  },
  'classroom.getCourseChecklist': {
    a: (c) => classroom.getCourseChecklist(id(c.A.offering)),
    b: (c) => classroom.getCourseChecklist(id(c.B.offering)),
  },
  'classroom.getCourseNumbers': {
    a: (c) => classroom.getCourseNumbers(id(c.A.offering)),
    b: (c) => classroom.getCourseNumbers(id(c.B.offering)),
  },
  'classroom.getCourseSetup': {
    a: (c) => classroom.getCourseSetup(id(c.A.offering)),
    b: (c) => classroom.getCourseSetup(id(c.B.offering)),
  },
  'classroom.listRoster': {
    a: (c) => classroom.listRoster(id(c.A.offering), 1),
    b: (c) => classroom.listRoster(id(c.B.offering), 1),
  },
  'classroom.getCourseStudent': {
    a: (c) => classroom.getCourseStudent(id(c.A.offering), id(c.A.enrolment)),
    b: (c) => classroom.getCourseStudent(id(c.B.offering), id(c.B.enrolment)),
  },
  'classroom.getNextUp': {
    a: (c) => classroom.getNextUp(id(c.A.offering)),
    b: (c) => classroom.getNextUp(id(c.B.offering)),
  },
  'classroom.getClassProgress': {
    a: (c) => classroom.getClassProgress(id(c.A.offering)),
    b: (c) => classroom.getClassProgress(id(c.B.offering)),
  },
  'code.runSamples': { skip: 'sends the viewer’s own code to the code runner and reads no record (code.test.ts)' },
  'code.requireOfferedLanguages': { a: () => code.requireOfferedLanguages([]) },
  'content.readLessonTree': {
    skip: 'the cached tree of the run its caller names, inside the workspace its caller names: `getContent` checks access first, and the public page reads only a run on sale (content.test.ts, store-public.test.ts)',
  },
  'content.getContent': {
    a: (c) => content.getContent(id(c.A.offering)),
    b: (c) => content.getContent(id(c.B.offering)),
  },
  'content.listCopySources': {
    a: (c) => content.listCopySources(id(c.A.offering)),
    b: (c) => content.listCopySources(id(c.B.offering)),
  },
  'content.getLesson': {
    a: (c) => content.getLesson(id(c.A.offering), id(c.A.lesson)),
    b: async (c) => [
      await settle(() => content.getLesson(id(c.B.offering), id(c.B.lesson))),
      await settle(() => content.getLesson(id(c.A.offering), id(c.B.lesson))),
    ],
  },
  'content.getMyProgress': {
    a: (c) => content.getMyProgress(id(c.A.offering)),
    b: (c) => content.getMyProgress(id(c.B.offering)),
  },
  'content.listContinueLearning': { a: () => content.listContinueLearning() },
  'content.getLessonActivity': {
    a: (c) => content.getLessonActivity(id(c.A.offering), [id(c.A.lesson)]),
    b: (c) => content.getLessonActivity(id(c.B.offering), [id(c.B.lesson)]),
  },
  'corrections.correctable': {
    b: async (c) =>
      corrections.correctable(await viewer(), { assessmentId: id(c.B.assessment), itemId: id(c.B.paper.items[0]) }),
  },
  'corrections.storedCorrection': { skip: pure },
  'corrections.correctionEffect': {
    b: (c) =>
      corrections.correctionEffect(
        CorrectItem.parse({
          assessmentId: id(c.B.assessment),
          itemId: id(c.B.paper.items[0]),
          kind: 'full',
          reason: 'A reason.',
        }),
      ),
  },
  'courses.listProgramsForSelect': { a: () => courses.listProgramsForSelect() },
  'courses.getCatalogStats': { a: () => courses.getCatalogStats() },
  'courses.listCatalog': { a: () => courses.listCatalog(1, {}) },
  'courses.getCatalogCourse': {
    a: (c) => courses.getCatalogCourse(id(c.A.course)),
    b: (c) => courses.getCatalogCourse(id(c.B.course)),
  },
  'courses.getOfferingCourse': {
    a: (c) => courses.getOfferingCourse(id(c.A.offering)),
    b: (c) => courses.getOfferingCourse(id(c.B.offering)),
  },
  'courses.columnsOf': {
    a: (c) => courses.columnsOf(c.A.course, c.A.program._id),
    b: (c) => courses.columnsOf(c.B.course, c.B.program._id),
  },
  'courses.getOutcomeColumns': {
    a: (c) => courses.getOutcomeColumns(id(c.A.offering)),
    b: (c) => courses.getOutcomeColumns(id(c.B.offering)),
  },
  'courses.escapeRegex': { skip: pure },
  'engagement-views.getStudentEngagement': {
    a: (c) => engagementViews.getStudentEngagement(id(c.A.offering), id(c.A.student)),
    b: async (c) => [
      await settle(() => engagementViews.getStudentEngagement(id(c.B.offering), id(c.B.student))),
      await settle(() => engagementViews.getStudentEngagement(id(c.A.offering), id(c.B.student))),
    ],
  },
  'engagement-views.getEngagementReport': { a: () => engagementViews.getEngagementReport({}, 1) },
  'engagement-views.getHomeEngagement': { a: () => engagementViews.getHomeEngagement() },
  'engagement-views.engagementMetrics': { skip: pure },
  'engagement-views.explainStudentEngagement': {
    skip: 'explains a view getStudentEngagement already read in scope (engagement.test.ts)',
  },
  'engagement.addEngagement': { skip: 'writes the day’s counters in the workspace in scope (engagement.test.ts)' },
  'engagement.engagementSettings': { a: () => engagement.engagementSettings() },
  'engagement.computeOfferingEngagement': {
    b: (c) => engagement.computeOfferingEngagement(id(c.B.offering), new Date()),
  },
  'engagement.readSnapshot': { skip: pure },
  'engagement.snapshotEngagement': { b: (c) => engagement.snapshotEngagement(id(c.B.offering), new Date()) },
  'exams.getExamsTerm': {
    a: (c) => exams.getExamsTerm(id(c.A.term), 1),
    b: (c) => exams.getExamsTerm(id(c.B.term), 1),
  },
  'exams.getExamIntake': {
    a: (c) => exams.getExamIntake(id(c.A.intake), { page: 1 }),
    b: (c) => exams.getExamIntake(id(c.B.intake), { page: 1 }),
  },
  'exams.getExamGrid': {
    a: (c) => exams.getExamGrid(id(c.A.locked), 1),
    b: (c) => exams.getExamGrid(id(c.B.locked), 1),
  },
  'exams.getIntakeSheet': {
    a: (c) => exams.getIntakeSheet(id(c.A.intake), id(c.A.student), id(c.A.term)),
    b: (c) => exams.getIntakeSheet(id(c.B.intake), id(c.B.student), id(c.B.term)),
  },
  'exams.getMyResults': { a: () => exams.getMyResults() },
  // The right to a file of B's names B.
  'exports.mayExport': {
    a: async (c) => exportFiles.mayExport(await viewer(), 'coMap', { ...noParams, programId: id(c.A.program) }),
    b: async (c) => {
      const asked = [
        ['coMap', { ...noParams, programId: id(c.B.program) }],
        ['gradeSheets', { ...noParams, intakeId: id(c.B.intake), termId: id(c.B.term) }],
        ['attendance', { ...noParams, offeringId: id(c.B.offering) }],
      ] as const;
      const rights = await Promise.all(
        asked.map(async ([kind, params]) => exportFiles.mayExport(await viewer(), kind, params)),
      );
      return rights.some((right) => right !== null) ? c.B.id : null;
    },
  },
  'exports.mayDownload': {
    b: async (c) => {
      const file = { kind: 'coMap', params: { programId: c.B.program._id }, apaar: false } as const;
      return (await exportFiles.mayDownload(await viewer(), file)) ? c.B.id : null;
    },
  },
  'exports.offeredExports': {
    a: (c) => exportFiles.offeredExports(['outcomes', 'coMap'], { programId: id(c.A.program) }),
    b: async (c) => {
      const offered = await Promise.all([
        exportFiles.offeredExports(['outcomes', 'coMap'], { programId: id(c.B.program) }),
        exportFiles.offeredExports(['gradeSheets', 'attendance'], { intakeId: id(c.B.intake), termId: id(c.B.term) }),
        exportFiles.offeredExports(['internalMarks', 'attendance'], { offeringId: id(c.B.offering) }),
      ]);
      return offered.flat().length > 0 ? c.B.id : null;
    },
  },
  'exports.listMyExports': {
    a: () => exportFiles.listMyExports(),
    b: (c) => exportFiles.listMyExports({ intakeId: id(c.B.intake), termId: id(c.B.term) }),
  },
  'grade-sheets.workOutGradeSheets': { skip: 'a job: works in its payload’s workspace (exams.test.ts)' },
  'handover.whatTheyHold': {
    a: (c) => handover.whatTheyHold(id(c.A.studentMember)),
    b: (c) => handover.whatTheyHold(id(c.B.studentMember)),
  },
  'handover.addBeside': { skip: 'inside the suspend and remove actions’ transaction (handover.test.ts)' },
  'handover.putInPlace': { skip: 'inside the suspend and remove actions’ transaction (handover.test.ts)' },
  'handover.takeOut': { skip: 'inside the suspend and remove actions’ transaction (handover.test.ts)' },
  'home.getTeachingBoard': { a: () => home.getTeachingBoard() },
  'home.getLearningBoard': { a: () => home.getLearningBoard() },
  'home.getWorkspaceLearning': { a: () => home.getWorkspaceLearning() },
  'integrations.queueOf': { skip: 'names one of the platform’s queues; reads no record' },
  'integrations.getGithub': { a: () => integrations.getGithub() },
  'integrations.listExamRuns': { a: () => integrations.listExamRuns() },
  'integrations.listFailedJobs': { a: () => integrations.listFailedJobs() },
  'internal-marks.classesOf': {
    a: (c) => internalMarks.classesOf(id(c.A.offering)),
    b: (c) => internalMarks.classesOf(id(c.B.offering)),
  },
  'internal-marks.givenMarks': {
    a: (c) => internalMarks.givenMarks(id(c.A.offering)),
    b: (c) => internalMarks.givenMarks(id(c.B.offering)),
  },
  'internal-marks.gradedAttempts': {
    skip: 'a step of recomputeInternalMarks, given the assessments it read in scope (internal-marks.test.ts)',
  },
  'internal-marks.recomputeInternalMarks': {
    b: (c) => internalMarks.recomputeInternalMarks(id(c.B.offering), new Date()),
  },
  'late-answers.keepLate': {
    b: (c) => {
      const at = new Date();
      const late = { heardAt: at, arrivedAt: at, newestAt: at, answers: { [id(c.B.assessment)]: { answer: null } } };
      return lateAnswers.keepLate({ _id: c.B.submission._id }, late);
    },
  },
  'late-answers.withLate': { skip: pure },
  'late-answers.decideLate': {
    b: (c) => {
      const seen = { newestAt: new Date(), decidedAt: null };
      const decision = { counted: true, by: id(c.shared), reason: '' };
      return lateAnswers.decideLate(id(c.B.assessment), id(c.B.submission), seen, decision, new Date());
    },
  },
  'late-answers.decideWaiting': {
    b: (c) =>
      lateAnswers.decideWaiting(id(c.B.assessment), { counted: true, by: id(c.shared), reason: '' }, new Date()),
  },
  'late-answers.marksLocked': { b: (c) => lateAnswers.marksLocked(c.B.offering._id) },
  'late-answers.decideByRule': {
    b: (c) => lateAnswers.decideByRule(id(c.B.assessment), [id(c.B.submission)], new Date()),
  },
  'learning.lessonCounts': {
    a: (c) => learning.lessonCounts([c.A.offering._id], id(c.A.student)),
    b: (c) => learning.lessonCounts([c.B.offering._id], id(c.B.student)),
  },
  'learning.learnsAnywhere': { a: () => learning.learnsAnywhere(), own: true },
  'learning.listMySchools': { a: () => learning.listMySchools(), own: true },
  'live.toRow': { skip: pure },
  'live.listSessions': {
    a: (c) => live.listSessions(id(c.A.offering), 1),
    b: (c) => live.listSessions(id(c.B.offering), 1),
  },
  'live.savedRecordings': { skip: 'turns the recordings of a session already read in scope into links' },
  'live.roomControls': { skip: 'shapes a session already read in scope' },
  'live.answerPollAs': {
    b: (c) => live.answerPollAs(id(c.B.session), String(newId()), String(newId()), id(c.shared)),
  },
  'live.roomPolls': { skip: 'shapes a session already read in scope' },
  'live.roomBreakout': { skip: 'shapes a session already read in scope' },
  'live.closeLiveRooms': { skip: 'tells the live engine to close a room already found in scope (live.test.ts)' },
  'live.endLiveSession': { skip: 'ends a session already found in scope (live.test.ts)' },
  'live.getSession': {
    a: (c) => live.getSession(id(c.A.offering), id(c.A.session)),
    b: async (c) => [
      await settle(() => live.getSession(id(c.B.offering), id(c.B.session))),
      await settle(() => live.getSession(id(c.A.offering), id(c.B.session))),
    ],
  },
  'live.getAttendanceSheet': {
    a: (c) => live.getAttendanceSheet(id(c.A.offering), id(c.A.session), 1),
    b: (c) => live.getAttendanceSheet(id(c.B.offering), id(c.B.session), 1),
  },
  'live.listTodaysLiveSessions': { a: () => live.listTodaysLiveSessions() },
  'live.listRecentClassAttendance': { a: () => live.listRecentClassAttendance() },
  'locks.notesOf': { skip: pure },
  'locks.incompleteStudents': {
    a: (c) => locks.incompleteStudents(id(c.A.offering), 10),
    b: (c) => locks.incompleteStudents(id(c.B.offering), 10),
  },
  'locks.incompleteByOffering': {
    a: (c) => locks.incompleteByOffering([c.A.offering], 10),
    b: (c) => locks.incompleteByOffering([c.B.offering], 10),
  },
  'locks.lockOffering': { b: (c) => locks.lockOffering(id(c.B.offering), id(c.shared), new Date()) },
  'locks.lockForRun': { skip: 'a job: locks in its payload’s workspace (exams.test.ts)' },
  'marks.getMarksSheet': {
    a: (c) => marks.getMarksSheet(id(c.A.offering), {}, 1),
    b: (c) => marks.getMarksSheet(id(c.B.offering), {}, 1),
  },
  'marking-policies.getMarkingPolicies': { a: () => markingPolicies.getMarkingPolicies() },
  'marking-policies.getPolicyChoices': { a: () => markingPolicies.getPolicyChoices() },
  'marking-policies.getPolicyClasses': {
    a: (c) => markingPolicies.getPolicyClasses(id(c.A.policy)),
    b: (c) => markingPolicies.getPolicyClasses(id(c.B.policy)),
  },
  'marks.getStudentMarks': {
    a: (c) => marks.getStudentMarks(id(c.A.offering), id(c.A.student)),
    b: (c) => marks.getStudentMarks(id(c.B.offering), id(c.B.student)),
  },
  'marks.getMyMarks': {
    a: (c) => marks.getMyMarks(id(c.A.offering)),
    b: (c) => marks.getMyMarks(id(c.B.offering)),
  },
  'marks.getCeReport': { a: () => marks.getCeReport({}, 1) },
  'meetings.findPeople': { a: async () => meetings.findPeople(await viewer(), 'User', 'all') },
  'meetings.matchPeople': { b: async (c) => meetings.matchPeople(await viewer(), [c.B.student.email]) },
  'meetings.requireInvitable': { b: async (c) => meetings.requireInvitable(await viewer(), [], [id(c.B.student)]) },
  'meetings.listMeetings': { a: () => meetings.listMeetings(1, 1) },
  'meetings.getMeeting': {
    a: (c) => meetings.getMeeting(id(c.A.meeting)),
    b: (c) => meetings.getMeeting(id(c.B.meeting)),
  },
  'meetings.getMeetingRoom': {
    a: (c) => meetings.getMeetingRoom(id(c.A.meeting)),
    b: (c) => meetings.getMeetingRoom(id(c.B.meeting)),
  },
  'meetings.meetingWorkspaceOf': {
    skip: 'routes a meeting’s public link to its workspace, which is what it is for (meetings.test.ts)',
  },
  'meetings.findLinkedMeeting': {
    skip: 'a meeting’s public link: found by its token, any workspace (meetings.test.ts)',
  },
  'meetings.getMeetingLink': { skip: 'a meeting’s public link: found by its token, any workspace (meetings.test.ts)' },
  'join.getJoinLink': {
    a: (c) => join.getJoinLink(id(c.A.offering)),
    b: (c) => join.getJoinLink(id(c.B.offering)),
  },
  'join.getJoinLanding': {
    skip: 'a course’s public link: found by its token, any workspace (course-students.test.ts)',
  },
  'completion.settleCompletion': {
    skip: 'after a step its caller has checked: the learner’s own enrolment in that run (completion.test.ts)',
  },
  'completion.recomputeCompletion': { skip: 'a job: one run of the workspace in scope (completion.test.ts)' },
  'lesson-questions.listLessonQuestions': {
    skip: 'a lesson of the workspace in scope, by its id; the leak case is in lesson-questions.test.ts',
  },
  'lesson-questions.listWaitingQuestions': {
    a: (c) => lessonQuestions.listWaitingQuestions(id(c.A.offering), 1),
    b: (c) => lessonQuestions.listWaitingQuestions(id(c.B.offering), 1),
  },
  'members.rolesGranting': { a: () => members.rolesGranting('courses.view') },
  'members.canTeach': { b: (c) => members.canTeach(id(c.B.teacher)) },
  'members.asPerson': { skip: pure },
  'members.presetRoles': { a: () => members.presetRoles('student', 'teacher') },
  'members.studentsWithIds': { a: () => members.studentsWithIds(['NOBODY']) },
  'members.makeMembers': { skip: 'writes people into the workspace in scope (people.test.ts, run-invites.test.ts)' },
  'members.takersOf': {
    a: async (c) => Array.fromAsync(members.takersOf({ everyone: true }, { seriesId: c.A.series._id })),
    b: async (c) => Array.fromAsync(members.takersOf({ everyone: true }, { seriesId: c.B.series._id })),
  },
  'members.takersAmong': {
    b: async (c) => {
      const course = c.B.assessment.toObject();
      const own = { ...course, offeringId: null, givenTo: { everyone: true, groupIds: [], batchIds: [] } };
      const people = [c.B.student._id];
      return [...(await members.takersAmong(course, people)), ...(await members.takersAmong(own, people))];
    },
  },
  'members.countPeople': { skip: 'counts for the two functions that say who takes a test (batch-tests.test.ts)' },
  'members.countTakers': { skip: 'answers a number, for a test already read (batch-tests.test.ts)' },
  'invitations.countNew': {
    skip: 'counts the day’s new people of the workspace in scope; reads no record (people.test.ts)',
  },
  'invitations.addMembersByEmail': {
    skip: 'writes people into the workspace in scope (people.test.ts, course-students.test.ts)',
  },
  'notifications.listMyNotifications': {
    a: async () => [
      await notifications.listMyNotifications(1, {}, 'everywhere'),
      await notifications.listMyNotifications(1, {}, 'here'),
    ],
    own: true,
  },
  'notifications.listRecentNotifications': { a: () => notifications.listRecentNotifications(), own: true },
  'notifications.unreadCount': { a: () => notifications.unreadCount('everywhere'), own: true },
  'notifications.readNotification': { b: (c) => notifications.readNotification(id(c.B.notification), 'here') },
  'notifications.readAllNotifications': { a: () => notifications.readAllNotifications('here') },
  'notify.enqueueInvitations': { skip: 'queues e-mails for accounts its caller has just added (people.test.ts)' },
  'notify.notify': { skip: 'called by actions and jobs with people they read in scope (classroom.test.ts)' },
  'offerings.listCurriculumForSelect': {
    a: (c) => offerings.listCurriculumForSelect(id(c.A.program)),
    b: (c) => offerings.listCurriculumForSelect(id(c.B.program)),
  },
  'offerings.listIntakesForSelect': { a: () => offerings.listIntakesForSelect() },
  'offerings.listClassTerms': {
    a: () => offerings.listClassTerms(),
    b: (c) => offerings.listClassTerms(id(c.B.term)),
  },
  'offerings.listDepartmentFaculty': {
    a: (c) => offerings.listDepartmentFaculty(id(c.A.department)),
    b: (c) => offerings.listDepartmentFaculty(id(c.B.department)),
  },
  'offerings.offeringNeeds': {
    a: (c) => offerings.offeringNeeds(c.A.term._id),
    b: (c) => offerings.offeringNeeds(c.B.term._id),
  },
  'offerings.getTermStanding': {
    a: (c) => offerings.getTermStanding(id(c.A.term)),
    // Its answer is numbers alone: any class it counts is B's.
    b: async (c) => (await offerings.getTermStanding(id(c.B.term))).classes > 0 && id(c.B.draft),
  },
  'offerings.listOfferings': {
    a: (c) => offerings.listOfferings(id(c.A.term), 1, {}),
    b: (c) => offerings.listOfferings(id(c.B.term), 1, {}),
  },
  'offerings.getOfferingFacts': {
    a: (c) => offerings.getOfferingFacts(id(c.A.offering)),
    b: (c) => offerings.getOfferingFacts(id(c.B.offering)),
  },
  'offerings.assertUnlocked': { b: (c) => offerings.assertUnlocked(id(c.B.offering)) },
  'offerings.getTermPlan': {
    a: (c) => offerings.getTermPlan(id(c.A.term)),
    b: (c) => offerings.getTermPlan(id(c.B.term)),
  },
  'offerings.getClassRun': {
    a: (c) => offerings.getClassRun(id(c.A.term)),
    b: (c) => offerings.getClassRun(id(c.B.term)),
  },
  'offerings.getSeatRun': {
    a: (c) => offerings.getSeatRun(id(c.A.seatRun)),
    b: (c) => offerings.getSeatRun(id(c.B.seatRun)),
  },
  'offerings.startClassRun': { skip: 'writes a run of a term its caller has read in scope (classes.test.ts)' },
  'offerings.runView': { skip: pure },
  'offerings.getTeacherGrid': {
    a: (c) => offerings.getTeacherGrid(id(c.A.term)),
    b: (c) => offerings.getTeacherGrid(id(c.B.term), id(c.B.intake)),
  },
  'classes.termBatches': {
    a: (c) => classes.termBatches(id(c.A.term), null),
    b: (c) => classes.termBatches(id(c.B.term), [id(c.B.department)], [id(c.B.intake)]),
  },
  'classes.studentsOf': {
    a: (c) => classes.studentsOf(c.A.intake._id, null),
    b: (c) => classes.studentsOf(c.B.intake._id, null),
  },
  'classes.policiesNow': { a: () => classes.policiesNow() },
  'classes.unmarkedOf': {
    skip: 'says which of the classes its caller has read have no policy (marking-policies.test.ts)',
  },
  'classes.noPolicy': { skip: pure },
  'classes.makeClass': { skip: 'writes a class of records its caller has read in scope (classes.test.ts)' },
  'classes.removeClass': { b: (c) => classes.removeClass(id(c.B.draft), id(c.shared)) },
  'classes.classesUnder': {
    a: (c) => classes.classesUnder(id(c.A.policy), [c.A.term._id]),
    b: (c) => classes.classesUnder(id(c.B.policy), [c.B.term._id]),
  },
  'classes.givePolicy': {
    b: async (c) => {
      const { policies } = await classes.policiesNow();
      return classes.givePolicy(id(c.B.offering), policies[0], id(c.shared));
    },
  },
  'checkout.pageOnSale': { a: () => checkout.pageOnSale('same-page') },
  'checkout.getPayPage': {
    skip: 'the payment page’s: by a sealed link that names one order of one workspace, and shows that order alone (store-orders.test.ts)',
  },
  'checkout.refusalFor': {
    skip: 'answers why a page already read in scope cannot be bought by one person (store-checkout.test.ts)',
  },
  'checkout.learnerOf': {
    skip: 'a step of placeOrder: a student by their ID in the workspace in scope, or an account by its e-mail, which no workspace owns (store-checkout.test.ts)',
  },
  'checkout.getCheckout': {
    skip: 'public: the checkout of the page its address names, and only one on sale (store-checkout.test.ts)',
  },
  'coupons.listCoupons': { a: () => coupons.listCoupons(1) },
  'coupons.listCouponPages': { a: () => coupons.listCouponPages() },
  'coupons.findCoupon': {
    a: (c) => coupons.findCoupon('SAME20', id(c.A.listing), new Date()),
    b: (c) => coupons.findCoupon('SAME20', id(c.B.listing), new Date()),
  },
  'orders.createOrder': {
    skip: 'places an order for a page and a buyer already read in scope (store-checkout.test.ts)',
  },
  'orders.gatewayOrderFor': {
    b: (c) => orders.gatewayOrderFor({ id: id(c.B.order), ref: c.B.order.ref, amount: 49_900 }),
  },
  'orders.fulfilOrder': { b: (c) => orders.fulfilOrder(id(c.B.order), new Date()) },
  'orders.markPaid': {
    b: (c) =>
      orders.markPaid(
        id(c.B.order),
        {
          id: 'pay_Isolation00001',
          orderId: 'order_OfBeta000001',
          amount: 49_900,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          fee: 1_178,
          tax: 180,
          error: null,
        },
        new Date(),
      ),
  },
  'orders.confirmCheckout': {
    b: (c) =>
      orders.confirmCheckout(
        id(c.B.order),
        { gatewayOrderId: 'order_OfBeta000001', paymentId: 'pay_Isolation00001', signature: 'a'.repeat(64) },
        new Date(),
      ),
  },
  'orders.refundOrder': {
    b: async (c) =>
      orders.refundOrder(
        id(c.B.order),
        { by: 'superadmin', actorId: (await viewer()).id, reason: 'Not theirs.' },
        new Date(),
      ),
  },
  'orders.refundStanding': {
    skip: 'says when the window of an order already read in scope ends, and whether its test was started (store-purchases.test.ts)',
  },
  'orders.askRefund': {
    b: async (c) => orders.askRefund(id(c.B.order), { id: (await viewer()).id, refundsLately: 0 }, new Date()),
  },
  'orders.declineRefundRequest': {
    b: async (c) => orders.declineRefundRequest(id(c.B.order), { actorId: (await viewer()).id, reason: 'Not theirs.' }),
  },
  'orders.settleRefund': { b: (c) => orders.settleRefund(id(c.B.order), 'processed', new Date()) },
  'orders.sendRefund': { b: (c) => orders.sendRefund(id(c.B.order), new Date(), true) },
  'orders.resendRefund': { b: async (c) => orders.resendRefund(id(c.B.order), (await viewer()).id) },
  'orders.checkRefund': { b: (c) => orders.checkRefund(id(c.B.order), new Date()) },
  'orders.refundFromWebhook': {
    skip: 'the webhook’s: settles the refund the gateway names, on the order that holds it, in its own workspace (store-refunds.test.ts)',
  },
  'orders.addLedgerLine': {
    skip: 'writes one line in the workspace in scope, which only the console’s action names (store-refunds.test.ts)',
  },
  'orders.settleFromGateway': {
    skip: 'asks the gateway about an order already read in scope, then markPaid and fulfilOrder (store-orders.test.ts)',
  },
  'orders.findOrderByGateway': {
    skip: 'the webhook’s: by the gateway’s own id, across workspaces, naming the order and its workspace only (store-orders.test.ts)',
  },
  'orders.payFromWebhook': {
    skip: 'the webhook’s: pays the order the gateway’s id names, in that order’s own workspace (store-orders.test.ts)',
  },
  'orders.noteFailedPayment': {
    skip: 'the webhook’s: notes a failed try on the order the gateway’s id names, in its own workspace (store-orders.test.ts)',
  },
  'earnings.getEarningsSummary': { a: () => earnings.getEarningsSummary() },
  'earnings.getEarningsCharts': { a: () => earnings.getEarningsCharts() },
  'earnings.listSales': { a: () => earnings.listSales({ page: 1 }) },
  'earnings.getSale': {
    a: (c) => earnings.getSale(c.A.order.ref),
    b: (c) => earnings.getSale(c.B.order.ref),
  },
  'earnings.getPayoutAccount': { a: () => earnings.getPayoutAccount() },
  'earnings.listPayouts': { a: () => earnings.listPayouts(1) },
  'payouts.openPayoutAccount': {
    skip: 'opens the seal it is given, for the payouts job alone (store-payouts.test.ts)',
  },
  'payouts.savePayoutAccount': {
    skip: 'writes the account of the workspace in scope, behind changePayoutAccount’s gate (store-payouts.test.ts)',
  },
  'payouts.workspacesDue': {
    skip: 'the payouts job’s: across workspaces by design, the ids of those with a line due and no more (store-payouts.test.ts)',
  },
  'payouts.payoutStanding': { a: () => payouts.payoutStanding(new Date()) },
  'payouts.preparePayoutBatch': {
    skip: 'the payouts job’s: prepares the payout of the workspace in scope (store-payouts.test.ts)',
  },
  'payouts.markPaid': {
    b: async (c) => payouts.markPaid(id(c.B.payout), { bankRef: 'X', paidOn: new Date() }, (await viewer()).id),
  },
  'payouts.markFailed': { b: async (c) => payouts.markFailed(id(c.B.payout), 'Not theirs.', (await viewer()).id) },
  'payouts.payoutsToPay': {
    skip: 'the payouts job’s: across workspaces by design, what the bank’s file is written from (store-payouts.test.ts)',
  },
  'payouts.keepBankFile': {
    skip: 'the payouts job’s: notes a run’s file on the payouts it lists (store-payouts.test.ts)',
  },
  'listings.sellableFor': {
    a: async (c) => listings.sellableFor(await viewer(), { item: 'course', id: id(c.A.offering) }),
    b: async (c) => listings.sellableFor(await viewer(), { item: 'course', id: id(c.B.offering) }),
  },
  'listings.getSellingTab': {
    a: (c) => listings.getSellingTab({ item: 'course', id: id(c.A.offering) }),
    b: (c) => listings.getSellingTab({ item: 'course', id: id(c.B.offering) }),
  },
  'listings.setWorkspaceListings': {
    skip: 'the console’s: changes the listings of the workspace it names, and of no other (store-listings.test.ts)',
  },
  'ownership.passOwnership': { skip: 'inside the transfer actions’ transaction (platform.test.ts, people.test.ts)' },
  'past-files.pastFiles': {
    skip: 'a job: the files of the workspace in scope, listed by a prefix that begins with its id (retention.test.ts)',
  },
  'papers.bankTopics': {
    a: (c) => papers.bankTopics({ offeringId: c.A.offering._id, ownerIds: [] }),
    b: (c) => papers.bankTopics({ offeringId: c.B.offering._id, ownerIds: [] }),
  },
  'papers.readPapers': {
    a: (c) => papers.readPapers([id(c.A.paper)]),
    b: (c) => papers.readPapers([id(c.B.paper)]),
  },
  'papers.readOnce': { b: (c) => papers.readOnce()([id(c.B.paper)]) },
  'papers.storeOwnPaper': { b: (c) => papers.storeOwnPaper(id(c.B.assessment)) },
  'papers.paperOf': { skip: 'puts together what its reader gives it; the readers are readPapers and papersInMemory' },
  'papers.withPapers': { skip: 'paperOf beside the attempts it was given' },
  'papers.sectionPools': { skip: 'a step of building a paper from a test already read in scope (tests.test.ts)' },
  'papers.shortfallMessages': { skip: pure },
  'papers.buildPaper': { skip: 'builds a paper from a test already read in scope (tests.test.ts)' },
  'papers.packContents': { skip: 'packs a test already read in scope, in a job (pack.test.ts)' },
  'papers.paperFromPack': { skip: 'puts together what its reader gives it (sittings.test.ts)' },
  'people.roleOptions': { a: () => people.roleOptions(MODULE_KEYS) },
  'people.listMembers': {
    a: () => people.listMembers({ page: 1 }),
    b: (c) => people.listMembers({ intakeId: id(c.B.intake), page: 1 }),
  },
  'people.listPeoplePlaces': {
    a: () => people.listPeoplePlaces(),
    b: (c) => people.listPeoplePlaces(id(c.B.intake)),
  },
  'people.countBounced': { a: () => people.countBounced() },
  'people.holdingOf': { b: (c) => people.holdingOf(id(c.B.student)) },
  'people.holdingOfViewer': { a: async () => people.holdingOfViewer(await viewer()) },
  'people.schoolsOfDepartments': {
    a: async (c) => {
      const of = await people.schoolsOfDepartments({
        schoolIds: [],
        departmentIds: [id(c.A.department), id(c.B.department)],
        batchIds: [],
      });
      return [of(id(c.A.department)), of(id(c.B.department))];
    },
  },
  'people.mayActOn': { skip: 'decides on a holding already read in scope (people.test.ts)' },
  'people.beyondViewer': { skip: 'decides on people already read in scope (people-file.test.ts)' },
  'people.peopleNamed': { a: () => people.peopleNamed([{ row: 1, name: '', role: '', rollNo: 'R002' }]) },
  'people.placesNamed': { a: () => people.placesNamed() },
  'people.countWaitingForSlips': {
    // A number: anyone it counts is B's.
    b: async (c) => (await people.countWaitingForSlips({ intakeId: id(c.B.intake) })) > 0 && id(c.B.studentMember),
  },
  'people.mayReset': { skip: 'decides on a holding already read in scope (batches.test.ts)' },
  'people.getMember': {
    a: (c) => people.getMember(id(c.A.student)),
    b: (c) => people.getMember(id(c.B.student)),
  },
  'people.givableRoles': { a: () => people.givableRoles() },
  'people.getMemberPlaces': { a: () => people.getMemberPlaces() },
  'people.getJoining': { a: () => people.getJoining() },
  'people.getHandStanding': { a: () => people.getHandStanding() },
  'runs.newRun': { skip: pure },
  'runs.listRuns': {
    a: () => runs.listRuns({ page: 1 }),
    b: (c) => runs.listRuns({ courseId: id(c.B.offering.courseId), page: 1 }),
  },
  'runs.getRunFacts': {
    a: (c) => runs.getRunFacts(id(c.A.offering)),
    b: (c) => runs.getRunFacts(id(c.B.offering)),
  },
  'runs.listRunCourses': { a: () => runs.listRunCourses() },
  'runs.listFillSources': {
    a: (c) => runs.listFillSources(id(c.A.offering)),
    b: (c) => runs.listFillSources(id(c.B.offering)),
  },
  'run-invites.getLatestInvite': {
    a: (c) => runInvites.getLatestInvite(id(c.A.offering)),
    b: (c) => runInvites.getLatestInvite(id(c.B.offering)),
  },
  'enrolment.assertUnlocked': { b: (c) => enrolment.assertUnlocked(c.B.offering._id) },
  'enrolment.roomFor': {
    a: (c) => enrolment.roomFor(c.A.offering._id, { known: [c.A.student._id], now: new Date() }),
    b: (c) => enrolment.roomFor(c.B.offering._id, { known: [c.shared._id], now: new Date() }),
  },
  'enrolment.noRoom': { skip: pure },
  'enrolment.assertRoom': {
    b: (c) => enrolment.assertRoom(c.B.offering._id, { known: [c.shared._id], now: new Date() }),
  },
  'enrolment.enrol': {
    b: (c) =>
      mongoose.connection.transaction((session) =>
        enrolment.enrol(c.B.offering._id, [c.shared._id], { $set: { status: 'active' } }, session, { now: new Date() }),
      ),
  },
  'enrolment.assertRunsFit': {
    skip: 'the superadmin’s: counts the runs of the workspace in scope only (platform.test.ts)',
  },
  'hand-limit.byHand': {
    skip: 'the update an action writes on an enrolment: it reads nothing (store-hand-limit.test.ts)',
  },
  'hand-limit.handStanding': { a: () => handLimit.handStanding() },
  'hand-limit.handRoomFor': { a: () => handLimit.handRoomFor([]) },
  'hand-limit.assertHandRoom': { a: () => handLimit.assertHandRoom([]) },
  'platform.queueOf': { skip: 'names one of the platform’s queues; reads no record' },
  'store-public.getMarketplace': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'store-public.getWorkspaceStore': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'store-public.getCoursePage': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'store-public.listOnSale': {
    skip: 'the titles of what the workspace in scope has on sale; called inside a gated read (sites.test.ts)',
  },
  'store-public.newestOnSale': {
    skip: 'the ids of what the workspace in scope has on sale; called inside a gated read or action (sites.test.ts)',
  },
  'store-public.getSiteCards': {
    skip: 'public: what the workspace its caller names has on sale among the ids given, for anyone (sites.test.ts)',
  },
  'store-public.getSitemap': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'store-public.listCourseReviews': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'store-public.marketLink': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-checkout.test.ts)',
  },
  'store-public.coverFor': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'store-public.previewFor': {
    skip: 'public: answers what its address or its id names, whoever asks, and only what is on sale (store-public.test.ts)',
  },
  'platform-rules.parseSetting': { skip: pure },
  'platform-rules.readPlatformSetting': {
    skip: 'the platform’s own settings for selling: no workspace’s record is read (store-settings.test.ts)',
  },
  'platform-store.findAnyOrder': { b: (c) => platformStore.findAnyOrder(c.B.order.ref) },
  'platform-store.findAnyPayout': { b: (c) => platformStore.findAnyPayout(id(c.B.payout)) },
  'platform-store.isPayoutFile': { b: () => platformStore.isPayoutFile('a/key') },
  'platform-store.payoutReadiness': { a: () => platformStore.payoutReadiness(new Date()) },
  'platform-store.listBatches': { a: () => platformStore.listBatches() },
  'platform-store.listBatch': { b: (c) => platformStore.listBatch(c.B.payout.batch, 1) },
  'purchases.findMyOrder': {
    a: async (c) => purchases.findMyOrder((await viewer()).id, c.A.order.ref),
    b: async (c) => purchases.findMyOrder((await viewer()).id, c.B.order.ref),
  },
  'purchases.listMyPurchases': { a: async () => purchases.listMyPurchases((await viewer()).id, 1) },
  'purchases.getMyPurchase': {
    a: async (c) => purchases.getMyPurchase((await viewer()).id, c.A.order.ref, new Date()),
    b: async (c) => purchases.getMyPurchase((await viewer()).id, c.B.order.ref, new Date()),
  },
  'purchases.getMyCourseExtras': {
    a: async (c) => purchases.getMyCourseExtras((await viewer()).id, id(c.A.offering)),
    b: async (c) => purchases.getMyCourseExtras(id(c.B.student), id(c.B.offering)),
  },
  'purchases.findOrderLearntBy': {
    a: async (c) => purchases.findOrderLearntBy((await viewer()).id, c.A.order.ref),
    b: async (c) => purchases.findOrderLearntBy((await viewer()).id, c.B.order.ref),
  },
  'ratings.saveReview': {
    b: async (c) =>
      ratings.saveReview(
        { id: id(c.B.order) },
        { id: (await viewer()).id, name: 'Not theirs' },
        { rating: 1, text: '' },
        new Date(),
      ),
  },
  'ratings.reportReview': { b: (c) => ratings.reportReview(id(c.B.review), { reason: 'spam', details: '' }) },
  'ratings.moderateReview': {
    b: async (c) =>
      ratings.moderateReview(
        id(c.B.review),
        'hide',
        { actorId: (await viewer()).id, reason: 'Not theirs.' },
        new Date(),
      ),
  },
  'ratings.hideReviewOf': {
    skip: 'inside the refund’s own transaction, for an order already read in scope (store-reviews.test.ts)',
  },
  'reviews.listReviewsForSelling': {
    a: (c) => reviews.listReviewsForSelling({ item: 'course', id: id(c.A.offering) }, 1),
    b: (c) => reviews.listReviewsForSelling({ item: 'course', id: id(c.B.offering) }, 1),
  },
  'platform-store.findAnyReview': { b: (c) => platformStore.findAnyReview(id(c.B.review)) },
  'platform-store.listReviewsToModerate': { a: () => platformStore.listReviewsToModerate(1) },
  'platform-store.listAllOrders': { a: () => platformStore.listAllOrders({ show: 'all', page: 1 }) },
  'platform-store.getAnyOrder': { b: (c) => platformStore.getAnyOrder(c.B.order.ref) },
  'platform-store.getOrderFigures': { a: () => platformStore.getOrderFigures(new Date()) },
  'platform-store.batchTotals': { b: (c) => platformStore.batchTotals(c.B.payout.batch) },
  'platform-store.getAnyPayout': { b: (c) => platformStore.getAnyPayout(id(c.B.payout)) },
  'platform-store.listComplaints': { a: () => platformStore.listComplaints({ show: 'open', page: 1 }) },
  'platform-store.getComplaint': { a: () => platformStore.getComplaint('CMP-AAAAA-AAAAA') },
  'platform-store.getComplaintFigures': { a: () => platformStore.getComplaintFigures(new Date()) },
  'platform-store.findAnyLesson': { b: (c) => platformStore.findAnyLesson(id(c.B.lesson)) },
  'platform-store.findAnyListing': { b: (c) => platformStore.findAnyListing(id(c.B.listing)) },
  'platform-store.getReportTargets': { a: () => platformStore.getReportTargets('RPT-AAAAA-AAAAA') },
  'platform-store.searchAllListings': { a: () => platformStore.searchAllListings(undefined, 1) },
  'orders.standingPurchase': { b: (c) => orders.standingPurchase([id(c.B.student)]) },
  'orders.runningOrders': { a: () => orders.runningOrders(new Date(), 10) },
  'takedowns.hideLesson': {
    b: (c) => takedowns.hideLesson(id(c.B.lesson), { actorId: id(c.A.owner), reason: 'x' }, new Date()),
  },
  'takedowns.showLesson': { b: (c) => takedowns.showLesson(id(c.B.lesson), { actorId: id(c.A.owner) }) },
  'takedowns.removeListing': {
    b: (c) => takedowns.removeListing(id(c.B.listing), { actorId: id(c.A.owner), reason: 'x' }, new Date()),
  },
  'takedowns.restoreListing': { b: (c) => takedowns.restoreListing(id(c.B.listing), { actorId: id(c.A.owner) }) },
  'takedowns.settleReport': {
    skip: 'a complaint is made to the platform and belongs to no workspace (store-reports.test.ts)',
  },
  'purchases.refundsLately': { a: async () => purchases.refundsLately((await viewer()).id, new Date()) },
  'platform-settings.getPlatformSetting': {
    skip: 'the platform’s own settings for selling: no workspace’s record is read (store-settings.test.ts)',
  },
  'platform-settings.getStoreState': { a: () => platformSettings.getStoreState() },
  'platform-settings.getPlatformSettings': { a: () => platformSettings.getPlatformSettings() },
  'platform.listWorkspaces': { a: () => platform.listWorkspaces({ page: 1 }) },
  'platform.getWorkspace': { b: (c) => platform.getWorkspace(c.B.id) },
  'platform.queueHealth': { a: () => platform.queueHealth() },
  'platform.allVideoBytes': { a: () => platform.allVideoBytes() },
  'platform.readProblems': {
    skip: 'counts over every workspace, for the monitor and the superadmin, and names none (platform-health.test.ts)',
  },
  'platform.getPlatformOverview': { a: () => platform.getPlatformOverview() },
  'projects.listProjects': {
    a: (c) => projects.listProjects(id(c.A.offering)),
    b: (c) => projects.listProjects(id(c.B.offering)),
  },
  'projects.getProject': { b: (c) => projects.getProject(id(c.B.offering), String(newId())) },
  'projects.getReviewSheet': {
    b: (c) => projects.getReviewSheet(id(c.B.offering), String(newId()), String(newId())),
  },
  'questions.fits': { skip: pure },
  'questions.randomId': { skip: pure },
  'questions.storedItem': { skip: pure },
  'questions.questionOf': { skip: pure },
  'questions.tagsOf': { skip: pure },
  'questions.csvItem': { skip: pure },
  'questions.paragraph': { skip: pure },
  'questions.toStudentItem': { skip: pure },
  'questions.recountMarks': { b: (c) => questions.recountMarks(id(c.B.assessment)) },
  'recordings.recordingEnded': {
    skip: 'the live engine’s webhook: finds its session by the room name, which names the workspace (live.test.ts)',
  },
  'recordings.settleRecordings': { skip: 'a job: settles a session in its payload’s workspace (live.test.ts)' },
  'reminders.getReminderEmails': {
    skip: 'the one membership a sealed link names, in the workspace it names (reminders.test.ts)',
  },
  'reminders.setReminderEmails': {
    skip: 'the one membership a sealed link names, in the workspace it names (reminders.test.ts)',
  },
  'reminders.listOwnReminders': { a: () => reminders.listOwnReminders(), own: true },
  'reminders.saveOwnReminders': {
    skip: 'the person’s own memberships, at an address that one alone (reminders.test.ts)',
  },
  'results.givenText': { skip: pure },
  'results.rulesOf': { skip: pure },
  'results.correctText': { skip: pure },
  'results.figuresOf': { skip: pure },
  'results.releaseResults': {
    b: (c) =>
      results.releaseResults({ _id: c.B.assessment._id, offeringId: c.B.offering._id }, id(c.shared), new Date()),
  },
  'results.getCertificate': {
    skip: 'the public certificate check: by its code, any workspace at the main site, one workspace at its own (results.test.ts)',
  },
  'series.listSeries': { a: () => series.listSeries('own', 1), b: () => series.listSeries('take', 1) },
  'series.getSeries': {
    a: (c) => series.getSeries(id(c.A.series), 1),
    b: (c) => series.getSeries(id(c.B.series), 1),
  },
  'series.testsToAdd': {
    a: (c) => series.testsToAdd(id(c.A.series), { page: 1 }),
    b: (c) => series.testsToAdd(id(c.B.series), { page: 1 }),
  },
  'series.studentSeriesResult': {
    a: (c) => series.studentSeriesResult(id(c.A.series), id(c.A.student), 1),
    b: (c) => series.studentSeriesResult(id(c.B.series), id(c.B.student), 1),
  },
  'series.seriesResults': {
    a: (c) => series.seriesResults(id(c.A.series), { page: 1 }),
    b: (c) => series.seriesResults(id(c.B.series), { page: 1 }),
  },
  'roles.listRoles': { a: () => roles.listRoles() },
  'roles.getRole': { a: (c) => roles.getRole(id(c.A.custom)), b: (c) => roles.getRole(id(c.B.custom)) },
  'settings.getSettings': { a: () => settings.getSettings('attainment') },
  'settings.getSettingsPage': { a: () => settings.getSettingsPage('attainment') },
  'sittings.readPack': { skip: 'reads a file of the bucket named by its workspace, for a test read in scope' },
  'sittings.giveTicket': { skip: 'signs for a test and a person its caller has checked (sittings.test.ts)' },
  'sittings.begunAtEdge': { b: (c) => sittings.begunAtEdge([c.B.assessment._id], String(c.B.assessment._id), true) },
  'sittings.hasBegun': { b: (c) => sittings.hasBegun({ _id: c.B.assessment._id }) },
  'sittings.sittingsOut': { b: (c) => sittings.sittingsOut({ _id: c.B.assessment._id }) },
  'sittings.sittingsNow': { skip: 'asks the edge about a test its caller has read in scope (sittings.test.ts)' },
  'sittings.awaitsSittings': { skip: pure },
  'sittings.countArrived': { b: (c) => sittings.countArrived(c.B.assessment._id) },
  // Which steps are done, by what there is: `getSetupState` counts it from the same reads.
  'structure.getSetupDone': { a: () => structure.getSetupDone() },
  // Numbers alone, and A has one school: a second is B's.
  'structure.getSetupState': {
    a: async (c) => ((await structure.getSetupState())?.schools ?? 0) > 1 && id(c.B.school),
  },
  'structure.listDepartments': {
    a: () => structure.listDepartments(1),
    b: (c) => structure.listDepartments(1, id(c.B.school)),
  },
  'structure.listSchools': { a: () => structure.listSchools() },
  'structure.listDepartmentsForSelect': { a: () => structure.listDepartmentsForSelect() },
  'structure.listPrograms': { a: () => structure.listPrograms(1, {}) },
  'structure.listProgramPlans': { a: () => structure.listProgramPlans() },
  'structure.getProgram': {
    a: (c) => structure.getProgram(id(c.A.program)),
    b: (c) => structure.getProgram(id(c.B.program)),
  },
  'structure.getProgramOutcomes': {
    a: (c) => structure.getProgramOutcomes(id(c.A.program)),
    b: (c) => structure.getProgramOutcomes(id(c.B.program)),
  },
  'structure.listCurriculum': {
    a: (c) => structure.listCurriculum(id(c.A.program), 1, {}),
    b: (c) => structure.listCurriculum(id(c.B.program), 1, {}),
  },
  'structure.listIntakes': {
    a: (c) => structure.listIntakes(id(c.A.program), 1),
    b: (c) => structure.listIntakes(id(c.B.program), 1),
  },
  'structure.listTerms': { a: () => structure.listTerms(1) },
  'terms.termChoices': { a: () => terms.termChoices(), b: (c) => terms.termChoices(id(c.B.term)) },
  'surveys.getClassSurvey': {
    a: (c) => surveys.getClassSurvey(id(c.A.offering)),
    b: (c) => surveys.getClassSurvey(id(c.B.offering)),
  },
  'surveys.getMySurvey': {
    a: (c) => surveys.getMySurvey(id(c.A.offering)),
    b: (c) => surveys.getMySurvey(id(c.B.offering)),
  },
  'student-ids.giveIds': { b: (c) => studentIds.giveIds([{ userId: id(c.B.student) }]) },
  'student-ids.makeStudents': { skip: 'makes students in the workspace in scope (student-ids.test.ts)' },
  'student-ids.waitingForSlips': { b: (c) => studentIds.waitingForSlips({ intakeId: id(c.B.intake) }) },
  'test-links.linkUrl': { skip: pure },
  'test-links.listLinks': {
    a: (c) => testLinks.listLinks(id(c.A.assessment)),
    b: (c) => testLinks.listLinks(id(c.B.assessment)),
  },
  'test-people.whoTakes': {
    a: (c) => testPeople.whoTakes(id(c.A.assessment), 1),
    b: (c) => testPeople.whoTakes(id(c.B.assessment), 1),
  },
  'test-home.getTestHome': { a: () => testHome.getTestHome() },
  'test-people.listChances': {
    a: (c) => testPeople.listChances(id(c.A.assessment)),
    b: (c) => testPeople.listChances(id(c.B.assessment)),
  },
  'test-people.namedPeople': {
    a: (c) => testPeople.namedPeople({ seriesId: id(c.A.series) }),
    b: (c) => testPeople.namedPeople({ seriesId: id(c.B.series) }),
  },
  'test-people.runsToGive': {
    a: (c) => testPeople.runsToGive({ seriesId: id(c.A.series) }),
    b: (c) => testPeople.runsToGive({ seriesId: id(c.B.series) }),
  },
  'test-people.whoTakesSeries': {
    a: (c) => testPeople.whoTakesSeries(id(c.A.series), 1),
    b: (c) => testPeople.whoTakesSeries(id(c.B.series), 1),
  },
  'test-people.nameGrants': {
    skip: 'a step of giveTest and giveSeries, inside their transaction (tests-own.test.ts, series.test.ts)',
  },
  'test-people.givenCounts': { skip: pure },
  'test-people.whomToGive': {
    // Groups and people: tests-own.test.ts.
    b: async (c) =>
      testPeople.whomToGive(
        await viewer(),
        { to: 'chosen', 'groupIds[]': [], 'batchIds[]': [id(c.B.offering)], 'userIds[]': [], names: [] },
        null,
      ),
  },
  'test-people.studentsNamed': {
    a: (c) => testPeople.studentsNamed([id(c.A.studentMember)], []),
    b: (c) => testPeople.studentsNamed([id(c.B.studentMember)], [c.B.student.email]),
  },
  'test-links.getLinkLanding': { skip: 'a test’s public link: found by its token, any workspace (tests.test.ts)' },
  'uploads.acceptFile': { skip: pure },
  'uploads.fitsToday': { skip: 'the workspace’s count of the day, in Redis by workspace (uploads.test.ts)' },
  'uploads.startVideo': {
    b: async (c) => {
      const file = { fileName: 'a.mp4', contentType: 'video/mp4', size: 9, mark: 'a'.repeat(64) };
      return uploads.startVideo(await viewer(), { offeringId: id(c.B.offering), ...file });
    },
  },
  'uploads.videoLinks': { b: async (c) => uploads.videoLinks(await viewer(), c.B.upload.key, [1]) },
  'uploads.finishVideo': { b: async (c) => uploads.finishVideo(await viewer(), c.B.upload.key) },
  'uploads.dropVideo': { b: async (c) => uploads.dropVideo(await viewer(), c.B.upload.key) },
  'uploads.listStopped': {
    a: (c) => uploads.listStopped(id(c.A.offering)),
    b: (c) => uploads.listStopped(id(c.B.offering)),
  },
  'users.getPendingSignup': { skip: 'a sign-up’s code, before there is any workspace (signup.test.ts)' },
  'users.getGithubLink': { a: () => users.getGithubLink() },
  'users.getPhoneSharing': { a: () => users.getPhoneSharing() },
  'users.getOwnPlace': { a: () => users.getOwnPlace() },
  'users.sharePhoneHere': {
    skip: 'the learner’s own tick, on their own membership where they are signed in (store-checkout.test.ts)',
  },
  'users.changeOwnPassword': { skip: 'changes the viewer’s own account, which no workspace owns (profile.test.ts)' },
  'users.revokeOwnSessions': { skip: 'changes the viewer’s own account, which no workspace owns (profile.test.ts)' },
  'users.unlinkOwnGithub': { skip: 'changes the viewer’s own account, which no workspace owns (profile.test.ts)' },
  'video.getPlayback': { b: async (c) => video.getPlayback(await viewer(), id(c.B.lesson)) },
  'video.playlistOf': { skip: 'reads the package of a playback getPlayback allowed, where that says (video.test.ts)' },
  'video.watermarkOf': { a: async () => video.watermarkOf(await viewer()) },
  'video.startPlayback': {
    skip: 'an account’s playing devices, in Redis by workspace: reads no record (video.test.ts)',
  },
  'video.keepPlaying': { skip: 'an account’s playing devices, in Redis by workspace: reads no record (video.test.ts)' },
  'workspaces.createWorkspaceFor': { skip: 'makes a new workspace (workspaces.test.ts)' },
  'workspaces.enterWorkspace': { a: (c) => workspaces.enterWorkspace(id(c.shared), c.B.slug), own: true },
  'workspaces.getWorkspaceName': {
    skip: 'a workspace’s name by its public address, for the not-a-member page (switch.test.ts)',
  },
  'workspaces.workspacesOf': { a: (c) => workspaces.workspacesOf(id(c.shared)), own: true },
  'workspaces.landingOf': { a: (c) => workspaces.landingOf(id(c.shared)) },
  'workspaces.addressTaken': {
    skip: 'whether an address is free on the platform: names no workspace’s records (workspace-brand.test.ts)',
  },
  'workspaces.whatIsInside': { a: async () => workspaces.whatIsInside(await viewer()) },
  'workspaces.inTheWayOf': {
    a: async () => [
      await workspaces.inTheWayOf('courses', new Date()),
      await workspaces.inTheWayOf('tests', new Date()),
    ],
  },
  'workspaces.deleteEmptyWorkspace': { skip: 'deletes the viewer’s own empty workspace (workspace-brand.test.ts)' },
  'bounces.invitationSent': { skip: 'counts an e-mail of the workspace in scope (mail-events.test.ts)' },
  'bounces.invitationsWaitUntil': { a: () => bounces.invitationsWaitUntil() },
  'bounces.noteBounced': { skip: 'marks an address wherever it is, by the mail service’s word (mail-events.test.ts)' },
  'bounces.noteComplained': { skip: 'as noteBounced (mail-events.test.ts)' },
  'brand.getBrand': { a: () => brand.getBrand() },
  'brand.getHelp': { a: () => brand.getHelp() },
  'brand.logoUrlHere': {
    skip: 'the logo of the address in the request, which names its own workspace (workspace-brand.test.ts)',
  },
  'sites.getSiteSection': { a: () => sites.getSiteSection() },
  'sites.getSiteEditor': { a: () => sites.getSiteEditor() },
  'sites.getSitePreview': { a: () => sites.getSitePreview() },
  'sites.findSiteListings': { a: () => sites.findSiteListings('', 1) },
  'sites.getPublishedSite': {
    skip: 'public: the page published at the address or domain its caller names, for anyone (sites.test.ts)',
  },
  'sites.sitePictureAt': {
    skip: 'public: a picture of the page published at the address its caller names, and no other file (sites.test.ts)',
  },
  'sites.expireOwnHost': {
    skip: 'forgets what is kept of the domain of the workspace its caller names; reads nothing back (sites.test.ts)',
  },
  'workspaces.modulesOf': {
    skip: 'a workspace’s modules by its id, for a link opened signed out and a job (modules.test.ts)',
  },
};

const MODULES: Record<string, Record<string, unknown>> = {
  activity,
  announcements,
  assessments,
  attainment,
  'attainment-views': attainmentViews,
  attempts,
  audit,
  bank,
  bounces,
  brand,
  checkout,
  classes,
  classroom,
  code,
  completion,
  corrections,
  content,
  coupons,
  courses,
  earnings,
  engagement,
  'engagement-views': engagementViews,
  exams,
  exports: exportFiles,
  'grade-sheets': gradeSheets,
  groups,
  handover,
  home,
  integrations,
  'internal-marks': internalMarks,
  invitations,
  join,
  'late-answers': lateAnswers,
  learning,
  'lesson-questions': lessonQuestions,
  listings,
  live,
  locks,
  'marking-policies': markingPolicies,
  marks,
  meetings,
  members,
  notifications,
  notify: notifyModule,
  offerings,
  orders,
  ownership,
  papers,
  'past-files': pastFilesOf,
  payouts,
  people,
  platform,
  'platform-rules': platformRules,
  enrolment,
  'hand-limit': handLimit,
  takedowns,
  'platform-store': platformStore,
  'platform-settings': platformSettings,
  projects,
  purchases,
  questions,
  ratings,
  recordings,
  reminders,
  results,
  reviews,
  roles,
  'run-invites': runInvites,
  runs,
  series,
  settings,
  sittings,
  'store-public': storePublic,
  structure,
  'student-ids': studentIds,
  surveys,
  terms,
  'test-home': testHome,
  'test-links': testLinks,
  'test-people': testPeople,
  uploads,
  users,
  video,
  sites,
  workspaces,
};

// A page, an action or a route refuses with notFound(), a redirect or an AppError; anything else is a fault.
const refused = (error: unknown) =>
  error instanceof AppError ||
  (error instanceof Error && 'digest' in error && /^NEXT_(HTTP_ERROR_FALLBACK|REDIRECT)/.test(String(error.digest)));

async function settle(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    if (refused(error)) return null;
    throw error;
  }
}

let ctx: Ctx;
let before: Map<string, string>;
let forbidden: Map<string, string>;
let ownInB: Set<string>;

beforeAll(async () => {
  await db();
  const email = `shared.${run}@example.test`;
  const account = await User.create({ name: 'Ravi Shared', email, status: 'active' });
  const shared = { _id: account._id, name: account.name, email };
  const A = await world('Alpha', shared, 'teacher');
  const B = await world('Beta', shared, 'student');
  ctx = { A, B, shared };
  setFallbackWorkspace(null);
  before = await recordsOf(B.id);
  // B's own people as well as its records; the shared account belongs to both.
  forbidden = new Map([...before].map(([key, value]) => [key, value.split(' ')[0] ?? '']));
  forbidden.set(B.id, 'Workspace B');
  for (const person of [B.owner, B.teacher, B.student]) forbidden.set(id(person), 'a person of B only');
  forbidden.set(APAAR, 'what B keeps of the shared account');
  forbidden.set('What Beta teaches', 'an outcome of B’s programme');
  forbidden.set('Beta outcomes.csv', 'a file taken out of B');
  ownInB = new Set([
    B.id,
    id(B.offering),
    id(B.sharedMember),
    id(B.notification),
    ...(B.sharedEnrollment ? [id(B.sharedEnrollment)] : []),
  ]);
});

afterAll(async () => {
  setFallbackWorkspace(TEST_WORKSPACE_ID);
  await mailQueue().close();
});

async function signInAs(user: Doc & { sessionVersion?: number }, workspaceId: string) {
  const account = await User.findById(user._id, { sessionVersion: 1 }).lean();
  switchBrowser(new Map());
  await signIn({ id: id(user), sessionVersion: account?.sessionVersion ?? 1 });
  await setWorkspace(workspaceId);
}

describe('every function of lib/data stays in the viewer’s workspace', () => {
  it('has an entry for each exported function, and none for one that is gone', () => {
    const files = readdirSync(resolve('lib/data')).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const exported = Object.entries(MODULES).flatMap(([file, mod]) =>
      Object.entries(mod).flatMap(([name, value]) => (typeof value === 'function' ? [`${file}.${name}`] : [])),
    );
    expect(files.map((f) => f.slice(0, -3)).filter((f) => !(f in MODULES))).toEqual([]);
    expect(exported.filter((key) => !(key in TABLE))).toEqual([]);
    expect(Object.keys(TABLE).filter((key) => !exported.includes(key))).toEqual([]);
  });

  for (const who of ['teacher', 'owner'] as const) {
    it(`answers A’s ${who} with nothing of B, given A’s records or B’s`, async () => {
      await signInAs(who === 'teacher' ? ctx.shared : ctx.A.owner, ctx.A.id);
      const faults: string[] = [];
      for (const [key, entry] of Object.entries(TABLE)) {
        if ('skip' in entry) continue;
        for (const [side, call] of [
          ['A', entry.a],
          ['B', entry.b],
        ] as const) {
          if (!call) continue;
          let out: unknown;
          try {
            out = await settle(() => call(ctx));
          } catch (error) {
            faults.push(`${key} (${side}'s records): ${error instanceof Error ? error.message : String(error)}`);
            continue;
          }
          const body = text(out);
          const leaked = [...forbidden].filter(([ref]) => body.includes(ref) && !(entry.own && ownInB.has(ref)));
          if (leaked.length > 0) {
            faults.push(`${key} (${side}'s records) showed ${leaked.map(([, what]) => what).join(', ')}`);
          }
        }
      }
      expect(faults).toEqual([]);
    });
  }

  // The account's notifications from every workspace are its own (M19-A3); "this workspace only" shows none of B's.
  it('keeps the account’s notifications of B out of this workspace’s list', async () => {
    await signInAs(ctx.shared, ctx.A.id);
    const here = text([
      await notifications.listMyNotifications(1, {}, 'here'),
      await notifications.unreadCount('here'),
    ]);
    expect([...ownInB].filter((ref) => here.includes(ref))).toEqual([]);
    expect(text(await notifications.listMyNotifications(1, {}, 'everywhere'))).toContain(id(ctx.B.notification));
  });

  it('changed nothing of B', async () => {
    const after = await recordsOf(ctx.B.id);
    // Entering B (`workspaces.enterWorkspace`) marks the account's own membership there as used last: its purpose.
    const entered = (value: string | undefined) => value?.replace(/"(lastUsedAt|updatedAt)":"[^"]*",?/g, '');
    const changed = [...before]
      .filter(([key, value]) =>
        key === id(ctx.B.sharedMember) ? entered(after.get(key)) !== entered(value) : after.get(key) !== value,
      )
      .map(([key, value]) => `${value.split(' ')[0]} ${key}: ${value} → ${after.get(key) ?? 'gone'}`);
    expect(changed).toEqual([]);
    expect([...after.keys()].filter((key) => !before.has(key))).toEqual([]);
  });
});
