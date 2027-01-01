'use client';

import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircleIcon, CircleNotchIcon, WarningIcon } from '@phosphor-icons/react';
import { z } from 'zod';
import {
  isMe,
  sendLateAnswers,
  sittingTicket,
} from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { ActionForm } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import {
  deviceStorage,
  keysUnder,
  OWED,
  OWED_TO_US,
  useOnline,
  useStoredUnder,
  writeStore,
} from '@/components/device-store';
import { KEPT_TESTS } from '@/components/forget-tests';
import { Countdown, ThisDevice } from '@/components/test-lobby';
import { Button } from '@/components/ui/button';
import { fromDraft, nextSave, rejoined, saved } from '@/lib/domain/outbox';
import { formatTime } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import {
  Kit,
  Owed,
  SentAnswer,
  SittingReply,
  Ticket,
  type Held,
  type Refusal,
  type SittingMessage,
} from '@/lib/schemas/sitting';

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
  const gzip = 'DecompressionStream' in window;
  const given = await sittingTicket({ assessmentId: aid, gzip }).catch(() => null);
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

type Way = Pick<Kit, 'socket' | 'ticket'>;
export const sittingUrl = ({ socket, ticket }: Way) => `${socket}?ticket=${encodeURIComponent(ticket)}`;
export const ANSWER_MS = 8_000;

export function readReply(data: unknown): SittingReply | null {
  if (typeof data !== 'string') return null;
  try {
    return SittingReply.safeParse(JSON.parse(data)).data ?? null;
  } catch {
    return null;
  }
}

// What the service knows of this attempt, asked without beginning it, once it has every answer of `items`. Null when it
// does not say.
function ask(way: Way, items: Record<string, Held> = {}): Promise<SittingReply | null> {
  return new Promise((done) => {
    const socket = new WebSocket(sittingUrl(way));
    let box = fromDraft(items);
    let timer = 0;
    const end = (reply: SittingReply | null) => {
      window.clearTimeout(timer);
      socket.onclose = null;
      socket.close();
      done(reply);
    };
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => end(null), ANSWER_MS);
    };
    const say = (message: SittingMessage) => {
      socket.send(JSON.stringify(message));
      wait();
    };
    wait();
    socket.onopen = () => say({ t: 'start', agree: false });
    socket.onclose = () => end(null);
    socket.onmessage = (event) => {
      const reply = readReply(event.data);
      if (!reply || reply.t === 'refused') return end(reply);
      // Told to every device, and no answer to what this one said.
      if (reply.t === 'told' || (reply.t === 'handed-in' && box.under && reply.n === undefined)) return;
      if (reply.t === 'started') box = rejoined(box, reply);
      else if (reply.t === 'saved') box = saved(box, reply.n, reply.held).box;
      else if (reply.t === 'handed-in' && reply.n !== undefined) box = saved(box, reply.n, {}).box;
      const save = nextSave(box);
      if (!save) return end(reply);
      box = save.box;
      say({ t: 'save', n: save.n, changes: save.changes });
    };
  });
}

// --- Answers a page could not send before it was closed (M27, EXM-09) ---

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
};
const copyOf = (text: string | null): Owed | null => Owed.safeParse(parsed(text)).data ?? null;
export const owedAt = (key: string): Owed | null => copyOf(deviceStorage()?.getItem(key) ?? null);

