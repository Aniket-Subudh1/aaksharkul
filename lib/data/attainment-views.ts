import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId } from 'mongoose';
import { canAtRun, instructs, offeringAccess, scopeDepartments } from '@/lib/auth/access';
import { requireModule, requireOneOf } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { programmeAttainment, type BatchAttainment } from '@/lib/data/attainment';
import { termChoices } from '@/lib/data/terms';
import { db } from '@/lib/db';
import { overallOf, strayLinks, type OfferingAttainment, type OutcomeValue } from '@/lib/domain/attainment';
import { creditTotal } from '@/lib/domain/catalog';
import { examCredits, markingOf } from '@/lib/domain/marking';
import { Attainment } from '@/lib/models/attainment';
import { Intake } from '@/lib/models/intake';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { User } from '@/lib/models/user';
import type { SettingsValue } from '@/lib/schemas/settings';

type Config = Omit<SettingsValue<'attainment'>, 'surveyDays'>;

// M09 (T3, T4): the attainment records as the Outcomes tab and Reports › Attainment show them.

export type AttainmentRecord = Omit<OfferingAttainment, 'warnings' | 'outcomes'> & {
  config: Config;
  cells: { coId: string; outcome: string; level: number }[];
  // Those of the class's own programme, in its words. A course's map may link to another programme's too.
  outcomes: (OutcomeValue & { name: string; statement: string })[];
  // Whether the class has an exam: nobody waits for the marks of one that is not held.
  exam: boolean;
  // The class's survey these values rest on; null while it has none that is over.
  survey: { responses: number; enrolled: number; closedAt: Date } | null;
  warnings: string[];
  computedAt: Date;
  computedBy: string | null;
};
export type OfferingAttainmentView = { canRecompute: boolean; record: AttainmentRecord | null };

// T3 (CPP-09): a credit offering's attainment for whoever teaches or oversees it; a student gets none, and
// someone with no access to the offering a 404.
export async function getOfferingAttainment(offeringId: string): Promise<OfferingAttainmentView | null> {
  const viewer = await requireViewer('member');
  await requireModule('outcomes');
  const access = await offeringAccess(viewer, offeringId);
  if (access === 'learn') return null;
  const [offering, doc] = await Promise.all([
    Offering.findById(offeringId, { category: 1, credits: 1, policy: 1, programId: 1 }).lean(),
    Attainment.findOne({ offeringId }).lean(),
  ]);
  if (!offering || offering.category === 'skill') return null;
  const canRecompute = instructs(access);
  if (!doc) return { canRecompute, record: null };
  const [by, program] = await Promise.all([
    doc.computedBy ? User.findById(doc.computedBy, { name: 1 }).lean() : null,
    Program.findById(offering.programId, { outcomes: 1 }).lean(),
  ]);
  // The two shares it was worked out with; one that a release before wrote may lack them.
  const config = { ...doc.config, internalPct: doc.config.internalPct ?? 50, directPct: doc.config.directPct ?? 80 };
  const cells = doc.cells.map(({ coId, outcome, level }) => ({ coId: String(coId), outcome, level }));
  const linked = new Set(cells.map((cell) => cell.outcome));
  const own = program?.outcomes ?? [];
  const valueOf = new Map(doc.outcomes.map((one) => [one.code, one]));
  const stray = program
    ? strayLinks(
        [{ courseId: offeringId, cells }],
        own.map((one) => one.code),
      )
    : [];
  return {
    canRecompute,
    record: {
      config,
      cos: doc.cos.map((co) => ({
        coId: String(co.coId),
        code: co.code,
        statement: co.statement,
        cie: co.cie ?? null,
        value: co.value ?? null,
        met: co.met ?? null,
        indirect: co.indirect ?? null,
      })),
      see: doc.see ?? null,
      exam: creditTotal(examCredits(offering.credits, markingOf(offering))) > 0,
      cells,
      outcomes: own
        .filter((one) => linked.has(one.code))
        .map(({ code, name, statement }) => {
          const { value = null, indirect = null } = valueOf.get(code) ?? {};
          const overall = overallOf(value, indirect, config.directPct);
          return { code, name, statement: statement ?? '', direct: value, indirect, ...overall };
        }),
      survey: doc.survey ?? null,
      warnings: [...doc.warnings, ...stray],
      computedAt: doc.computedAt,
      computedBy: by?.name ?? null,
    },
  };
}

export type ProgramAttainment = BatchAttainment & {
  program: { id: string; code: string; name: string };
  // Whether the reader may open its classes, which their right to the reports does not give.
  opensClasses: boolean;
};

// Whoever reads the reports, and whoever sets the outcomes, each in their part of the university.
async function reader() {
  const { viewer, permission } = await requireOneOf(['reports.view', 'outcomes.manage']);
  await requireModule('outcomes');
  await db();
  return { viewer, departments: await scopeDepartments(viewer, permission) };
}

// T4 (M09 decision 4): a programme's attainment for one batch, in one term or every term, worked out from the
// courses' stored records when the report opens.
export async function getProgramAttainment(input: {
  programId: string;
  intakeId: string;
  termId?: string;
}): Promise<ProgramAttainment> {
  const { viewer, departments } = await reader();
  if (![input.programId, input.intakeId, input.termId ?? input.intakeId].every(isValidObjectId)) notFound();
  const program = await Program.findById(input.programId, { code: 1, name: 1, departmentId: 1, outcomes: 1 }).lean();
  if (!program) notFound();
  if (departments && !departments.some((id) => program.departmentId?.equals(id))) notFound();
  const { departmentId } = program;
  const [attainment, sees, runs] = await Promise.all([
    programmeAttainment(program, input.intakeId, input.termId),
    canAtRun(viewer, 'courses.view', { departmentId }),
    canAtRun(viewer, 'courses.manage', { departmentId }),
  ]);
  return {
    program: { id: String(program._id), code: program.code, name: program.name },
    opensClasses: sees || runs,
    ...attainment,
  };
}

export type AttainmentFilters = {
  programmes: { id: string; label: string }[];
  intakes: { id: string; label: string }[];
  terms: { id: string; label: string }[];
  programId: string | null;
  intakeId: string | null;
  // Null: every term.
  termId: string | null;
};

// T4 (mock-up A5): the report's choices — every programme for an admin, a head of department's own department's — and
// the chosen ones. An id that is not among them falls back to the first programme, its newest batch and every term.
export async function getAttainmentFilters(filter: {
  programId?: string;
  intakeId?: string;
  termId?: string;
}): Promise<AttainmentFilters> {
  const { departments } = await reader();
  const [programs, terms] = await Promise.all([
    !departments || departments.length > 0
      ? Program.find(departments ? { departmentId: { $in: departments } } : {}, { code: 1, name: 1 })
          .sort({ code: 1 })
          .limit(200)
          .lean()
      : [],
    termChoices(),
  ]);
  const program = programs.find((p) => String(p._id) === filter.programId) ?? programs.at(0);
  const intakes = program
    ? await Intake.find({ programId: program._id }, { name: 1 }).sort({ startYear: -1 }).limit(50).lean()
    : [];
  const intake = intakes.find((b) => String(b._id) === filter.intakeId) ?? intakes.at(0);
  const term = terms.options.find((t) => t.id === filter.termId);
  return {
    programmes: programs.map((p) => ({ id: String(p._id), label: `${p.code} · ${p.name}` })),
    intakes: intakes.map((b) => ({ id: String(b._id), label: b.name })),
    terms: terms.options,
    programId: program ? String(program._id) : null,
    intakeId: intake ? String(intake._id) : null,
    termId: term?.id ?? null,
  };
}
