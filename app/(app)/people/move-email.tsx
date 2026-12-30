'use client';

import { useState } from 'react';
import { startMove } from './actions';
import { Field, FieldErrors } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

// J5 (WSP-17): a student's records to another e-mail. Which result stays is asked only when the answer says that both
// have some.
export function MoveEmail({ person }: { person: { id: string; name: string; email: string | null } }) {
  const [both, setBoth] = useState(false);
  const keeps = { new: 'The new e-mail’s', old: person.email ? 'The old e-mail’s' : 'The ones they have now' };
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          {person.email ? 'Move to another e-mail' : 'Add an e-mail'}
        </Button>
      }
      icon={<PageIcon name="signin" className="size-8" />}
      title={person.email ? `Move ${person.name} to another e-mail` : `Add an e-mail for ${person.name}`}
      description="We will write to the new address. Nothing moves until it is confirmed there."
      action={async (input) => {
        const asked = await startMove(input);
        if (!asked.ok && asked.fieldErrors?.keep) setBoth(true);
        return asked;
      }}
      submitLabel="Send the e-mail"
      successMessage="Sent. The link works for 7 days."
    >
      <input type="hidden" name="memberId" value={person.id} />
      <Field name="email" label="New e-mail">
        <Input name="email" type="email" required maxLength={254} autoComplete="off" onChange={() => setBoth(false)} />
      </Field>
      {both && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Where both have a result for the same test, keep</legend>
          <RadioGroup name="keep">
            {(['new', 'old'] as const).map((value) => (
              <label key={value} className="flex items-center gap-3 text-sm pointer-fine:-my-0.5 pointer-fine:py-0.5">
                <RadioGroupItem value={value} /> {keeps[value]}
              </label>
            ))}
          </RadioGroup>
          <FieldErrors name="keep" />
        </fieldset>
      )}
    </FormDialog>
  );
}
