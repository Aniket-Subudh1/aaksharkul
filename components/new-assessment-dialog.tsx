import { createAssessment } from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { createTest } from '@/app/(app)/tests/actions';
import { Field } from '@/components/action-form';
import { Choice, type Option } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { Input } from '@/components/ui/input';
import { WindowFields } from '@/components/window-fields';
import { modeOn } from '@/lib/domain/modules';
import { MODE_LABEL } from '@/lib/format';
import { ASSESSMENT_MODES, type AssessmentMode } from '@/lib/schemas/assessment';
import type { ModuleKey } from '@/lib/schemas/modules';

export const MODE_ICON: Record<AssessmentMode, PageIconName> = {
  quiz: 'quiz',
  written_test: 'evaluation',
  assignment: 'assignment',
  learning_record: 'books',
  lab_record: 'lab',
  coding_test: 'code',
  lab_test: 'labtest',
  coding_competition: 'trophy',
};

const MODE_HINT: Record<AssessmentMode, string> = {
  quiz: 'Short and timed. Marked automatically. Up to 3 attempts.',
  written_test: 'Timed, one attempt. Typed or uploaded answers you mark.',
  assignment: 'Untimed. Students type or upload by a deadline.',
  learning_record: 'A theory course’s record, for a period or the whole year.',
  lab_record: 'One per experiment in a practice course.',
  coding_test: 'Timed. Programs run on your tests, with other questions beside them.',
  lab_test: 'A practical exam: programs, questions and uploads, timed.',
  coding_competition: 'Programs only, ranked by the tests they pass.',
};

// M06 (Q-41): the part of the class's marks that an assessment's published marks count toward. Here and in the builder's
// settings, where it stays open after students start.
export function CountsTowardField({ parts, value }: { parts: readonly Option[]; value: string | null }) {
  return (
    <Choice
      name="countsToward"
      label="Counts toward"
      hint="Its published marks count toward this part of the internal marks, as much as any other test there. You can change it until the marks are locked."
      options={[...parts, { value: 'none', label: 'Not counted' }]}
      defaultValue={parts.some((part) => part.value === value) ? (value ?? 'none') : 'none'}
    />
  );
}

// M04 decision 2 (A-107): the type, a title and the window; the builder changes the rest. Its page holds it from the
// start, closed (M18b): the page's own button opens it without asking the server, and so does its address
// (`?new=<mode>`), with that type chosen, on the Assessments and Records tabs and, without a course, on Tests (M04b,
// TP-02). M20 (SMP-04): the types are those of the workspace's modules.
export function NewAssessmentDialog({
  offeringId,
  mode,
  modules,
  parts = [],
}: {
  offeringId: string | null;
  mode: AssessmentMode;
  modules: readonly ModuleKey[];
  // The parts of the class's marks that it may count toward (M06); the dialog asks for one where there are any.
  parts?: readonly Option[];
}) {
  const modes = ASSESSMENT_MODES.filter((value) => modeOn(value, modules));
  return (
    <FormDialog
      openParam={mode}
      icon={<PageIcon name={MODE_ICON[mode]} className="size-8" />}
      title={offeringId ? 'New assessment' : 'New test'}
      description="Pick the kind of work. You add the questions in the next step."
      action={offeringId ? createAssessment : createTest}
      submitLabel="Create and add questions"
      successMessage={offeringId ? 'Assessment created.' : 'Test created.'}
    >
      {offeringId && <input type="hidden" name="offeringId" value={offeringId} />}
      <Choice
        name="mode"
        label="Type"
        options={modes.map((value) => ({ value, label: MODE_LABEL[value], detail: MODE_HINT[value] }))}
        defaultValue={mode}
      />
      <Field name="title" label="Title">
        <Input name="title" required minLength={3} maxLength={160} placeholder="Quiz 2 · Arrays" />
      </Field>
      {parts.length > 0 && <CountsTowardField parts={parts} value={null} />}
      <WindowFields timed={mode === 'quiz' || mode === 'written_test'} />
      <p className="text-muted-foreground text-xs leading-relaxed">
        Times are Indian Standard Time. The time limit, attempts and shuffling start from the type’s usual settings;
        change them in the next step.
      </p>
    </FormDialog>
  );
}
