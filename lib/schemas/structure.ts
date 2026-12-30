import { z } from 'zod';
import { istDate, objectId, readRows } from '@/lib/schemas/common';
import { uploadedFiles } from '@/lib/schemas/uploads';

export const CATEGORIES = ['ugc', 'skill'] as const;
export const BLOOM_LEVELS = ['remember', 'understand', 'apply', 'analyse', 'evaluate', 'create'] as const;
// CO-PO-PSO maps use these fixed codes; each programme gives them its own titles (CPP-02, Q-08).
export const OUTCOME_CODES = [
  'PO1',
  'PO2',
  'PO3',
  'PO4',
  'PO5',
  'PO6',
  'PO7',
  'PO8',
  'PO9',
  'PO10',
  'PO11',
  'PO12',
  'PSO1',
  'PSO2',
  'PSO3',
] as const;
export const SESSION_KINDS = ['theory', 'practice', 'project'] as const;
export const BASKET_SCOPES = ['core', 'choice'] as const;
// Sizes of a catalogue course's content, shared by the editors' schemas and the model.
export const CATALOG_LIMITS = {
  objectives: 20,
  objective: 500,
  cos: 15,
  coStatement: 500,
  coMap: 225,
  modules: 20,
  moduleTitle: 200,
  moduleHours: 30,
  moduleTopics: 3000,
  practicals: 30,
  practical: 300,
  projects: 30,
  project: 300,
  textbooks: 20,
  references: 30,
  book: 500,
  // A session becomes a calendar row, whose topic holds 200 characters.
  sessions: 200,
  sessionTopic: 200,
} as const;

export const OFFERING_STATUSES = ['draft', 'active', 'completed'] as const;
// What a class still needs, in the order it is put right: Home's bars, and with a closed class how each one stands in
// the list of a term's classes.
export const OFFERING_NEEDS = ['no_teacher', 'draft', 'no_students', 'no_plan', 'ready'] as const;
export type OfferingNeed = (typeof OFFERING_NEEDS)[number];
export const CLASS_STATES = [...OFFERING_NEEDS, 'closed'] as const;
export type ClassState = (typeof CLASS_STATES)[number];
export const PROJECT_MODES = ['github', 'tracker'] as const;

// Form fields arrive as strings and an empty field is ''. These helpers turn that into "missing".
const text = (max: number) => z.string().trim().min(1, 'Required.').max(max, `Use at most ${max} characters.`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => v || undefined)
    .optional();
const code = (max: number) =>
  text(max)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, - or _.')
    .transform((v) => v.toUpperCase());
const blankToUndefined = (v: unknown) => (v === '' ? undefined : v);
const num = z.preprocess(blankToUndefined, z.coerce.number('Enter a number.'));
const optionalId = z.preprocess(blankToUndefined, objectId.optional());
const asRecord = (raw: unknown): Record<string, unknown> => z.record(z.string(), z.unknown()).safeParse(raw).data ?? {};
const lines = (v: string) =>
  v
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const unique = (items: readonly string[]) => new Set(items).size === items.length;
// A group of checkboxes with none ticked sends no field at all; that is an empty list, not a type error.
const noneChecked = (raw: unknown) => raw ?? [];

export const MAX_CSV_BYTES = 2_000_000;
export const csvFile = z
  .file('Choose a file.')
  .min(1, 'The file is empty.')
  .max(MAX_CSV_BYTES, 'This list is too long for one file. Split it into two.');

// A batch's sections, a name a line, kept in capitals.
export const MAX_SECTIONS = 20;
const SectionNames = z
  .string()
  .transform((v) => lines(v.toUpperCase()))
  .pipe(
    z
      .array(
        z
          .string()
          .max(10, 'A section’s name uses at most 10 characters.')
          .regex(/^\S+$/, 'A section’s name has no spaces, like A or A1.'),
      )
      .max(MAX_SECTIONS, `A batch has at most ${MAX_SECTIONS} sections.`)
      .refine(unique, 'Each section can appear once.'),
  );

// --- Departments, programs, batches, terms (M01 T4) ---

export const SaveDepartment = z.object({
  id: objectId,
  code: code(10),
  name: text(120),
  status: z.enum(['active', 'archived']),
  // M14 (ROL-01): optional; empty takes the department out of any school.
  schoolId: optionalId,
});

// M14 (ROL-01).
export const SaveSchool = z.object({
  id: objectId,
  code: code(10),
  name: text(120),
  status: z.enum(['active', 'archived']),
});

