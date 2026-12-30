'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh, updateTag } from 'next/cache';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { can, canAtRun, requireWhole, scopeDepartments } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { db, isDuplicateKey } from '@/lib/db';
import { DEFAULT_OUTCOME_TITLES, formatCredits, normalizeCode } from '@/lib/domain/catalog';
import {
  academicYearOf,
  importWords,
  intakeName,
  lineErrors,
  readCourses,
  readDepartments,
  readIntakes,
  readProgrammes,
  readTerms,
  type LineError,
} from '@/lib/domain/setup';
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
  AddProgrammeCourse,
  PasteLines,
  RemoveProgrammeCourse,
  SaveBaskets,
  SaveDepartment,
  SaveIntake,
  SaveProgram,
  SaveProgramOutcomes,
  SaveSchool,
  SaveTerm,
  SETUP_LINES,
} from '@/lib/schemas/structure';
import { workspaceInScope } from '@/lib/tenancy';

// The academic structure (UNI-01, M24 §6). Schools and terms belong to the whole university, a department to its school;
// someone limited to a part keeps the programmes of their departments, with their batches and courses. A programme
// outside that part is not found.

// A programme lists at most this many courses, and has at most this many baskets.
const MAX_CURRICULUM = 1000;
const MAX_BASKETS = 12;

