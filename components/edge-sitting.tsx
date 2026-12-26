'use client';

import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircleIcon, CircleNotchIcon, WarningIcon } from '@phosphor-icons/react';
import { z } from 'zod';
import { sittingTicket } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { FormDialog } from '@/components/form-dialog';
import { KEPT_TESTS } from '@/components/forget-tests';
import { Countdown, ThisDevice } from '@/components/test-lobby';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/lib/format';
import { Kit, SittingReply, type Refusal, type SittingMessage } from '@/lib/schemas/sitting';

// M20c (EXM-01, EXM-02): a test taken at the edge, on the student's device. The test's page gets it ready: the locked
// paper and the ticket, kept in the browser's own cache of files. From then on the test can be started, taken and gone
// on with while our server does not answer. `/take` reads what is kept here.

const kitAt = (aid: string) => `/take/${aid}/kit`;
const paperAt = (aid: string, name: string) => `/take/${aid}/${name}`;
const Kept = z.object({ key: z.string(), kit: Kit });

// Null in a browser that keeps nothing (some private windows): then our server is asked each time.
const files = (): Promise<Cache | null> =>
  typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(KEPT_TESTS).catch(() => null);

export type Ready = { kit: Kit; paper: ArrayBuffer };
type Prepared =
  | ({ is: 'ready' } & Ready)
  // Refused, with what our server says.
  | { is: 'refused'; message: string }
  // Our server or the file store did not answer.
  | { is: 'unheard' }
  // This test is taken through our server after all.
  | { is: 'elsewhere' };

export async function kept(aid: string): Promise<(Ready & { key: string }) | null> {
  const cache = await files();
  const found = Kept.safeParse(await (await cache?.match(kitAt(aid)))?.json()).data;
  const paper = found && (await cache?.match(paperAt(aid, found.kit.pack.sha256)));
  return paper ? { ...found, paper: await paper.arrayBuffer() } : null;
}

export async function forget(aid: string): Promise<void> {
  const cache = await files();
  for (const { url } of (await cache?.keys()) ?? []) {
    if (new URL(url).pathname.startsWith(`/take/${aid}/`)) await cache?.delete(url);
  }
}

// `key` is what the ticket depends on (`getAssessmentPage`): with the same one, what is kept is still good.
export async function prepare(aid: string, key: string): Promise<Prepared> {
  const before = await kept(aid);
  if (before && before.key === key) return { is: 'ready', kit: before.kit, paper: before.paper };
  const given = await sittingTicket({ assessmentId: aid }).catch(() => null);
  if (!given) return { is: 'unheard' };
  if (!given.ok) return { is: 'refused', message: given.message };
  const kit = given.data;
  if (!kit) return { is: 'elsewhere' };
  const same = before?.kit.pack.sha256 === kit.pack.sha256;
  const paper = same
    ? before.paper
    : await fetch(kit.pack.url).then(
        (response) => (response.ok ? response.arrayBuffer() : null),
        () => null,
      );
  if (!paper) return { is: 'unheard' };
  await forget(aid);
  const cache = await files();
  // A device with no room left goes on from memory.
  await Promise.all([
    cache?.put(paperAt(aid, kit.pack.sha256), new Response(paper)),
    cache?.put(kitAt(aid), new Response(JSON.stringify({ key, kit } satisfies z.input<typeof Kept>))),
  ]).catch(() => null);
  return { is: 'ready', kit, paper };
}

export const sittingUrl = ({ socket, ticket }: Kit) => `${socket}?ticket=${encodeURIComponent(ticket)}`;
export const ANSWER_MS = 8_000;

export function readReply(data: unknown): SittingReply | null {
  if (typeof data !== 'string') return null;
  try {
    return SittingReply.safeParse(JSON.parse(data)).data ?? null;
  } catch {
    return null;
  }
}