export const SaveProgram = z.object({
  id: objectId,
  code: code(20),
  name: text(160),
  departmentId: objectId,
  durationSemesters: num.pipe(z.number().int().min(1).max(12)),
  status: z.enum(['active', 'archived']),
});

// CPP-02 since M01b: the codes are fixed and the programme titles them; a box left empty shows the code itself.
export const SaveProgramOutcomes = z.preprocess(
  (raw) => {
    const r = asRecord(raw);
    return {
      programId: r.programId,
      outcomeTitles: OUTCOME_CODES.map((code) => ({ code, title: String(r[`title_${code}`] ?? '').trim() })).filter(
        (row) => row.title !== '',
      ),
    };
  },
  z.object({
    programId: objectId,
    outcomeTitles: z.array(
      z.object({
        code: z.enum(OUTCOME_CODES),
        title: z.string().max(200, 'Titles use at most 200 characters.'),
      }),
    ),
  }),
);

// Its name is worked out from the programme and the year (`intakeName`).
export const SaveIntake = z.object({
  id: objectId,
  programId: objectId,
  startYear: num.pipe(z.number().int().min(1990).max(2100)),
  sections: SectionNames,
  status: z.enum(['active', 'graduated']),
});

// Its academic year and its state (to come, running, over) follow from its days (`academicYearOf`, `termStatus`).
const termDays = { startsOn: istDate, endsOn: istDate };
const startsFirst = (t: { startsOn: string; endsOn: string }) => t.startsOn < t.endsOn;
const startsFirstWords = { message: 'The last day comes after the first.', path: ['endsOn'] };
export const SaveTerm = z
  .object({ id: objectId, code: code(20), name: text(80), ...termDays })
  .refine(startsFirst, startsFirstWords);

// M24 (UNI-01): new ones, several at a time, a row each (components/rows-input.tsx).
const rowsOf = <T extends z.ZodObject>(row: T) =>
  z.looseObject({}).transform((raw, ctx) => ({ rows: readRows(row, raw, ctx) }));
const whole = (least: number, most: number) => {
  const words = `Write a whole number from ${least} to ${most}.`;
  return z.coerce.number(words).refine((n) => Number.isInteger(n) && n >= least && n <= most, words);
};

export const AddSchools = rowsOf(z.object({ name: text(120), code: code(10) }));
export const AddDepartments = rowsOf(z.object({ name: text(120), code: code(10), schoolId: optionalId }));
export const AddPrograms = rowsOf(
  z.object({ name: text(160), code: code(20), departmentId: objectId, semesters: whole(1, 12) }),
);
export const AddTerms = rowsOf(z.object({ name: text(80), ...termDays }).refine(startsFirst, startsFirstWords));

// The boxes of a table that were filled in, each named by what it stands for; `named` reads the name.
const filledIn = (raw: Record<string, unknown>, named: RegExp) =>
  Object.keys(raw).flatMap((name) => {
    const key = named.exec(name);
    const value = String(raw[name]).trim();
    return key && value ? [{ name, key, value }] : [];
  });

// How many sections the students of a year have, by programme and the year they began: `sections_<programme>_<year>`.
export const AddIntakes = z.looseObject({}).transform((raw, ctx) => {
  const boxes = filledIn(raw, /^sections_([a-f\d]{24})_(20\d{2})$/);
  if (boxes.length === 0) ctx.addIssue({ code: 'custom', message: 'Say how many sections at least one year has.' });
  return {
    batches: boxes.map(({ name, key: [, programId, year], value }) => {
      const sections = whole(1, MAX_SECTIONS).safeParse(value);
      if (!sections.success) ctx.addIssue({ code: 'custom', path: [name], message: sections.error.issues[0].message });
      return { box: name, programId, startYear: Number(year), sections: sections.data ?? 0 };
    }),
  };
});

// --- Course catalogue (M01b) ---

// The code as typed; actions store `normalizeCode(code)` ("demo 1535" → "DEMO1535").
const courseCode = text(20).regex(/^(?=.*[A-Za-z0-9])[A-Za-z0-9 _-]+$/, 'Use letters and digits, such as CSE2101.');
const creditPart = num.pipe(
  z.number().min(0, 'Use 0 to 30.').max(30, 'Use 0 to 30.').multipleOf(0.5, 'Credits go in steps of 0.5.'),
);
const list = (maxItems: number, maxChars: number, what: string) =>
  z
    .string()
    .default('')
    .transform(lines)
    .pipe(
      z
        .array(z.string().max(maxChars, `Each ${what} uses at most ${maxChars} characters.`))
        .max(maxItems, `Use at most ${maxItems} lines.`),
    );
