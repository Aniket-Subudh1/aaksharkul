import { randomBytes } from 'node:crypto';
import mongoose, { Types, type AnyKeys } from 'mongoose';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Course, type CourseDoc } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { Paper, type PaperDoc } from '@/lib/models/paper';
import { Program, type ProgramDoc } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { Upload, type UploadDoc } from '@/lib/models/upload';
import { User, type UserDoc } from '@/lib/models/user';
import { loadViewer, signIn, signInAt, type Viewer } from '@/lib/auth/session';
import { giveIds } from '@/lib/data/student-ids';
import { workspacesOf } from '@/lib/data/workspaces';
import { scoreStamp } from '@/lib/domain/grading';
import { buildKey } from '@/lib/domain/uploads';
import { FIRST_RULES, type MarkingPart, type MarkingRules, type PartSource } from '@/lib/schemas/marking';
import type { PresetKey } from '@/lib/schemas/permissions';
import { acrossWorkspaces } from '@/lib/tenancy';
import { MAIN_HOST, switchBrowser } from './next-request';

let counter = 0;
const next = () => ++counter;
export const newId = () => new Types.ObjectId();

// M19: every test runs in this workspace unless it names another (tests/setup.ts makes it and sets it as the
// fallback of lib/tenancy).
export const TEST_WORKSPACE_ID = String(new Types.ObjectId());

// M19: a person in the workspace in scope (the test workspace unless a test names another): an account, and a
// membership holding the presets named (a Student by default) with the details the workspace keeps. As the old roles
// did, a head of department is scoped to their department and a dean to their school. `candidate` is someone a test
// link let in.
export type PersonFields = Partial<UserDoc> & {
  presets?: PresetKey[];
  candidate?: boolean;
  rollNo?: string;
  employeeId?: string;
  departmentId?: Types.ObjectId | null;
  schoolId?: Types.ObjectId | null;
  programId?: Types.ObjectId;
  intakeId?: Types.ObjectId;
  section?: string;
};

export async function makeUser(fields: PersonFields = {}) {
  const i = next();
  const { presets = ['student'], candidate = false, rollNo, employeeId, departmentId, schoolId, ...rest } = fields;
  const { programId, intakeId, section, email: given, ...account } = rest;
  // Every person made here has an e-mail; a student with an ID and no e-mail is made by `makeIdStudent`.
  const email = given ?? `user${i}@example.test`;
  const user = await User.create({ name: `User ${i}`, email, status: 'active', ...account });
  const roles = candidate ? [] : await Role.find({ preset: { $in: presets } }, { _id: 1 }).lean();
  await Membership.create({
    userId: user._id,
    name: user.name,
    email,
    candidate,
    roleIds: roles.map((role) => role._id),
    scope: {
      schoolIds: presets.includes('dean') && schoolId ? [schoolId] : [],
      departmentIds: presets.includes('hod') && departmentId ? [departmentId] : [],
      batchIds: [],
    },
    rollNo,
    employeeId,
    departmentId: departmentId ?? undefined,
    programId,
    intakeId,
    section,
    addedBy: user._id,
  });
  // The roll number the membership keeps, for the tests that type it into a form or a file.
  return Object.assign(user, { rollNo, email });
}

// T7b (LRN-07): a student of the workspace in scope with no e-mail, who signs in with an ID and a PIN; the slip is
// answered once, as the teacher's sheet shows it.
export async function makeIdStudent(name = `Student ${next()}`) {
  const user = await User.create({ name, status: 'active' });
  const student = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
  if (!student) throw new Error('this workspace has no Student role');
  await Membership.create({ userId: user._id, name, roleIds: [student._id], addedBy: user._id });
  const [slip] = await giveIds([{ userId: String(user._id) }]);
  if (!slip) throw new Error(`no ID was given to ${name}`);
  return { user, loginId: slip.loginId, pin: slip.pin };
}

// The viewer lib/auth/session reads for this person: their workspace, membership and permissions; at their school's
// address for someone who only studies.
export async function viewerOf(user: { _id: Types.ObjectId; sessionVersion: number }): Promise<Viewer> {
  const slug = await studentAddress(user);
  const viewer = await loadViewer(String(user._id), user.sessionVersion, slug ? { slug } : {});
  if (!viewer) throw new Error(`No viewer for ${String(user._id)}: is the account active?`);
  return viewer;
}

// A credit course (3-0-1) unless the test says otherwise; codes are unique per test file.
export async function makeCourse(over: AnyKeys<CourseDoc> = {}) {
  const i = next();
  return Course.create({
    code: `TEST${String(i).padStart(4, '0')}`,
    title: `Course ${i}`,
    credits: { theory: 3, practice: 0, project: 1 },
    status: 'active',
    ...over,
  });
}