// One record made or changed, with the line of the activity log that says by whom and what it was before. `write`
// answers the record made, or the one changed as it was.
async function keep(
  viewer: Viewer,
  {
    what,
    entity = what,
    id,
    after,
    taken,
  }: { what: string; entity?: string; id?: string; after: object; taken: string },
  write: (session: ClientSession) => Promise<{ _id: Types.ObjectId } | null>,
): Promise<string> {
  try {
    return await mongoose.connection.transaction(async (session) => {
      const record = await write(session);
      if (!record) throw new AppError('NOT_FOUND', `This ${what} is no longer here.`);
      const { _id, ...before } = record;
      const entry = { actorId: viewer.id, entity, entityId: String(_id), after };
      await writeAudit(
        id ? { ...entry, action: `${what}.updated`, before } : { ...entry, action: `${what}.created` },
        session,
      );
      return String(_id);
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new AppError('CONFLICT', taken);
    throw error;
  }
}

// The programme the viewer may change.
async function programOf(viewer: Viewer, programId: string) {
  const program = await Program.findById(programId).lean();
  if (!program || !(await canAtRun(viewer, 'structure.manage', { departmentId: program.departmentId }))) {
    throw new AppError('NOT_FOUND', 'Programme not found.');
  }
  return program;
}

// M14 (ROL-01): a school groups departments for its dean.
export const saveSchool = action({ input: SaveSchool, can: 'structure.manage' }, async ({ id, ...fields }, viewer) => {
  requireWhole(viewer, 'change its schools');
  await db();
  await keep(
    viewer,
    { what: 'school', id, after: fields, taken: `A school with code ${fields.code} already exists.` },
    async (session) =>
      id
        ? School.findOneAndUpdate(
            { _id: id },
            { $set: fields },
            { session, projection: { code: 1, name: 1, status: 1 } },
          ).lean()
        : (await School.create([fields], { session }))[0],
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
    const current = id ? await Department.findById(id, { schoolId: 1 }).lean() : null;
    if (id && !current) throw new AppError('NOT_FOUND', 'Department not found.');
    // Whoever keeps a school keeps its departments, and moves none into another or out of theirs.
    const schools = [fields.schoolId, ...(current ? [current.schoolId] : [])];
    if (!schools.every((school) => can(viewer, 'structure.manage', { schoolId: school ? String(school) : null }))) {
      requireWhole(viewer, 'change its departments');
    }
    if (schoolId && !(await School.exists({ _id: schoolId }))) {
      throw new AppError('VALIDATION', 'Choose an existing school.');
    }
    await keep(
      viewer,
      { what: 'department', id, after: fields, taken: `A department with code ${fields.code} already exists.` },
      async (session) =>
        id
          ? Department.findOneAndUpdate(
              { _id: id },
              { $set: fields },
              { session, projection: { code: 1, name: 1, status: 1, schoolId: 1 } },
            ).lean()
          : (await Department.create([fields], { session }))[0],
    );
    updateTag(cacheTags.structure(await workspaceInScope()));
    refresh();
  },
);

// A batch is called by its programme's code and the years it runs, so both follow a programme that changes.
async function renameIntakes(
  programId: Types.ObjectId | string,
  code: string,
  semesters: number,
  session: ClientSession,
) {
  const intakes = await Intake.find({ programId }, { startYear: 1 }).session(session).lean();
  await Intake.bulkWrite(
    intakes.map(({ _id, startYear }) => ({
      updateOne: { filter: { _id }, update: { $set: { name: intakeName(code, startYear, semesters) } } },
    })),
    { session },
  );
}

export const saveProgram = action({ input: SaveProgram, can: 'structure.manage' }, async ({ id, ...rest }, viewer) => {
  await db();
  const fields = { ...rest, departmentId: new Types.ObjectId(rest.departmentId) };
  if (id) await programOf(viewer, id);
  if (
    !(await Department.exists({ _id: fields.departmentId })) ||
    !(await canAtRun(viewer, 'structure.manage', { departmentId: fields.departmentId }))
  ) {
    throw new AppError('VALIDATION', 'Choose an existing department.');
  }
  const made = await keep(
    viewer,
    {
      ...{ what: 'programme', entity: 'program', id, after: fields },
      taken: `A programme with code ${fields.code} already exists.`,
    },
    async (session) => {
      if (!id) {
        const outcomeTitles = DEFAULT_OUTCOME_TITLES.map((o) => ({ ...o }));
        return (await Program.create([{ ...fields, outcomeTitles }], { session }))[0];
      }
      const before = await Program.findOneAndUpdate(
        { _id: id },
        { $set: fields },
        { session, projection: { code: 1, name: 1, departmentId: 1, durationSemesters: 1, status: 1 } },
      ).lean();
      // Classes copy the department; moving a programme that has them would leave those copies wrong.
      if (
        before?.departmentId &&
        !before.departmentId.equals(fields.departmentId) &&
        (await Offering.exists({ programId: id }).session(session))
      ) {
        throw new AppError('CONFLICT', 'This programme has classes, so it cannot move to another department.');
      }
      if (before && (before.code !== fields.code || before.durationSemesters !== fields.durationSemesters)) {
        await renameIntakes(id, fields.code, fields.durationSemesters, session);
      }
      return before;
    },
  );
  const workspaceId = await workspaceInScope();
  updateTag(cacheTags.catalog(workspaceId));
  updateTag(cacheTags.structure(workspaceId));
  if (!id) return { next: `/admin/programs/${made}` };
  refresh();
});

export const saveProgramOutcomes = action(
  { input: SaveProgramOutcomes, can: 'structure.manage' },
  async ({ programId, outcomeTitles }, viewer) => {
    await db();
    const program = await programOf(viewer, programId);
    const before = program.outcomeTitles.map(({ code, title }) => ({ code, title }));
    if (JSON.stringify(before) === JSON.stringify(outcomeTitles)) return;
    await mongoose.connection.transaction(async (session) => {
      await Program.updateOne({ _id: programId }, { $set: { outcomeTitles } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'programme.outcomes_changed',
          entity: 'program',
          entityId: programId,
          before,
          after: outcomeTitles,
        },
        session,
      );
    });
    refresh();
  },
);

// Basket rows keep their ids; a renamed basket takes its courses with it, and a basket that still lists courses
// cannot be removed.
export const saveBaskets = action(
  { input: SaveBaskets, can: 'structure.manage' },
  async ({ programId, baskets, removed }, viewer) => {
    await db();
    const program = await programOf(viewer, programId);
    const current = new Map(program.baskets.map((b) => [String(b._id), b]));
    if ([...removed, ...baskets.flatMap((b) => b.basketId ?? [])].some((id) => !current.has(id))) {
      throw new AppError('CONFLICT', 'The baskets changed while you were editing. Reload the page and try again.');
    }
    for (const id of removed) {
      const name = current.get(id)?.name;
      const listed = await CurriculumEntry.countDocuments({ programId, basket: name });
      if (listed > 0) {
        throw new AppError('CONFLICT', `${name} lists ${listed} course${listed === 1 ? '' : 's'}. Move them first.`);
      }
    }
    const renames = baskets.flatMap((b) => {
      const before = b.basketId ? current.get(b.basketId)?.name : undefined;
      return before && before !== b.name ? [{ from: before, to: b.name }] : [];
    });
    const next = baskets.map(({ basketId, ...b }) => ({
      _id: basketId ? new Types.ObjectId(basketId) : new Types.ObjectId(),
      ...b,
    }));
    await mongoose.connection.transaction(async (session) => {
      // Through a placeholder, so swapping two names never merges their courses.
      for (const [i, { from }] of renames.entries()) {
        await CurriculumEntry.updateMany(
          { programId, basket: from },
          { $set: { basket: `__renaming_${i}` } },
          { session },
        );
      }
      for (const [i, { to }] of renames.entries()) {
        await CurriculumEntry.updateMany(
          { programId, basket: `__renaming_${i}` },
          { $set: { basket: to } },
          { session },
        );
      }
      await Program.updateOne({ _id: programId }, { $set: { baskets: next } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'programme.curriculum_changed',
          entity: 'program',
          entityId: programId,
          before: { baskets: program.baskets.map((b) => b.name) },
          after: { baskets: next.map((b) => b.name), renamed: renames },
        },
        session,
      );
    });
    updateTag(cacheTags.catalog(await workspaceInScope()));
    refresh();
  },
);

export const addProgrammeCourse = action(
  { input: AddProgrammeCourse, can: 'structure.manage' },
  async ({ programId, code: typed, basket, semester = null }, viewer) => {
    const code = normalizeCode(typed);
    await db();
    const [program, course] = await Promise.all([
      programOf(viewer, programId),
      Course.findOne({ code }, { code: 1 }).lean(),
    ]);
    if (!course) {
      throw new AppError('VALIDATION', `There is no course ${code} in the catalogue.`, {
        code: ['Add the course to the catalogue first.'],
      });
    }
    if (basket && !program.baskets.some((b) => b.name === basket)) {
      throw new AppError('VALIDATION', `${basket} is not a basket of this programme.`);
    }
    if (
      !(await CurriculumEntry.exists({ programId, courseId: course._id })) &&
      (await CurriculumEntry.countDocuments({ programId })) >= MAX_CURRICULUM
    ) {
      throw new AppError('VALIDATION', `A programme lists at most ${MAX_CURRICULUM} courses.`);
    }
    await mongoose.connection.transaction(async (session) => {
      await CurriculumEntry.updateOne(
        { programId, courseId: course._id },
        { $set: { courseCode: course.code, basket: basket ?? null, semester } },
        { upsert: true, session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'programme.curriculum_changed',
          entity: 'program',
          entityId: programId,
          after: { added: course.code, basket: basket ?? null, semester },
        },
        session,
      );
    });
    updateTag(cacheTags.catalog(await workspaceInScope()));
    refresh();
  },
);

export const removeProgrammeCourse = action(
  { input: RemoveProgrammeCourse, can: 'structure.manage' },
  async ({ programId, courseId }, viewer) => {
    await db();
    await programOf(viewer, programId);
    const entry = await CurriculumEntry.findOne({ programId, courseId }, { courseCode: 1 }).lean();
    if (!entry) return;
    await mongoose.connection.transaction(async (session) => {
      await CurriculumEntry.deleteOne({ _id: entry._id }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'programme.curriculum_changed',
          entity: 'program',
          entityId: programId,
          after: { removed: entry.courseCode },
        },
        session,
      );
    });
    updateTag(cacheTags.catalog(await workspaceInScope()));
    refresh();
  },
);

export const saveIntake = action(
  { input: SaveIntake, can: 'structure.manage' },
  async ({ id, programId, startYear, sections, status }, viewer) => {
    await db();
    const program = await programOf(viewer, programId);
    if (!program.durationSemesters) {
      throw new AppError('VALIDATION', 'Say how many semesters the programme takes first, in Edit details.');
    }
    if (id) await sectionsLeft(id, sections);
    const name = intakeName(program.code, startYear, program.durationSemesters);
    const fields = { programId: new Types.ObjectId(programId), name, startYear, sections, status };
    await keep(
      viewer,
      { what: 'batch', id, after: fields, taken: `A batch starting in ${startYear} already exists.` },
      async (session) =>
        id
          ? Intake.findOneAndUpdate(
              { _id: id, programId },
              { $set: fields },
              { session, projection: { programId: 1, name: 1, startYear: 1, sections: 1, status: 1 } },
            ).lean()
          : (await Intake.create([fields], { session }))[0],
    );
    updateTag(cacheTags.structure(await workspaceInScope()));
    refresh();
  },
);

// A section with students or classes stays: they would be of a section that is not there.
async function sectionsLeft(intakeId: string, sections: string[]): Promise<void> {
  const current = await Intake.findById(intakeId, { sections: 1 }).lean();
  const gone = (current?.sections ?? []).filter((section) => !sections.includes(section));
  if (gone.length === 0) return;
  const filter = { intakeId, section: { $in: gone } };
  const used = await Promise.all([Membership.distinct('section', filter), Offering.distinct('section', filter)]);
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
  await keep(
    viewer,
    { what: 'term', id, after: fields, taken: `A term with code ${fields.code} already exists.` },
    async (session) =>
      id
        ? Term.findOneAndUpdate(
            { _id: id },
            { $set: fields },
            { session, projection: { code: 1, name: 1, academicYear: 1, startsOn: 1, endsOn: 1 } },
          ).lean()
        : (await Term.create([fields], { session }))[0],
  );
  updateTag(cacheTags.structure(await workspaceInScope()));
  refresh();
});

// --- M24 (UNI-01): the set-up, from the lists a university already has ---

// A line beside the record it names: what that is now (null: not here yet) and what the line makes of it.
type Line<V> = { code: string; from: V | null; to: V };

function tally<L extends Line<object>>(lines: L[]) {
  const written = lines.filter(({ from, to }) => !isDeepStrictEqual(from, to));
  const added = written.flatMap(({ code, from }) => (from ? [] : [code]));
  const changed = written.flatMap(({ code, from, to }) => (from ? [{ code, from, to }] : []));
  const same = lines.length - written.length;
  return { written, log: { added, changed, same }, counts: { added: added.length, changed: changed.length, same } };
}

// A step's lines are saved together or not at all, and every wrong line is said at once. One entry in the activity log
// names what was added and what was changed, from what. Answers what to tell the person.
async function addLines<L extends Line<object>>(
  viewer: Viewer,
  {
    step,
    words,
    errors,
    lines,
    more,
  }: {
    step: keyof typeof SETUP_LINES;
    words: readonly [string, string];
    errors: readonly LineError[];
    lines: L[];
    more?: object;
  },
  write: (written: L[], session: ClientSession) => Promise<unknown>,
): Promise<string> {
  if (errors.length > 0) {
    throw new AppError('VALIDATION', 'Nothing was added. Put these lines right, then add them again.', {
      text: lineErrors(errors),
    });
  }
  const { written, log, counts } = tally(lines);
  const workspaceId = await workspaceInScope();
  try {
    await mongoose.connection.transaction(async (session) => {
      await write(written, session);
      await writeAudit(
        {
          ...{ actorId: viewer.id, action: 'structure.imported', entity: 'workspace', entityId: workspaceId },
          after: { step, ...log, ...more },
        },
        session,
      );
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError('CONFLICT', 'Someone else added one of these just now. Add your lines again.');
  }
  updateTag(cacheTags.structure(workspaceId));
  updateTag(cacheTags.catalog(workspaceId));
  refresh();
  return importWords(words, counts);
}

// What is wrong with the lines beyond how they are written: with a department that is not here, for one.
const wrongLines = <L extends { line: number }>(lines: L[], wrong: (line: L) => string | null): LineError[] =>
  lines.flatMap((line) => {
    const message = wrong(line);
    return message ? [{ line: line.line, message }] : [];
  });

const byCode = <T extends { code?: string | null }>(records: T[]) => new Map(records.map((r) => [r.code, r]));
const upsert = <F, S>(filter: F, $set: S) => ({ updateOne: { filter, update: { $set }, upsert: true } });

export const addDepartments = action({ input: PasteLines, can: 'structure.manage' }, async ({ text }, viewer) => {
  requireWhole(viewer, 'add its departments');
  const { rows, errors } = readDepartments(text);
  await db();
  const departments = byCode(
    await Department.find({ code: { $in: rows.map((row) => row.code) } }, { code: 1, name: 1, schoolId: 1 }).lean(),
  );
  const named = [...new Set(rows.flatMap((row) => row.school?.code ?? []))];
  const schools = await School.find(
    { $or: [{ code: { $in: named } }, { _id: { $in: [...departments.values()].flatMap((d) => d.schoolId ?? []) } }] },
    { code: 1, name: 1 },
  ).lean();
  const schoolCode = new Map(schools.map((school) => [String(school._id), school.code]));
  const nameNow = new Map(schools.map((school) => [school.code, school.name]));
  // One line of a school says its name for the others.
  const nameSaid = new Map(rows.flatMap(({ school }) => (school?.name ? [[school.code, school.name]] : [])));
  const ofSchools = tally(
    named.map((code) => {
      const name = nameNow.get(code);
      return {
        ...{ code, line: rows.find((row) => row.school?.code === code)?.line ?? 0 },
        ...{ from: name ? { name } : null, to: { name: nameSaid.get(code) ?? name } },
      };
    }),
  );
  // Its name may be on a line that is wrong, so this is said once the others are right.
  const unnamed = wrongLines(errors.length > 0 ? [] : ofSchools.written, ({ code, to }) =>
    to.name ? null : `${code} is a new school. Write its name after its code.`,
  );
  const said = await addLines(
    viewer,
    {
      ...{ step: 'departments', words: ['department', 'departments'], errors: [...errors, ...unnamed] },
      lines: rows.map(({ code, name, school }) => {
        const before = departments.get(code);
        const now = before?.schoolId ? (schoolCode.get(String(before.schoolId)) ?? null) : null;
        // No school on the line leaves the one it has.
        return {
          code,
          from: before ? { name: before.name, school: now } : null,
          to: { name, school: school?.code ?? now },
        };
      }),
      more: { schools: ofSchools.log },
    },
    async (written, session) => {
      await School.bulkWrite(
        ofSchools.written.map(({ code, to }) => upsert({ code }, to)),
        { session },
      );
      const ids = byCode(
        await School.find({ code: { $in: written.flatMap(({ to }) => to.school ?? []) } }, { code: 1 })
          .session(session)
          .lean(),
      );
      await Department.bulkWrite(
        written.map(({ code, to }) => upsert({ code }, { name: to.name, schoolId: ids.get(to.school)?._id ?? null })),
        { session },
      );
    },
  );
  const { added, changed } = ofSchools.counts;
  return {
    message: added + changed > 0 ? `${said} ${importWords(['school', 'schools'], { added, changed, same: 0 })}` : said,
  };
});

export const addPrograms = action({ input: PasteLines, can: 'structure.manage' }, async ({ text }, viewer) => {
  const { rows, errors } = readProgrammes(text);
  await db();
  const programs = byCode(
    await Program.find(
      { code: { $in: rows.map((row) => row.code) } },
      { code: 1, name: 1, departmentId: 1, durationSemesters: 1 },
    ).lean(),
  );
  const here = [...programs.values()];
  const [departments, mine] = await Promise.all([
    Department.find(
      {
        $or: [
          { code: { $in: rows.map((row) => row.department) } },
          { _id: { $in: here.flatMap((p) => p.departmentId ?? []) } },
        ],
      },
      { code: 1 },
    ).lean(),
    scopeDepartments(viewer, 'structure.manage'),
  ]);
  const named = byCode(departments);
  const codeOf = new Map(departments.map((d) => [String(d._id), d.code]));
  const lines = rows.map(({ line, code, name, department, semesters }) => {
    const program = programs.get(code);
    const now = program?.departmentId ? (codeOf.get(String(program.departmentId)) ?? null) : null;
    const from = program ? { name: program.name, department: now, semesters: program.durationSemesters ?? null } : null;
    return { line, code, program, from, to: { name, department, semesters } };
  });
  const moving = lines.flatMap(({ program, from, to }) =>
    program && from?.department && from.department !== to.department ? [program._id] : [],
  );
  const taught = moving.length > 0 ? await Offering.distinct('programId', { programId: { $in: moving } }) : [];
  const theirs = (id: Types.ObjectId | null | undefined) => mine !== null && !mine.includes(String(id));
  const wrong = wrongLines(lines, ({ code, program, to }) => {
    const department = named.get(to.department);
    if (!department) return `There is no department ${to.department}. Add it under Departments first.`;
    if (theirs(department._id)) return `${to.department} is a department you do not look after.`;
    if (!program) return null;
    if (theirs(program.departmentId)) return `${code} is a programme of a department you do not look after.`;
    return taught.some((id) => id?.equals(program._id))
      ? `${code} has classes, so it cannot move to another department.`
      : null;
  });
  const message = await addLines(
    viewer,
    { step: 'programmes', words: ['programme', 'programmes'], errors: [...errors, ...wrong], lines },
    async (written, session) => {
      await Program.bulkWrite(
        written.map(({ code, to }) => ({
          updateOne: {
            filter: { code },
            update: {
              $set: { name: to.name, departmentId: named.get(to.department)?._id, durationSemesters: to.semesters },
              $setOnInsert: { outcomeTitles: DEFAULT_OUTCOME_TITLES.map((o) => ({ ...o })) },
            },
            upsert: true,
          },
        })),
        { session },
      );
      for (const { code, program, to } of written) {
        if (program && program.durationSemesters !== to.semesters) {
          await renameIntakes(program._id, code, to.semesters, session);
        }
      }
    },
  );
  return { message };
});

// The programmes that lines name, and what is wrong with naming this one: it is not here, or not the viewer's to keep.
async function programmesNamed(viewer: Viewer, codes: string[]) {
  const [programs, mine] = await Promise.all([
    Program.find({ code: { $in: codes } }, { code: 1, departmentId: 1, durationSemesters: 1, baskets: 1 }).lean(),
    scopeDepartments(viewer, 'structure.manage'),
  ]);
  const named = byCode(programs);
  return {
    named,
    wrong: (code: string): string | null => {
      const program = named.get(code);
      if (!program) return `There is no programme ${code}. Add it under Programmes first.`;
      if (mine && !mine.includes(String(program.departmentId))) {
        return `${code} is a programme of a department you do not look after.`;
      }
      return program.durationSemesters
        ? null
        : `Say how many semesters ${code} takes first: add it again under Programmes.`;
    },
  };
}

export const addIntakes = action({ input: PasteLines, can: 'structure.manage' }, async ({ text }, viewer) => {
  const { rows, errors } = readIntakes(text);
  await db();
  const { named, wrong } = await programmesNamed(
    viewer,
    rows.map((row) => row.programme),
  );
  const intakes = await Intake.find(
    { programId: { $in: [...named.values()].map((p) => p._id) }, startYear: { $in: rows.map((row) => row.startYear) } },
    { programId: 1, name: 1, startYear: 1, sections: 1 },
  ).lean();
  const lines = rows.map(({ line, programme, startYear, sections }) => {
    const program = named.get(programme);
    const intake = intakes.find((i) => i.startYear === startYear && program?._id.equals(i.programId));
    return {
      ...{ line, programme, programId: program?._id, startYear },
      code: `${programme} ${startYear}`,
      from: intake ? { name: intake.name, sections: intake.sections } : null,
      to: {
        name: intakeName(programme, startYear, program?.durationSemesters ?? 0),
        // A batch gains the sections it does not have; one is taken away in its own window, where its people are seen.
        sections: [...new Set([...(intake?.sections ?? []), ...sections])],
      },
    };
  });
  const refused = wrongLines(
    lines,
    ({ programme, to }) => wrong(programme) ?? (to.sections.length > 20 ? 'A batch has at most 20 sections.' : null),
  );
  const message = await addLines(
    viewer,
    { step: 'intakes', words: ['batch', 'batches'], errors: [...errors, ...refused], lines },
    (written, session) =>
      Intake.bulkWrite(
        written.map(({ programId, startYear, to }) => upsert({ programId, startYear }, to)),
        { session },
      ),
  );
  return { message };
});

export const addTerms = action({ input: PasteLines, can: 'structure.manage' }, async ({ text }, viewer) => {
  requireWhole(viewer, 'add its terms');
  const { rows, errors } = readTerms(text);
  await db();
  const terms = byCode(
    await Term.find(
      { code: { $in: rows.map((row) => row.code) } },
      { code: 1, name: 1, startsOn: 1, endsOn: 1 },
    ).lean(),
  );
  const message = await addLines(
    viewer,
    {
      ...{ step: 'terms', words: ['term', 'terms'], errors },
      lines: rows.map(({ code, name, startsOn, endsOn }) => {
        const term = terms.get(code);
        const from = term && { name: term.name, startsOn: istDayKey(term.startsOn), endsOn: istDayKey(term.endsOn) };
        return { code, from: from ?? null, to: { name, startsOn, endsOn } };
      }),
    },
    (written, session) =>
      Term.bulkWrite(
        written.map(({ code, to }) =>
          upsert(
            { code },
            {
              ...{ name: to.name, academicYear: academicYearOf(to.startsOn) },
              ...{ startsOn: istDateToDate(to.startsOn), endsOn: istDateToDate(to.endsOn) },
            },
          ),
        ),
        { session },
      ),
  );
  return { message };
});

// A line is a course in a programme's semester. One that is not in the catalogue yet is made there, by whoever may.
export const addCourses = action({ input: PasteLines, can: 'structure.manage' }, async ({ text }, viewer) => {
  const { rows, errors } = readCourses(text);
  await db();
  const [{ named, wrong }, courses] = await Promise.all([
    programmesNamed(
      viewer,
      rows.map((row) => row.programme),
    ),
    Course.find({ code: { $in: rows.map((row) => row.code) } }, { code: 1, title: 1, credits: 1, status: 1 }).lean(),
  ]);
  const catalogue = byCode(courses);
  const programs = [...named.values()];
  const inPrograms = { programId: { $in: programs.map((p) => p._id) } };
  const [entries, totals] = await Promise.all([
    CurriculumEntry.find(
      { ...inPrograms, courseId: { $in: courses.map((c) => c._id) } },
      { programId: 1, courseId: 1, semester: 1, basket: 1 },
    ).lean(),
    CurriculumEntry.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: inPrograms },
      { $group: { _id: '$programId', n: { $sum: 1 } } },
    ]),
  ]);
  const listed = new Map(entries.map((entry) => [`${String(entry.programId)} ${String(entry.courseId)}`, entry]));
  // Every basket of a programme by its name without capitals, those its lines bring included.
  const baskets = new Map(
    programs.map((program) => [program.code, new Map(program.baskets.map((b) => [b.name.toLowerCase(), b.name]))]),
  );
  for (const { programme, basket } of rows) {
    const known = baskets.get(programme);
    if (basket && known && !known.has(basket.toLowerCase())) known.set(basket.toLowerCase(), basket);
  }
  const lines = rows.map(({ line, code, programme, semester, basket }) => {
    const program = named.get(programme);
    const entry = listed.get(`${String(program?._id)} ${String(catalogue.get(code)?._id)}`);
    return {
      ...{ line, course: code, programme, programId: program?._id },
      code: `${code} in ${programme}`,
      from: entry ? { semester: entry.semester ?? null, basket: entry.basket ?? null } : null,
      to: {
        semester,
        // No basket on the line leaves the one it has.
        basket: basket ? (baskets.get(programme)?.get(basket.toLowerCase()) ?? null) : (entry?.basket ?? null),
      },
    };
  });
  const creates = viewer.permissions.has('courses.create');
  const plain = (title: string) => title.toLowerCase().replace(/\s+/g, ' ');
  const refused = wrongLines(rows, ({ code, title, credits, programme, semester }) => {
    const course = catalogue.get(code);
    const semesters = named.get(programme)?.durationSemesters ?? 0;
    const outside = wrong(programme);
    if (outside) return outside;
    if (semester > semesters) return `${programme} takes ${semesters} semesters.`;
    if (!course) return creates ? null : `${code} is not in the catalogue, and you cannot add courses to it.`;
    if (course.status === 'archived') return `${code} is archived in the catalogue. Put it back there first.`;
    if (plain(course.title) !== plain(title)) {
      return `${code} is called ${course.title} in the catalogue. Write that, or change it there first.`;
    }
    const kept = formatCredits(course.credits);
    return kept === formatCredits(credits)
      ? null
      : `${code} has ${kept} credits in the catalogue. Write those, or change them there first.`;
  });
  const tooMany = programs.flatMap(({ _id, code }) => {
    const total =
      (totals.find((row) => row._id.equals(_id))?.n ?? 0) +
      lines.filter(({ programme, from }) => programme === code && !from).length;
    const groups = baskets.get(code)?.size ?? 0;
    return [
      ...(total > MAX_CURRICULUM
        ? [`${code} would list ${total} courses; a programme lists at most ${MAX_CURRICULUM}.`]
        : []),
      ...(groups > MAX_BASKETS
        ? [`${code} would have ${groups} baskets; a programme has at most ${MAX_BASKETS}.`]
        : []),
    ].map((message) => ({ line: 0, message }));
  });
  const fresh = [...byCode(rows.toReversed()).values()].filter(({ code }) => !catalogue.has(code)).toReversed();
  const newBaskets = programs.flatMap(({ _id, code, baskets: before }) => {
    const names = [...(baskets.get(code)?.values() ?? [])].filter((name) => !before.some((b) => b.name === name));
    return names.length > 0 ? [{ _id, code, names }] : [];
  });
  const message = await addLines(
    viewer,
    {
      ...{ step: 'courses', words: ['course', 'courses'], errors: [...errors, ...refused, ...tooMany], lines },
      more: {
        catalogue: fresh.map(({ code }) => code),
        baskets: newBaskets.map(({ code, names }) => ({ code, names })),
      },
    },
    async (written, session) => {
      // As saveCourse does: whoever does not run every course coordinates those they add.
      const coordinatorId = can(viewer, 'courses.manage', {}) ? null : viewer.staffId;
      const made = await Course.insertMany(
        fresh.map(({ code, title, credits }) => ({ code, title, credits, status: 'active', coordinatorId })),
        { session },
      );
      // Students choose from a basket that a line brings, until someone says otherwise.
      for (const { _id, names } of newBaskets) {
        await Program.updateOne(
          { _id },
          { $push: { baskets: { $each: names.map((name) => ({ name, scope: 'choice' })) } } },
          { session },
        );
      }
      const ids = byCode([...courses, ...made]);
      await CurriculumEntry.bulkWrite(
        written.map(({ course, programId, to }) =>
          upsert({ programId, courseId: ids.get(course)?._id }, { courseCode: course, ...to }),
        ),
        { session },
      );
    },
  );
  return { message };
});