export const SaveCourse = z
  .object({
    id: objectId.optional(),
    code: courseCode,
    title: text(160),
    theory: creditPart,
    practice: creditPart,
    project: creditPart,
    status: z.enum(['draft', 'active', 'archived']),
  })
  .refine((c) => c.theory + c.practice + c.project <= 30, {
    message: 'A course has at most 30 credits in all.',
    path: ['project'],
  });

export const CourseRef = z.object({ courseId: objectId });

export const SaveObjectives = z.object({
  courseId: objectId,
  objectives: list(CATALOG_LIMITS.objectives, CATALOG_LIMITS.objective, 'objective'),
});

// One outcome at a time (M03b): its statement and up to three Bloom levels. The action gives a new one its code
// (CO7 after CO6, never reused); codes never change, so outcomes are not reordered.
const bloomPicks = z.preprocess(
  noneChecked,
  z
    .array(z.enum(BLOOM_LEVELS, 'Pick from the levels shown.'))
    .max(3, 'Pick at most three levels.')
    .refine(unique, 'Pick each level once.'),
);
const coFields = { courseId: objectId, statement: text(CATALOG_LIMITS.coStatement), 'bloom[]': bloomPicks };
export const AddCo = z.object(coFields);
export const UpdateCo = z.object({ ...coFields, coId: objectId });
export const CoRef = z.object({ courseId: objectId, coId: objectId });

const OUTCOME_CELL = new RegExp(`^[a-f\\d]{24}:(?:${OUTCOME_CODES.join('|')}):[123]$`);

// The CO–PO grid sends one `<coId>:<code>:<level>` per linked cell; a cleared grid sends none.
export const SaveCoMap = z.object({
  courseId: objectId,
  'cell[]': z.preprocess(
    noneChecked,
    z
      .array(z.string().regex(OUTCOME_CELL, 'Links go from a CO to PO1–PO12 or PSO1–PSO3 at level 1, 2 or 3.'))
      .max(CATALOG_LIMITS.coMap, `A course has at most ${CATALOG_LIMITS.coMap} links.`),
  ),
});

// "6" or "4+0+2" (theory + practice + project hours), as syllabi write them.
const HOURS = /^\d+(?:\.\d+)?(?:\s*\+\s*\d+(?:\.\d+)?){0,2}$/;

// One syllabus module (M03b); `moduleId` absent adds one at the end. Hours as syllabi write them.
export const SaveCourseModule = z.object({
  courseId: objectId,
  moduleId: optionalId,
  title: text(CATALOG_LIMITS.moduleTitle),
  hours: z
    .string()
    .default('')
    .transform((raw) => raw.replace(/\s+/g, ''))
    .refine((hours) => hours === '' || (HOURS.test(hours) && hours.length <= CATALOG_LIMITS.moduleHours), {
      message: 'Write hours as 6 or 4+0+2.',
    })
    .transform((hours) => hours || null),
  topics: z
    .string()
    .trim()
    .max(CATALOG_LIMITS.moduleTopics, `Use at most ${CATALOG_LIMITS.moduleTopics} characters.`)
    .default(''),
  practicals: list(CATALOG_LIMITS.practicals, CATALOG_LIMITS.practical, 'practical'),
});
export const CourseModuleRef = z.object({ courseId: objectId, moduleId: objectId });
export const ReorderCourseModules = z.object({
  courseId: objectId,
  'ids[]': z.array(objectId).min(1).max(CATALOG_LIMITS.modules),
});

// The official syllabus PDF, uploaded for this course by this person.
export const SetSyllabusFile = z.object({
  courseId: objectId,
  'syllabusFile[]': uploadedFiles(1).refine((files) => files.length === 1, 'Upload the PDF first.'),
});

export const SaveProjects = z.object({
  courseId: objectId,
  projects: list(CATALOG_LIMITS.projects, CATALOG_LIMITS.project, 'project'),
});

export const SaveBooks = z.object({
  courseId: objectId,
  textbooks: list(CATALOG_LIMITS.textbooks, CATALOG_LIMITS.book, 'book'),
  references: list(CATALOG_LIMITS.references, CATALOG_LIMITS.book, 'book'),
});