// Whose answers they are: the ticket says it, and only the service and our server need to know that it is a true one.
const ownerOf = ({ ticket }: Owed): string | null => {
  const [payload = ''] = ticket.split('.');
  try {
    return Ticket.parse(JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')))).studentId;
  } catch {
    return null;
  }
};

// The refusals that asking again changes nothing about. `rules`: the service no longer knows the attempt.
const NEVER: readonly Refusal[] = ['rules', 'not_started', 'closed', 'removed', 'too_big', 'unreadable'];

// Sends one copy, unless its own page is open and does (`lineTo`). Whether to try again later.
async function sendCopy(key: string, signedIn: boolean, tell: (message: string) => void): Promise<boolean> {
  const text = deviceStorage()?.getItem(key) ?? null;
  const copy = copyOf(text);
  if (!copy || copy.notAfter === 0) return false;
  // Changed meanwhile, it is its page's again.
  const put = (value: string | null) => {
    if (deviceStorage()?.getItem(key) === text) writeStore(key, value);
  };
  // Kept for the test's page to say so (`OwedHere`); on a shared computer nobody is left to read it.
  const giveUp = () => {
    put(copy.shared ? null : JSON.stringify({ ...copy, notAfter: 0 } satisfies Owed));
    return false;
  };
  if (copy.notAfter <= Date.now()) return giveUp();
  // An old browser cannot say whether the test is still open in another tab: then only once it is over.
  if (!('locks' in navigator) && (await ask(copy))?.t !== 'handed-in') return true;
  const reply = await ask(copy, copy.items);
  if (!reply) return true;
  if (reply.t === 'refused') return NEVER.includes(reply.why) ? giveUp() : true;
  put(null);
  const userId = ownerOf(copy);
  if (reply.t !== 'handed-in' || !reply.late || !signedIn || copy.shared || !userId) return false;
  const { answers } = reply.late;
  const mine = await isMe({ userId }).catch(() => null);
  if (mine?.ok && mine.data) {
    tell(`${answers} ${answers === 1 ? 'answer' : 'answers'} of ${copy.title} reached your teacher.`);
  }
  return false;
}

// The same for a test taken through our own server, which knows by itself whose answers they are and what time it is.
const ToUs = z.record(z.string(), SentAnswer);
async function sendToUs(key: string, tell: (message: string) => void): Promise<boolean> {
  const text = deviceStorage()?.getItem(key) ?? null;
  const answers = ToUs.safeParse(parsed(text)).data;
  const submissionId = key.slice(OWED_TO_US.length);
  if (!answers || !objectId.safeParse(submissionId).success) return false;
  const sent = await sendLateAnswers({
    submissionId,
    answers: Object.entries(answers).map(([itemId, answer]) => ({ itemId, answer })),
  }).catch(() => null);
  if (!sent || (!sent.ok && sent.code === 'RATE_LIMITED')) return true;
  // The attempt still runs, or is another person's.
  if (sent.ok ? sent.data.handedInAt === null : sent.code !== 'CLOSED') return false;
  if (deviceStorage()?.getItem(key) === text) writeStore(key, null);
  if (!sent.ok) tell(sent.message);
  else if (sent.data.late) tell('Your last answers reached your teacher.');
  return false;
}

// Everything this device still holds, sent; whether some of it is to be tried again. Of their answers only the student
// is told, where they are signed in.
export async function sendOwed(signedIn: boolean, tell: (message: string) => void): Promise<boolean> {
  const again: boolean[] = [];
  for (const key of keysUnder(OWED)) {
    const send = () => sendCopy(key, signedIn, tell);
    again.push(
      'locks' in navigator
        ? await navigator.locks.request(key, { ifAvailable: true }, (lock) => (lock ? send() : true))
        : await send(),
    );
  }
  if (signedIn) for (const key of keysUnder(OWED_TO_US)) again.push(await sendToUs(key, tell));
  return again.includes(true);
}

const Copies = z.array(z.tuple([z.string(), z.string().nullable()]));

// What the test's own page says to its student about them.
export function OwedHere({ path, me }: { path: string; me: string }) {
  const online = useOnline();
  const kept = Copies.parse(JSON.parse(useStoredUnder(OWED)));
  const mine = kept.flatMap(([key, text]) => {
    const copy = copyOf(text);
    return copy && copy.path === path && ownerOf(copy) === me ? [{ key, copy }] : [];
  });
  const line = 'bg-muted flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2 text-[0.8125rem]';
  return (
    <>
      {!online && mine.some(({ copy }) => copy.notAfter > 0) && (
        <p className={line} role="status">
          Your last answers are still on this <ThisDevice />. They are sent as soon as there is a connection.
        </p>
      )}
      {mine.flatMap(({ key, copy }) => {
        const answers = Object.keys(copy.items).length;
        return copy.notAfter > 0 ? (
          []
        ) : (
          <div key={key} className={line} role="status">
            <p className="min-w-48 flex-1">
              Your last {answers === 1 ? 'answer' : `${answers} answers`} could not be sent in time. Show this page to
              your teacher.
            </p>
            <ActionForm
              action={() => {
                writeStore(key, null);
                return Promise.resolve({ ok: true, data: null });
              }}
              submitLabel="Delete them"
              submitVariant="outline"
              submitSize="sm"
              confirm={{
                title: 'Delete these answers?',
                message: 'They are on this device alone, so nobody can read them after that.',
              }}
            />
          </div>
        );
      })}
    </>
  );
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
