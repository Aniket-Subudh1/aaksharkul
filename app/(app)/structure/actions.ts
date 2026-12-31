'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh, updateTag } from 'next/cache';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { can, canAtRun, requireWhole, scopeDepartments } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { viewerHas } from '@/lib/auth/modules';
import { cacheTags } from '@/lib/cache-tags';
import { db, isDuplicateKey } from '@/lib/db';
import { formatCredits, normalizeCode } from '@/lib/domain/catalog';
import { retitled } from '@/lib/domain/classes';
import { byOutcomeCode, nextCode, removable } from '@/lib/domain/outcomes';
import { academicYearOf, addedWords, intakeName, sectionNames, termCode } from '@/lib/domain/setup';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import {
  AddOutcome,
  EditOutcome,
  NBA_ENGINEERING_POS,
  OUTCOME_LIMITS,
  OutcomeRef,
  ProgramRef,
  type Outcome,
} from '@/lib/schemas/outcomes';
import type { Permission } from '@/lib/schemas/permissions';
import {
  AddCourses,
  AddDepartments,
  AddIntakes,
  AddPrograms,
  AddSchools,
  AddTerms,
  RemoveBasket,
  RemoveProgrammeCourse,
  SaveBasket,
  SaveDepartment,
  SaveIntake,
  SaveProgram,
  SaveProgrammeCourse,
  SaveSchool,
  SaveTerm,
} from '@/lib/schemas/structure';
import { workspaceInScope } from '@/lib/tenancy';

// The academic structure (UNI-01, M24 §6). Schools and terms belong to the whole university, a department to its school;
// someone limited to a part keeps the programmes of their departments, with their batches and courses. A programme
// outside that part is not found.

// A programme lists at most this many courses, and has at most this many baskets.
const MAX_CURRICULUM = 1000;
const MAX_BASKETS = 12;

