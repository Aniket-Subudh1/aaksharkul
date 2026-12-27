'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ActionForm, Field } from '@/components/action-form';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { formatDateTime } from '@/lib/format';
import { reportPage } from './actions';

const KINDS = [
  ['copied', 'It is mine, and was copied without asking'],
  ['private', 'It shows me, or someone else, in private'],
  ['pretends', 'It pretends to be someone else'],
  ['unlawful', 'It breaks the law'],
  ['other', 'Something else'],
] as const;

// M21 §7.1 (STO-21, J13): the report of a page, a form by nature (UX-01's exception). The page reported is the one
// its link was pressed on (`?page=`). Once sent, the form gives way to the report's number and the time we act by.
export function ReportForm() {
  const page = useSearchParams().get('page') ?? '/';
  const [kind, setKind] = useState('');
  return (
    <ActionForm
      action={async (input) => {
        const sent = await reportPage(input);
        if (!sent.ok) return sent;
        const { number, resolveBy } = sent.data;
        return {
          ok: true,
          data: { message: `Report ${number} received. We act on it by ${formatDateTime(new Date(resolveBy))}.` },
        };
      }}
      submitLabel="Send report"
      stickyFooter
      replaceOnSuccess
    >
      <input type="hidden" name="page" value={page.slice(0, 300)} />
      <fieldset data-field="kind" className="grid gap-2.5">
        <legend className="mb-2.5 text-sm font-medium">What is wrong?</legend>
        <RadioGroup name="kind" required value={kind} onValueChange={setKind} className="gap-1">
          {KINDS.map(([value, label]) => (
            <label key={value} className="flex min-h-9 items-center gap-2.5 text-[0.9375rem]">
              <RadioGroupItem value={value} />
              {label}
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      {kind === 'private' && (
        <Field name="whose" label="Whose picture is it?" hint="Your name, or the name of the person it shows.">
          <Input name="whose" required maxLength={120} autoComplete="off" />
        </Field>
      )}
      <Field name="text" label="Tell us more" hint="Where on the page it is, and why it is wrong.">
        <Textarea name="text" required rows={4} maxLength={3000} />
      </Field>
      <Field name="email" label="Your e-mail" hint="We write to you here about this report, and nowhere else.">
        <Input name="email" type="email" required maxLength={254} autoComplete="email" spellCheck={false} />
      </Field>
    </ActionForm>
  );
}
