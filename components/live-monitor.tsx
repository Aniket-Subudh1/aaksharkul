import { type ReactNode } from 'react';
import { connection } from 'next/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeftIcon, ChatCircleTextIcon, StopCircleIcon, TimerIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  endAttempt,
  endTest,
  extendAttempts,
  giveMinutes,
  messageTakers,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { ActionForm, Field } from '@/components/action-form';
import { AutoRefresh } from '@/components/auto-refresh';
import { Choice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { RowMenu } from '@/components/row-menu';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getMonitor, type Monitor, type MonitorRow } from '@/lib/data/assessments';
import { GAP_MS } from '@/lib/domain/proctoring';
import { assessmentPath } from '@/lib/domain/test-links';
import { cn } from '@/lib/cn';
import { formatClock, formatTime, PROCTOR_EVENT_LABEL } from '@/lib/format';
import { PROCTOR_LIMITS } from '@/lib/schemas/assessment';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

const Search = z.object({
  page: pageParam.catch(1),
  new: z.string().max(40).optional().catch(undefined),
});

function lastSeen(row: MonitorRow, now: Date): { text: string; tone: string } {
  if (!row.lastSeenAt) return { text: 'Not yet', tone: 'text-muted-foreground' };
  const seconds = Math.round((now.getTime() - row.lastSeenAt.getTime()) / 1000);
  if (seconds * 1000 > GAP_MS) {
    const minutes = Math.floor(seconds / 60);
    return { text: `${minutes} min ago`, tone: 'text-destructive' };
  }
  return { text: 'Just now', tone: 'text-success' };
}

