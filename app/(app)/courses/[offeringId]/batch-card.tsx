import type { ReactNode } from 'react';
import Link from 'next/link';
import { sellBatch } from './selling/actions';
import { updateOfferingFaculty } from '@/app/(app)/admin/offerings/actions';
import { updateRun } from '@/app/(app)/batches/actions';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { CopyButton } from '@/components/copy-button';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { RunFields } from '@/components/run-fields';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { Classroom } from '@/lib/data/classroom';
import type { JoinLink } from '@/lib/data/join';
import type { RunFacts } from '@/lib/data/runs';
import { runDates, runStands } from '@/lib/domain/run-words';
import { contactOf } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';

const JOINING = { open: 'Open', ended: 'Closed: the batch has ended', full: 'Closed: it is full' } as const;
const SALE = { here: 'Sold on the course page', elsewhere: 'Another batch is sold', none: 'Not on sale' } as const;
const small = 'text-brand-ink hover:text-brand-ink hover:bg-brand-soft -mr-2.5 font-semibold pointer-coarse:h-11';

const Row = ({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) => (
  <div className="flex min-h-11 items-center gap-4 border-t py-2 first:border-t-0">
    <dt className="text-muted-foreground w-20 shrink-0">{label}</dt>
    <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 font-medium">
      <span className="min-w-0 flex-1 basis-28">{children}</span>
      {action}
    </dd>
  </div>
);

// The Batch section of a batch's Overview (M23 §7.2; approved 29 Dec 2026): its days, who teaches it, whether anyone may
// still join and whether the course's page sells it. Read first; its name and days change in one small window.
export function BatchCard({
  run,
  link,
  faculty,
}: {
  run: RunFacts;
  link: JoinLink | null;
  faculty: Classroom['faculty'];
}) {
  const today = istDayKey(new Date());
  const { line, pct } = runStands(run, today);
  return (
    <Section
      icon={<PageIcon name="batches" className="size-8" />}
      title="Batch"
      description={run.course.title}
      action={
        run.keeps && (
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                Edit batch
              </Button>
            }
            icon={<PageIcon name="batches" className="size-8" />}
            title="Edit batch"
            description={run.course.title}
            action={updateRun}
            submitLabel="Save changes"
            successMessage="Saved."
          >
            <input type="hidden" name="offeringId" value={run.id} />
            <RunFields run={run} today={today} />
          </FormDialog>
        )
      }
    >
      <div className="bg-brand-soft/70 grid gap-2.5 rounded-2xl px-4 py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <b className="font-semibold">{runDates(run)}</b>
          <span className="text-muted-foreground text-sm">{line}</span>
        </div>
        {pct !== null && <Progress value={pct} aria-hidden="true" className="bg-card h-1.5" />}
      </div>
      <dl className="-my-2 text-sm">
        <Row
          label="Teachers"
          action={
            run.staffs && (
              <FormDialog
                trigger={
                  <Button variant="ghost" size="sm" aria-label="Change teachers" className={small}>
                    Change
                  </Button>
                }
                icon={<PageIcon name="faculty" className="size-8" />}
                title="Change teachers"
                description={run.title}
                action={updateOfferingFaculty}
                submitLabel="Save teachers"
                successMessage="Saved."
              >
                <input type="hidden" name="offeringId" value={run.id} />
                <PeoplePicker
                  name="faculty[]"
                  label="Who teaches it"
                  hint="One to five teachers of this workspace."
                  initial={faculty.map((one) => ({
                    id: one.id,
                    name: one.name,
                    detail: contactOf(one),
                    staff: true,
                  }))}
                  max={5}
                  scope="faculty"
                  placeholder="Search by name or e-mail"
                />
                <FieldErrors name="otherFaculty" />
              </FormDialog>
            )
          }
        >
          {run.teachers.join(', ') || 'No teacher yet'}
        </Row>
        <Row
          label="Joining"
          action={
            run.keeps && (
              <Button asChild variant="ghost" size="sm" className={small}>
                <Link href={`/courses/${run.id}/people?new=students`}>Add students</Link>
              </Button>
            )
          }
        >
          {JOINING[run.joining]}
        </Row>
        {run.sale && (
          <Row
            label="Selling"
            action={
              run.sale === 'elsewhere' && (
                <ActionForm
                  action={sellBatch}
                  submitLabel="Sell this batch"
                  submitVariant="outline"
                  submitSize="sm"
                  successMessage="The course page sells this batch now."
                >
                  <input type="hidden" name="offeringId" value={run.id} />
                </ActionForm>
              )
            }
          >
            {SALE[run.sale]}
          </Row>
        )}
      </dl>
      {link?.url && link.open && !link.draft && !link.sold && run.joining === 'open' && (
        <div className="bg-muted ring-border flex items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3.5 ring-1">
          <span className="text-brand-ink min-w-0 flex-1 truncate text-sm font-medium">
            {link.url.replace(/^https?:\/\//, '')}
          </span>
          <CopyButton value={link.url} label="Copy join link" />
        </div>
      )}
    </Section>
  );
}
