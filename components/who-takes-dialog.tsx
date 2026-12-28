import type { ReactNode } from 'react';
import { CheckIcon, LinkSimpleIcon, UsersIcon } from '@phosphor-icons/react/ssr';
import { Field } from '@/components/action-form';
import { Choice, Several, type Option } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { MoreOptions } from '@/components/more-options';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { Textarea } from '@/components/ui/textarea';
import type { GroupRow } from '@/lib/data/groups';
import type { Person } from '@/lib/data/meetings';
import type { RunToGive } from '@/lib/data/test-people';
import { runStands } from '@/lib/domain/run-words';
import { istDayKey } from '@/lib/domain/time';
import type { ActionResult } from '@/lib/errors';
import { ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import { TEST_LIMITS } from '@/lib/schemas/tests';

// M20b (J2, J6): who takes a test on its own, or a test series: everyone, batches, groups and people, or (a test only)
// those with a link, as one joined list that says how many the present answer reaches. The groups and the people show only
// while the second answer is chosen (CSS); the server checks either way. Opens at `?new=who`.
export function WhoTakesDialog({
  action,
  thing,
  to,
  batches,
  inBatches,
  words,
  groups,
  chosen,
  named,
  workspace,
  byLink,
  students,
  description,
  successMessage,
}: {
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  // The hidden field naming the test or the series.
  thing: ReactNode;
  to: string;
  // M23 (INS-05): the batches it may be given to, none where the workspace has none; those it is given to; and what this
  // workspace calls one and many.
  batches: RunToGive[];
  inBatches: string[];
  words: { run: string; runs: string };
  groups: GroupRow[];
  chosen: string[];
  named: Person[];
  workspace: string;
  // Whether "Only people with a link" is an answer.
  byLink: boolean;
  // How many students the present answer reaches today.
  students: number;
  description: string;
  successMessage: string;
}) {
  const reach = `${students.toLocaleString('en-IN')} ${students === 1 ? 'student' : 'students'}`;
  const today = istDayKey(new Date());
  const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  const picked = [
    ...(inBatches.length > 0 ? [`${inBatches.length} ${inBatches.length === 1 ? words.run : words.runs}`] : []),
    ...(chosen.length > 0 ? [`${chosen.length} ${chosen.length === 1 ? 'group' : 'groups'}`] : []),
    ...(named.length > 0 ? [`${named.length} ${named.length === 1 ? 'person' : 'people'}`] : []),
  ];
  const options: Option[] = [
    {
      value: 'everyone',
      label: `Everyone in ${workspace}`,
      detail: `Every student, now and later${to === 'everyone' ? `: ${reach} today` : ''}`,
      icon: <UsersIcon />,
    },
    {
      value: 'chosen',
      label: batches.length > 0 ? `${cap(words.runs)}, groups and people I choose` : 'Groups and people I choose',
      detail:
        to === 'chosen' && picked.length > 0
          ? `${new Intl.ListFormat('en-GB').format(picked)}: ${reach}`
          : 'Only those, and anyone who joins them later',
      flag: true,
      icon: <CheckIcon />,
    },
    ...(byLink
      ? [
          {
            value: 'link',
            label: 'Only people with a link',
            detail: 'Nobody until they open one of its links',
            icon: <LinkSimpleIcon />,
          },
        ]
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
        <Choice name="to" label="Given to" options={options} defaultValue={to} />
        <div className="hidden gap-5 group-has-[[data-flag]:is(:checked,[data-state=checked])]/who:grid">
          {batches.length > 0 && (
            <Several
              name="batchIds[]"
              label={cap(words.runs)}
              optional
              options={batches.map((run) => ({
                value: run.id,
                label: run.title,
                detail: `${run.students.toLocaleString('en-IN')} ${run.students === 1 ? 'student' : 'students'} · ${runStands(run, today).line}`,
              }))}
              defaultValue={inBatches}
              hint={`Whoever joins a ${words.run} later has its tests from then on. Up to ${ASSESSMENT_LIMITS.givenBatches}.`}
            />
          )}
          {groups.length > 0 && (
            <Several
              name="groupIds[]"
              label="Groups"
              optional
              options={groups.map((g) => ({
                value: g.id,
                label: g.name,
                detail: `${g.people.toLocaleString('en-IN')} ${g.people === 1 ? 'student' : 'students'}`,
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
