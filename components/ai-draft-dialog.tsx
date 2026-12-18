import type { ReactNode } from 'react';
import { InfoIcon } from '@phosphor-icons/react/ssr';
import { Field } from '@/components/action-form';
import { Choice, Several } from '@/components/choice';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageIcon } from '@/components/page-icon';
import { Input } from '@/components/ui/input';
import type { ActionResult } from '@/lib/errors';
import { ITEM_LABEL } from '@/lib/format';
import { ASSESSMENT_LIMITS, DIFFICULTIES } from '@/lib/schemas/assessment';
import type { DRAFT_TYPES } from '@/lib/schemas/bank';
import { BRAND } from '@/lib/schemas/common';

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// TP-10 (mock-up C2): "Create with AI" — a topic, how many, the type, the level and the course's outcomes, with what is
// sent. The bank keeps the drafts there; the builder adds them to its test. Either way each waits for a review.
export function AiDraftDialog({
  action,
  hidden,
  description,
  successMessage,
  types,
  max,
  cos,
  aiReady,
}: {
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  hidden: ReactNode;
  description: string;
  successMessage: string;
  types: readonly (typeof DRAFT_TYPES)[number][];
  max: number;
  cos: readonly { id: string; code: string; statement: string }[];
  aiReady: boolean;
}) {
  return (
    <FormDialog
      openParam="ai"
      icon={<PageIcon name="sparkle" className="size-8" />}
      title="Create questions with AI"
      description={description}
      action={action}
      steps={cos.length > 0 ? 2 : 1}
      submitLabel="Create questions"
      successMessage={successMessage}
    >
      {hidden}
      {!aiReady && (
        <p className="bg-gold/10 rounded-md px-3 py-2 text-[0.8125rem]">
          <b className="font-semibold">AI suggestions are not set up.</b> An administrator adds the AI key to the
          server. Until then, write questions yourself or import a CSV.
        </p>
      )}
      {cos.length > 0 ? (
        <>
          <DialogStep n={1}>
            <Field name="topic" label="Topic">
              <Input
                name="topic"
                required
                minLength={3}
                maxLength={ASSESSMENT_LIMITS.topic}
                placeholder="Pointers and dynamic memory in C"
              />
            </Field>
            <Field name="count" label="How many">
              <NumberInput name="count" min={1} max={max} defaultValue={Math.min(10, max)} required unit="questions" />
            </Field>
            <Choice
              name="type"
              label="Type"
              options={types.map((type) => ({ value: type, label: ITEM_LABEL[type] }))}
              defaultValue={types[0]}
            />
            <Choice
              name="level"
              label="Level"
              options={[
                { value: 'mixed', label: 'A mix of all' },
                ...DIFFICULTIES.map((level) => ({ value: level, label: cap(level) })),
              ]}
              defaultValue="mixed"
            />
          </DialogStep>
          <DialogStep n={2}>
            <Several
              name="coIds[]"
              label="Course outcomes"
              optional
              options={cos.map((co) => ({ value: co.id, label: co.code, detail: co.statement }))}
            />
            <p className="text-muted-foreground bg-muted/60 flex gap-2 rounded-md px-3 py-2 text-xs">
              <InfoIcon className="size-4 shrink-0" />
              Only the topic, the outcomes you pick and the level are sent. No student data leaves {BRAND.product}.
            </p>
          </DialogStep>
        </>
      ) : (
        <>
          <Field name="topic" label="Topic">
            <Input
              name="topic"
              required
              minLength={3}
              maxLength={ASSESSMENT_LIMITS.topic}
              placeholder="Pointers and dynamic memory in C"
            />
          </Field>
          <Field name="count" label="How many">
            <NumberInput name="count" min={1} max={max} defaultValue={Math.min(10, max)} required unit="questions" />
          </Field>
          <Choice
            name="type"
            label="Type"
            options={types.map((type) => ({ value: type, label: ITEM_LABEL[type] }))}
            defaultValue={types[0]}
          />
          <Choice
            name="level"
            label="Level"
            options={[
              { value: 'mixed', label: 'A mix of all' },
              ...DIFFICULTIES.map((level) => ({ value: level, label: cap(level) })),
            ]}
            defaultValue="mixed"
          />
          <p className="text-muted-foreground bg-muted/60 flex gap-2 rounded-md px-3 py-2 text-xs">
            <InfoIcon className="size-4 shrink-0" />
            Only the topic, the outcomes you pick and the level are sent. No student data leaves {BRAND.product}.
          </p>
        </>
      )}
    </FormDialog>
  );
}
