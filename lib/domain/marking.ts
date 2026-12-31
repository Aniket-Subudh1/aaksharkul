import { componentsOf, type Credits } from '@/lib/domain/catalog';
import { COMPONENT_WORD, COMPONENTS, type Component } from '@/lib/schemas/exams';
import { KeptRules, type MarkingKind, type MarkingPart, type MarkingRules } from '@/lib/schemas/marking';

// M24 (UNI-09): which marking policy a class is marked by, and what a policy is made of.

// The classes a policy counts for: of batches that began in a year or later (null: all of them), of the programmes and
// of the courses it names (none: every one).
export type Covers = { fromYear: number | null; programIds: readonly string[]; courseIds: readonly string[] };
export type Class = { startYear: number; programId: string; courseId: string };

// One that names the course goes before one that names the programme, that before one for all, and then the one that
// begins last. Null: none covers it.
export function policyFor<P extends Covers>(policies: readonly P[], one: Class): P | null {
  const covers = (ids: readonly string[], id: string) => ids.length === 0 || ids.includes(id);
  const since = (policy: P) => policy.fromYear ?? 0;
  const byName = (a: readonly string[], b: readonly string[]) => Number(b.length > 0) - Number(a.length > 0);
  return (
    policies
      .filter(
        (policy) =>
          since(policy) <= one.startYear &&
          covers(policy.programIds, one.programId) &&
          covers(policy.courseIds, one.courseId),
      )
      .toSorted((a, b) => byName(a.courseIds, b.courseIds) || byName(a.programIds, b.programIds) || since(b) - since(a))
      .at(0) ?? null
  );
}

// Two policies nobody could choose between: from the same year, for a course and a programme that both name, or that
// neither does.
export function sameClasses(a: Covers, b: Covers): boolean {
  const meet = (one: readonly string[], other: readonly string[]) =>
    one.length === 0 || other.length === 0 ? one.length === other.length : one.some((id) => other.includes(id));
  return a.fromYear === b.fromYear && meet(a.programIds, b.programIds) && meet(a.courseIds, b.courseIds);
}

// The last year whose batches a policy counts for: a later one, for all the programmes and courses it names, takes over.
// Null: none does.
export function lastYearOf(policy: Covers, policies: readonly Covers[]): number | null {
  const within = (mine: readonly string[], all: readonly string[]) =>
    mine.length === 0 ? all.length === 0 : mine.every((id) => all.includes(id));
  const later = policies.flatMap(({ fromYear, programIds, courseIds }) =>
    fromYear !== null &&
    fromYear > (policy.fromYear ?? 0) &&
    within(policy.programIds, programIds) &&
    within(policy.courseIds, courseIds)
      ? [fromYear]
      : [],
  );
  return later.length > 0 ? Math.min(...later) - 1 : null;
}

// The rules a class is marked by, its own copy of them. Null: it has no marking policy yet, so it has no marks.
export const markingOf = (offering: { policy?: { rules?: unknown } | null }): MarkingRules | null =>
  offering.policy ? KeptRules.parse(offering.policy.rules) : null;

export type ClassPart = MarkingPart & { component: Component };

// Every part of a policy, or of those components alone that a course has credits in.
export const partsOf = (rules: MarkingRules, credits?: Credits): ClassPart[] =>
  (credits ? componentsOf(credits) : COMPONENTS).flatMap((component) =>
    rules[component].parts.map((part) => ({ ...part, component })),
  );

// The parts that a class's tests and assignments can count toward.
export const testParts = (rules: MarkingRules | null, credits: Credits): ClassPart[] =>
  rules ? partsOf(rules, credits).filter((part) => part.source === 'assessments') : [];

// Them as a teacher chooses one: the kind of teaching is said too where they are not all of one.
export function partChoices(parts: readonly ClassPart[]): { value: string; label: string }[] {
  const several = new Set(parts.map((part) => part.component)).size > 1;
  return parts.map(({ key, name, component }) => ({
    value: key,
    label: several ? `${name} (${COMPONENT_WORD[component]})` : name,
  }));
}

// What a review of a project is marked on: the class's own parts, and these where it has no marking policy.
type ReviewPart = Pick<MarkingPart, 'key' | 'name' | 'max'>;
const REVIEW_PARTS: readonly ReviewPart[] = [
  { key: 'projectRelevance', name: 'Relevance', max: 5 },
  { key: 'projectLiterature', name: 'Literature', max: 5 },
  { key: 'projectMethodology', name: 'Methodology', max: 10 },
  { key: 'projectAnalysis', name: 'Analysis and results', max: 10 },
  { key: 'projectInterpretation', name: 'Interpretation', max: 10 },
  { key: 'projectReport', name: 'Report', max: 10 },
];
export const reviewParts = (rules: MarkingRules | null): readonly ReviewPart[] =>
  rules ? rules.project.parts.filter((part) => part.source === 'reviews') : REVIEW_PARTS;

// The credits of a course that an exam is held for: all of them in a class without a marking policy.
export const examCredits = (credits: Credits, rules: MarkingRules | null): Credits => {
  const held = (component: Component) => (rules?.[component].externalMax === 0 ? 0 : credits[component]);
  return { theory: held('theory'), practice: held('practice'), project: held('project') };
};

// What the exam's paper is marked out of; 0: there is no exam.
export const paperOf = ({ externalMax, paperMax }: MarkingKind): number =>
  externalMax > 0 ? (paperMax ?? externalMax) : 0;