// What the service knows of this attempt, asked once and without beginning it. Null when it does not say.
function ask(kit: Kit): Promise<SittingReply | null> {
  return new Promise((done) => {
    const socket = new WebSocket(sittingUrl(kit));
    const end = (reply: SittingReply | null) => {
      window.clearTimeout(timer);
      socket.close();
      done(reply);
    };
    const timer = window.setTimeout(() => end(null), ANSWER_MS);
    socket.onopen = () => socket.send(JSON.stringify({ t: 'start', agree: false } satisfies SittingMessage));
    socket.onmessage = (event) => end(readReply(event.data));
    socket.onerror = () => end(null);
  });
}

// Why a sitting could not begin, for the refusals that asking again does not change.
export const REFUSED: Partial<Record<Refusal, string>> = {
  closed: 'This test has closed.',
  removed: 'You are no longer in this test. Ask your teacher.',
};

// J1's last words; or, with marks shown at once (TP-11), where they will be.
export const resultComes = (atOnce: boolean, here: string) =>
  atOnce ? `Your marks show ${here} in about a minute.` : 'Your result comes when your teacher publishes it.';

const RETRY_MS = 5_000;
const RETRY_MOST_MS = 60_000;
// Before the opening each device speaks to its sitting once, at a moment of its own within this time.
const EARLY_MS = 10 * 60_000;
// The longest a browser's timer waits is 24 days.
const DAY_MS = 86_400_000;

