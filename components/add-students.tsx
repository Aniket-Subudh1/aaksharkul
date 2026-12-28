'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { addStudents, checkStudents, newJoinLink, setJoinLink } from '@/app/(app)/courses/actions';
import { addStudentList, addStudentsFromRun, batchesToAddFrom } from '@/app/(app)/courses/[offeringId]/people/actions';
import { bodyOf } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { CopyButton } from '@/components/copy-button';
import { FormDialog } from '@/components/form-dialog';
import { PeopleInput, TYPED, type PersonNote } from '@/components/people-input';
import { PeopleSheet, WayTabs, type SheetFile } from '@/components/people-sheet';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import type { JoinLink } from '@/lib/data/join';
import type { FillSource } from '@/lib/data/runs';
import { isAddress, NOT_AN_ADDRESS, splitPeople } from '@/lib/domain/people-list';
import { runDates } from '@/lib/domain/run-words';
import type { ActionResult } from '@/lib/errors';
import { STUDENTS_AT_ONCE, type Known } from '@/lib/schemas/course';
import { RUN_INVITE } from '@/lib/schemas/runs';

const students = (n: number) => `${n.toLocaleString('en-IN')} student${n === 1 ? '' : 's'}`;

// Adding students (approved 18 Dec 2026): by e-mail or ID into a list, from a spreadsheet with one column, or by the join
// link; M23: or everyone of another batch. More than the action takes at once go to the worker as one list, which the page
// then follows (`LatestInvite`).
export function AddStudents({
  offeringId,
  course,
  run,
  rollNo,
  batches,
  link,
  trigger,
}: {
  offeringId: string;
  course: string;
  // What this workspace calls a run of a course: "course", "batch" or "class".
  run: string;
  // Whether students here have roll numbers.
  rollNo: boolean;
  // Whether courses run in batches, whose students may be added to another.
  batches: boolean;
  link: JoinLink;
  trigger: ReactNode;
}) {
  const [tab, setTab] = useState('email');
  const [people, setPeople] = useState<string[]>([]);
  const [known, setKnown] = useState<Record<string, Known>>({});
  const [sheet, setSheet] = useState<SheetFile | null>(null);
  const [others, setOthers] = useState<FillSource[] | string | null>(null);

  const NOTES: Record<Known, PersonNote> = {
    in: { text: `Already in this ${run}: left as it is.`, wrong: false },
    teaches: { text: `Teaches this ${run}: left as it is.`, wrong: false },
    unknown: { text: 'No student here has this ID. Check it, or use their e-mail address.', wrong: true },
  };
  const noteOf = (person: string): PersonNote | undefined =>
    person.includes('@') && !isAddress(person)
      ? { text: NOT_AN_ADDRESS, wrong: true }
      : known[person] && NOTES[known[person]];

  const bodyFor = (list: string[]) => bodyOf({ offeringId, people: list.join('\n') });
  const show = (next: string) => {
    setTab(next);
    if (next !== 'batch') return;
    void batchesToAddFrom(bodyOf({ offeringId })).then((answer) => setOthers(answer.ok ? answer.data : answer.message));
  };
  const change = (next: string[]) => {
    const fresh = next.filter((person) => !people.includes(person) && !noteOf(person)).slice(0, STUDENTS_AT_ONCE);
    setPeople(next);
    if (fresh.length === 0) return;
    // Only a help while typing: what it misses, adding itself refuses or leaves as it is.
    void checkStudents(bodyFor(fresh)).then((answer) => {
      if (answer.ok) setKnown((before) => ({ ...before, ...answer.data }));
    });
  };

  const clear = () => {
    setPeople([]);
    setSheet(null);
  };
  // A list the worker adds: the page shows how far it has got.
  async function following(
    started: Promise<ActionResult<{ people: number }>>,
  ): Promise<ActionResult<{ message: string }>> {
    const answer = await started;
    if (!answer.ok) return answer;
    clear();
    return { ok: true, data: { message: `Adding ${students(answer.data.people)}. You can leave this page.` } };
  }

  async function add(form: FormData): Promise<ActionResult<{ message: string }>> {
    if (tab === 'batch') return following(addStudentsFromRun(form));
    const typed = splitPeople(String(form.get(TYPED) ?? ''));
    const all =
      tab === 'sheet' ? (sheet?.people ?? []) : [...new Set([...people, ...typed])].filter((person) => !noteOf(person));
    const wrong = typed.find((person) => person.includes('@') && !isAddress(person));
    if (tab === 'email' && wrong) return refused(`“${wrong}” is not a full e-mail address.`);
    if (all.length === 0) {
      return refused(tab === 'sheet' ? 'Choose a file with at least one person.' : 'Add at least one e-mail address.');
    }
    if (all.length > STUDENTS_AT_ONCE) {
      return following(addStudentList(bodyFor(tab === 'sheet' ? (sheet?.lines ?? []) : all)));
    }
    const answer = await addStudents(bodyFor(all));
    if (!answer.ok) return answer;
    clear();
    const { added, already } = answer.data;
    const were = already === 1 ? 'was' : 'were';
    return {
      ok: true,
      data: {
        message: `${students(added)} added.${already > 0 ? ` ${students(already)} ${were} in this ${run} already.` : ''}`,
      },
    };
  }

  const going = tab === 'sheet' ? (sheet?.people.length ?? 0) : people.filter((person) => !noteOf(person)).length;
  return (
    <Tabs value={tab} onValueChange={show} className="contents">
      <FormDialog
        trigger={trigger}
        openParam="students"
        title="Add students"
        description={`to ${course}`}
        preface={<WayTabs ways={TAB_NAMES.filter(([key]) => batches || key !== 'batch')} />}
        action={tab === 'link' ? undefined : add}
        submitLabel={going > 0 ? `Add ${students(going)}` : 'Add students'}
        successMessage="Added."
        unsaved={people.length > 0 || sheet !== null}
        onDiscard={clear}
      >
        <TabsContent value="email">
          <PeopleInput
            name="people"
            label={rollNo ? 'E-mail address or roll number' : 'E-mail address'}
            hint="Press Enter to add it to the list. Paste many at once, and they are split for you. A student without an e-mail is added by the ID you gave them."
            placeholder="name@example.com"
            people={people}
            onChange={change}
            noteOf={noteOf}
          />
        </TabsContent>
        <TabsContent value="sheet">
          <PeopleSheet
            name="people"
            label="Spreadsheet of students"
            most={RUN_INVITE.rows}
            sheet={sheet}
            onSheet={setSheet}
          />
        </TabsContent>
        <TabsContent value="batch" className="grid gap-3">
          <Others others={others} offeringId={offeringId} />
        </TabsContent>
        <TabsContent value="link">
          <Link offeringId={offeringId} link={link} run={run} />
        </TabsContent>
      </FormDialog>
    </Tabs>
  );
}

