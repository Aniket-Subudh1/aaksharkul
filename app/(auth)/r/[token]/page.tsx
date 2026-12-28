import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { changeReminderEmails } from './actions';
import { ActionForm } from '@/components/action-form';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getReminderEmails } from '@/lib/data/reminders';

export const metadata: Metadata = { title: 'Reminder e-mails', robots: { index: false }, referrer: 'no-referrer' };

// M23 (INS-06): opened from a reminder e-mail, by someone who need not be signed in. Opening it changes nothing: mail
// scanners open links too.
export default function ReminderEmailsPage({ params }: PageProps<'/r/[token]'>) {
  return (
    <Suspense fallback={<Skeleton className="h-56 rounded-md" />}>
      <Reminders params={params} />
    </Suspense>
  );
}

async function Reminders({ params }: { params: PageProps<'/r/[token]'>['params'] }) {
  await connection();
  const token = decodeURIComponent((await params).token);
  const mine = await getReminderEmails(token);
  return (
    <div className="grid gap-7">
      <div className="grid justify-items-center gap-4 text-center">
        <PageIcon name={mine ? 'envelope' : 'missing'} className="size-16" />
        <div className="grid gap-2">
          <h1 className="font-display text-3xl leading-tight text-balance">
            {!mine
              ? 'This link no longer works'
              : mine.on
                ? `Stop reminder e-mails from ${mine.workspace}?`
                : `Reminder e-mails from ${mine.workspace} are off`}
          </h1>
          <p className="text-muted-foreground text-sm text-balance">
            {!mine
              ? 'Change reminder e-mails from your profile.'
              : mine.on
                ? 'These are the morning e-mails on a day with a class or a test. You still see your reminders in the app.'
                : 'You still see your reminders in the app.'}
          </p>
        </div>
      </div>
      {mine ? (
        <ActionForm
          action={changeReminderEmails}
          submitLabel={mine.on ? 'Stop these e-mails' : 'Turn them back on'}
          submitVariant={mine.on ? 'default' : 'outline'}
          // Only after a press: the page as opened says it in its heading.
          successMessage={mine.on ? 'Reminder e-mails are on again.' : undefined}
          fullWidth
        >
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="on" value={String(!mine.on)} />
        </ActionForm>
      ) : (
        <Button asChild variant="outline" className="h-10 rounded-md">
          <Link href="/profile">Open your profile</Link>
        </Button>
      )}
    </div>
  );
}