// One session per line; "Practice:" or "Project:" in front marks those sessions (parseSessionLines).
export const SaveSessionPlan = z.object({
  courseId: objectId,
  sessions: list(CATALOG_LIMITS.sessions, CATALOG_LIMITS.sessionTopic + 20, 'session'),
});

export const SetCoordinator = z.object({ courseId: objectId, coordinatorId: optionalId });

// --- Programme curriculum (M01b) ---

const halfCredits = num.pipe(
  z.number().min(0, 'Use 0 to 300.').max(300, 'Use 0 to 300.').multipleOf(0.5, 'Credits go in steps of 0.5.'),
);
// One basket; without its id a new one.
export const SaveBasket = z.object({
  programId: objectId,
  basketId: optionalId,
  name: text(60),
  title: optionalText(120),
  scope: z.preprocess(blankToUndefined, z.enum(BASKET_SCOPES).optional()),
  minCredits: z.preprocess(blankToUndefined, halfCredits.optional()),
});
export const RemoveBasket = z.object({ programId: objectId, basketId: objectId });

export const RemoveProgrammeCourse = z.object({ programId: objectId, courseId: objectId });
export const SaveProgrammeCourse = RemoveProgrammeCourse.extend({
  // M24 (UNI-10): when a batch takes it; a term's classes are made from it.
  semester: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(12).optional()),
  basket: optionalText(60),
});

// M24 (UNI-10): the courses of a programme's semesters, a row each. The catalogue knows the title and the credits of one
// it has, so its code is enough.
const blankCredit = z.preprocess(blankToUndefined, creditPart.optional());
const CourseRow = z
  .object({
    semester: whole(1, 12),
    code: courseCode,
    title: z.string().max(160, 'Use at most 160 characters.'),
    theory: blankCredit,
    practice: blankCredit,
    project: blankCredit,
  })
  .refine((c) => (c.theory ?? 0) + (c.practice ?? 0) + (c.project ?? 0) <= 30, {
    message: 'A course has at most 30 credits in all.',
    path: ['project'],
  });
export const AddCourses = z
  .looseObject({
    programId: objectId,
    // Other programmes whose students take them too, in the same semesters.
    'alsoIds[]': z.preprocess(noneChecked, z.array(objectId).max(50, 'Choose up to 50 programmes.')),
    // The basket they are in, where students choose from them.
    group: optionalText(60),
  })
  .transform((raw, ctx) => ({
    programIds: [...new Set([raw.programId, ...raw['alsoIds[]']])],
    group: raw.group,
    rows: readRows(CourseRow, raw, ctx),
  }));

// --- Offerings and enrollment (M01 T7, M01b) ---

// Faculty are ticked by name (`faculty[]`) or, from other departments, typed as emails; 1–5 in all.
const facultyPicks = {
  'faculty[]': z.preprocess(noneChecked, z.array(objectId).max(5, 'Choose at most 5 teachers.')),
  otherFaculty: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.email('Every entry must be an email address.')).max(5, 'Choose at most 5 teachers.')),
};
const oneToFive = (f: { 'faculty[]': string[]; otherFaculty: string[] }) =>
  f['faculty[]'].length + f.otherFaculty.length >= 1 && f['faculty[]'].length + f.otherFaculty.length <= 5;
const facultyMessage = { message: 'Choose 1 to 5 teachers.', path: ['faculty[]'] };

// One offering per ticked section; "*" is the whole batch (a batch without sections, or all of it at once).
export const CreateOfferings = z
  .object({
    intakeId: objectId,
    courseId: objectId,
    termId: objectId,
    'sections[]': z.preprocess(
      noneChecked,
      z
        .array(z.string().trim().min(1).max(10))
        .min(1, 'Tick at least one section.')
        .max(20)
        .refine(unique, 'Each section can appear once.'),
    ),
    ...facultyPicks,
    projectMode: z.preprocess(blankToUndefined, z.enum(PROJECT_MODES).optional()),
    // M24: its students choose this course, so nobody is added with the section.
    elective: z.stringbool().default(false),
  })
  .refine(oneToFive, facultyMessage)
  .refine((o) => !o['sections[]'].includes('*') || o['sections[]'].length === 1, {
    message: 'Choose the whole batch or sections, not both.',
    path: ['sections[]'],
  });

export const UpdateOfferingFaculty = z
  .object({ offeringId: objectId, ...facultyPicks })
  .refine(oneToFive, facultyMessage);