const TAB_NAMES = [
  ['email', 'By e-mail', 'E-mail'],
  ['sheet', 'From a spreadsheet', 'Spreadsheet'],
  ['batch', 'Another batch', 'Batch'],
  ['link', 'Join link', 'Link'],
] as const;

// How many batches stand as radio buttons, each with its days beside it (`Choice`); past that the name carries the count.
const IN_VIEW = 6;

function Others({ others, offeringId }: { others: FillSource[] | string | null; offeringId: string }) {
  if (!Array.isArray(others) || others.length === 0) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {typeof others === 'string'
          ? others
          : others
            ? 'No other batch has students yet.'
            : 'Looking for your batches…'}
      </p>
    );
  }
  return (
    <>
      <input type="hidden" name="offeringId" value={offeringId} />
      <Choice
        name="fromOfferingId"
        label="Everyone in"
        options={others.map((run) => ({
          value: run.id,
          label: others.length > IN_VIEW ? `${run.title} (${students(run.students)})` : run.title,
          detail: `${students(run.students)} · ${runDates(run)}`,
        }))}
        defaultValue={others[0].id}
      />
      <p className="text-muted-foreground text-xs">
        They stay in that batch too. Whoever joins it later is not added here.
      </p>
    </>
  );
}

const refused = (message: string) => ({
  ok: false as const,
  code: 'VALIDATION' as const,
  message,
  fieldErrors: { people: [message] },
});

const LinkBox = ({ url }: { url: string }) => (
  <div className="bg-muted ring-border flex items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3.5 ring-1">
    <span className="text-brand-ink min-w-0 flex-1 truncate text-sm font-medium">{url.replace('https://', '')}</span>
    <CopyButton value={url} label="Copy link" />
  </div>
);

// Anyone with the link joins by themselves. The switch takes effect at once; a new link ends the old one, so it asks first.
function Link({ offeringId, link, run }: { offeringId: string; link: JoinLink; run: string }) {
  const [open, setOpen] = useState(link.open && link.url !== null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, save] = useTransition();
  const send = (action: () => Promise<ActionResult<unknown>>, onRefused?: () => void) => {
    setError(null);
    save(async () => {
      const answer = await action();
      if (answer.ok) return;
      onRefused?.();
      setError(answer.message);
    });
  };
  if (link.sold) {
    return (
      <div className="grid gap-3 [&>*]:min-w-0">
        <p className="text-sm">This {run} is sold. Share its course page instead.</p>
        <LinkBox url={link.sold} />
      </div>
    );
  }
  const turn = (next: boolean) => {
    setOpen(next);
    send(
      () => setJoinLink(bodyOf({ offeringId, open: String(next) })),
      () => setOpen(!next),
    );
  };
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <label className="flex items-center justify-between gap-4">
        <span className="grid gap-0.5">
          <span className="text-sm font-semibold">Join link on</span>
          <span className="text-muted-foreground text-[0.8125rem] leading-relaxed">
            {!open
              ? 'Nobody can join with the link.'
              : link.draft
                ? `The link works once you publish the ${run}.`
                : `Anyone with the link can join this ${run} by themselves.`}
          </span>
        </span>
        <Switch checked={open} disabled={saving} onCheckedChange={turn} />
      </label>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {open && link.url && (
        <>
          <LinkBox url={link.url} />
          {asking ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                <b className="font-semibold">Make a new link?</b> The current link stops working at once.
              </p>
              <span className="flex gap-2">
                <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setAsking(false)}>
                  Keep this one
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    setAsking(false);
                    send(() => newJoinLink(bodyOf({ offeringId })));
                  }}
                >
                  Make new link
                </Button>
              </span>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              className="justify-self-start"
              onClick={() => setAsking(true)}
            >
              <ArrowsClockwiseIcon /> New link
            </Button>
          )}
        </>
      )}
    </div>
  );
}
