import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import mongoose, { Types } from 'mongoose';
import { hashPassword } from '@/lib/auth/password';
import { giveIds } from '@/lib/data/student-ids';
import { createOrder, fulfilOrder, markPaid } from '@/lib/data/orders';
import { savePayoutAccount } from '@/lib/data/payouts';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { addEngagement, snapshotEngagement } from '@/lib/data/engagement';
import { recomputeAttainment } from '@/lib/data/attainment';
import { recomputeInternalMarks } from '@/lib/data/internal-marks';
import { db } from '@/lib/db';
import { intakeName } from '@/lib/domain/setup';
import { accessFrom } from '@/lib/domain/store';
import { surveyEnd } from '@/lib/domain/surveys';
import { Assessment } from '@/lib/models/assessment';
import { Attainment } from '@/lib/models/attainment';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Order } from '@/lib/models/order';
import { PayoutAccount } from '@/lib/models/payout-account';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { School } from '@/lib/models/school';
import { RubricMark } from '@/lib/models/rubric-mark';
import { Submission } from '@/lib/models/submission';
import { storeOwnPaper } from '@/lib/data/papers';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { SiteDomain } from '@/lib/models/site-domain';
import { Workspace } from '@/lib/models/workspace';
import { presetsOf } from '@/lib/domain/permissions';
import { istDateToDate, istDayKey, istWeekStart } from '@/lib/domain/time';
import { Password } from '@/lib/schemas/auth';
import { BRAND } from '@/lib/schemas/common';
import { FIRST_RULES, type MarkingPart, type MarkingRules, type PartSource } from '@/lib/schemas/marking';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { NBA_ENGINEERING_POS } from '@/lib/schemas/outcomes';
import { PRESETS, type PresetKey } from '@/lib/schemas/permissions';
import { withWorkspace } from '@/lib/tenancy';
import { computeQueue, mailQueue, nearRedis, redis } from '@/lib/queue';
import { seriesSummary } from '@/worker/jobs/series-summary';

// Development data. Safe to run again: every record is inserted only if it is missing.
// With --e2e the fixture users also get a password (E2E_PASSWORD, set in .env.e2e) and an active account, and an
// administrator is created; without it they stay invited unless SEED_PASSWORD is set, which does the same.
// The courses, their outcomes, mapping, modules and sessions are made up for the tests. With --e2e, DEMO2101 is added
// for tests/e2e/catalog.spec.ts: a course with no coordinator and no content yet, listed by both programmes.
const { values } = parseArgs({ options: { e2e: { type: 'boolean' }, 'allow-remote': { type: 'boolean' } } });
const e2e = values.e2e === true;

function found<T>(doc: T | null | undefined, what: string): T {
  if (!doc) throw new Error(`seed: ${what} was not created`);
  return doc;
}

// Fixture data must never reach a shared or hosted database unless the developer names it with --allow-remote, and
// never a production one.
const host = new URL(process.env.MONGODB_URI ?? 'mongodb://invalid').hostname;
const local = ['localhost', '127.0.0.1'].includes(host);
if (process.env.NODE_ENV === 'production' || (!local && values['allow-remote'] !== true)) {
  console.error(
    `Refusing to seed "${host}": the seed only runs against a local MongoDB unless --allow-remote is given.`,
  );
  process.exit(1);
}

const wanted = e2e ? process.env.E2E_PASSWORD : process.env.SEED_PASSWORD;
const password = Password.safeParse(wanted);
if ((e2e || wanted !== undefined) && !password.success) {
  console.error(`${e2e ? 'E2E_PASSWORD' : 'SEED_PASSWORD'} needs at least 10 characters.`);
  process.exit(1);
}
const passwordHash = password.success ? await hashPassword(password.data) : undefined;

await db();

// M19: a person is an account and their membership of the demo workspace: its preset roles and the details the
// workspace keeps (roll number, employee id, department, programme, batch, section; a dean's school, a head of
// department's department, as scope).
type Details = {
  rollNo?: string;
  employeeId?: string;
  departmentId?: Types.ObjectId;
  programId?: Types.ObjectId;
  intakeId?: Types.ObjectId;
  section?: string;
  scope?: { schoolIds?: Types.ObjectId[]; departmentIds?: Types.ObjectId[] };
};
const person = (email: string, name: string, presets: PresetKey[], details: Details = {}) => ({
  email,
  name,
  presets,
  details,
});

