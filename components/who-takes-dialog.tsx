import type { ReactNode } from 'react';
import { Field } from '@/components/action-form';
import { Choice, Several, type Option } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { MoreOptions } from '@/components/more-options';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { Textarea } from '@/components/ui/textarea';
import type { GroupRow } from '@/lib/data/groups';
import type { Person } from '@/lib/data/meetings';
import type { ActionResult } from '@/lib/errors';
import { TEST_LIMITS } from '@/lib/schemas/tests';

// M20b (J2, J6): who takes a test on its own, or a test series: everyone, groups and people, or (a test only) those
// with a link. The groups and the people show only while the second answer is chosen (CSS); the server checks either
// way. Opens at `?new=who`.
export function WhoTakesDialog({
  action,
  thing,
  to,
  groups,
  chosen,
  named,
  workspace,
  byLink,
  description,
  successMessage,
}: {
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  // The hidden field naming the test or the series.
  thing: ReactNode;
  to: string;
  groups: GroupRow[];
  chosen: string[];
  named: Person[];
  workspace: string;
  // Whether "Only people with a link" is an answer.
  byLink: boolean;
  description: string;
  successMessage: string;
}) {
  const options: Option[] = [
    { value: 'everyone', label: `Everyone in ${workspace}`, detail: 'Every student, now and later' },
    { value: 'chosen', label: 'Groups and people I choose', detail: 'Only those, and anyone added later', flag: true },
    ...(byLink
      ? [{ value: 'link', label: 'Only people with a link', detail: 'Nobody until they open one of its links' }]
      : []),
  ];
  return (
    <FormDialog
      openParam="who"
      icon={<PageIcon name="students" className="size-8" />}
      title="Who takes it"
      description={description}
      action={action}
      submitLabel="Save changes"
      successMessage={successMessage}
    >
      {thing}
      <div className="group/who grid gap-5">
        <Choice name="to" label="Who takes it" options={options} defaultValue={to} />
        <div className="hidden gap-5 group-has-[[data-flag]:is(:checked,[data-state=checked])]/who:grid">
          {groups.length > 0 && (
            <Several
              name="groupIds[]"
              label="Groups"
              optional
              options={groups.map((g) => ({
                value: g.id,
                label: g.name,
                detail: `${g.people} ${g.people === 1 ? 'student' : 'students'}`,
              }))}
              defaultValue={chosen}
            />
          )}
          <PeoplePicker
            name="userIds[]"
            label="People by name"
            hint={`Up to ${TEST_LIMITS.named}; more than that is a group.`}
            initial={named}
            max={TEST_LIMITS.named}
            scope="students"
            placeholder="Name, e-mail or ID"
          />
          <MoreOptions title="Paste a list" note="E-mails or IDs, one a line">
            <Field name="names" label="E-mails or IDs" hint="One a line. Each must be a student here.">
              <Textarea name="names" rows={4} />
            </Field>
          </MoreOptions>
        </div>
      </div>
    </FormDialog>
  );
}
