'use client';

import { useState } from 'react';
import { inviteToTest } from '@/app/(app)/tests/actions';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PeopleInput, TYPED, type PersonNote } from '@/components/people-input';
import { PeopleSheet, WayTabs, type SheetFile } from '@/components/people-sheet';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { isAddress, NOT_AN_ADDRESS, splitPeople } from '@/lib/domain/people-list';
import { TEST_LIMITS } from '@/lib/schemas/tests';

const WAYS = [
  ['email', 'By e-mail'],
  ['sheet', 'From a spreadsheet'],
] as const;

const noteOf = (person: string): PersonNote | undefined =>
  isAddress(person) ? undefined : { text: NOT_AN_ADDRESS, wrong: true };

// TP-01: each address gets the test's dates and one of its links.
export function InviteToTest({
  assessmentId,
  link,
  openParam,
}: {
  assessmentId: string;
  link: { id: string; label: string; accessCode: string | null };
  openParam: string;
}) {
  const [way, setWay] = useState('email');
  const [people, setPeople] = useState<string[]>([]);
  const [sheet, setSheet] = useState<SheetFile | null>(null);

  // The list is kept here, outside the window, which opens empty the next time.
  const clear = () => {
    setPeople([]);
    setSheet(null);
  };
  // What is still typed in the box goes too, and what is not an address stays out or is said by the action.
  const send = async (form: FormData) => {
    const typed = splitPeople(String(form.get(TYPED) ?? ''));
    const all = way === 'sheet' ? (sheet?.people ?? []) : [...people.filter((person) => !noteOf(person)), ...typed];
    form.set('emails', all.join('\n'));
    const sent = await inviteToTest(form);
    if (sent.ok) clear();
    return sent;
  };
  return (
    <Tabs value={way} onValueChange={setWay} className="contents">
      <FormDialog
        openParam={openParam}
        icon={<PageIcon name="envelope" className="size-8" />}
        title="Invite by e-mail"
        description={`Each person gets the test’s dates and the “${link.label}” link.${link.accessCode ? ' Send the access code separately.' : ''}`}
        preface={<WayTabs ways={WAYS} />}
        action={send}
        submitLabel="Send invitations"
        successMessage="Invitations are on their way."
        unsaved={people.length > 0 || sheet !== null}
        onDiscard={clear}
      >
        <input type="hidden" name="assessmentId" value={assessmentId} />
        <input type="hidden" name="linkId" value={link.id} />
        <TabsContent value="email">
          <PeopleInput
            name="emails"
            label="E-mail address"
            hint="Press Enter to add it to the list. Paste many at once, and they are split for you."
            placeholder="name@example.com"
            people={people}
            onChange={setPeople}
            noteOf={noteOf}
          />
        </TabsContent>
        <TabsContent value="sheet">
          <PeopleSheet
            name="emails"
            label="Spreadsheet of people to invite"
            most={TEST_LIMITS.invitesPerSend}
            sheet={sheet}
            onSheet={setSheet}
          />
        </TabsContent>
      </FormDialog>
    </Tabs>
  );
}