const part = (key: string, name: string, max: number, source: PartSource): MarkingPart => ({
  key,
  name,
  max,
  source,
  best: null,
  bands: [],
});
const pass = { internal: null, exam: null, together: null };
// How the demo university marks: two mid-terms, an assignment and attendance in theory, six marks a teacher types in a
// practical, and six from the reviews of a project.
const rules: MarkingRules = {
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

// The last day of a term that is still running, on whatever day the tests do: the day given, or later.
const runsTo = (day: string) => {
  const later = istDayKey(new Date(Date.now() + 30 * 86_400_000));
  return istDateToDate(day > later ? day : later);
};

const upsert = <T>(model: mongoose.Model<T>, filter: object, doc: object) =>
  model.findOneAndUpdate(filter, { $setOnInsert: doc }, { upsert: true, returnDocument: 'after' }).lean();

// M19: the demo data is one University workspace, with every module its records use. Its owner is set below, once
// the accounts exist.
const workspace = found(
  await Workspace.findOneAndUpdate(
    { slug: 'demo-university' },
    {
      $setOnInsert: {
        name: 'Demo University',
        slug: 'demo-university',
        kind: 'university',
        // T7b: a University adds its students; nobody joins by signing in at its address.
        joining: 'added',
        // Every module, live classes included (a paid extra, D27): its specs walk them all. Evening Coding Club starts
        // as a new institute does, without live classes.
        modules: [
          ...KIND_MODULES.university,
          'live',
          'evaluation',
          'outcomes',
          'lab',
          'proctoring',
          'projects',
          'engagement',
          'ai',
        ],
        ownerId: new Types.ObjectId(),
        createdBy: new Types.ObjectId(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean(),
  'workspace demo-university',
);
await withWorkspace(String(workspace._id), async () => {
  const [cse, math] = await Promise.all([
    upsert(Department, { code: 'CSE' }, { code: 'CSE', name: 'Computer Science and Engineering' }),
    upsert(Department, { code: 'MATH' }, { code: 'MATH', name: 'Mathematics' }),
  ]);
  const department = found(cse, 'department CSE');
  const mathematics = found(math, 'department MATH');
  // M14 (ROL-01): both departments sit in one school, whose dean oversees them.
  const engineering = found(
    await upsert(School, { code: 'SOET' }, { code: 'SOET', name: 'School of Engineering and Technology' }),
    'school SOET',
  );
  await Department.updateMany(
    { _id: { $in: [department._id, mathematics._id] } },
    { $set: { schoolId: engineering._id } },
  );

  // Of its own beside the NBA's eleven for engineering.
  const psos = ['Higher education', 'Entrepreneurship', 'Placement'].map((name, i) => ({
    code: `PSO${i + 1}`,
    kind: 'pso' as const,
    name,
    statement: `Prepare for ${name.toLowerCase()} after the programme.`,
  }));

  const [btech, msc] = await Promise.all([
    upsert(
      Program,
      { code: 'BTECH-CSE' },
      {
        code: 'BTECH-CSE',
        name: 'B.Tech Computer Science and Engineering',
        departmentId: department._id,
        durationSemesters: 8,
        outcomes: [...NBA_ENGINEERING_POS, ...psos],
        // Basket names only; their scope and minimum credits are left unset.
        baskets: ['Basket I', 'Basket II', 'Basket IV'].map((name) => ({ name })),
      },
    ),
    upsert(
      Program,
      { code: 'MSC-MATH' },
      {
        code: 'MSC-MATH',
        name: 'M.Sc Mathematics',
        departmentId: mathematics._id,
        durationSemesters: 4,
        outcomes: psos,
        baskets: [{ name: 'Basket I' }],
      },
    ),
  ]);
  const program = found(btech, 'programme BTECH-CSE');
  const mscMath = found(msc, 'programme MSC-MATH');

  const intake = found(
    await upsert(
      Intake,
      { programId: program._id, startYear: 2025 },
      { programId: program._id, name: intakeName(program.code, 2025, 8), startYear: 2025, sections: ['A', 'B'] },
    ),
    'batch 2025',
  );
  const term = found(
    await upsert(
      Term,
      { code: '2026-ODD' },
      {
        code: '2026-ODD',
        name: 'Odd semester 2026',
        academicYear: '2026-27',
        startsOn: new Date('2026-07-01T00:00:00+05:30'),
        endsOn: runsTo('2026-12-31'),
      },
    ),
    'term 2026-ODD',
  );

  const people = [
    person('hod@seed.example.test', 'Hema Mishra', ['hod', 'teacher'], {
      employeeId: 'E001',
      departmentId: department._id,
      scope: { departmentIds: [department._id] },
    }),
    person('faculty1@seed.example.test', 'Pradeep Sahoo', ['teacher'], {
      employeeId: 'E002',
      departmentId: department._id,
    }),
    person('faculty2@seed.example.test', 'Lipika Das', ['teacher'], {
      employeeId: 'E003',
      departmentId: department._id,
    }),
    person('dean@seed.example.test', 'Debasis Rath', ['dean', 'teacher'], {
      employeeId: 'E004',
      departmentId: department._id,
      scope: { schoolIds: [engineering._id] },
    }),
    ...(passwordHash ? [person('admin@seed.example.test', 'Anil Admin', ['admin'])] : []),
    ...Array.from({ length: 20 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0');
      return person(`student${n}@seed.example.test`, `Student ${n}`, ['student'], {
        rollNo: `2501CSE0${n}`,
        programId: program._id,
        intakeId: intake._id,
        section: 'A',
        departmentId: department._id,
      });
    }),
  ];
  await User.bulkWrite(
    people.map(({ email, name }) => ({
      updateOne: {
        filter: { email },
        update: {
          $setOnInsert: { name, email, sessionVersion: 1 },
          $set: passwordHash ? { passwordHash, status: 'active' } : { status: 'invited' },
        },
        upsert: true,
      },
    })),
  );
  // M19 T9 (tests/e2e/platform.spec.ts): the platform's superadmin, who belongs to no workspace.
  if (e2e && passwordHash) {
    await User.updateOne(
      { email: 'platform@seed.example.test' },
      {
        $setOnInsert: { name: 'Sam Superadmin', email: 'platform@seed.example.test', sessionVersion: 1 },
        $set: { passwordHash, status: 'active', platformRoles: ['superadmin'] },
      },
      { upsert: true },
    );
  }
  const accounts = await User.find({ email: { $in: people.map((p) => p.email) } }, { email: 1 }).lean();
  const accountOf = new Map(accounts.map((a) => [a.email, a._id]));
  const ownerOf = people.find((p) => p.presets.includes('admin')) ?? people.find((p) => p.presets.includes('hod'));
  const owner = { _id: found(accountOf.get(ownerOf?.email ?? ''), "the owner's account") };
  await Workspace.updateOne({ _id: workspace._id }, { $set: { ownerId: owner._id, createdBy: owner._id } });
  const roleIds = new Map<PresetKey, Types.ObjectId>();
  for (const key of presetsOf('university')) {
    const role = found(
      await upsert(
        Role,
        { preset: key },
        { preset: key, name: PRESETS[key].name, description: PRESETS[key].line, permissions: [], createdBy: owner._id },
      ),
      `preset ${key}`,
    );
    roleIds.set(key, role._id);
  }
  await Membership.bulkWrite(
    people.map(({ email, name, presets, details: { scope, ...details } }) => {
      const userId = found(accountOf.get(email), email);
      return {
        updateOne: {
          filter: { userId },
          update: {
            $setOnInsert: {
              name,
              email,
              addedBy: owner._id,
              roleIds: [...(userId.equals(owner._id) ? ['owner' as const] : []), ...presets].flatMap(
                (key) => roleIds.get(key) ?? [],
              ),
              scope: { schoolIds: scope?.schoolIds ?? [], departmentIds: scope?.departmentIds ?? [], batchIds: [] },
              ...details,
            },
            $set: { lastUsedAt: new Date() },
          },
          upsert: true,
        },
      };
    }),
  );

  // T7b (LRN-07): three students in section B have no e-mail and sign in with an ID and a PIN; every student gets one,
  // their roll number. The PINs are shown once, here, as the teacher's sheet would show them; with --e2e every student's
  // PIN is instead the one tests/e2e/sign-in.ts derives from E2E_PASSWORD.
  const studentRole = found(roleIds.get('student'), 'the Student role');
  for (const [i, name] of ['Ritika Behera', 'Sanjay Nayak', 'Pooja Pradhan'].entries()) {
    const rollNo = `2501CSE0${21 + i}`;
    if (await Membership.exists({ rollNo })) continue;
    const account = await User.create({ name, status: 'active' });
    await Membership.create({
      userId: account._id,
      name,
      roleIds: [studentRole],
      addedBy: owner._id,
      rollNo,
      programId: program._id,
      intakeId: intake._id,
      section: 'B',
      departmentId: department._id,
    });
  }
  const withoutId = await Membership.find(
    { roleIds: studentRole, loginId: { $exists: false } },
    { userId: 1, email: 1, rollNo: 1 },
  )
    .sort({ _id: 1 })
    .lean();
  const noEmail = new Set(withoutId.flatMap((m) => (m.email ? [] : [String(m.userId)])));
  const sheet =
    withoutId.length > 0
      ? await giveIds(withoutId.map((m) => ({ userId: String(m.userId), ...(m.rollNo ? { ownId: m.rollNo } : {}) })))
      : [];
  if (e2e && password.success) {
    const pin = String(
      createHash('sha256').update(`pin:${password.data}`).digest().readUInt32BE(0) % 1_000_000,
    ).padStart(6, '0');
    await Membership.updateMany({ roleIds: studentRole }, { $set: { pinHash: await hashPassword(pin) } });
  } else {
    for (const slip of sheet.filter((s) => noEmail.has(s.userId))) {
      console.log(`Student without an e-mail: ${slip.name}, ID ${slip.loginId}, PIN ${slip.pin}`);
    }
  }

  const faculty1 = found(await User.findOne({ email: 'faculty1@seed.example.test' }, { _id: 1 }).lean(), 'faculty1');
  const faculty2 = found(await User.findOne({ email: 'faculty2@seed.example.test' }, { _id: 1 }).lean(), 'faculty2');

  const co = ['CO1', 'CO2', 'CO3'].map((code) => ({ _id: new Types.ObjectId(), code }));
  const [demo1602, , demo1014, , sk01] = await Promise.all([
    upsert(
      Course,
      { code: 'DEMO1602' },
      {
        code: 'DEMO1602',
        title: 'Programming in C',
        credits: { theory: 1, practice: 2, project: 1 },
        status: 'active',
        coordinatorId: faculty1._id,
        objectives: ['Write structured programs in C.', 'Use pointers, arrays and files correctly.'],
        cos: [
          { _id: co[0]._id, code: 'CO1', statement: 'Explain the basic constructs of C.', bloomLevels: ['understand'] },
          {
            _id: co[1]._id,
            code: 'CO2',
            statement: 'Write programs with functions and arrays.',
            bloomLevels: ['apply'],
          },
          {
            _id: co[2]._id,
            code: 'CO3',
            statement: 'Design programs that use pointers and files.',
            bloomLevels: ['apply', 'create'],
          },
        ],
        coMap: [
          { coId: co[0]._id, outcome: 'PO1', level: 3 },
          { coId: co[1]._id, outcome: 'PO2', level: 2 },
          { coId: co[1]._id, outcome: 'PO3', level: 2 },
          { coId: co[2]._id, outcome: 'PO3', level: 3 },
          { coId: co[2]._id, outcome: 'PSO3', level: 1 },
        ],
        modules: [
          {
            title: 'Basics of C',
            hours: '2+4+2',
            topics: 'Data types, operators and expressions; control flow.',
            practicals: ['Swap two numbers.', 'Print a multiplication table.'],
          },
          {
            title: 'Pointers and files',
            hours: '2+4+2',
            topics: 'Pointers, arrays and strings; reading and writing files.',
            practicals: ['Reverse an array with pointers.'],
          },
        ],
        projects: ['A student records manager in C.'],
        textbooks: ['B. W. Kernighan and D. M. Ritchie, The C Programming Language, 2nd edition, Prentice Hall.'],
        sessionPlan: [
          { topic: 'Structure of a C program', kind: 'theory' },
          { topic: 'Operators and expressions', kind: 'practice' },
          { topic: 'Control flow', kind: 'theory' },
          { topic: 'Arrays and functions', kind: 'practice' },
          { topic: 'Pointers', kind: 'theory' },
          { topic: 'Student records manager', kind: 'project' },
        ],
      },
    ),
    upsert(
      Course,
      { code: 'DEMO1001' },
      {
        code: 'DEMO1001',
        title: 'Differential Equations and Linear Algebra',
        credits: { theory: 2, practice: 0, project: 1 },
        status: 'active',
      },
    ),
    upsert(
      Course,
      { code: 'DEMO1014' },
      {
        code: 'DEMO1014',
        title: 'Gender, Human Rights and Ethics',
        credits: { theory: 1.5, practice: 0, project: 1.5 },
        status: 'active',
        cos: [
          { code: 'CO1', statement: 'Explain what human rights are.', bloomLevels: ['understand'] },
          { code: 'CO2', statement: 'Weigh an ethical question from several sides.', bloomLevels: ['evaluate'] },
        ],
        coSeq: 2,
      },
    ),
    upsert(
      Course,
      { code: 'DEMO1535' },
      {
        code: 'DEMO1535',
        title: 'Advanced complex analysis',
        credits: { theory: 3, practice: 0, project: 1 },
        status: 'active',
        objectives: [
          'Extend the calculus of one real variable to functions of a complex variable.',
          'Use contour integration and residues to evaluate integrals.',
        ],
        cos: [
          {
            code: 'CO1',
            statement: 'Explain analytic functions and the Cauchy–Riemann equations.',
            bloomLevels: ['understand'],
          },
          {
            code: 'CO2',
            statement: 'Apply Cauchy’s theorem and integral formula to contour integrals.',
            bloomLevels: ['apply'],
          },
          { code: 'CO3', statement: 'Classify singularities and compute residues.', bloomLevels: [] },
        ],
        coSeq: 3,
        modules: [
          {
            title: 'Analytic functions',
            hours: '8+0+2',
            topics: 'The complex plane; limits and continuity; the Cauchy–Riemann equations; harmonic functions.',
          },
          {
            title: 'Complex integration',
            hours: '10+0+3',
            topics:
              'Contours; Cauchy’s theorem and integral formula; Liouville’s theorem; the maximum modulus principle.',
          },
          {
            title: 'Series and residues',
            hours: '10+0+3',
            topics: 'Taylor and Laurent series; zeros and poles; the residue theorem; real integrals by residues.',
          },
        ],
        projects: ['A study of conformal maps of the unit disc.'],
        textbooks: ['L. V. Ahlfors, Complex Analysis, 3rd edition, McGraw-Hill.'],
        references: ['J. B. Conway, Functions of One Complex Variable, 2nd edition, Springer.'],
        sessionPlan: [
          { topic: 'The complex plane and analytic functions', kind: 'theory' },
          { topic: 'The Cauchy–Riemann equations', kind: 'theory' },
          { topic: 'Cauchy’s theorem', kind: 'theory' },
          { topic: 'Residue calculations', kind: 'project' },
        ],
      },
    ),
    upsert(
      Course,
      { code: 'SK01' },
      {
        code: 'SK01',
        title: 'Excel Basics',
        credits: { theory: 0, practice: 0, project: 0 },
        status: 'active',
      },
    ),
  ]);
  const programming = found(demo1602, 'course DEMO1602');
  const ethics = found(demo1014, 'course DEMO1014');
  const excel = found(sk01, 'course SK01');
  if (e2e) {
    await upsert(
      Course,
      { code: 'DEMO2101' },
      {
        code: 'DEMO2101',
        title: 'Data Structures with C',
        credits: { theory: 2, practice: 1, project: 1 },
        status: 'active',
      },
    );
  }
  const byCode = new Map(
    (
      await Course.find(
        { code: { $in: ['DEMO1602', 'DEMO1001', 'DEMO1014', 'DEMO1535', 'SK01', 'DEMO2101'] } },
        { code: 1 },
      ).lean()
    ).map((c) => [c.code, c._id]),
  );
  const curriculum: [Types.ObjectId, string, string | null][] = [
    [program._id, 'DEMO1602', null],
    [program._id, 'DEMO1001', 'Basket I'],
    [program._id, 'DEMO1014', 'Basket II'],
    [program._id, 'SK01', null],
    [mscMath._id, 'DEMO1535', 'Basket I'],
    ...(e2e
      ? ([
          [program._id, 'DEMO2101', 'Basket IV'],
          [mscMath._id, 'DEMO2101', 'Basket I'],
        ] satisfies [Types.ObjectId, string, string][])
      : []),
  ];
  await CurriculumEntry.bulkWrite(
    curriculum.map(([programId, code, basket]) => ({
      updateOne: {
        filter: { programId, courseId: byCode.get(code) },
        update: { $setOnInsert: { programId, courseId: byCode.get(code), courseCode: code, basket } },
        upsert: true,
      },
    })),
  );

  const marking = found(
    await upsert(MarkingPolicy, { name: 'Marking rules' }, { name: 'Marking rules', rules, updatedBy: faculty1._id }),
    'the marking policy',
  );
  const policy = { policyId: marking._id, name: marking.name, version: marking.version, rules };
  const offering = found(
    await upsert(
      Offering,
      { courseId: programming._id, termId: term._id, intakeId: intake._id, section: 'A' },
      {
        courseId: programming._id,
        termId: term._id,
        intakeId: intake._id,
        section: 'A',
        programId: program._id,
        departmentId: department._id,
        category: 'ugc',
        credits: programming.credits,
        policy,
        title: 'DEMO1602 · Programming in C · 2026-ODD · A',
        facultyIds: [faculty1._id],
        projectMode: 'github',
        modules: programming.modules.map((m, order) => ({ title: m.title, order })),
        status: 'active',
      },
    ),
    'offering DEMO1602 A',
  );
  await upsert(
    Offering,
    { courseId: excel._id, termId: term._id, intakeId: intake._id, section: 'B' },
    {
      courseId: excel._id,
      termId: term._id,
      intakeId: intake._id,
      section: 'B',
      programId: program._id,
      departmentId: department._id,
      category: 'skill',
      credits: excel.credits,
      title: 'SK01 · Excel Basics · 2026-ODD · B',
      facultyIds: [faculty2._id],
      status: 'active',
    },
  );

  // M07: a project course on the task tracker (projects.spec.ts), to section A as well.
  const tracker = found(
    await upsert(
      Offering,
      { courseId: ethics._id, termId: term._id, intakeId: intake._id, section: 'A' },
      {
        courseId: ethics._id,
        termId: term._id,
        intakeId: intake._id,
        section: 'A',
        programId: program._id,
        departmentId: department._id,
        category: 'ugc',
        credits: ethics.credits,
        policy,
        title: 'DEMO1014 · Gender, Human Rights and Ethics · 2026-ODD · A',
        facultyIds: [faculty2._id],
        projectMode: 'tracker',
        modules: [],
        status: 'active',
      },
    ),
    'offering DEMO1014 A',
  );

  const enrolled = (await Membership.find({ intakeId: intake._id, section: 'A' }, { userId: 1 }).lean()).map((m) => ({
    _id: m.userId,
  }));
  await Enrollment.bulkWrite(
    [offering, tracker].flatMap(({ _id: offeringId }) =>
      enrolled.map((s) => ({
        updateOne: {
          filter: { offeringId, studentId: s._id },
          update: { $setOnInsert: { offeringId, studentId: s._id, status: 'active' } },
          upsert: true,
        },
      })),
    ),
  );

  // M08 (tests/e2e/exams.spec.ts): a closed term with one practice-only course, so its grade sheets hold nothing else;
  // every student's practice rubric is filled. Each e2e seed starts this term's lock, marks and sheets over.
  if (e2e) {
    const past = found(
      await upsert(
        Term,
        { code: '2025-EVEN' },
        {
          code: '2025-EVEN',
          name: 'Even semester 2025-26',
          academicYear: '2025-26',
          startsOn: new Date('2026-01-05T00:00:00+05:30'),
          endsOn: new Date('2026-05-30T00:00:00+05:30'),
        },
      ),
      'term 2025-EVEN',
    );
    const lab = found(
      await upsert(
        Course,
        { code: 'LAB0201' },
        {
          code: 'LAB0201',
          title: 'Programming Lab',
          credits: { theory: 0, practice: 2, project: 0 },
          status: 'active',
        },
      ),
      'course LAB0201',
    );
    const labOffering = found(
      await upsert(
        Offering,
        { courseId: lab._id, termId: past._id, intakeId: intake._id, section: 'A' },
        {
          courseId: lab._id,
          termId: past._id,
          intakeId: intake._id,
          section: 'A',
          programId: program._id,
          departmentId: department._id,
          category: 'ugc',
          credits: lab.credits,
          policy,
          title: 'LAB0201 · Programming Lab · 2025-EVEN · A',
          facultyIds: [faculty1._id],
          modules: [],
          status: 'completed',
        },
      ),
      'offering LAB0201 A',
    );
    await Promise.all([
      Offering.updateOne({ _id: labOffering._id }, { $unset: { lockedAt: 1, lockedBy: 1, lastPushedAt: 1 } }),
      EndSemMark.deleteMany({ offeringId: labOffering._id }),
      GradeSheet.deleteMany({ termId: past._id }),
      SyncRun.deleteMany({ termId: past._id }),
    ]);
    const criteria = {
      practiceConcept: 4,
      practicePlanning: 8,
      practiceResult: 7.5,
      practiceRecord: 9,
      practiceConduct: 4,
      practiceViva: 8,
    };
    await Enrollment.bulkWrite(
      enrolled.map((s) => ({
        updateOne: {
          filter: { offeringId: labOffering._id, studentId: s._id },
          update: { $setOnInsert: { offeringId: labOffering._id, studentId: s._id, status: 'active' } },
          upsert: true,
        },
      })),
    );
    await RubricMark.bulkWrite(
      enrolled.map((s) => ({
        updateOne: {
          filter: { offeringId: labOffering._id, studentId: s._id, component: 'practice' },
          update: { $set: { criteria, updatedBy: faculty1._id } },
          upsert: true,
        },
      })),
    );
    // As saving the rubric would, so the batch page reads complete marks.
    await recomputeInternalMarks(String(labOffering._id), new Date());
  }

  // M09 (tests/e2e/outcomes.spec.ts): DEMO1602 A gets a published quiz with one question per outcome, a marked attempt
  // for every student, and end-semester marks for all but the last, and its attainment is worked out. Each e2e seed starts
  // the attempts, the marks and the attainment record over. 15, 12 and 9 of 20 reach 60 % on CO1–CO3, and 13 of 19 on
  // the end-semester marks (credits 1-2-1). M24: nobody has asked its students anything yet, while DEMO1014 A has its
  // survey open, with six answers.
  if (e2e) {
    const now = new Date();
    const doc = (text: string) => ({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    const quiz = found(
      await upsert(
        Assessment,
        { offeringId: offering._id, title: 'Outcomes quiz (seeded)' },
        {
          offeringId: offering._id,
          mode: 'quiz',
          title: 'Outcomes quiz (seeded)',
          opensAt: new Date(now.getTime() - 7 * 86_400_000),
          closesAt: new Date(now.getTime() - 6 * 86_400_000),
          status: 'results_published',
          createdBy: faculty1._id,
          maxMarks: 15,
          items: programming.cos.map((c) => ({
            _id: new Types.ObjectId(),
            type: 'text',
            prompt: doc(`Answer on ${c.code}: ${c.statement}`),
            maxMarks: 5,
            coIds: [c._id],
          })),
        },
      ),
      'the seeded outcomes quiz',
    );
    const reached = [15, 12, 9];
    await Promise.all([
      Submission.deleteMany({ assessmentId: quiz._id }),
      EndSemMark.deleteMany({ offeringId: offering._id }),
      Attainment.deleteMany({ offeringId: offering._id }),
      Survey.deleteMany({ offeringId: { $in: [offering._id, tracker._id] } }),
      SurveyResponse.deleteMany({ offeringId: { $in: [offering._id, tracker._id] } }),
    ]);
    const paperId = await storeOwnPaper(String(quiz._id));
    await Submission.insertMany(
      enrolled.map((s, i) => {
        const marks = quiz.items.map((_, q) => (i < reached[q] ? 4 : 2));
        return {
          assessmentId: quiz._id,
          offeringId: offering._id,
          studentId: s._id,
          attemptNo: 1,
          status: 'graded',
          startedAt: quiz.opensAt,
          deadlineAt: quiz.closesAt,
          submittedAt: quiz.opensAt,
          paperId,
          paper: quiz.items.map((item) => ({ _id: item._id })),
          scores: Object.fromEntries(quiz.items.map((item, q) => [String(item._id), { marks: marks[q], by: 'auto' }])),
          total: marks.reduce((sum, m) => sum + m, 0),
        };
      }),
    );
    const syncRunId = new Types.ObjectId();
    await EndSemMark.insertMany(
      enrolled.slice(0, -1).map((s, i) => ({
        offeringId: offering._id,
        studentId: s._id,
        externals: [
          { component: 'theory', marks: i < 13 ? 45 : 25, max: 60, absent: false },
          { component: 'practice', marks: i < 13 ? 35 : 20, max: 50, absent: false },
          { component: 'project', marks: i < 13 ? 35 : 25, max: 50, absent: false },
        ],
        source: 'csv',
        syncRunId,
        importedAt: now,
      })),
    );
    await recomputeAttainment(String(offering._id), now);
    const survey = await Survey.create({
      offeringId: tracker._id,
      cos: ethics.cos.map(({ _id, code, statement }) => ({ coId: _id, code, statement })),
      closesAt: found(surveyEnd(istDayKey(new Date(now.getTime() + 14 * 86_400_000)), now), 'the survey’s end'),
      openedBy: faculty2._id,
    });
    await SurveyResponse.insertMany(
      enrolled.slice(-6).map((s, i) => ({
        surveyId: survey._id,
        offeringId: tracker._id,
        studentId: s._id,
        ratings: survey.cos.map(({ coId }) => ({ coId, rating: 1 + (i % 3) })),
        answeredAt: now,
      })),
    );
  }

  // M10 (tests/e2e/people.spec.ts, home.spec.ts): DEMO1014 A has no classes, assessments or videos, so its engagement is
  // its study counters alone. Student 01–10 make five quiz attempts on each of the last five days and Student 11–20 one,
  // on one day, and the snapshot is written: half the class is high (100) and half low (10). Each e2e seed starts the
  // counters over.
  if (e2e) {
    const now = new Date();
    const trackerId = String(tracker._id);
    const roll = (
      await Membership.find({ userId: { $in: enrolled.map((s) => s._id) } }, { userId: 1, rollNo: 1 })
        .sort({ rollNo: 1 })
        .lean()
    ).map((m) => ({ _id: m.userId }));
    await EngagementDaily.deleteMany({ offeringId: tracker._id });
    await addEngagement(
      roll.flatMap((s, i) =>
        Array.from({ length: i < 10 ? 5 : 1 }, (_, day) => ({
          offeringId: trackerId,
          studentId: String(s._id),
          at: new Date(now.getTime() - (day + 1) * 86_400_000),
          inc: { quizAttempts: i < 10 ? 5 : 1 },
        })),
      ),
    );
    await snapshotEngagement(trackerId, now);
  }

  console.log(
    `Seeded ${e2e ? 'e2e fixtures' : 'development data'}: 2 departments, 2 programmes, ${e2e ? 6 : 5} courses, ` +
      `3 offerings, ${enrolled.length} students enrolled in DEMO1602, DEMO1014` +
      `${e2e ? '; the exams term 2025-EVEN with LAB0201; a published outcomes quiz and end-semester marks on DEMO1602; engagement on DEMO1014' : ''}` +
      `${passwordHash ? '; every account signs in with the seed password' : ''}.`,
  );
});

// M19 T7 (J6, J7; tests/e2e/workspaces.spec.ts): a second workspace with two people of the first in it: faculty1 teaches
// there and student01 takes its one course. Both used the university last.
const CLUB = 'evening-coding-club';
const clubPeople = await User.find(
  { email: { $in: ['faculty1@seed.example.test', 'faculty2@seed.example.test', 'student01@seed.example.test'] } },
  { name: 1, email: 1 },
).lean();
const clubPerson = (name: string) =>
  found(
    clubPeople.find((u) => u.email === `${name}@seed.example.test`),
    `account ${name}`,
  );
const runner = clubPerson('faculty2');
if (!(await Workspace.exists({ slug: CLUB }))) {
  await createWorkspaceFor(
    { id: String(runner._id), name: runner.name, email: 'faculty2@seed.example.test' },
    'Evening Coding Club',
    'institute',
  );
}
const club = found(await Workspace.findOne({ slug: CLUB }, { _id: 1 }).lean(), `workspace ${CLUB}`);
await withWorkspace(String(club._id), async () => {
  const teacher = clubPerson('faculty1');
  const student = clubPerson('student01');
  for (const [account, preset] of [
    [teacher, 'teacher'],
    [student, 'student'],
  ] as const) {
    const role = found(await Role.findOne({ preset }, { _id: 1 }).lean(), `role ${preset}`);
    const { _id: userId, name, email } = account;
    await upsert(Membership, { userId }, { userId, name, email, roleIds: [role._id], addedBy: runner._id });
  }
  await Membership.updateMany({}, { $set: { lastUsedAt: new Date('2026-07-01T00:00:00+05:30') } });
  const department = found(
    await upsert(Department, { code: 'CODE' }, { code: 'CODE', name: 'Coding' }),
    'department CODE',
  );
  const program = found(
    await upsert(
      Program,
      { code: 'EVENING' },
      { code: 'EVENING', name: 'Evening classes', departmentId: department._id, durationSemesters: 1 },
    ),
    'programme EVENING',
  );
  const intake = found(
    await upsert(
      Intake,
      { programId: program._id, startYear: 2026 },
      { programId: program._id, name: intakeName(program.code, 2026, 1), startYear: 2026, sections: ['A'] },
    ),
    'batch EVENING 2026',
  );
  const term = found(
    await upsert(
      Term,
      { code: '2026-27' },
      {
        code: '2026-27',
        name: 'Year 2026–27',
        academicYear: '2026-27',
        startsOn: new Date('2026-07-01T00:00:00+05:30'),
        endsOn: runsTo('2027-06-30'),
      },
    ),
    'term 2026-27',
  );
  const course = found(
    await upsert(
      Course,
      { code: 'CLUB101' },
      {
        code: 'CLUB101',
        title: 'Python for Beginners',
        credits: { theory: 0, practice: 0, project: 0 },
        status: 'active',
      },
    ),
    'course CLUB101',
  );
  const offering = found(
    await upsert(
      Offering,
      { courseId: course._id, termId: term._id, intakeId: intake._id, section: 'A' },
      {
        courseId: course._id,
        termId: term._id,
        intakeId: intake._id,
        section: 'A',
        programId: program._id,
        departmentId: department._id,
        category: 'skill',
        credits: course.credits,
        title: 'CLUB101 · Python for Beginners · 2026-27 · A',
        facultyIds: [teacher._id],
        status: 'active',
      },
    ),
    'offering CLUB101 A',
  );
  await upsert(
    Enrollment,
    { offeringId: offering._id, studentId: student._id },
    { offeringId: offering._id, studentId: student._id, status: 'active' },
  );
  console.log('Seeded Evening Coding Club: 1 course; faculty1 teaches and student01 learns there too.');
});

// M20b (TST-01, TST-04, TST-07; J1, J4, J6): a workspace that only runs tests, faculty1's own. Two groups, student01 in
// the morning one and student04 in the evening one; three mock tests in a published series given to the morning group:
// the first with its results out and one question put right, the second open for a week, the third next week.
// student02 stays a student of one school, as the sign-in of M19 J12 needs.
const MOCKS = 'sunday-mock-tests';
const maker = clubPerson('faculty1');
if (!(await Workspace.exists({ slug: MOCKS }))) {
  await createWorkspaceFor(
    { id: String(maker._id), name: maker.name, email: 'faculty1@seed.example.test' },
    'Sunday Mock Tests',
    'individual',
    String(maker._id),
    'tests',
  );
}
const mocks = found(await Workspace.findOne({ slug: MOCKS }, { _id: 1 }).lean(), `workspace ${MOCKS}`);
await withWorkspace(String(mocks._id), async () => {
  const DAY = 86_400_000;
  const studentRole = found(await Role.findOne({ preset: 'student' }, { _id: 1 }).lean(), 'role student');
  const taker = clubPerson('student01');
  const other = found(
    await User.findOne({ email: 'student04@seed.example.test' }, { name: 1, email: 1 }).lean(),
    'account student04',
  );
  const morning = found(
    await upsert(Group, { name: 'Morning batch' }, { name: 'Morning batch', createdBy: maker._id }),
    'group Morning batch',
  );
  const evening = found(
    await upsert(Group, { name: 'Evening batch' }, { name: 'Evening batch', createdBy: maker._id }),
    'group Evening batch',
  );
  for (const [account, group] of [
    [taker, morning],
    [other, evening],
  ] as const) {
    const { _id: userId, name, email } = account;
    await upsert(
      Membership,
      { userId },
      { userId, name, email, roleIds: [studentRole._id], groupIds: [group._id], addedBy: maker._id },
    );
  }
  // AC-M20b-04: faculty2 teaches here, to help with a test faculty1 made, and Anil Admin (seeded with a password only)
  // runs every test with them.
  const colleagues = await User.find(
    { email: { $in: ['faculty2@seed.example.test', 'admin@seed.example.test'] } },
    { name: 1, email: 1 },
  ).lean();
  for (const { _id: userId, name, email } of colleagues) {
    const preset = email === 'admin@seed.example.test' ? 'admin' : 'teacher';
    const role = found(await Role.findOne({ preset }, { _id: 1 }).lean(), `role ${preset}`);
    await upsert(Membership, { userId }, { userId, name, email, roleIds: [role._id], addedBy: maker._id });
  }
  // As in the club: the university stays the workspace everyone used last, where the other specs expect them.
  await Membership.updateMany({}, { $set: { lastUsedAt: new Date('2026-07-01T00:00:00+05:30') } });
  const question = (n: number) => {
    const [right, wrong] = [new Types.ObjectId(), new Types.ObjectId()];
    return {
      _id: new Types.ObjectId(),
      type: 'mcq',
      prompt: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Question ${n}` }] }] },
      maxMarks: 4,
      options: [
        { _id: right, text: 'The first option' },
        { _id: wrong, text: 'The second option' },
      ],
      answer: { optionId: right },
    };
  };
  const tests = [];
  // The first was on a Wednesday, whatever day it is today: the longest day beside the longest status, for a phone's walk.
  const wednesday = istDateToDate(istWeekStart(istDayKey(new Date()))).getTime() - 12 * DAY + 10 * 3_600_000;
  for (const [n, opensAt, openFor, status] of [
    [1, new Date(wednesday), 3 * 3_600_000, 'results_published'],
    [2, new Date(Date.now() - DAY), 7 * DAY, 'published'],
    [3, new Date(Date.now() + 7 * DAY), 3 * 3_600_000, 'published'],
  ] as const) {
    const title = `Mock Test ${n}`;
    tests.push(
      found(
        await upsert(
          Assessment,
          { offeringId: null, title },
          {
            offeringId: null,
            ownerIds: [maker._id],
            mode: 'written_test',
            title,
            opensAt,
            closesAt: new Date(opensAt.getTime() + openFor),
            durationMin: 60,
            status,
            maxMarks: 12,
            items: [1, 2, 3].map(question),
            createdBy: maker._id,
          },
        ),
        title,
      ),
    );
  }
  const series = found(
    await upsert(
      TestSeries,
      { title: 'Sunday Mock Tests 2027' },
      {
        title: 'Sunday Mock Tests 2027',
        line: 'A mock test every Sunday at ten.',
        testIds: tests.map((test) => test._id),
        givenTo: { groupIds: [morning._id] },
        status: 'published',
        createdBy: maker._id,
      },
    ),
    'the series of mock tests',
  );
  // The first test's second question had two right options, so everyone got its marks; student01 had picked the other.
  const [first] = tests;
  const [one, corrected, three] = first.items;
  if ((first.corrections ?? []).length === 0) {
    await Assessment.updateOne(
      { _id: first._id },
      {
        $push: {
          corrections: {
            itemId: corrected._id,
            kind: 'full',
            reason: 'Both options were right.',
            by: maker._id,
            at: new Date(),
          },
        },
      },
    );
  }
  if (!(await Submission.exists({ assessmentId: first._id, studentId: taker._id }))) {
    const pick = (item: typeof one, at: number) => ({ optionId: found(item.options?.[at], 'an option')._id });
    await Submission.create({
      assessmentId: first._id,
      offeringId: null,
      studentId: taker._id,
      attemptNo: 1,
      status: 'graded',
      startedAt: first.opensAt,
      deadlineAt: first.closesAt,
      submittedAt: first.opensAt,
      paperId: await storeOwnPaper(String(first._id)),
      paper: first.items.map((item) => ({ _id: item._id })),
      answers: {
        [String(one._id)]: pick(one, 0),
        [String(corrected._id)]: pick(corrected, 1),
        [String(three._id)]: pick(three, 1),
      },
      scores: {
        [String(one._id)]: { marks: 4, by: 'auto' },
        [String(corrected._id)]: { marks: 4, by: 'auto', was: { marks: 0, by: 'auto' } },
        [String(three._id)]: { marks: 0, by: 'auto' },
      },
      total: 8,
      // M27 (EXM-09): the third question answered again without a connection, for somebody to decide on.
      lateAnswers: {
        heardAt: first.opensAt,
        arrivedAt: new Date(first.opensAt.getTime() + 7 * 60_000),
        newestAt: new Date(first.opensAt.getTime() + 7 * 60_000),
        open: true,
        answers: { [String(three._id)]: { answer: pick(three, 0) } },
      },
    });
  }
  await seriesSummary({ seriesId: String(series._id) }, new Date());
  console.log(
    'Seeded Sunday Mock Tests: a workspace with only tests, 2 groups, 3 mock tests in a series, 1 question put right.',
  );
});
// M21 (T21; tests/e2e/store.spec.ts, ux.spec.ts): what selling needs before anything is sold (the seller, the
// grievance officer, the tax confirmed, the four policies), and a teacher's own workspace that sells. Asha Verma owns
// Asha Physics Classes: Physics Basics is published and has no page yet (J1 makes it); Motion in one dimension is free
// and on sale (J4); Waves and optics was bought twice three weeks ago, so two sales are due, and her bank account
// was saved long enough ago for a payout to go to it (J8). Kiran Rao teaches there and may not sell.
const SHOP = 'asha-physics-classes';
const DAY_MS = 86_400_000;
const shopPeople = [
  ['seller@seed.example.test', 'Asha Verma'],
  ['helper@seed.example.test', 'Kiran Rao'],
  ['buyer1@seed.example.test', 'Riya Das'],
  ['buyer2@seed.example.test', 'Imran Sheikh'],
] as const;
for (const [email, name] of shopPeople) {
  await User.updateOne(
    { email },
    { $setOnInsert: { name, email }, $set: passwordHash ? { passwordHash, status: 'active' } : { status: 'invited' } },
    { upsert: true },
  );
}
const shopPerson = async (email: (typeof shopPeople)[number][0]) =>
  found(await User.findOne({ email }, { name: 1, email: 1 }).lean(), `account ${email}`);
const asha = await shopPerson('seller@seed.example.test');
const policy = (title: string) => ({
  doc: {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: `[The ${title}, as the tests have it.]` }] }],
  },
  version: 1,
  updatedAt: new Date('2026-12-01T00:00:00+05:30'),
});
const office = { email: 'help@seed.example.test', phone: '+91 674 000 0000', address: 'Bhubaneswar 751024' };
for (const [key, value] of [
  ['seller', { ...office, legalName: BRAND.legal, state: 'OD', gstin: '21ABCDE1234F1Z5' }],
  ['grievance', { ...office, name: 'Anita Rao', designation: 'Grievance officer' }],
  ['tax', { sac: '999293', confirmed: true, confirmedOn: '2026-12-01' }],
  ['payoutTax', { confirmed: true, ratePct: 0 }],
  [
    'policies',
    {
      terms: policy('terms of use'),
      teachers: policy('teacher terms'),
      refunds: policy('refund policy'),
      privacy: policy('privacy policy'),
    },
  ],
] as const) {
  await upsert(PlatformSetting, { _id: key }, { _id: key, value, updatedBy: asha._id, updatedAt: new Date() });
}
if (!(await Workspace.exists({ slug: SHOP }))) {
  await createWorkspaceFor(
    { id: String(asha._id), name: asha.name, email: 'seller@seed.example.test' },
    'Asha Physics Classes',
  );
}
const shop = found(await Workspace.findOne({ slug: SHOP }, { _id: 1 }).lean(), `workspace ${SHOP}`);
await withWorkspace(String(shop._id), async () => {
  const helper = await shopPerson('helper@seed.example.test');
  const teacherRole = found(await Role.findOne({ preset: 'teacher' }, { _id: 1 }).lean(), 'role teacher');
  await upsert(
    Membership,
    { userId: helper._id },
    { userId: helper._id, name: helper.name, email: helper.email, roleIds: [teacherRole._id], addedBy: asha._id },
  );
  // A course as its teacher makes one here (M20): no catalogue behind it, one module, two short lessons.
  const course = async (title: string, lessons: string[]) => {
    const made = found(await upsert(Course, { title }, { title, status: 'active' }), `course ${title}`);
    const run = found(
      await upsert(
        Offering,
        { courseId: made._id },
        {
          courseId: made._id,
          title,
          category: 'skill',
          facultyIds: [asha._id],
          credits: { theory: 0, practice: 0, project: 0 },
          modules: [{ _id: new Types.ObjectId(), title: 'Module 1', order: 0 }],
          status: 'active',
          joinToken: randomBytes(18).toString('base64url'),
          joinOpen: true,
        },
      ),
      `run ${title}`,
    );
    const moduleId = found(run.modules[0], `module of ${title}`)._id;
    for (const [order, lesson] of lessons.entries()) {
      await upsert(
        Lesson,
        { offeringId: run._id, title: lesson },
        {
          offeringId: run._id,
          moduleId,
          order,
          kind: 'link',
          title: lesson,
          url: `https://example.org/${order + 1}`,
          published: true,
        },
      );
    }
    return { courseId: made._id, offeringId: run._id, title };
  };
  const onSale = (of: Awaited<ReturnType<typeof course>>, slug: string, price: number, summary: string) =>
    upsert(
      Listing,
      { itemId: of.courseId },
      {
        item: 'course',
        itemId: of.courseId,
        courseId: of.courseId,
        offeringId: of.offeringId,
        slug,
        title: of.title,
        summary,
        pricing: price === 0 ? 'free' : 'paid',
        price,
        status: 'published',
        publishedAt: new Date(Date.now() - 30 * DAY_MS),
        workspaceActive: true,
      },
    );
  await course('Physics Basics', ['What is motion?', 'Speed and velocity']);
  await onSale(
    await course('Motion in one dimension', ['A car on a straight road']),
    'motion-in-one-dimension',
    0,
    'Distance, time and speed, from the first idea.',
  );
  await onSale(
    await course('Waves and optics', ['What a wave carries']),
    'waves-and-optics',
    59_900,
    'Waves, light and lenses, with solved problems.',
  );
  // The page as the checkout reads it (lib/data/checkout.ts, which only the app can load).
  const sold = found(await Listing.findOne({ slug: 'waves-and-optics' }).lean(), 'page waves-and-optics');
  const page = {
    id: String(sold._id),
    item: sold.item,
    itemId: String(sold.itemId),
    offeringId: sold.offeringId ? String(sold.offeringId) : null,
    slug: sold.slug,
    title: sold.title,
    pricing: sold.pricing,
    price: sold.price,
    access: accessFrom(sold.access),
  };
  for (const [i, email] of (['buyer1@seed.example.test', 'buyer2@seed.example.test'] as const).entries()) {
    const buyer = await shopPerson(email);
    if (await Order.exists({ buyerId: buyer._id })) continue;
    const at = new Date(Date.now() - (21 - i) * DAY_MS);
    const order = await createOrder({
      page,
      buyer: { id: String(buyer._id), name: buyer.name, email, state: 'OD' },
      learnerId: String(buyer._id),
      coupon: null,
      consent: { terms: 1, refunds: 1, privacy: 1 },
      broughtAt: null,
      studentSince: null,
      now: at,
    });
    // As the gateway would have answered: its order, then the payment captured for it.
    const gatewayOrderId = `order_Seeded${i + 1}`;
    await Order.updateOne({ _id: order.id }, { $set: { 'gateway.orderId': gatewayOrderId } });
    await markPaid(
      order.id,
      {
        id: `pay_Seeded${i + 1}`,
        orderId: gatewayOrderId,
        amount: order.amount,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        fee: 1_414,
        tax: 216,
        error: null,
      },
      at,
    );
    await fulfilOrder(order.id, at);
  }
  // Sealed under PAYOUT_DETAILS_PASSWORD, which the app that reads it must share: without it there is no account,
  // and no payout to prepare.
  if (process.env.PAYOUT_DETAILS_PASSWORD && !(await PayoutAccount.exists({}))) {
    await savePayoutAccount(
      { holder: 'Asha Verma', ifsc: 'HDFC0001234', number: '50100123456789', pan: 'ABCPV1234F' },
      String(asha._id),
      new Date(Date.now() - 10 * DAY_MS),
    );
  }
  await Membership.updateMany({}, { $set: { lastUsedAt: new Date('2026-07-01T00:00:00+05:30') } });
  console.log('Seeded Asha Physics Classes: 3 courses, 2 of them on sale, 2 sales due for a payout.');
});
// M25 (tests/e2e/sites.spec.ts, ux.spec.ts): three small workspaces of one owner, each at a point of the own-domain
// add-on. Kaveri Coaching Centre has not asked for it: the tests take it from asking to a domain added. Nalanda
// Tutorials has it, and a domain that waits for its record. Sahyadri Institute's domain is connected, and one student
// learns there, who has finished its one course and holds its certificate. Each seed puts all three back to this. The domains end in `.example`, which nobody can own.
if (e2e) {
  const sitePeople = [
    ['domains@seed.example.test', 'Prakash Nair'],
    ['learner@seed.example.test', 'Tara Menon'],
  ] as const;
  for (const [email, name] of sitePeople) {
    await User.updateOne(
      { email },
      {
        $setOnInsert: { name, email },
        $set: passwordHash ? { passwordHash, status: 'active' } : { status: 'invited' },
      },
      { upsert: true },
    );
  }
  const sitePerson = async (email: (typeof sitePeople)[number][0]) =>
    found(await User.findOne({ email }, { name: 1, email: 1 }).lean(), `account ${email}`);
  const prakash = await sitePerson('domains@seed.example.test');
  const places = [
    ['kaveri-coaching-centre', 'Kaveri Coaching Centre', null],
    [
      'nalanda-tutorials',
      'Nalanda Tutorials',
      { host: 'learn.nalanda.example', token: '7f3c2a9b1d4e5f60', active: false },
    ],
    [
      'sahyadri-institute',
      'Sahyadri Institute',
      { host: 'learn.sahyadri.example', token: '9e27b6d0438a1c5f', active: true },
    ],
  ] as const;
  for (const [slug, name, domain] of places) {
    if (!(await Workspace.exists({ slug }))) {
      await createWorkspaceFor(
        { id: String(prakash._id), name: prakash.name, email: 'domains@seed.example.test' },
        name,
        'institute',
      );
    }
    const place = found(await Workspace.findOne({ slug }, { _id: 1 }).lean(), `workspace ${slug}`);
    await Workspace.updateOne(
      { _id: place._id },
      domain
        ? {
            // The connected one has meetings too, so that the walk of its student reads those screens for our name.
            $addToSet: { modules: { $each: domain.active ? ['site', 'live'] : ['site'] } },
            $set: { sitePaidUntil: new Date('2027-12-31T00:00:00+05:30'), domain: domain.active ? domain.host : null },
            $unset: { siteRequestedAt: 1 },
          }
        : { $pull: { modules: 'site' }, $set: { domain: null }, $unset: { siteRequestedAt: 1, sitePaidUntil: 1 } },
    );
    // A workspace asks once a day: the day's count goes too, or a second run of the tests could not ask. The key is
    // the limiter's own (`lib/rate-limit.ts`), which reads a request's headers and so cannot be loaded here.
    await nearRedis().del(`rl:site-request:${String(place._id)}:${Math.floor(Date.now() / DAY_MS)}`);
    await withWorkspace(String(place._id), async () => {
      await SiteDomain.deleteMany({});
      if (!domain) return;
      const at = new Date();
      await SiteDomain.create({
        host: domain.host,
        token: domain.token,
        createdBy: prakash._id,
        waitingSince: at,
        checkedAt: at,
        ...(domain.active
          ? { status: 'active', seenAt: at, activeAt: at }
          : {
              status: 'waiting',
              reason: `We have not found a record for ${domain.host} yet. A new record can take up to an hour to show.`,
            }),
      });
      if (!domain.active) return;
      const tara = await sitePerson('learner@seed.example.test');
      const student = found(await Role.findOne({ preset: 'student' }, { _id: 1 }).lean(), 'role student');
      await upsert(
        Membership,
        { userId: tara._id },
        { userId: tara._id, name: tara.name, email: tara.email, roleIds: [student._id], addedBy: prakash._id },
      );
      // The course she finished: its certificate's code is checked at the domain (SIT-06).
      const english = found(
        await upsert(Course, { title: 'Spoken English' }, { title: 'Spoken English', status: 'active' }),
        'course Spoken English',
      );
      const run = found(
        await upsert(
          Offering,
          { courseId: english._id },
          {
            courseId: english._id,
            title: 'Spoken English',
            category: 'skill',
            facultyIds: [prakash._id],
            credits: { theory: 0, practice: 0, project: 0 },
            modules: [{ _id: new Types.ObjectId(), title: 'Module 1', order: 0 }],
            status: 'active',
            joinToken: randomBytes(18).toString('base64url'),
            joinOpen: true,
          },
        ),
        'run Spoken English',
      );
      await upsert(
        Enrollment,
        { offeringId: run._id, studentId: tara._id },
        {
          offeringId: run._id,
          studentId: tara._id,
          completedAt: at,
          certificate: { code: 'SAHYA-DR234', issuedAt: at },
        },
      );
    });
  }
  await PlatformSetting.deleteOne({ _id: 'addon' });
  console.log('Seeded three workspaces for the own-domain add-on: one without it, one waiting, one connected.');
}

// Giving the two orders queued their invoices and marked screens as changed: both connections are let go, or this
// script would never end.
await Promise.all([computeQueue().close(), mailQueue().close()]);
await Promise.all([redis().quit(), nearRedis().quit()]);
await mongoose.disconnect();