// An outcome of a programme, as it is kept.
export const outcome = (code: string, name: string, statement = '') => ({
  code,
  kind: code.startsWith('PSO') ? ('pso' as const) : ('po' as const),
  name,
  statement,
});

export async function makeProgram(over: AnyKeys<ProgramDoc> = {}) {
  const i = next();
  return Program.create({
    code: `PRG${i}`,
    name: `Programme ${i}`,
    departmentId: newId(),
    durationSemesters: 8,
    ...over,
  });
}

const part = (key: string, name: string, max: number, source: PartSource): MarkingPart => ({
  key,
  name,
  max,
  source,
  best: null,
  bands: [],
});
const pass = { internal: null, exam: null, together: null };
// Marking rules with a part of every kind: tests and attendance in theory, six marks a teacher types in a practical, and
// six from the reviews of a project.
export const RULES: MarkingRules = {
  theory: {
    parts: [
      part('midTerm1', 'Mid-term I', 15, 'assessments'),
      part('midTerm2', 'Mid-term II', 15, 'assessments'),
      part('assignment', 'Assignment', 5, 'assessments'),
      {
        ...part('attendance', 'Attendance', 5, 'attendance'),
        bands: [
          { minPct: 90, marks: 5 },
          { minPct: 85, marks: 4 },
          { minPct: 80, marks: 3 },
          { minPct: 75, marks: 2 },
        ],
      },
    ],
    externalMax: 60,
    paperMax: null,
    pass,
  },
  practice: {
    parts: [
      part('practiceConcept', 'Concept', 5, 'entered'),
      part('practicePlanning', 'Planning and execution', 10, 'entered'),
      part('practiceResult', 'Result and interpretation', 10, 'entered'),
      part('practiceRecord', 'Record', 10, 'entered'),
      part('practiceConduct', 'Conduct', 5, 'entered'),
      part('practiceViva', 'Viva', 10, 'entered'),
    ],
    externalMax: 50,
    paperMax: null,
    pass,
  },
  project: {
    parts: [
      part('projectRelevance', 'Relevance', 5, 'reviews'),
      part('projectLiterature', 'Literature', 5, 'reviews'),
      part('projectMethodology', 'Methodology', 10, 'reviews'),
      part('projectAnalysis', 'Analysis and results', 10, 'reviews'),
      part('projectInterpretation', 'Interpretation', 10, 'reviews'),
      part('projectReport', 'Report', 10, 'reviews'),
    ],
    externalMax: 50,
    paperMax: null,
    pass,
  },
  rounding: 'up',
  grades: FIRST_RULES.grades,
};
// A class's own copy of marking rules.
export const markedBy = (rules: MarkingRules) => ({ policyId: null, name: 'Rules of the class', version: 1, rules });

// An offering with throwaway references; tests that need real structure create it themselves. One with credits is marked
// by what a new university starts from.
export async function makeOffering(over: Partial<OfferingDoc> = {}) {
  return Offering.create({
    courseId: newId(),
    termId: newId(),
    intakeId: newId(),
    programId: newId(),
    departmentId: newId(),
    category: 'ugc',
    credits: { theory: 3, practice: 0, project: 0 },
    title: `Offering ${next()}`,
    facultyIds: [newId()],
    status: 'active',
    policy: over.category === 'skill' ? null : markedBy(FIRST_RULES),
    ...over,
  });
}

// A published quiz open for the hour around now, with no questions unless the test gives them.
export async function makeAssessment(over: AnyKeys<AssessmentDoc> = {}) {
  const now = Date.now();
  return Assessment.create({
    offeringId: newId(),
    mode: 'quiz',
    title: `Assessment ${next()}`,
    opensAt: new Date(now - 3_600_000),
    closesAt: new Date(now + 3_600_000),
    status: 'published',
    createdBy: newId(),
    ...over,
  });
}

// What an attempt holds of the questions it was given (M20b): they are kept once, in `papers`, and the attempt names
// each by its id. For a test that writes an attempt by hand: `...(await paperFields(test._id, items))`.
export async function paperFields(assessmentId: Types.ObjectId, items: readonly { _id: Types.ObjectId }[]) {
  const fields: AnyKeys<PaperDoc> = { assessmentId, hash: String(newId()), items };
  const kept = await Paper.create(fields);
  return { paperId: kept._id, paper: items.map((item) => ({ _id: item._id })) };
}