function Warnings({ row }: { row: MonitorRow }) {
  if (row.warnings.includes('second_device')) {
    return <span className="text-destructive font-medium">Opened in a second tab or device</span>;
  }
  if (row.hard === 0) {
    return row.soft > 0 ? (
      <span className="text-muted-foreground">{row.soft} minor</span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }
  return (
    <span className="text-warning font-medium">
      {row.hard} · {row.warnings.map((type) => PROCTOR_EVENT_LABEL[type].toLowerCase()).join(', ')}
    </span>
  );
}

// TP-08 (mock-up "Live monitor"): who is writing now, how far they are, their time and warnings, and when each was
// last heard from. Whoever manages the test adds time, sends a message or ends an attempt — one person or everyone; a
// head of department watches. It reloads every 15 seconds. Shared by a course's assessments and standalone tests. A test
// at the edge (M20c, EXM-06) shows how many, and acts on everyone at once or gives one student minutes.
export async function LiveMonitor({
  params,
  searchParams,
}: {
  params: Promise<{ offeringId?: string; aid: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { offeringId, aid } = await params;
  const { page, new: open } = Search.parse(await searchParams);
  const m = await getMonitor(aid, page);
  if (m.path !== assessmentPath(offeringId ?? null, aid)) notFound();
  const base = `${m.path}/monitor`;
  const { counts, edge } = m;
  if (edge) {
    const over = m.assessment.state === 'closed' && edge.counts?.answering === 0;
    const running = m.assessment.state !== 'upcoming' && !over;
    return (
      <Frame m={m}>
        <Section
          icon={<PageIcon name="live" className="size-8" />}
          title="Live monitor"
          description="How many have started, are answering and have handed in. Refreshes every 15 seconds."
          action={
            running && (
              <>
                {m.canGiveTime && <GiveMinutesDialog m={m} />}
                {m.canAct && <MessageDialog m={m} trigger="Message everyone" />}
                {m.canAct && edge.canEnd && <EndForEveryone m={m} answering={edge.counts?.answering ?? null} />}
              </>
            )
          }
        >
          <Tiles
            tiles={[
              { icon: <PageIcon name="students" className="size-7" />, value: edge.counts?.started, label: 'Started' },
              { icon: <PageIcon name="tests" className="size-7" />, value: edge.counts?.answering, label: 'Answering' },
              { icon: <PageIcon name="handin" className="size-7" />, value: edge.counts?.handedIn, label: 'Handed in' },
            ]}
          />
          <p className="text-muted-foreground text-[0.8125rem] empty:hidden" role="status">
            {[
              !edge.counts && 'We cannot count them just now. The test goes on, and this page keeps trying.',
              m.assessment.state === 'upcoming' && 'It has not opened yet. People are counted here as they start.',
              edge.minutes > 0 && `Everyone has ${edge.minutes} extra minutes.`,
              edge.endedAt && `Ended for everyone at ${formatTime(edge.endedAt)}.`,
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        </Section>
      </Frame>
    );
  }
  const tiles: Tile[] = [
    { icon: <PageIcon name="tests" className="size-7" />, value: counts.writing, label: 'Writing now' },
    { icon: <PageIcon name="handin" className="size-7" />, value: counts.handedIn, label: 'Handed in' },
    {
      icon: <PageIcon name="warning" className="size-7" />,
      value: counts.warned,
      label: 'With warnings',
      tone: counts.warned > 0 ? 'text-warning' : '',
    },
    {
      icon: <PageIcon name="missing" className="size-7" />,
      value: counts.lost,
      label: 'Connection lost',
      tone: counts.lost > 0 ? 'text-destructive' : '',
    },
  ];
  const target = open?.match(/^(time|message)-([a-f\d]{24})$/);
  const person = target ? m.rows.find((row) => row.id === target[2]) : undefined;
  return (
    <Frame m={m}>
      <Section
        icon={<PageIcon name="live" className="size-8" />}
        title="Live monitor"
        description={`Who is writing now, how far they are${m.assessment.proctoring ? ', and every warning as it happens' : ''}. Refreshes every 15 seconds.`}
        action={
          counts.writing > 0 && (
            <>
              {m.canGiveTime && <TimeDialog m={m} trigger="Add time to all" />}
              {m.canAct && <MessageDialog m={m} trigger="Message all" />}
            </>
          )
        }
      >
        <Tiles tiles={tiles} />
        {!m.assessment.proctoring && (
          <p className="text-muted-foreground text-[0.8125rem]">
            This test is not proctored, so no warnings are recorded. You can still add time, send messages and end
            attempts.
          </p>
        )}
        <DataTable
          bare
          columns={[
            {
              header: offeringId ? 'Student' : 'Candidate',
              cell: (row) => (
                <span className="grid min-w-44">
                  <span className="truncate font-semibold">{row.student.name}</span>
                  <span className="text-muted-foreground truncate text-xs">{row.student.contact}</span>
                </span>
              ),
            },
            {
              header: 'Progress',
              cell: (row) => (
                <span className="flex min-w-36 items-center gap-3">
                  <span className="bg-muted h-1.5 w-24 shrink-0 overflow-hidden rounded-full">
                    <span
                      className="bg-foreground block h-full rounded-full"
                      style={{ width: `${row.questions ? (100 * row.answered) / row.questions : 0}%` }}
                    />
                  </span>
                  <span className="whitespace-nowrap tabular-nums">
                    {row.answered} / {row.questions}
                  </span>
                </span>
              ),
            },
            {
              header: 'Time left',
              cell: (row) => {
                const left = row.deadlineAt.getTime() - m.now.getTime();
                return (
                  <span className="whitespace-nowrap">
                    <b className="font-semibold tabular-nums">{left > 0 ? formatClock(left) : 'Time up'}</b>
                    {row.extraMin > 0 && <span className="text-primary"> +{row.extraMin} min</span>}
                  </span>
                );
              },
            },
            { header: 'Warnings', cell: (row) => <Warnings row={row} /> },
            {
              header: 'Last seen',
              cell: (row) => {
                const seen = lastSeen(row, m.now);
                return <span className={cn('whitespace-nowrap', seen.tone)}>{seen.text}</span>;
              },
            },
            {
              header: '',
              className: 'w-12',
              cell: (row) => {
                const addTime = {
                  kind: 'link' as const,
                  label: 'Add time',
                  href: `${base}?new=time-${row.id}`,
                  icon: <TimerIcon />,
                };
                if (!m.canAct) return m.canGiveTime && <RowMenu label={row.student.name} items={[addTime]} />;
                return (
                  <RowMenu
                    label={row.student.name}
                    items={[
                      addTime,
                      {
                        kind: 'link',
                        label: 'Send a message',
                        href: `${base}?new=message-${row.id}`,
                        icon: <ChatCircleTextIcon />,
                      },
                      { kind: 'separator' },
                      {
                        kind: 'action',
                        label: 'End attempt',
                        icon: <StopCircleIcon />,
                        action: endAttempt,
                        fields: { submissionId: row.id },
                        destructive: true,
                        confirm: {
                          title: `End ${row.student.name}’s attempt?`,
                          message:
                            'The answers they have saved are handed in now and they cannot write any more. This is recorded.',
                          confirmLabel: 'End attempt',
                          destructive: true,
                        },
                      },
                    ]}
                  />
                );
              },
            },
          ]}
          rows={m.rows}
          rowKey={(row) => row.id}
          total={counts.writing}
          page={page}
          pageSize={pageSize}
          query={{}}
          path={base}
          empty={
            m.assessment.state === 'upcoming'
              ? 'It has not opened yet. People appear here as they start.'
              : 'Nobody is writing now.'
          }
        />
      </Section>
      {m.canGiveTime && person && target?.[1] === 'time' && <TimeDialog m={m} person={person} />}
      {m.canAct && person && target?.[1] === 'message' && <MessageDialog m={m} person={person} />}
    </Frame>
  );
}

function Frame({ m, children }: { m: Monitor; children: ReactNode }) {
  return (
    <>
      <AutoRefresh seconds={15} />
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href={`${m.path}/edit`}>
          <ArrowLeftIcon /> {m.assessment.title}
        </Link>
      </Button>
      {children}
    </>
  );
}

type Tile = { icon: ReactNode; value: number | undefined; label: string; tone?: string };

const Tiles = ({ tiles }: { tiles: Tile[] }) => (
  <dl className={cn('grid grid-cols-2 gap-3', tiles.length === 3 ? 'sm:grid-cols-3' : 'lg:grid-cols-4')}>
    {tiles.map((tile) => (
      <div key={tile.label} className="ring-border/70 flex items-center gap-3 rounded-md px-3.5 py-3 ring-1">
        <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md">
          {tile.icon}
        </span>
        <div className="grid min-w-0">
          <dd className={cn('text-lg leading-tight font-semibold tabular-nums', tile.tone)}>
            {tile.value?.toLocaleString('en-IN') ?? '—'}
          </dd>
          <dt className="text-muted-foreground order-first text-xs">{tile.label}</dt>
        </div>
      </div>
    ))}
  </dl>
);

function GiveMinutesDialog({ m }: { m: Monitor }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          <TimerIcon /> Give minutes
        </Button>
      }
      icon={<PageIcon name="session" className="size-8" />}
      title="Give minutes"
      description="Added to the time they have. It shows on their timer within a few seconds. This is recorded."
      action={giveMinutes}
      submitLabel="Give minutes"
      successMessage="Minutes given."
    >
      <input type="hidden" name="assessmentId" value={m.assessment.id} />
      <div className="group/who grid gap-5">
        <Choice
          name="to"
          label="Who"
          options={[
            { value: 'everyone', label: 'Everyone' },
            { value: 'one', label: 'One student', flag: true },
          ]}
          defaultValue="everyone"
        />
        <div className="hidden group-has-[[data-flag]:is(:checked,[data-state=checked])]/who:block">
          <PeoplePicker
            name="userIds[]"
            label="Student"
            initial={[]}
            max={1}
            scope="students"
            placeholder="Name, e-mail or ID"
          />
        </div>
      </div>
      <Field name="minutes" label="Minutes">
        <NumberInput name="minutes" min={1} max={PROCTOR_LIMITS.addMinutes} required />
      </Field>
    </FormDialog>
  );
}

function EndForEveryone({ m, answering }: { m: Monitor; answering: number | null }) {
  const those =
    answering === null
      ? 'Whoever is answering is'
      : answering === 1
        ? 'The one student who is answering is'
        : `The ${answering.toLocaleString('en-IN')} students who are answering are`;
  return (
    <ActionForm
      action={endTest}
      submitLabel="End for everyone"
      submitVariant="destructive"
      submitSize="sm"
      submitIcon={<StopCircleIcon />}
      confirm={{
        title: 'End this test for everyone?',
        message: `${those} handed in now, with the answers saved so far. Nobody can start it after that. This is recorded.`,
      }}
    >
      <input type="hidden" name="assessmentId" value={m.assessment.id} />
    </ActionForm>
  );
}

function TimeDialog({ m, person, trigger }: { m: Monitor; person?: MonitorRow; trigger?: string }) {
  return (
    <FormDialog
      trigger={
        trigger && (
          <Button variant="outline" size="sm">
            <TimerIcon /> {trigger}
          </Button>
        )
      }
      openParam={person && `time-${person.id}`}
      icon={<PageIcon name="session" className="size-8" />}
      title={person ? `Add time for ${person.student.name}` : 'Add time for everyone writing'}
      description="Added to each running attempt now, and shown on their timer within 15 seconds. This is recorded."
      action={extendAttempts}
      submitLabel="Add time"
      successMessage="Time added."
    >
      <input type="hidden" name="assessmentId" value={m.assessment.id} />
      {person && <input type="hidden" name="submissionId" value={person.id} />}
      <Field name="minutes" label="Extra time">
        <NumberInput name="minutes" min={1} max={PROCTOR_LIMITS.addMinutes} unit="minutes" required />
      </Field>
    </FormDialog>
  );
}

function MessageDialog({ m, person, trigger }: { m: Monitor; person?: MonitorRow; trigger?: string }) {
  return (
    <FormDialog
      trigger={
        trigger && (
          <Button variant="outline" size="sm">
            <ChatCircleTextIcon /> {trigger}
          </Button>
        )
      }
      openParam={person && `message-${person.id}`}
      icon={<PageIcon name="chat" className="size-8" />}
      title={person ? `Message ${person.student.name}` : m.edge ? 'Message everyone' : 'Message everyone writing'}
      description={
        m.edge
          ? 'It shows at the top of every running test within a few seconds, and to those who start later. This is recorded.'
          : 'It appears at the top of their test within 15 seconds.'
      }
      action={messageTakers}
      submitLabel="Send"
      successMessage="Message sent."
    >
      <input type="hidden" name="assessmentId" value={m.assessment.id} />
      {person && <input type="hidden" name="submissionId" value={person.id} />}
      <Field name="text" label="Message">
        <Textarea name="text" required maxLength={PROCTOR_LIMITS.message} rows={3} />
      </Field>
    </FormDialog>
  );
}
