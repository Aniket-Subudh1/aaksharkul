import type { ReactNode } from 'react';
import { Field, FieldErrors } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { MoreOptions } from '@/components/more-options';
import { MoreRows } from '@/components/more-rows';
import { NumberInput } from '@/components/number-input';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Beside, LanguagePair, LanguageSwitch, TwoLanguages } from '@/components/second-language';
import { SuggestOutcomes } from '@/components/suggest-outcomes';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/cn';
import type { ActionResult } from '@/lib/errors';
import type { TeacherItem } from '@/lib/data/assessments';
import {
  ASSESSMENT_LIMITS,
  DIFFICULTIES,
  OBJECTIVE_TYPES,
  PARTIAL_TYPES,
  type ItemType,
} from '@/lib/schemas/assessment';
import { BLOOM_LEVELS } from '@/lib/schemas/structure';

export const TYPE_ICON: Record<ItemType, PageIconName> = {
  mcq: 'mcq',
  msq: 'msq',
  true_false: 'truefalse',
  numeric: 'numeric',
  fill_blank: 'blank',
  matching: 'matching',
  ordering: 'ordering',
  text: 'textq',
  file: 'fileq',
  code: 'code',
};

const TYPE_HINT: Record<ItemType, string> = {
  mcq: 'One correct option. Marked automatically.',
  msq: 'Every correct option must be ticked. Marked automatically; part marks if you allow them.',
  true_false: 'A statement that is true or false. Marked automatically.',
  numeric: 'A number, with an allowed margin. Marked automatically.',
  fill_blank: 'A sentence with blanks; each blank accepts the answers you list. Marked automatically.',
  matching: 'Pairs to match; the right sides are shuffled. Marked automatically.',
  ordering: 'Steps to put in order; they are shuffled. Marked automatically.',
  text: 'A typed answer you mark, by a rubric if you give one.',
  file: 'Photos or a PDF of written work, marked by you.',
  code: 'A program run on your tests: students see the visible ones, every one counts after hand-in.',
};

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// TP-05, TP-06: one question's dialog — for an assessment (builder) and for a question bank. `hidden` carries where
// it is saved; `outcomes` is whether the workspace has them, and with them the thinking levels; `cos` is null where
// course outcomes do not apply (a standalone test, a personal bank); `sections` lets
// an assessment's question move between its sections; `languages` are those a code question may offer (TP-09); `ai`
// offers "Suggest outcomes (AI)" beside the course's outcomes (M09, CPP-07).
export function QuestionDialog({
  openParam,
  title,
  type,
  item,
  action,
  hidden,
  outcomes,
  cos,
  credit,
  sections,
  languages,
  ai,
}: {
  openParam: string;
  title: string;
  type: ItemType;
  item: TeacherItem | undefined;
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  hidden: ReactNode;
  outcomes: boolean;
  cos: { id: string; code: string; statement: string }[] | null;
  credit: boolean;
  sections: { id: string; title: string }[];
  languages: { key: string; label: string }[];
  ai: boolean;
}) {
  const options = item?.options ?? [];
  const correct = new Set(item?.key && 'optionIds' in item.key ? item.key.optionIds : []);
  // M23 (INS-07): the words of its second language, each by the id of the first's.
  const second = item?.second ?? null;
  const secondOf = (id: string | undefined) => (id && second?.texts[id]) || '';
  const rubric = item?.rubric ?? [];
  const blanks = item?.blanks ?? [];
  const pairs = item?.pairs ?? [];
  const objective = OBJECTIVE_TYPES.some((t) => t === type);
  // An ordering question is edited in its right order (the key), whatever order a paper showed.
  const steps =
    type === 'ordering' && item?.key && 'optionIds' in item.key
      ? item.key.optionIds.flatMap((id) => options.find((o) => o.id === id) ?? [])
      : options;
  // `start` rows, or as many as are filled in, then one more at a time.
  const rowsOf = (start: number, filled: number, max: number, noun: string, row: (i: number) => ReactNode) => (
    <MoreRows
      start={Math.min(max, Math.max(start, filled))}
      noun={noun}
      rows={Array.from({ length: Math.max(max, filled) }, (_, i) => row(i))}
    />
  );
  // An option or a step, and the same in the second language.
  const words = (kind: 'Option' | 'Step', row: number, one: { id: string; text: string } | undefined) => (
    <Beside
      marked
      second={
        <Input
          name="secondOption[]"
          dir="auto"
          defaultValue={secondOf(one?.id)}
          maxLength={ASSESSMENT_LIMITS.optionText}
          placeholder={`${kind} ${row + 1}, second language`}
          aria-label={`${kind} ${row + 1}, second language`}
        />
      }
    >
      <Input
        name="option[]"
        defaultValue={one?.text ?? ''}
        maxLength={ASSESSMENT_LIMITS.optionText}
        placeholder={`${kind} ${row + 1}`}
        aria-label={`${kind} ${row + 1}`}
      />
    </Beside>
  );
  const optionRow = (row: number) => (
    <div className="flex items-center gap-3">
      <label className="grid size-6 shrink-0 cursor-pointer place-items-center pointer-coarse:-mx-2.5 pointer-coarse:size-11">
        <input
          type={type === 'mcq' ? 'radio' : 'checkbox'}
          name={type === 'mcq' ? 'correct' : 'correct[]'}
          value={row}
          defaultChecked={options[row] ? correct.has(options[row].id) : false}
          aria-label={`Option ${row + 1} is correct`}
          className="accent-foreground size-4"
        />
      </label>
      {words('Option', row, options[row])}
    </div>
  );
  const stepRow = (row: number) => (
    <div className="flex items-center gap-3">
      <span className="bg-muted grid size-6 shrink-0 place-items-center rounded-sm text-xs font-semibold">
        {row + 1}
      </span>
      {words('Step', row, steps[row])}
    </div>
  );
  const pairRow = (row: number) => (
    <Beside
      second={
        <div className="grid grid-cols-2 gap-3">
          <Input
            name="secondLeft[]"
            dir="auto"
            defaultValue={secondOf(pairs[row]?.id)}
            maxLength={ASSESSMENT_LIMITS.pairText}
            placeholder="Left, second"
            aria-label={`Pair ${row + 1}, left, second language`}
          />
          <Input
            name="secondRight[]"
            dir="auto"
            defaultValue={secondOf(pairs[row]?.rightId)}
            maxLength={ASSESSMENT_LIMITS.pairText}
            placeholder="Match, second"
            aria-label={`Pair ${row + 1}, right, second language`}
          />
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Input
          name="left[]"
          defaultValue={pairs[row]?.left ?? ''}
          maxLength={ASSESSMENT_LIMITS.pairText}
          placeholder="Left side"
          aria-label={`Pair ${row + 1}, left`}
        />
        <Input
          name="right[]"
          defaultValue={pairs[row]?.right ?? ''}
          maxLength={ASSESSMENT_LIMITS.pairText}
          placeholder="Its match"
          aria-label={`Pair ${row + 1}, right`}
        />
      </div>
    </Beside>
  );
  const blankRow = (row: number) => (
    <div className="flex items-center gap-3">
      <span className="bg-muted grid size-6 shrink-0 place-items-center rounded-sm text-xs font-semibold">
        {row + 1}
      </span>
      <Input
        name="accepted[]"
        defaultValue={blanks[row]?.join(' | ') ?? ''}
        placeholder={row === 0 ? 'recursive | recursion' : undefined}
        aria-label={`Answers blank ${row + 1} accepts`}
      />
    </div>
  );
  const tests = item?.tests ?? [];
  const testRow = (row: number) => (
    <div className="grid gap-2 sm:grid-cols-[1fr_1fr_4.5rem_5.5rem] sm:items-start">
      <Textarea
        name="caseInput[]"
        rows={2}
        defaultValue={tests[row]?.input ?? ''}
        maxLength={ASSESSMENT_LIMITS.caseText}
        spellCheck={false}
        placeholder={`Input ${row + 1}`}
        aria-label={`Test ${row + 1} input`}
        className="min-h-0 font-mono text-xs"
      />
      <Textarea
        name="caseExpected[]"
        rows={2}
        defaultValue={tests[row]?.expected ?? ''}
        maxLength={ASSESSMENT_LIMITS.caseText}
        spellCheck={false}
        placeholder={`Expected output ${row + 1}`}
        aria-label={`Test ${row + 1} expected output`}
        className="min-h-0 font-mono text-xs"
      />
      <NumberInput
        name="caseWeight[]"
        min={1}
        max={10}
        defaultValue={tests[row]?.weight ?? 1}
        aria-label={`Test ${row + 1} weight`}
        className="w-full"
      />
      <label className="flex items-center gap-2 text-[0.8125rem] sm:pt-2">
        <input
          type="checkbox"
          name="caseHidden[]"
          value={row}
          defaultChecked={tests[row]?.hidden ?? row > 0}
          className="accent-foreground size-4"
        />
        Hidden
      </label>
    </div>
  );
  const criterionRow = (row: number) => (
    <div className="grid grid-cols-[1fr_6rem] gap-3">
      <Input
        name="criterion[]"
        defaultValue={rubric[row]?.criterion ?? ''}
        maxLength={ASSESSMENT_LIMITS.criterion}
        placeholder={row === 0 ? 'Uses the right formula' : undefined}
        aria-label={`Criterion ${row + 1}`}
      />
      <NumberInput
        name="criterionMarks[]"
        min={0.01}
        step={0.01}
        defaultValue={rubric[row]?.maxMarks ?? ''}
        aria-label={`Marks for criterion ${row + 1}`}
        className="w-full"
      />
    </div>
  );
  const lastStep = type === 'code' ? 3 : 2;
  const marks = (
    <div role="group" aria-label="Marks for this question" className="grid grid-cols-2 gap-5 sm:max-w-sm">
      <Field name="maxMarks" label="Marks">
        <NumberInput
          name="maxMarks"
          min={0.01}
          max={1000}
          step={0.01}
          required
          defaultValue={item?.maxMarks ?? ''}
          className="w-full"
        />
      </Field>
      {objective && (
        <Field name="negativeMarks" label="Taken off if wrong">
          <NumberInput
            name="negativeMarks"
            min={0}
            max={1000}
            step={0.01}
            required
            defaultValue={item?.negativeMarks ?? 0}
            className="w-full"
          />
        </Field>
      )}
    </div>
  );
  return (
    <FormDialog
      openParam={openParam}
      size="wide"
      steps={lastStep}
      icon={<PageIcon name={TYPE_ICON[type]} className="size-8" />}
      title={title}
      description={TYPE_HINT[type]}
      action={action}
      submitLabel="Save question"
      successMessage="Question saved."
    >
      {hidden}
      <input type="hidden" name="type" value={type} />
      <TwoLanguages second={second}>
        <DialogStep n={1}>
          <LanguagePair />
          <div className="grid gap-2">
            <span className="text-sm font-medium">Question</span>
            <Beside
              second={
                <RichTextEditor
                  name="secondPrompt"
                  label="Question, second language"
                  initial={second?.prompt}
                  placeholder="The same question in the second language…"
                />
              }
            >
              <RichTextEditor name="prompt" label="Question" initial={item?.prompt} placeholder="Write the question…" />
            </Beside>
            <FieldErrors name="prompt" />
            <FieldErrors name="secondPrompt" />
          </div>

          {(type === 'mcq' || type === 'msq') && (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">
                {type === 'mcq' ? 'Options: pick the right one' : 'Options: tick every right one'}
              </legend>
              {rowsOf(4, options.length, ASSESSMENT_LIMITS.options, 'an option', optionRow)}
              <FieldErrors name="option[]" />
              <FieldErrors name="secondOption[]" />
              <FieldErrors name="correct" />
            </fieldset>
          )}

          {type === 'true_false' && (
            <Choice
              name="truth"
              label="The statement is"
              options={[
                { value: 'true', label: 'True' },
                { value: 'false', label: 'False' },
              ]}
              defaultValue={item?.key && 'truth' in item.key ? String(item.key.truth) : undefined}
            />
          )}

          {type === 'numeric' && (
            <div role="group" aria-label="Answer" className="grid grid-cols-2 gap-5 sm:max-w-sm">
              <Field name="value" label="Right answer">
                <NumberInput
                  name="value"
                  step="any"
                  required
                  defaultValue={item?.key && 'value' in item.key ? item.key.value : ''}
                  className="w-full"
                />
              </Field>
              <Field name="tolerance" label="Give or take" hint="0 for the exact number only.">
                <NumberInput
                  name="tolerance"
                  step="any"
                  min={0}
                  required
                  defaultValue={item?.key && 'tolerance' in item.key ? item.key.tolerance : 0}
                  className="w-full"
                />
              </Field>
            </div>
          )}

          {type === 'fill_blank' && (
            <>
              <Beside
                second={
                  <Field
                    name="secondTemplate"
                    label="The sentence, second language"
                    hint="The same blanks, in the same order."
                  >
                    <Textarea
                      name="secondTemplate"
                      dir="auto"
                      rows={2}
                      maxLength={ASSESSMENT_LIMITS.template}
                      defaultValue={second?.template ?? ''}
                    />
                  </Field>
                }
              >
                <Field
                  name="template"
                  label="The sentence"
                  hint={`Write ___ (three underscores) where each blank goes. Up to ${ASSESSMENT_LIMITS.blanks} blanks.`}
                >
                  <Textarea
                    name="template"
                    rows={2}
                    required
                    maxLength={ASSESSMENT_LIMITS.template}
                    defaultValue={item?.template ?? ''}
                    placeholder="A function that calls itself is ___."
                  />
                </Field>
              </Beside>
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">What each blank accepts</legend>
                {rowsOf(1, blanks.length, ASSESSMENT_LIMITS.blanks, 'a blank', blankRow)}
                <p className="text-muted-foreground text-xs">
                  Put | between answers that are all right. Capitals and extra spaces do not matter.
                  <span className="hidden group-data-[two=true]/two:inline"> List them in both languages.</span>
                </p>
                <FieldErrors name="accepted[]" />
              </fieldset>
            </>
          )}

          {type === 'matching' && (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">Pairs: each with its match</legend>
              {rowsOf(4, pairs.length, ASSESSMENT_LIMITS.pairs, 'a pair', pairRow)}
              <FieldErrors name="left[]" />
              <FieldErrors name="secondLeft[]" />
            </fieldset>
          )}

          {type === 'ordering' && (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">Steps, in the right order</legend>
              {rowsOf(4, steps.length, ASSESSMENT_LIMITS.options, 'a step', stepRow)}
              <FieldErrors name="option[]" />
              <FieldErrors name="secondOption[]" />
            </fieldset>
          )}
          <LanguageSwitch />
        </DialogStep>

        {type === 'code' && (
          <DialogStep n={2}>
            {/* M20d: what is said of a test follows the SQL box below, in the page's own styles (`data-sql`). */}
            <fieldset className="group/code grid gap-2">
              <legend className="mb-2 text-sm font-medium">Tests</legend>
              <div className="text-muted-foreground hidden gap-2 text-[0.8125rem] font-medium sm:grid sm:grid-cols-[1fr_1fr_4.5rem_5.5rem]">
                <span>
                  <span className="group-has-[~fieldset_[data-sql]:checked]/code:hidden">Input</span>
                  <span className="hidden group-has-[~fieldset_[data-sql]:checked]/code:inline">Tables and rows</span>
                </span>
                <span>
                  <span className="group-has-[~fieldset_[data-sql]:checked]/code:hidden">Expected output</span>
                  <span className="hidden group-has-[~fieldset_[data-sql]:checked]/code:inline">Rows expected</span>
                </span>
                <span>Weight</span>
                <span />
              </div>
              {rowsOf(2, tests.length, ASSESSMENT_LIMITS.testCases, 'a test', testRow)}
              <p className="text-muted-foreground text-xs leading-relaxed">
                Students can run their code on the tests you leave visible. Every test counts when they hand in, by its
                weight.
              </p>
              <p className="text-muted-foreground hidden text-xs leading-relaxed group-has-[~fieldset_[data-sql]:checked]/code:block">
                For SQL, a test’s input is its tables and rows (CREATE TABLE and INSERT lines), and its expected output
                is the answer’s rows as SQLite prints them: one row a line, columns parted by |.
              </p>
              <label className="hidden items-center gap-2.5 text-sm group-has-[~fieldset_[data-sql]:checked]/code:flex">
                <input
                  type="checkbox"
                  name="rowOrder"
                  value="true"
                  defaultChecked={item?.code?.rowOrder ?? false}
                  className="accent-foreground size-4 shrink-0"
                />
                Row order matters
              </label>
              <FieldErrors name="caseExpected[]" />
              <FieldErrors name="caseWeight[]" />
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">Languages students may use</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2.5">
                {languages.map((language) => (
                  <label key={language.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="language[]"
                      value={language.key}
                      data-sql={language.key === 'sql' ? '' : undefined}
                      // A new question offers every language but SQL, which is asked on its own.
                      defaultChecked={item?.code ? item.code.languages.includes(language.key) : language.key !== 'sql'}
                      className="accent-foreground size-4"
                    />
                    {language.label}
                  </label>
                ))}
              </div>
              <FieldErrors name="language[]" />
            </fieldset>
            <MoreOptions title="Limits" note="Time, memory and runs">
              <Field name="timeLimitSec" label="Time for each test">
                <NumberInput
                  name="timeLimitSec"
                  min={1}
                  max={10}
                  unit="seconds"
                  required
                  defaultValue={item?.code?.timeLimitSec ?? 2}
                />
              </Field>
              <Field name="memoryMb" label="Memory">
                <NumberInput
                  name="memoryMb"
                  min={64}
                  max={512}
                  unit="MB"
                  required
                  defaultValue={item?.code ? Math.round(item.code.memoryKb / 1000) : 128}
                />
              </Field>
              <Field name="runLimit" label="Runs a student may make" hint="On the visible tests, in one attempt.">
                <NumberInput
                  name="runLimit"
                  min={1}
                  max={ASSESSMENT_LIMITS.runLimit}
                  required
                  defaultValue={item?.code?.runLimit ?? 10}
                />
              </Field>
            </MoreOptions>
            <MoreOptions title="Starter code" note="What the editor opens with">
              {languages.map((language) => (
                <Field key={language.key} name={`starter-${language.key}`} label={language.label}>
                  <input type="hidden" name="starterLanguage[]" value={language.key} />
                  <Textarea
                    name="starter[]"
                    rows={4}
                    defaultValue={item?.code?.starter.find((s) => s.language === language.key)?.source ?? ''}
                    maxLength={ASSESSMENT_LIMITS.starter}
                    spellCheck={false}
                    className="font-mono text-xs"
                  />
                </Field>
              ))}
            </MoreOptions>
          </DialogStep>
        )}

        <DialogStep n={lastStep}>
          {marks}
          {PARTIAL_TYPES.some((t) => t === type) && (
            <label className="flex items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                name="partialCredit"
                value="true"
                defaultChecked={item?.partialCredit ?? false}
                className="accent-foreground size-4 shrink-0"
              />
              Give part marks for a partly right answer
            </label>
          )}

          {(type === 'text' || type === 'file') && (
            <MoreOptions title="Rubric" note="Mark it by parts" open={rubric.length > 0}>
              <div className="text-muted-foreground grid grid-cols-[1fr_6rem] gap-3 text-[0.8125rem] font-medium">
                <span>What you look for</span>
                <span>Marks</span>
              </div>
              {rowsOf(3, rubric.length, ASSESSMENT_LIMITS.criteria, 'a row', criterionRow)}
              <p className="text-muted-foreground text-xs leading-relaxed">
                The parts must add up to the question’s marks.
              </p>
              <FieldErrors name="criterion[]" />
            </MoreOptions>
          )}
          {cos && (
            <fieldset className="relative grid gap-2">
              {/* The suggestion button sits on the legend's line, so the legend leaves it room. */}
              <legend className={cn('text-sm font-medium', ai && cos.length > 0 ? 'mb-3' : 'mb-1')}>
                Course outcomes
                {!credit && <span className="text-muted-foreground font-normal"> (optional)</span>}
              </legend>
              {ai && cos.length > 0 && <SuggestOutcomes cos={cos} />}
              {cos.length === 0 ? (
                <p className="text-muted-foreground text-[0.8125rem]">
                  This course has no outcomes yet. The course coordinator adds them on the Outcomes tab.
                </p>
              ) : (
                <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                  {cos.map((co) => (
                    <label key={co.id} title={co.statement} className="flex items-start gap-2.5 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        name="cos[]"
                        value={co.id}
                        defaultChecked={item?.coIds.includes(co.id) ?? false}
                        className="accent-foreground mt-0.5 size-4 shrink-0"
                      />
                      <span className="line-clamp-2">
                        <b className="font-semibold">{co.code}</b> {co.statement}
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {credit && cos.length > 0 && (
                <p className="text-muted-foreground text-xs leading-relaxed">At least one; it feeds attainment.</p>
              )}
              <FieldErrors name="cos[]" />
            </fieldset>
          )}
          {outcomes && (
            <Choice
              name="bloomLevel"
              label="Thinking level (Bloom)"
              none="Not set"
              options={BLOOM_LEVELS.map((level) => ({ value: level, label: cap(level) }))}
              defaultValue={item?.bloomLevel ?? ''}
            />
          )}
          {sections.length > 0 && (
            <Choice
              name="sectionId"
              label="Section"
              options={sections.map((section) => ({ value: section.id, label: section.title }))}
              defaultValue={item?.sectionId ?? sections[0].id}
            />
          )}
          <MoreOptions title="More options" note="difficulty, topic and an explanation">
            <Choice
              name="difficulty"
              label="Difficulty"
              none="Not set"
              options={DIFFICULTIES.map((level) => ({ value: level, label: cap(level) }))}
              defaultValue={item?.difficulty ?? ''}
            />
            <Field name="topic" label="Topic">
              <Input
                name="topic"
                defaultValue={item?.topic ?? ''}
                maxLength={ASSESSMENT_LIMITS.topic}
                placeholder="arrays"
                className="sm:max-w-sm"
              />
            </Field>
            <div className="grid gap-2">
              <span className="text-sm font-medium">
                Explanation <span className="text-muted-foreground font-normal">(optional)</span>
              </span>
              <Beside
                second={
                  <RichTextEditor
                    name="secondExplanation"
                    label="Explanation, second language"
                    initial={second?.explanation}
                    placeholder="The same in the second language."
                  />
                }
              >
                <RichTextEditor
                  name="explanation"
                  label="Explanation"
                  initial={item?.explanation}
                  placeholder="Why the answer is right."
                />
              </Beside>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Shown with the results when you choose to.
              </p>
              <FieldErrors name="explanation" />
            </div>
          </MoreOptions>
        </DialogStep>
      </TwoLanguages>
    </FormDialog>
  );
}
