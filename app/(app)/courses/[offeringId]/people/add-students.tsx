'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { addStudents, checkStudents, newJoinLink, setJoinLink } from '../../actions';
import { bodyOf } from '@/components/action-form';
import { CopyButton } from '@/components/copy-button';
import { FormDialog } from '@/components/form-dialog';
import { PeopleInput, TYPED, type PersonNote } from '@/components/people-input';
import { PeopleSheet, WayTabs, type SheetFile } from '@/components/people-sheet';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import type { JoinLink } from '@/lib/data/join';
import { isAddress, NOT_AN_ADDRESS, splitPeople } from '@/lib/domain/people-list';
import type { ActionResult } from '@/lib/errors';
import { STUDENTS_AT_ONCE, type Known } from '@/lib/schemas/course';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';

const students = (n: number) => `${n.toLocaleString('en-IN')} student${n === 1 ? '' : 's'}`;

// Adding students (approved 18 Dec 2026): by e-mail or ID into a list, from a spreadsheet with one column, or by the join
// link. More than the action takes at once go in turns, so a long sheet is never one slow request.
export function AddStudents({
  offeringId,
  course,
  run,
  rollNo,
  link,
  trigger,
}: {
  offeringId: string;
  course: string;
  // What this workspace calls a run of a course: "course", "batch" or "class".
  run: string;
  // Whether students here have roll numbers.
  rollNo: boolean;
  link: JoinLink;
  trigger: ReactNode;
}) {
  const [tab, setTab] = useState('email');
  const [people, setPeople] = useState<string[]>([]);
  const [known, setKnown] = useState<Record<string, Known>>({});
  const [sheet, setSheet] = useState<SheetFile | null>(null);
  const [sent, setSent] = useState(0);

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
  const change = (next: string[]) => {
    const fresh = next.filter((person) => !people.includes(person) && !noteOf(person)).slice(0, STUDENTS_AT_ONCE);
    setPeople(next);
    if (fresh.length === 0) return;
    // Only a help while typing: what it misses, adding itself refuses or leaves as it is.
    void checkStudents(bodyFor(fresh)).then((answer) => {
      if (answer.ok) setKnown((before) => ({ ...before, ...answer.data }));
    });
  };

  async function add(form: FormData): Promise<ActionResult<{ message: string }>> {
    const typed = splitPeople(String(form.get(TYPED) ?? ''));
    const all =
      tab === 'sheet' ? (sheet?.people ?? []) : [...new Set([...people, ...typed])].filter((person) => !noteOf(person));
    const wrong = typed.find((person) => person.includes('@') && !isAddress(person));
    if (tab === 'email' && wrong) return refused(`“${wrong}” is not a full e-mail address.`);
    if (all.length === 0) {
      return refused(tab === 'sheet' ? 'Choose a file with at least one person.' : 'Add at least one e-mail address.');
    }
    let added = 0;
    let already = 0;
    for (let i = 0; i < all.length; i += STUDENTS_AT_ONCE) {
      setSent(i);
      const answer = await addStudents(bodyFor(all.slice(i, i + STUDENTS_AT_ONCE)));
      if (!answer.ok) {
        setSent(0);
        return i === 0
          ? answer
          : { ...answer, message: `${students(added)} added, then it stopped. ${answer.message}` };
      }
      added += answer.data.added;
      already += answer.data.already;
    }
    setPeople([]);
    setSheet(null);
    setSent(0);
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
    <Tabs value={tab} onValueChange={setTab} className="contents">
      <FormDialog
        trigger={trigger}
        openParam="students"
        title="Add students"
        description={`to ${course}`}
        preface={<WayTabs ways={TAB_NAMES} />}
        action={tab === 'link' ? undefined : add}
        submitLabel={going > 0 ? `Add ${students(going)}` : 'Add students'}
        successMessage="Added."
        unsaved={people.length > 0 || sheet !== null}
        onDiscard={() => {
          setPeople([]);
          setSheet(null);
        }}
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
            most={MAX_ENROLLMENTS}
            sheet={sheet}
            onSheet={setSheet}
          >
            {sent > 0 && (
              <p role="status" className="text-muted-foreground text-[0.8125rem]">
                {sent} of {sheet?.people.length} added…
              </p>
            )}
          </PeopleSheet>
        </TabsContent>
        <TabsContent value="link">
          <Link offeringId={offeringId} link={link} run={run} />
        </TabsContent>
      </FormDialog>
    </Tabs>
  );
}

const TAB_NAMES = [
  ['email', 'By e-mail'],
  ['sheet', 'From a spreadsheet'],
  ['link', 'Join link'],
] as const;

const refused = (message: string) => ({
  ok: false as const,
  code: 'VALIDATION' as const,
  message,
  fieldErrors: { people: [message] },
});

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
          <div className="bg-muted ring-border flex items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3.5 ring-1">
            <span className="text-brand-ink min-w-0 flex-1 truncate text-sm font-medium">
              {link.url.replace('https://', '')}
            </span>
            <CopyButton value={link.url} label="Copy link" />
          </div>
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