export const SetOfferingStatus = z.object({ offeringId: objectId, status: z.enum(['active', 'completed']) });

// M24: the batches that study at once, more than any university has.
export const MAX_TERM_BATCHES = 1_000;
export const TermRef = z.object({ termId: objectId });
// UNI-10: a term's classes, all at once. Making them takes the semester each batch is in, one `<batch>:<semester>` a
// batch; one that sits the term out sends nothing.
export const MakeTermClasses = z.object({
  termId: objectId,
  'batches[]': z.preprocess(
    noneChecked,
    z
      .array(z.string().regex(/^[a-f\d]{24}:([1-9]|1[0-2])$/, 'Choose the semester again.'))
      .min(1, 'Choose the semester of at least one batch.')
      .max(MAX_TERM_BATCHES, `Make the classes of up to ${MAX_TERM_BATCHES} batches at a time.`)
      .transform((picks) => picks.map((pick) => ({ intakeId: pick.slice(0, 24), semester: Number(pick.slice(25)) })))
      .refine((picks) => unique(picks.map((pick) => pick.intakeId)), 'Each batch can appear once.'),
  ),
});
export const SetTermStatus = z.object({ termId: objectId, status: z.enum(['active', 'completed']) });
// The classes of a term that get their teacher, each in a box of its own: `teacher_<class>`.
export const SetTeachers = z.looseObject({ termId: objectId }).transform((raw, ctx) => {
  const boxes = filledIn(raw, /^teacher_([a-f\d]{24})$/).slice(0, 2_000);
  if (boxes.length === 0) ctx.addIssue({ code: 'custom', message: 'Choose a teacher for at least one class.' });
  return {
    termId: raw.termId,
    given: boxes.map(({ name, key: [, offeringId], value }) => {
      const teacher = objectId.safeParse(value);
      if (!teacher.success) ctx.addIssue({ code: 'custom', path: [name], message: 'Choose the teacher again.' });
      return { box: name, offeringId, userId: teacher.data ?? '' };
    }),
  };
});

export const ChangeEnrollments = z.object({ offeringId: objectId, file: csvFile });
// A-83 (M03b): one offering holds at most this many enrolments, active and dropped together, so a roster search reads a
// bounded set of students.
export const MAX_ENROLLMENTS = 1000;
export const ENROLMENT_STATUSES = ['active', 'dropped'] as const;
// M23 (INS-01): the same for a run of a workspace with no module that reads a whole class (`enrolmentLimit`).
export const MAX_RUN_STUDENTS = 50_000;
// One student dropped, or added again, from the roster.
export const SetEnrollmentStatus = z.object({
  offeringId: objectId,
  enrollmentId: objectId,
  status: z.enum(ENROLMENT_STATUSES),
});

// M03b: the class's cover picture, uploaded as offering-cover.
export const SetOfferingCover = z.object({
  offeringId: objectId,
  'cover[]': uploadedFiles(1).refine((files) => files.length === 1, 'Upload a picture first.'),
});
export const OfferingRef = z.object({ offeringId: objectId });

// M14 (ROL-04): an offering's teaching assistants, by faculty account; at most this many.
export const MAX_ASSISTANTS = 10;
export const SetOfferingAssistants = z.object({
  offeringId: objectId,
  'assistants[]': z.preprocess(
    (v) => (v === undefined ? [] : v),
    z.array(objectId).max(MAX_ASSISTANTS, `Choose at most ${MAX_ASSISTANTS} teaching assistants.`),
  ),
});

// --- CSV rows. Messages are shown to the admin next to "Row N:". ---

const csvText = (max: number, message: string) => z.string().trim().min(1, message).max(max, message);

export const EnrollmentCsvRow = z.object({
  rollNo: csvText(30, 'Roll number is required.'),
  action: z.enum(['add', 'drop'], 'Action must be add or drop.'),
});
export type EnrollmentCsvRow = z.infer<typeof EnrollmentCsvRow>;

// "Start from the course's session plan" (M01b): the first class date and the weekdays classes are held on.
export const FillCalendar = z.object({
  offeringId: objectId,
  firstDay: istDate,
  'weekdays[]': z.preprocess(
    noneChecked,
    z
      .array(z.coerce.number().int().min(0).max(6))
      .min(1, 'Tick at least one day.')
      .refine((days) => new Set(days).size === days.length),
  ),
  replace: z.stringbool().default(false),
});