// M22b: a lesson's video that the store has all of and no lesson took yet.
export function makeUpload(over: Pick<UploadDoc, 'offeringId' | 'userId'> & AnyKeys<UploadDoc>) {
  const [offeringId, userId, id] = [String(over.offeringId), String(over.userId), crypto.randomUUID()];
  const now = new Date();
  return Upload.create({
    key: buildKey(TEST_WORKSPACE_ID, 'lesson-video', offeringId, userId, id, 'video/mp4'),
    ...{ mark: randomBytes(32).toString('hex'), fileName: 'lecture.mp4', contentType: 'video/mp4', size: 5_000 },
    ...{ startedAt: now, wholeAt: now, ...over },
  });
}

export function enroll(offeringId: Types.ObjectId, studentId: Types.ObjectId, status: 'active' | 'dropped' = 'active') {
  return Enrollment.create({ offeringId, studentId, status });
}

// M23: a run filled up with students who are nobody in particular, past the checks: rows alone, no accounts.
export async function fillRun(offeringId: Types.ObjectId, seats: number, status: 'active' | 'dropped' = 'active') {
  const workspaceId = new Types.ObjectId(TEST_WORKSPACE_ID);
  const at = new Date();
  await Enrollment.collection.insertMany(
    Array.from({ length: seats }, () => ({
      workspaceId,
      offeringId,
      studentId: newId(),
      status,
      createdAt: at,
      updatedAt: at,
    })),
  );
}

// T7b (§8.2): the address of the workspace this person used last, when the main site gives them none because they only
// study (or only take tests) wherever they are a member; null for anyone who works somewhere.
async function studentAddress(user: { _id: Types.ObjectId; sessionVersion: number }): Promise<string | null> {
  const main = await loadViewer(String(user._id), user.sessionVersion);
  if (!main || main.workspace) return null;
  return (await workspacesOf(String(user._id))).at(0)?.slug ?? null;
}

// Signs the user in on a fresh browser, so the next action call runs as them: on the main site, or, for someone who
// only studies, at their school's address, where a student signs in.
export async function signInAs(user: { _id: Types.ObjectId; sessionVersion: number }): Promise<void> {
  const slug = await studentAddress(user);
  if (slug) return signInAtAddress(user, slug);
  switchBrowser(new Map());
  await signIn({ id: String(user._id), sessionVersion: user.sessionVersion });
}

// M19 T7b: a fresh browser on a workspace's address, `<slug>.localhost:3000`, signed in there; `at` moves its age.
export async function signInAtAddress(
  user: { _id: Types.ObjectId; sessionVersion: number },
  slug: string,
  { shared = false, at = Date.now() }: { shared?: boolean; at?: number } = {},
): Promise<void> {
  switchBrowser(new Map(), undefined, addressHost(slug));
  await signInAt(
    { id: String(user._id), sessionVersion: user.sessionVersion },
    { host: `${slug}.localhost`, shared },
    at,
  );
}

export const addressHost = (slug: string) => `${slug}.${MAIN_HOST}`;

export function form(fields: Record<string, string | string[] | File>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) fd.append(key, v);
  }
  return fd;
}

// What a list written on the page posts: the boxes of its second row are `name_1`, `email_1` and so on; `{}` is a row left
// empty and null one that was taken away again.
export const rowsForm = (rows: (Record<string, string> | null)[], fields: Record<string, string | string[]> = {}) =>
  form({
    ...fields,
    rows: String(rows.length),
    ...Object.fromEntries(
      rows.flatMap((row, i) => Object.entries(row ?? {}).map(([box, value]) => [`${box}_${i}`, value] as const)),
    ),
  });

// What a hand-in's page sends of each question as it was opened, were it opened now.
export async function openedMarks(submissionId: string, itemIds: readonly string[]): Promise<string[]> {
  const scores = (await Submission.findById(submissionId, { scores: 1 }).lean())?.scores;
  return itemIds.map((id) => scoreStamp(scores?.[id]));
}

// One page of a grid of marks as it is posted: for each student a box under each part, with what is in it now and what it
// was opened with (blank, unless the test says otherwise).
export const marksPage = (
  parts: readonly { key: string; max: number }[],
  students: readonly { _id: Types.ObjectId }[],
  marks: readonly string[][],
  was: readonly string[][] = marks.map((line) => line.map(() => '')),
) => ({
  'part[]': parts.map((part) => part.key),
  'student[]': students.map((student) => String(student._id)),
  'mark[]': marks.flat(),
  'was[]': was.flat(),
  'of[]': students.flatMap(() => parts.map((part) => String(part.max))),
});

export const recordText = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v)) ?? '';

// Every record of a workspace, by model: what must not appear in A's answers, and must not change.
export async function recordsOf(workspaceId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await acrossWorkspaces(async () => {
    for (const model of Object.values(mongoose.models)) {
      if (!model.schema.path('workspaceId')) continue;
      for (const doc of await model.find({ workspaceId }).lean())
        out.set(String(doc._id), `${model.modelName} ${recordText(doc)}`);
    }
  });
  return out;
}