// The lobby's own part of a packed test: getting it ready, the countdown, and Start or Continue. At opening time Start
// appears by the corrected clock of the device: our server is not asked, since everyone waits for the same second.
export function EdgeLobby({
  assessmentId,
  sitting,
  opensAt,
  serverNow,
  caption,
  attemptsLeft,
  tab,
  mode,
  clock,
  children,
}: {
  assessmentId: string;
  sitting: string;
  opensAt: string;
  serverNow: number;
  caption: string;
  // Whether another attempt follows this one, once our server has heard of it.
  attemptsLeft: boolean;
  // The name of the tab the test runs in.
  tab: string;
  mode: string;
  // The dialog's first rule, and the rest with the tick.
  clock: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [untilOpen] = useState(() => new Date(opensAt).getTime() - serverNow);
  const [open, setOpen] = useState(untilOpen <= 0);
  // What the service said: `begin` when this attempt has not begun, or when it did not say.
  const [place, setPlace] = useState<'begin' | 'running' | { handedInAt: number } | { refused: string } | null>(
    open ? null : 'begin',
  );
  const kit = prepared?.is === 'ready' ? prepared.kit : null;

  useEffect(() => {
    let left = false;
    let timer = 0;
    async function go(wait: number) {
      const next = await prepare(assessmentId, sitting);
      if (left) return;
      setPrepared(next);
      if (next.is === 'elsewhere') router.refresh();
      // Not all together: a class that waits for a server which has just come back asks over half the time again.
      if (next.is === 'unheard') {
        timer = window.setTimeout(() => void go(Math.min(2 * wait, RETRY_MOST_MS)), wait * (1 + Math.random() / 2));
      }
    }
    void go(RETRY_MS);
    // The page the test opens on, and its scripts.
    router.prefetch('/take');
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [assessmentId, sitting, router]);

  const onReply = useEffectEvent((reply: SittingReply | null) => {
    if (reply?.t === 'started') setPlace('running');
    else if (reply?.t === 'handed-in') {
      setPlace({ handedInAt: reply.handedInAt });
      void forget(assessmentId);
    } else if (reply?.t === 'refused' && REFUSED[reply.why]) setPlace({ refused: REFUSED[reply.why] ?? '' });
    else setPlace((known) => known ?? 'begin');
  });
  // Asked when the page is opened during the test, and again on coming back from the test's own tab, where it may have
  // been handed in.
  const unknown = place === null;
  const running = place === 'running';
  useEffect(() => {
    if (!kit || (!unknown && !running)) return;
    const look = () => void ask(kit).then(onReply);
    if (unknown) return look();
    const seen = () => {
      if (document.visibilityState === 'visible') look();
    };
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [kit, unknown, running]);

  // The sitting asks its test's room about this student when a device first connects. Done now, Start waits for neither,
  // when everyone presses it in the same second.
  useEffect(() => {
    if (!kit || open || untilOpen > DAY_MS) return;
    const wait = Math.max(0, untilOpen - EARLY_MS) + Math.random() * Math.min(untilOpen, EARLY_MS) * 0.9;
    const timer = window.setTimeout(() => void ask(kit), wait);
    return () => window.clearTimeout(timer);
  }, [kit, open, untilOpen]);

  const handedIn = typeof place === 'object' && place !== null && 'handedInAt' in place ? place.handedInAt : null;
  // Our server hears of a hand-in some seconds later. This page is read again then only where that changes something:
  // the marks are out at once, or another attempt can begin.
  const again = handedIn !== null && (attemptsLeft || kit?.atOnce === true);
  const onAgain = useEffectEvent(() => router.refresh());
  useEffect(() => {
    if (!again) return;
    let timer = 0;
    const next = (wait: number) => {
      timer = window.setTimeout(
        () => {
          if (document.visibilityState === 'visible') onAgain();
          next(Math.min(2 * wait, RETRY_MOST_MS));
        },
        wait * (1 + Math.random() / 2),
      );
    };
    next(2 * RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [again]);

  if (handedIn !== null) {
    return (
      <div className="bg-muted/60 grid gap-1 rounded-md p-4 text-center" role="status">
        <b className="text-lg font-semibold">Handed in at {formatTime(new Date(handedIn))}.</b>
        <span className="text-muted-foreground text-[0.8125rem]">{resultComes(kit?.atOnce === true, 'here')}</span>
      </div>
    );
  }
  const refused = prepared?.is === 'refused' ? prepared.message : null;
  const shut = refused ?? (typeof place === 'object' && place !== null && 'refused' in place ? place.refused : null);
  return (
    <>
      {!open && <Countdown opensAt={opensAt} serverNow={serverNow} caption={caption} onOpen={() => setOpen(true)} />}
      {shut ? (
        <p className="bg-muted flex items-center gap-2 rounded-md px-3 py-2 text-[0.8125rem]" role="status">
          <WarningIcon className="size-4 shrink-0" />
          {shut}
        </p>
      ) : place === 'running' ? (
        <Button asChild size="lg" className="h-11 w-full">
          <a href={`/take#${assessmentId}`} target={tab}>
            Continue
          </a>
        </Button>
      ) : !open || !kit || !place ? (
        <Button size="lg" disabled className="h-11 w-full">
          Start{open && ` ${mode}`}
        </Button>
      ) : (
        <FormDialog
          trigger={
            <Button size="lg" className="h-11 w-full">
              Start {mode}
            </Button>
          }
          title={`Start the ${mode}`}
          description={clock}
          action={() => Promise.resolve({ ok: true, data: { next: `/take#${assessmentId}&agreed` } })}
          submitLabel={`Start ${mode}`}
          successMessage={`Your ${mode} is open in a new tab.`}
          newWindow={tab}
          onOpened={() => setPlace('running')}
        >
          {children}
        </FormDialog>
      )}
      {!shut && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs" role="status">
          {kit ? (
            <>
              <CheckCircleIcon weight="fill" className="text-success size-4 shrink-0" />
              <span>
                Ready on this <ThisDevice />.{' '}
                {place === 'begin' && 'Nothing starts until you press Start, so you can leave and come back.'}
              </span>
            </>
          ) : prepared?.is === 'unheard' ? (
            <>
              <WarningIcon className="text-warning size-4 shrink-0" />
              We cannot get this ready just now. We keep trying; stay on this page.
            </>
          ) : (
            <>
              <CircleNotchIcon className="size-4 shrink-0 animate-spin" />
              Getting ready…
            </>
          )}
        </p>
      )}
    </>
  );
}