// One record changed, with the line of the activity log that says by whom and what it was before: what `write` answers.
async function change(
  viewer: Viewer,
  {
    what,
    entity = what,
    id,
    after,
    taken,
  }: { what: string; entity?: string; id: string; after: object; taken: string },
  write: (session: ClientSession) => Promise<object | null>,
): Promise<void> {
  try {
    await mongoose.connection.transaction(async (session) => {
      const before = await write(session);
      if (!before) throw new AppError('NOT_FOUND', `This ${what} is no longer here.`);
      await writeAudit({ actorId: viewer.id, action: `${what}.updated`, entity, entityId: id, before, after }, session);
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new AppError('CONFLICT', taken);
    throw error;
  }
}

// The programme the viewer may change.
async function programOf(viewer: Viewer, programId: string, permission: Permission = 'structure.manage') {
  const program = await Program.findById(programId).lean();
  if (!program || !(await canAtRun(viewer, permission, { departmentId: program.departmentId }))) {
    throw new AppError('NOT_FOUND', 'Programme not found.');
  }
  return program;
}

// M14 (ROL-01): a school groups departments for its dean.
export const saveSchool = action({ input: SaveSchool, can: 'structure.manage' }, async ({ id, ...fields }, viewer) => {
  requireWhole(viewer, 'change its schools');
  await db();
  await change(
    viewer,
    { what: 'school', id, after: fields, taken: `A school with code ${fields.code} already exists.` },
    (session) =>
      School.findOneAndUpdate({ _id: id }, { $set: fields }, { session })
        .select({ _id: 0, code: 1, name: 1, status: 1 })
        .lean(),
  );
  updateTag(cacheTags.structure(await workspaceInScope()));
  refresh();
});

export const saveDepartment = action(
  { input: SaveDepartment, can: 'structure.manage' },
  async ({ id, schoolId, ...rest }, viewer) => {
    await db();
    // An empty choice takes the department out of its school.
    const fields = { ...rest, schoolId: schoolId ? new Types.ObjectId(schoolId) : null };
    const current = await Department.findById(id, { schoolId: 1 }).lean();
    if (!current) throw new AppError('NOT_FOUND', 'Department not found.');
    // Whoever keeps a school keeps its departments, and moves none into another or out of theirs.
    const schools = [fields.schoolId, current.schoolId];
    if (!schools.every((school) => can(viewer, 'structure.manage', { schoolId: school ? String(school) : null }))) {
      requireWhole(viewer, 'change its departments');
    }
    if (schoolId && !(await School.exists({ _id: schoolId }))) {
      throw new AppError('VALIDATION', 'Choose an existing school.');
    }
    await change(
      viewer,
      { what: 'department', id, after: fields, taken: `A department with code ${fields.code} already exists.` },
      (session) =>
        Department.findOneAndUpdate({ _id: id }, { $set: fields }, { session })
          .select({ _id: 0, code: 1, name: 1, status: 1, schoolId: 1 })
          .lean(),
    );
    updateTag(cacheTags.structure(await workspaceInScope()));
    refresh();
  },
);

// A batch is called by its programme's code and the years it runs, and its classes after it. A finished batch keeps the
// years it ran, and a closed class its title.
async function renameClasses(intakeId: Types.ObjectId, before: string, now: string, session: ClientSession) {
  const classes = await Offering.find({ intakeId, status: { $ne: 'completed' } }, { title: 1, section: 1 })
    .session(session)
    .lean();
  const renamed = classes.map(({ _id, title, section }) => ({
    updateOne: { filter: { _id }, update: { $set: { title: retitled(title, before, now, section ?? null) } } },
  }));
  await Offering.bulkWrite(renamed, { session });
}

async function renameIntakes(
  programId: string,
  before: string,
  { code, durationSemesters }: { code: string; durationSemesters: number },
  session: ClientSession,
) {
  const intakes = await Intake.find({ programId }, { name: 1, startYear: 1, status: 1 }).session(session).lean();
  for (const { _id, name, startYear, status } of intakes) {
    const now = status === 'active' ? intakeName(code, startYear, durationSemesters) : name.replace(before, code);
    if (now === name) continue;
    await Intake.updateOne({ _id }, { $set: { name: now } }, { session });
    await renameClasses(_id, name, now, session);
  }
}

export const saveProgram = action({ input: SaveProgram, can: 'structure.manage' }, async ({ id, ...rest }, viewer) => {
  await db();
  const fields = { ...rest, departmentId: new Types.ObjectId(rest.departmentId) };
  await programOf(viewer, id);
  if (
    !(await Department.exists({ _id: fields.departmentId })) ||
    !(await canAtRun(viewer, 'structure.manage', { departmentId: fields.departmentId }))
  ) {
    throw new AppError('VALIDATION', 'Choose an existing department.');
  }
  // A course beyond its last semester would be in none of them, and no class would be made of it.
  const beyond = await CurriculumEntry.countDocuments({ programId: id, semester: { $gt: fields.durationSemesters } });
  if (beyond > 0) {
    const [are, them] = beyond === 1 ? ['1 course is', 'it'] : [`${beyond} courses are`, 'them'];
    const message = `${are} in a later semester. Move ${them} first.`;
    throw new AppError('CONFLICT', message, { durationSemesters: [message] });
  }
  await change(
    viewer,
    {
      what: 'programme',
      entity: 'program',
      id,
      after: fields,
      taken: `A programme with code ${fields.code} already exists.`,
    },
    async (session) => {
      const before = await Program.findOneAndUpdate({ _id: id }, { $set: fields }, { session })
        .select({ _id: 0, code: 1, name: 1, departmentId: 1, durationSemesters: 1, status: 1 })
        .lean();
      // Classes copy the department; moving a programme that has them would leave those copies wrong.
      if (
        before?.departmentId &&
        !before.departmentId.equals(fields.departmentId) &&
        (await Offering.exists({ programId: id }).session(session))
      ) {
        throw new AppError('CONFLICT', 'This programme has classes, so it cannot move to another department.');
      }
      if (before && (before.code !== fields.code || before.durationSemesters !== fields.durationSemesters)) {
        await renameIntakes(id, before.code, fields, session);
      }
      return before;
    },
  );
  const workspaceId = await workspaceInScope();
  updateTag(cacheTags.catalog(workspaceId));
  updateTag(cacheTags.structure(workspaceId));
  refresh();
});

// A programme's outcomes with one change made to them, in one transaction with its line in the activity log: what two people
// change at once is changed one after the other.
async function changeOutcomes(viewer: Viewer, programId: string, change: (outcomes: Outcome[]) => Outcome[]) {
  await db();
  await programOf(viewer, programId, 'outcomes.manage');
  await mongoose.connection.transaction(async (session) => {
    const before = (await Program.findById(programId, { outcomes: 1 }, { session }).lean())?.outcomes ?? [];
    const outcomes = change(before);
    if (isDeepStrictEqual(outcomes, before)) return;
    await Program.updateOne({ _id: programId }, { $set: { outcomes } }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'programme.outcomes_changed',
        entity: 'program',
        entityId: programId,
        before,
        after: outcomes,
      },
      session,
    );
  });
  refresh();
}

export const addOutcome = action(
  { input: AddOutcome, can: 'outcomes.manage', module: ['structure', 'outcomes'] },
  async ({ programId, kind, name, statement }, viewer) => {
    await changeOutcomes(viewer, programId, (outcomes) => {
      const code = nextCode(outcomes, kind);
      if (!code) {
        const what = kind === 'po' ? 'programme outcomes' : 'programme-specific outcomes';
        throw new AppError('CONFLICT', `A programme has at most ${OUTCOME_LIMITS[kind]} ${what}.`);
      }
      return [...outcomes, { code, kind, name, statement }].sort((a, b) => byOutcomeCode(a.code, b.code));
    });
  },
);

export const startOutcomes = action(
  { input: ProgramRef, can: 'outcomes.manage', module: ['structure', 'outcomes'] },
  async ({ programId }, viewer) => {
    await changeOutcomes(viewer, programId, (outcomes) => {
      if (outcomes.some((one) => one.kind === 'po')) {
        throw new AppError('CONFLICT', 'This programme has outcomes already.');
      }
      return [...NBA_ENGINEERING_POS, ...outcomes];
    });
    return { message: `${NBA_ENGINEERING_POS.length} outcomes added.` };
  },
);

const outcomeOf = (outcomes: readonly Outcome[], code: string) => {
  if (!outcomes.some((one) => one.code === code)) {
    throw new AppError('NOT_FOUND', `This programme has no ${code} any more.`);
  }
};

export const editOutcome = action(
  { input: EditOutcome, can: 'outcomes.manage', module: ['structure', 'outcomes'] },
  async ({ programId, code, name, statement }, viewer) => {
    await changeOutcomes(viewer, programId, (outcomes) => {
      outcomeOf(outcomes, code);
      return outcomes.map((one) => (one.code === code ? { ...one, name, statement } : one));
    });
  },
);

export const removeOutcome = action(
  { input: OutcomeRef, can: 'outcomes.manage', module: ['structure', 'outcomes'] },
  async ({ programId, code }, viewer) => {
    await changeOutcomes(viewer, programId, (outcomes) => {
      outcomeOf(outcomes, code);
      if (!removable(outcomes, code)) throw new AppError('CONFLICT', 'Only the last PO or PSO can be removed.');
      return outcomes.filter((one) => one.code !== code);
    });
    return { message: `${code} removed.` };
  },
);

// One change to what a programme teaches, with its line in the activity log: what `write` answers, or no line for null.
async function changeCurriculum(
  viewer: Viewer,
  programId: string,
  write: (session: ClientSession) => Promise<{ before?: object; after: object } | null>,
): Promise<void> {
  await mongoose.connection.transaction(async (session) => {
    const line = await write(session);
    if (!line) return;
    const about = { action: 'programme.curriculum_changed', entity: 'program', entityId: programId };
    await writeAudit({ actorId: viewer.id, ...about, ...line }, session);
  });
  updateTag(cacheTags.catalog(await workspaceInScope()));
  refresh();
}

type Basket = { name: string; title?: string | null; scope?: string | null; minCredits?: number | null };
const factsOf = ({ name, title, scope, minCredits }: Basket) => ({ name, title, scope, minCredits });

// One basket made or changed, as the others are at that moment. A renamed one takes its courses with it.
export const saveBasket = action(
  { input: SaveBasket, can: 'structure.manage' },
  async ({ programId, basketId, name, title = null, scope = null, minCredits = null }, viewer) => {
    await db();
    await programOf(viewer, programId);
    const fields = { name, title, scope, minCredits };
    await changeCurriculum(viewer, programId, async (session) => {
      const { baskets = [] } = (await Program.findById(programId, { baskets: 1 }).session(session).lean()) ?? {};
      const current = baskets.find((one) => String(one._id) === basketId);
      if (basketId && !current) throw new AppError('NOT_FOUND', 'This basket is no longer here.');
      if (baskets.some((one) => one !== current && plain(one.name) === plain(name))) {
        const message = `${name} is here already. Give this one another name.`;
        throw new AppError('CONFLICT', message, { name: [message] });
      }
      if (!current && baskets.length >= MAX_BASKETS) {
        throw new AppError('VALIDATION', `A programme has at most ${MAX_BASKETS} baskets.`);
      }
      const next = current
        ? baskets.map((one) => (one === current ? { ...one, ...fields } : one))
        : [...baskets, fields];
      await Program.updateOne({ _id: programId }, { $set: { baskets: next } }, { session });
      if (current && current.name !== name) {
        await CurriculumEntry.updateMany({ programId, basket: current.name }, { $set: { basket: name } }, { session });
      }
      return { ...(current && { before: { basket: factsOf(current) } }), after: { basket: fields } };
    });
  },
);

// Only an empty one: its courses would be in a basket that is not there.
export const removeBasket = action(
  { input: RemoveBasket, can: 'structure.manage' },
  async ({ programId, basketId }, viewer) => {
    await db();
    await programOf(viewer, programId);
    await changeCurriculum(viewer, programId, async (session) => {
      const program = await Program.findById(programId, { baskets: 1 }).session(session).lean();
      const basket = program?.baskets.find((one) => String(one._id) === basketId);
      if (!basket) return null;
      const listed = await CurriculumEntry.countDocuments({ programId, basket: basket.name }).session(session);
      if (listed > 0) {
        const [courses, them] = listed === 1 ? ['1 course', 'it'] : [`${listed} courses`, 'them'];
        throw new AppError('CONFLICT', `${basket.name} lists ${courses}. Move ${them} first.`);
      }
      await Program.updateOne({ _id: programId }, { $pull: { baskets: { _id: basket._id } } }, { session });
      return { before: { basket: factsOf(basket) }, after: { removed: basket.name } };
    });
  },
);

// Where in a programme one of its courses goes.
async function placeOf(viewer: Viewer, programId: string, semester: number | null, basket: string | null) {
  const program = await programOf(viewer, programId);
  if (basket && !program.baskets.some((one) => one.name === basket)) {
    throw new AppError('VALIDATION', `${basket} is not a basket of this programme.`);
  }
  if (semester && semester > (program.durationSemesters ?? 0)) {
    const message = `${program.code} has no semester ${semester}.`;
    throw new AppError('VALIDATION', message, { semester: [message] });
  }
  return { semester, basket };
}

export const saveProgrammeCourse = action(
  { input: SaveProgrammeCourse, can: 'structure.manage' },
  async ({ programId, courseId, semester = null, basket = null }, viewer) => {
    await db();
    const place = await placeOf(viewer, programId, semester, basket);
    await changeCurriculum(viewer, programId, async (session) => {
      const before = await CurriculumEntry.findOneAndUpdate({ programId, courseId }, { $set: place }, { session })
        .select({ _id: 0, courseCode: 1, semester: 1, basket: 1 })
        .lean();
      if (!before) throw new AppError('NOT_FOUND', 'This course is no longer in the programme.');
      return { before, after: { courseCode: before.courseCode, ...place } };
    });
  },
);

// One taken out by mistake, put back where it was.
export const addProgrammeCourse = action(
  { input: SaveProgrammeCourse, can: 'structure.manage' },
  async ({ programId, courseId, semester = null, basket = null }, viewer) => {
    await db();
    const place = await placeOf(viewer, programId, semester, basket);
    const course = await Course.findById(courseId, { code: 1 }).lean();
    if (!course) throw new AppError('NOT_FOUND', 'This course is no longer in the catalogue.');
    await changeCurriculum(viewer, programId, async (session) => {
      const fields = { $set: { courseCode: course.code, ...place } };
      await CurriculumEntry.updateOne({ programId, courseId }, fields, { upsert: true, session });
      return { after: { added: course.code, ...place } };
    });
  },
);

export const removeProgrammeCourse = action(
  { input: RemoveProgrammeCourse, can: 'structure.manage' },
  async ({ programId, courseId }, viewer) => {
    await db();
    await programOf(viewer, programId);
    await changeCurriculum(viewer, programId, async (session) => {
      const entry = await CurriculumEntry.findOneAndDelete({ programId, courseId }, { session }).lean();
      return entry && { after: { removed: entry.courseCode } };
    });
  },
);

export const saveIntake = action(
  { input: SaveIntake, can: 'structure.manage' },
  async ({ id, programId, startYear, sections, status }, viewer) => {
    await db();
    const program = await programOf(viewer, programId);
    const current = await Intake.findOne({ _id: id, programId }, { name: 1, startYear: 1, sections: 1 }).lean();
    if (!current) throw new AppError('NOT_FOUND', 'This batch is no longer here.');
    if (!program.durationSemesters) {
      throw new AppError('VALIDATION', 'Say first how many semesters the programme takes, with Edit on its page.');
    }
    await stillUsed(
      id,
      current.sections.filter((section) => !sections.includes(section)),
    );
    const ran = status !== 'active' && startYear === current.startYear;
    const name = ran ? current.name : intakeName(program.code, startYear, program.durationSemesters);
    const fields = { programId: new Types.ObjectId(programId), name, startYear, sections, status };
    await change(
      viewer,
      { what: 'batch', id, after: fields, taken: `A batch starting in ${startYear} already exists.` },
      async (session) => {
        const before = await Intake.findOneAndUpdate({ _id: id, programId }, { $set: fields }, { session })
          .select({ _id: 0, programId: 1, name: 1, startYear: 1, sections: 1, status: 1 })
          .lean();
        if (before && before.name !== name) await renameClasses(new Types.ObjectId(id), before.name, name, session);
        return before;
      },
    );
    updateTag(cacheTags.structure(await workspaceInScope()));
    refresh();
  },
);

// A section with students, or with classes that are not closed, stays: they would be of a section that is not there.
async function stillUsed(intakeId: string, gone: string[]): Promise<void> {
  if (gone.length === 0) return;
  const filter = { intakeId, section: { $in: gone } };
  const used = await Promise.all([
    Membership.distinct('section', filter),
    Offering.distinct('section', { ...filter, status: { $ne: 'completed' } }),
  ]);
  const kept = gone.filter((section) => used.some((list) => list.includes(section)));
  if (kept.length === 0) return;
  const message = `${kept.join(', ')} ${kept.length === 1 ? 'has' : 'have'} students or classes. Move them first.`;
  throw new AppError('CONFLICT', message, { sections: [message] });
}

export const saveTerm = action({ input: SaveTerm, can: 'structure.manage' }, async ({ id, ...input }, viewer) => {
  requireWhole(viewer, 'change its terms');
  await db();
  const fields = {
    ...input,
    academicYear: academicYearOf(input.startsOn),
    startsOn: istDateToDate(input.startsOn),
    endsOn: istDateToDate(input.endsOn),
  };
  await change(
    viewer,
    { what: 'term', id, after: fields, taken: `A term with code ${fields.code} already exists.` },
    (session) =>
      Term.findOneAndUpdate({ _id: id }, { $set: fields }, { session })
        .select({ _id: 0, code: 1, name: 1, academicYear: 1, startsOn: 1, endsOn: 1 })
        .lean(),
  );
  updateTag(cacheTags.structure(await workspaceInScope()));
  refresh();
});

// --- M24 (UNI-01): what a university adds, several at a time ---

// What is wrong, by the name of the box it is said at.
type Wrong = Record<string, string[]>;
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const byCode = <T extends { code?: string | null }>(records: T[]) => new Map(records.map((r) => [r.code, r]));

// The rows whose record is not here yet, by their code, or by their `name`. One that is here just as its row says is
// only counted; a code that another record has, here or on a row above, is wrong.
function newRows<R extends { i: number; code?: string; name: string }, H>(
  rows: R[],
  here: Map<string | null | undefined, H>,
  {
    by = 'code',
    same,
    taken,
  }: { by?: 'code' | 'name'; same: (row: R, there: H) => boolean; taken: (there: H) => string },
) {
  const wrong: Wrong = {};
  const above = new Set<string>();
  const fresh = rows.filter((row) => {
    const written = row[by] ?? '';
    const key = by === 'name' ? plain(written) : written;
    const there = here.get(key);
    if (above.has(key)) wrong[`${by}_${row.i}`] = [`${written} is on a row above already.`];
    else if (there && !same(row, there)) wrong[`${by}_${row.i}`] = [taken(there)];
    above.add(key);
    return !there;
  });
  return { fresh, wrong, here: rows.length - fresh.length };
}

const MEANWHILE = 'Someone else added one of these just now. Press the button again.';

// All of a list is saved, or nothing, with one line in the activity log that names what was added.
async function addAll(
  viewer: Viewer,
  { step, words, wrong, added, here, more }: AddedRows,
  write: (session: ClientSession) => Promise<unknown>,
): Promise<{ message: string }> {
  if (Object.keys(wrong).length > 0) {
    throw new AppError('VALIDATION', 'Nothing is saved yet. Put the marked boxes right first.', wrong);
  }
  if (added.length > 0) {
    const workspaceId = await workspaceInScope();
    try {
      await mongoose.connection.transaction(async (session) => {
        await write(session);
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'structure.added',
            entity: 'workspace',
            entityId: workspaceId,
            after: { what: step, added, ...more },
          },
          session,
        );
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw new AppError('CONFLICT', MEANWHILE);
    }
    updateTag(cacheTags.structure(workspaceId));
    updateTag(cacheTags.catalog(workspaceId));
  }
  refresh();
  return { message: addedWords(words, added.length, here) };
}
type AddedRows = {
  step: 'schools' | 'departments' | 'programmes' | 'batches' | 'terms' | 'courses';
  words: readonly [string, string];
  wrong: Wrong;
  added: string[];
  // How many of the rows were here already.
  here: number;
  more?: object;
};
const codes = (rows: { code: string }[]) => rows.map((row) => row.code);

// M14 (ROL-01). Schools come before the departments they group, so the first ones go on to those.
export const addSchools = action({ input: AddSchools, can: 'structure.manage' }, async ({ rows }, viewer) => {
  requireWhole(viewer, 'add its schools');
  await db();
  const [schools, departments] = await Promise.all([
    School.find({ code: { $in: codes(rows) } }, { code: 1, name: 1 }).lean(),
    Department.exists({}),
  ]);
  const { fresh, wrong, here } = newRows(rows, byCode(schools), {
    same: (row, there) => plain(row.name) === plain(there.name),
    taken: (there) => `${there.code} is here already: ${there.name}. Give this one another code.`,
  });
  const said = await addAll(
    viewer,
    { step: 'schools', words: ['school', 'schools'], wrong, added: codes(fresh), here },
    (session) =>
      School.insertMany(
        fresh.map(({ code, name }) => ({ code, name })),
        { session },
      ),
  );
  return { ...said, ...(!departments && { next: '/structure?new=departments' }) };
});

export const addDepartments = action({ input: AddDepartments, can: 'structure.manage' }, async ({ rows }, viewer) => {
  requireWhole(viewer, 'add its departments');
  await db();
  const [departments, schools] = await Promise.all([
    Department.find({ code: { $in: codes(rows) } }, { code: 1, name: 1, schoolId: 1 }).lean(),
    School.find({ _id: { $in: rows.flatMap((row) => row.schoolId ?? []) }, status: 'active' }, { _id: 1 }).lean(),
  ]);
  const { fresh, wrong, here } = newRows(rows, byCode(departments), {
    same: (row, there) =>
      plain(row.name) === plain(there.name) && (row.schoolId ?? '') === String(there.schoolId ?? ''),
    taken: (there) =>
      `${there.code} is here already: ${there.name}. Give this one another code, or change that one on its own.`,
  });
  for (const { i, schoolId } of rows) {
    if (schoolId && !schools.some((school) => school._id.equals(schoolId))) {
      wrong[`schoolId_${i}`] = ['Choose the school again.'];
    }
  }
  return addAll(
    viewer,
    { step: 'departments', words: ['department', 'departments'], wrong, added: codes(fresh), here },
    (session) =>
      Department.insertMany(
        fresh.map(({ code, name, schoolId }) => ({ code, name, schoolId: schoolId ?? null })),
        { session },
      ),
  );
});

export const addPrograms = action({ input: AddPrograms, can: 'structure.manage' }, async ({ rows }, viewer) => {
  await db();
  const [programs, departments, mine] = await Promise.all([
    Program.find({ code: { $in: codes(rows) } }, { code: 1, name: 1, departmentId: 1, durationSemesters: 1 }).lean(),
    Department.distinct('_id', { _id: { $in: rows.map((row) => row.departmentId) }, status: 'active' }),
    scopeDepartments(viewer, 'structure.manage'),
  ]);
  const outcomes = viewerHas(viewer, 'outcomes');
  const { fresh, wrong, here } = newRows(rows, byCode(programs), {
    same: (row, there) =>
      plain(row.name) === plain(there.name) &&
      row.departmentId === String(there.departmentId) &&
      row.semesters === there.durationSemesters,
    // What another department has is not theirs to know.
    taken: (there) =>
      mine && !mine.includes(String(there.departmentId))
        ? `${there.code} is taken. Give this one another code.`
        : `${there.code} is here already: ${there.name}. Give this one another code, or change that one on its page.`,
  });
  const allowed = departments.map(String).filter((id) => !mine || mine.includes(id));
  for (const { i, departmentId } of rows) {
    if (!allowed.includes(departmentId)) wrong[`departmentId_${i}`] = ['Choose the department again.'];
  }
  return addAll(
    viewer,
    { step: 'programmes', words: ['programme', 'programmes'], wrong, added: codes(fresh), here },
    (session) =>
      Program.insertMany(
        fresh.map(({ code, name, departmentId, semesters, start }) => ({
          code,
          name,
          departmentId,
          durationSemesters: semesters,
          outcomes: outcomes && start === 'engineering' ? NBA_ENGINEERING_POS : [],
        })),
        { session },
      ),
  );
});

// Batches by how many sections each year has: they are named A, B, C…, and changed in the batch's own window.
export const addIntakes = action({ input: AddIntakes, can: 'structure.manage' }, async ({ batches }, viewer) => {
  await db();
  const mine = await scopeDepartments(viewer, 'structure.manage');
  const named = { $in: [...new Set(batches.map((batch) => batch.programId))] };
  const [programs, intakes] = await Promise.all([
    Program.find(
      { _id: named, status: 'active', ...(mine && { departmentId: { $in: mine } }) },
      { code: 1, durationSemesters: 1 },
    ).lean(),
    Intake.find({ programId: named }, { programId: 1, startYear: 1 }).lean(),
  ]);
  const wrong: Wrong = {};
  const fresh = batches.flatMap(({ box, programId, startYear, sections }) => {
    const program = programs.find((one) => one._id.equals(programId));
    if (!program?.durationSemesters) wrong[box] = ['Reload the page: this programme has changed.'];
    if (
      !program?.durationSemesters ||
      intakes.some((i) => i.programId.equals(programId) && i.startYear === startYear)
    ) {
      return [];
    }
    const name = intakeName(program.code, startYear, program.durationSemesters);
    return [{ programId: program._id, name, startYear, sections: sectionNames(sections) }];
  });
  return addAll(
    viewer,
    {
      step: 'batches',
      words: ['batch', 'batches'],
      wrong,
      here: batches.length - fresh.length,
      added: fresh.map(({ name, sections }) => [name, ...sections].join(' ')),
    },
    (session) => Intake.insertMany(fresh, { session }),
  );
});

// A term is told by its name; its short code is made from it (`termCode`).
export const addTerms = action({ input: AddTerms, can: 'structure.manage' }, async ({ rows }, viewer) => {
  requireWhole(viewer, 'add its terms');
  await db();
  // A university has a few terms a year.
  const terms = await Term.find({}, { code: 1, name: 1, startsOn: 1, endsOn: 1 }).limit(1000).lean();
  const { fresh, wrong, here } = newRows(rows, new Map(terms.map((term) => [plain(term.name), term])), {
    by: 'name',
    same: (row, there) => row.startsOn === istDayKey(there.startsOn) && row.endsOn === istDayKey(there.endsOn),
    taken: (there) => `${there.name} is here already, with other days. Change it on its own, or write another name.`,
  });
  const taken = new Set(terms.map((term) => term.code));
  const added = fresh.map((row) => {
    const code = termCode(row.name, row.startsOn, taken);
    taken.add(code);
    return { ...row, code };
  });
  return addAll(viewer, { step: 'terms', words: ['term', 'terms'], wrong, added: codes(added), here }, (session) =>
    Term.insertMany(
      added.map(({ code, name, startsOn, endsOn }) => ({
        code,
        name,
        academicYear: academicYearOf(startsOn),
        startsOn: istDateToDate(startsOn),
        endsOn: istDateToDate(endsOn),
      })),
      { session },
    ),
  );
});

// What one or several programmes teach in their semesters. A course the catalogue has keeps its title and credits; one
// it does not have is made there, by whoever may.
export const addCourses = action(
  { input: AddCourses, can: 'structure.manage' },
  async ({ programIds, group, rows: typed }, viewer) => {
    await db();
    const rows = typed.map((row) => ({ ...row, code: normalizeCode(row.code) }));
    const mine = await scopeDepartments(viewer, 'structure.manage');
    const [programs, courses] = await Promise.all([
      Program.find(
        { _id: { $in: programIds }, status: 'active', ...(mine && { departmentId: { $in: mine } }) },
        { code: 1, durationSemesters: 1, baskets: 1, updatedAt: 1 },
      ).lean(),
      Course.find({ code: { $in: codes(rows) } }, { code: 1, title: 1, credits: 1, status: 1 }).lean(),
    ]);
    if (programs.length < programIds.length) {
      throw new AppError('NOT_FOUND', 'One of these programmes is no longer in use. Reload the page.');
    }
    const catalogue = byCode(courses);
    const inPrograms = { programId: { $in: programs.map((p) => p._id) } };
    const [entries, totals] = await Promise.all([
      CurriculumEntry.find(
        { ...inPrograms, courseId: { $in: courses.map((c) => c._id) } },
        { programId: 1, courseCode: 1, semester: 1, basket: 1 },
      ).lean(),
      CurriculumEntry.aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: inPrograms },
        { $group: { _id: '$programId', n: { $sum: 1 } } },
      ]),
    ]);
    const creates = viewer.permissions.has('courses.create');
    const wrong: Wrong = {};
    const above = new Set<string>();
    for (const { i, code, title, semester, theory, practice, project } of rows) {
      const say = (box: string, words: string) => (wrong[`${box}_${i}`] ??= [words]);
      const course = catalogue.get(code);
      const written = [theory, practice, project].some((part) => part !== undefined);
      if (above.has(code)) say('code', `${code} is on a row above already.`);
      above.add(code);
      if (course?.status === 'archived') say('code', `${code} is archived in the catalogue. Put it back there first.`);
      else if (!course && !creates) say('code', `${code} is not in the catalogue, and you cannot add courses to it.`);
      else if (!course && !title) say('title', `${code} is not in the catalogue yet, so write what it is called.`);
      else if (course && title && plain(title) !== plain(course.title)) {
        say('title', `${code} is ${course.title} in the catalogue. Leave this empty, or give the course another code.`);
      }
      if (!course && creates && !written) say('theory', 'Write how many it has, or 0 if it has none.');
      if (
        course &&
        written &&
        formatCredits(course.credits) !== formatCredits(creditsOf({ theory, practice, project }))
      ) {
        say(
          'theory',
          `${code} has ${formatCredits(course.credits)} in the catalogue. Leave the credits empty to keep that.`,
        );
      }
      for (const program of programs) {
        const entry = entries.find((one) => one.courseCode === code && one.programId.equals(program._id));
        const semesters = program.durationSemesters;
        if (!semesters) {
          say('semester', `Say first how many semesters ${program.code} takes, with Edit on its page.`);
        } else if (semester > semesters) {
          say('semester', `${program.code} takes ${semesters === 1 ? '1 semester' : `${semesters} semesters`}.`);
        } else if (entry?.semester && entry.semester !== semester) {
          say('semester', `${code} is in semester ${entry.semester} of ${program.code} already.`);
        } else if (group && entry && (entry.basket ? plain(entry.basket) !== plain(group) : entry.semester)) {
          const where = entry.basket ? `in ${entry.basket} of` : 'one that everyone takes in';
          say('code', `${code} is ${where} ${program.code} already. Change it on the programme’s page first.`);
        }
      }
    }
    for (const { code, baskets } of programs) {
      const there = baskets.find((one) => group && plain(one.name) === plain(group));
      if (!there || there.scope === 'choice') continue;
      // Only a basket that students choose from makes an elective of its courses.
      wrong.group ??= [
        there.scope === 'core'
          ? `Everyone takes every course of ${there.name} in ${code}. Write another name, or none.`
          : `Say first that students choose from ${there.name}, under Baskets of ${code}, or write another name.`,
      ];
    }
    // A course listed without a semester gets it, with the basket if it is in none; one that has it stays as it is.
    const listings = programs.map((program) => {
      const listed = entries.filter((entry) => entry.programId.equals(program._id));
      const basket = program.baskets.find((b) => group && plain(b.name) === plain(group))?.name ?? group ?? null;
      const missing = rows.filter((row) => !listed.some((entry) => entry.courseCode === row.code && entry.semester));
      return {
        program,
        basket,
        missing,
        newBasket: group !== undefined && missing.length > 0 && !program.baskets.some((b) => b.name === basket),
        total:
          (totals.find((row) => row._id.equals(program._id))?.n ?? 0) +
          rows.filter((row) => !listed.some((entry) => entry.courseCode === row.code)).length,
      };
    });
    const over = listings.find(({ total }) => total > MAX_CURRICULUM);
    if (over) throw new AppError('VALIDATION', `${over.program.code} lists at most ${MAX_CURRICULUM} courses.`);
    const crowded = listings.find(({ program, newBasket }) => newBasket && program.baskets.length >= MAX_BASKETS);
    if (crowded) {
      throw new AppError('VALIDATION', `${crowded.program.code} has ${MAX_BASKETS} baskets already.`, {
        group: ['Write the name of one it has.'],
      });
    }
    const added = rows.filter((row) => listings.some(({ missing }) => missing.includes(row)));
    const fresh = rows.filter((row) => !catalogue.has(row.code));
    return addAll(
      viewer,
      {
        step: 'courses',
        words: ['course', 'courses'],
        wrong,
        here: rows.length - added.length,
        added: added.map(({ code, semester }) => `${code} in semester ${semester}`),
        more: { programmes: codes(programs), catalogue: codes(fresh), ...(group && { basket: group }) },
      },
      async (session) => {
        // As saveCourse does: whoever does not run every course coordinates those they add.
        const coordinatorId = can(viewer, 'courses.manage', {}) ? null : viewer.staffId;
        const made = await Course.insertMany(
          fresh.map(({ code, title, ...parts }) => ({
            code,
            title,
            credits: creditsOf(parts),
            status: 'active',
            coordinatorId,
          })),
          { session },
        );
        const ids = byCode([...courses, ...made]);
        for (const { program, basket, missing, newBasket } of listings) {
          if (newBasket) {
            // As the programme was read: two people at once would each make the basket.
            const { matchedCount } = await Program.updateOne(
              { _id: program._id, updatedAt: program.updatedAt },
              { $push: { baskets: { name: basket, scope: 'choice' } } },
              { session },
            );
            if (matchedCount === 0) throw new AppError('CONFLICT', MEANWHILE);
          }
          await CurriculumEntry.bulkWrite(
            missing.map(({ code, semester }) => ({
              updateOne: {
                // One that got a semester meanwhile is not found, and refused as it cannot be listed twice.
                filter: { programId: program._id, courseId: ids.get(code)?._id, semester: null },
                update: basket
                  ? { $set: { semester, basket }, $setOnInsert: { courseCode: code } }
                  : { $set: { semester }, $setOnInsert: { courseCode: code, basket } },
                upsert: true,
              },
            })),
            { session },
          );
        }
      },
    );
  },
);
const creditsOf = ({
  theory = 0,
  practice = 0,
  project = 0,
}: {
  theory?: number;
  practice?: number;
  project?: number;
}) => ({
  theory,
  practice,
  project,
});
