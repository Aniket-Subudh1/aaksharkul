'use client';

import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { leaveSharedComputer } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { emptyOf, Runner, type Line } from '@/components/assessment-runner';
import { deviceStorage, writeStore } from '@/components/device-store';
import {
  ANSWER_MS,
  forget,
  kept,
  prepare,
  readReply,
  REFUSED,
  resultComes,
  sittingUrl,
  type Ready,
} from '@/components/edge-sitting';
import { Button } from '@/components/ui/button';
import type { AttemptDTO } from '@/lib/data/assessments';
import { sectionStanding } from '@/lib/domain/attempts';
import {
  changed,
  draftOf,
  fromDraft,
  looked,
  nextSave,
  rejoined,
  saved,
  unsent,
  type Outbox,
} from '@/lib/domain/outbox';
import { itemsOf, unlock } from '@/lib/domain/pack';
import { formatTime } from '@/lib/format';
import { objectId } from '@/lib/schemas/common';
import {
  Draft,
  Pack,
  PaperOrder,
  type HandedIn,
  type Held,
  type Kit,
  type Refusal,
  type SittingMessage,
  type SittingReply,
} from '@/lib/schemas/sitting';

// --- The line to the service (EXM-02, EXM-03) ---

type Started = Extract<SittingReply, { t: 'started' }>;
type State = {
  // What the service said of this sitting; null until its first answer.
  sitting: Omit<Started, 't' | 'now' | 'items'> | null;
  box: Outbox;
  redrawn: Record<string, number>;
  // The service's clock less this device's; and the time, by the service's clock, that says which sections are open.
  ahead: number;
  at: number;
  offline: boolean;
  // The last save was refused, and goes again.
  refused: boolean;
  handing: boolean;
  notice: string | null;
  opensAt: number | null;
  end: HandedIn | { refused: Refusal } | null;
};

const SAVE_AFTER_MS = 2_000;
// Someone who writes without a pause is saved at least this often.
const SAVE_AT_MOST_MS = 10_000;
const BETWEEN_MS = 1_000;
const AGAIN_MS = 5_000;
const RECONNECT_MOST_MS = 15_000;
const NO_CONNECTION = 'No connection. Try again in a moment.';

function draftAt(key: string): Record<string, Held> {
  try {
    return Draft.safeParse(JSON.parse(deviceStorage()?.getItem(key) ?? '{}')).data ?? {};
  } catch {
    return {};
  }
}

// One conversation with a sitting: a message at a time, and nothing is taken as said until it was answered. Lost, it is
// opened again, begins with `start`, and sends what is still owed.
function lineTo(kit: Kit, agree: boolean) {
  const draftKey = `lms-attempt-${kit.submissionId}`;
  let state: State = {
    sitting: null,
    box: fromDraft(draftAt(draftKey)),
    redrawn: {},
    ahead: 0,
    at: 0,
    offline: false,
    refused: false,
    handing: false,
    notice: null,
    opensAt: null,
    end: null,
  };
  let notify = () => {};
  let live = false;
  let socket: WebSocket | null = null;
  let asked: SittingMessage['t'] | null = null;
  // Whether this connection has begun with a start that was answered.
  let joined = false;
  let tries = 0;
  let sentAt = 0;
  let changedAt = 0;
  let owedSince = 0;
  let quietUntil = 0;
  // A save the service will not take however often it is sent; it does not hold up the hand-in.
  let stuck = false;
  let section: { to: string; done: (refused: string | null) => void } | null = null;
  const flushes: (() => void)[] = [];
  let handed = () => {};
  const timers = { next: 0, answer: 0, open: 0 };

  function set(next: Partial<State>) {
    const before = state;
    state = { ...state, ...next };
    if (next.box && next.box !== before.box) {
      const draft = draftOf(state.box);
      writeStore(draftKey, Object.keys(draft).length > 0 ? JSON.stringify(draft) : null);
    }
    notify();
  }
  const owes = () => Object.keys(state.box.owed).length > 0;
  const flushed = () => flushes.splice(0).forEach((done) => done());
  function leftSection(refused: string | null) {
    section?.done(refused);
    section = null;
  }
  // The questions whose answer on the screen is no longer the one kept.
  const redrawn = (after: Outbox) => {
    const answer = (box: Outbox, id: string) => JSON.stringify(box.items[id]?.answer ?? null);
    const other = [...new Set([...Object.keys(state.box.items), ...Object.keys(after.items)])].filter(
      (id) => answer(state.box, id) !== answer(after, id),
    );
    return { ...state.redrawn, ...Object.fromEntries(other.map((id) => [id, (state.redrawn[id] ?? 0) + 1])) };
  };

  function open() {
    window.clearTimeout(timers.open);
    if (!live || socket || state.end) return;
    const mine = new WebSocket(sittingUrl(kit));
    socket = mine;
    timers.answer = window.setTimeout(lost, ANSWER_MS);
    mine.onopen = () => {
      window.clearTimeout(timers.answer);
      next();
    };
    mine.onmessage = (event) => {
      if (mine === socket) heard(readReply(event.data));
    };
    mine.onclose = () => {
      if (mine === socket) lost();
    };
  }

  function hangUp() {
    window.clearTimeout(timers.next);
    window.clearTimeout(timers.answer);
    window.clearTimeout(timers.open);
    const gone = socket;
    socket = null;
    asked = null;
    joined = false;
    gone?.close();
  }

  function lost() {
    hangUp();
    if (!live || state.end) return;
    // At once the first time, since a quiet connection is closed now and then; after that with growing waits.
    const wait = tries === 0 ? 0 : Math.min(RECONNECT_MOST_MS, 500 * 2 ** tries) * (0.5 + Math.random() / 2);
    tries++;
    set({ box: unsent(state.box), offline: tries > 1 || !navigator.onLine });
    leftSection(NO_CONNECTION);
    flushed();
    timers.open = window.setTimeout(open, wait);
  }

  function say(message: SittingMessage) {
    asked = message.t;
    sentAt = Date.now();
    socket?.send(JSON.stringify(message));
    timers.answer = window.setTimeout(lost, ANSWER_MS);
  }

  // What is said next, if anything is due.
  function next() {
    window.clearTimeout(timers.next);
    if (asked || state.end || socket?.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const at = (time: number) => {
      timers.next = window.setTimeout(next, time - now);
    };
    if (now < quietUntil) return at(quietUntil);
    if (!joined) return say({ t: 'start', agree });
    const urgent = section !== null || state.handing || flushes.length > 0;
    if (urgent ? !(state.handing && stuck) : owes()) {
      const due = Math.max(sentAt + BETWEEN_MS, Math.min(changedAt + SAVE_AFTER_MS, owedSince + SAVE_AT_MOST_MS));
      if (!urgent && now < due) return at(due);
      const save = nextSave(state.box, urgent);
      if (save) {
        set({ box: save.box });
        return say({ t: 'save', n: save.n, changes: save.changes });
      }
    }
    flushed();
    if (section) say({ t: 'section', to: section.to });
    else if (state.handing) say({ t: 'hand-in' });
  }

  function heard(reply: SittingReply | null) {
    if (!reply) return lost();
    if (reply.t === 'told') {
      const { sitting } = state;
      const { now, deadlineAt, messages } = reply;
      set({ sitting: sitting && { ...sitting, deadlineAt, messages }, ahead: now - Date.now() });
      return;
    }
    if (reply.t === 'handed-in') return finish({ handedInAt: reply.handedInAt, by: reply.by });
    const answered = asked;
    asked = null;
    window.clearTimeout(timers.answer);
    if (reply.t === 'started') {
      const { now, items, startedAt, deadlineAt, paper, drawn, messages, visits, currentSectionId, lastItemId } = reply;
      const sitting = { startedAt, deadlineAt, paper, drawn, messages, visits, currentSectionId, lastItemId };
      const box = rejoined(state.box, { items });
      joined = true;
      tries = 0;
      set({ sitting, redrawn: redrawn(box), box, ahead: now - Date.now(), at: now, offline: false, opensAt: null });
    } else if (reply.t === 'saved') {
      const sent = state.box.under?.counters ?? {};
      const { box, replaced } = saved(state.box, reply.n, reply.held);
      // Another device's answer has the same or a higher counter; a lower one, or none, means the section had closed.
      const newer = replaced.some((id) => (reply.held[id]?.c ?? 0) >= sent[id]);
      stuck = false;
      set({
        redrawn: replaced.length > 0 ? redrawn(box) : state.redrawn,
        box,
        refused: false,
        ...(replaced.length > 0 && {
          notice: newer
            ? 'You answered this on another device later, so that answer is kept.'
            : 'The time for that section is over, so your last change there was not kept.',
        }),
      });
      owedSince = owes() ? Date.now() : 0;
    } else if (reply.t === 'section') {
      const { sitting } = state;
      const { visits, currentSectionId } = reply;
      set({ sitting: sitting && { ...sitting, visits, currentSectionId }, at: Date.now() + state.ahead });
      leftSection(null);
    } else if (answered === 'start') {
      if (reply.why === 'rules' || REFUSED[reply.why]) return finish({ refused: reply.why });
      if (reply.why === 'not_open') set({ opensAt: reply.opensAt ?? null });
      quietUntil = Date.now() + AGAIN_MS * (0.5 + Math.random() / 2);
    } else if (answered === 'section' && (reply.why === 'section_closed' || reply.why === 'section_gated')) {
      leftSection(
        reply.why === 'section_closed'
          ? 'That section is closed.'
          : 'Finish the section before it first; it has no going back.',
      );
    } else {
      stuck = reply.why === 'too_big' || reply.why === 'unreadable';
      // Time is up here before it is there, or the sitting is not known: a start says which.
      if (reply.why === 'over' || reply.why === 'not_started') joined = false;
      set({ box: unsent(state.box), refused: answered === 'save' });
      leftSection('Try again in a moment.');
      flushed();
      quietUntil = Date.now() + AGAIN_MS;
    }
    next();
  }

  function finish(end: NonNullable<State['end']>) {
    set({ end, ...('handedInAt' in end && { box: fromDraft({}) }) });
    hangUp();
    leftSection(null);
    flushed();
    handed();
  }

  const online = () => {
    tries = 0;
    open();
  };
  const seen = () => {
    if (document.visibilityState === 'visible') online();
  };

  return {
    state: () => state,
    subscribe(told: () => void) {
      notify = told;
      live = true;
      window.addEventListener('online', online);
      window.addEventListener('offline', lost);
      document.addEventListener('visibilitychange', seen);
      open();
      return () => {
        live = false;
        notify = () => {};
        window.removeEventListener('online', online);
        window.removeEventListener('offline', lost);
        document.removeEventListener('visibilitychange', seen);
        hangUp();
      };
    },
    change(itemId: string, sectionId: string | null, what: Partial<Pick<Held, 'answer' | 'flagged'>>) {
      changedAt = Date.now();
      owedSince ||= changedAt;
      set({ box: changed(state.box, itemId, sectionId, what) });
      next();
    },
    looked: (itemId: string, sectionId: string | null, seconds: number) =>
      set({ box: looked(state.box, itemId, sectionId, seconds) }),
    notice: (notice: string | null) => set({ notice }),
    look: () => set({ at: Date.now() + state.ahead }),
    flush(): Promise<void> {
      if (state.offline || state.end) return Promise.resolve();
      return new Promise((done) => {
        flushes.push(done);
        next();
      });
    },
    enter(to: string): Promise<string | null> {
      if (state.offline) return Promise.resolve(NO_CONNECTION);
      return new Promise((done) => {
        leftSection('Try again in a moment.');
        section = { to, done };
        next();
      });
    },
    handIn(): Promise<void> {
      return new Promise((done) => {
        handed = done;
        set({ handing: true, notice: null });
        next();
      });
    },
  };
}

// --- The page ---

// The test the address names. Start adds `&agreed`; it is taken off once the sitting has begun or is over, so that a
// reload can only go on with it, and never begins another attempt. Start opens this tab again where it is still open, for
// another attempt or once a student is back in the test: each time is an opening of its own, numbered, since the address
// may be the one it had.
let address: string | null = null;
let openings = 0;
const readAddress = () => (address ??= `${openings}&${window.location.hash.slice(1)}`);
const onAddress = (notify: () => void) => {
  const moved = () => {
    openings += 1;
    address = null;
    notify();
  };
  window.addEventListener('hashchange', moved);
  return () => window.removeEventListener('hashchange', moved);
};
const settleAddress = (aid: string) => window.history.replaceState(null, '', `/take#${aid}`);

export function Take() {
  const at = useSyncExternalStore(onAddress, readAddress, () => null);
  if (at === null) return <Waiting>Opening your test…</Waiting>;
  const [, aid, agreed] = at.split('&');
  if (!objectId.safeParse(aid).success) {
    return (
      <Said title="Open the test from its page" href="/home" back="Go to Home">
        It starts from there, with its rules and its time.
      </Said>
    );
  }
  return <Opening key={at} aid={aid} agree={agreed === 'agreed'} />;
}

const Waiting = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground grid min-h-dvh place-items-center p-4 text-center text-sm" role="status">
    {children}
  </p>
);

function Said({ title, href, back, children }: { title: string; href: string; back: string; children?: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="surface grid max-w-md gap-3 p-6 text-center">
        <h1 className="font-display text-xl">{title}</h1>
        {children && <p className="text-muted-foreground text-sm text-balance">{children}</p>}
        <Button asChild>
          {/* A whole class is handed in at one moment: nothing is asked of our server until it is pressed. */}
          <Link href={href} prefetch={false}>
            {back}
          </Link>
        </Button>
      </div>
    </main>
  );
}

// What the test's page kept on this device, or our server's answer where it kept nothing or another paper.
function Opening({ aid, agree }: { aid: string; agree: boolean }) {
  const [ready, setReady] = useState<Ready | null>(null);
  const [said, setSaid] = useState<{ text: string; final?: boolean }>({ text: 'Opening your test…' });
  // Goes up when what is kept cannot be used.
  const [stale, setStale] = useState(0);
  useEffect(() => {
    let left = false;
    let timer = 0;
    const stop = (text: string) => {
      settleAddress(aid);
      setSaid({ text, final: true });
    };
    async function go() {
      const here = stale === 0 ? await kept(aid) : null;
      const next =
        here && here.kit.notAfter > Date.now()
          ? { is: 'ready' as const, ...here }
          : await prepare(aid, String(Date.now()));
      if (left) return;
      if (next.is === 'ready') return setReady({ kit: next.kit, paper: next.paper });
      if (next.is === 'refused') return stop(next.message);
      if (next.is === 'elsewhere') return stop('Open the test again from its page.');
      setSaid({ text: 'We cannot open this just now. We keep trying; stay on this page.' });
      timer = window.setTimeout(() => void go(), AGAIN_MS * (1 + Math.random()));
    }
    // Asked for a second time, not at once: what was just given may be as stale.
    timer = window.setTimeout(() => void go(), stale > 1 ? AGAIN_MS : 0);
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [aid, stale]);
  if (ready) {
    return (
      <Sitting
        key={ready.kit.ticket}
        aid={aid}
        agree={agree}
        ready={ready}
        onStale={() => {
          setReady(null);
          setStale(stale + 1);
        }}
      />
    );
  }
  if (said.final) return <Said title={said.text} href="/home" back="Go to Home" />;
  return <Waiting>{said.text}</Waiting>;
}

type Paper = {
  items: AttemptDTO['items'];
  sections: Pack['sections'];
  prompts: Record<string, ReactNode>;
  seconds: Record<string, ReactNode>;
  passages: Record<string, ReactNode>;
  serverNow: number;
};

// Ready HTML of our server's, made from a checked document (`renderRichText`).
const Words = ({ html }: { html: string }) => <div className="prose-lms" dangerouslySetInnerHTML={{ __html: html }} />;

async function openPaper({ kit, paper }: Ready, { paper: { key }, drawn }: Pick<Started, 'paper' | 'drawn'>) {
  const [pack, order] = await Promise.all([
    unlock(new Uint8Array(paper), key),
    unlock(
      Uint8Array.from(atob(kit.order), (c) => c.charCodeAt(0)),
      key,
    ),
  ]);
  const { sections, items } = Pack.parse(JSON.parse(pack));
  const mine = itemsOf({ items }, drawn, PaperOrder.parse(JSON.parse(order)), kit.submissionId);
  return {
    sections,
    items: mine.map((item) => ({
      ...item,
      prompt: null,
      second: item.second && { ...item.second, prompt: null },
      rubric: null,
      code: null,
      runs: 0,
      // The runner shows what the line holds, not this.
      saved: { type: 'text' as const, text: null },
    })),
    prompts: Object.fromEntries(mine.map(({ id, prompt }) => [id, prompt && <Words html={prompt} />])),
    seconds: Object.fromEntries(
      mine.flatMap(({ id, second }) => (second?.prompt ? [[id, <Words key={id} html={second.prompt} />]] : [])),
    ),
    passages: Object.fromEntries(
      sections.flatMap(({ id, passage }) => (passage ? [[id, <Words key={id} html={passage} />]] : [])),
    ),
  };
}

function Sitting({ aid, agree, ready, onStale }: { aid: string; agree: boolean; ready: Ready; onStale: () => void }) {
  const { kit } = ready;
  const [to] = useState(() => lineTo(kit, agree));
  const state = useSyncExternalStore(to.subscribe, to.state, to.state);
  const [paper, setPaper] = useState<Paper | null>(null);
  const { sitting, box, end } = state;

  const begun = sitting !== null;
  // Null when the test was packed again since this device got ready: the order it holds is for the earlier paper.
  const read = useEffectEvent(() =>
    sitting?.paper.pack === kit.pack.sha256 ? openPaper(ready, sitting).catch(() => null) : Promise.resolve(null),
  );
  const onRead = useEffectEvent((opened: Omit<Paper, 'serverNow'> | null) => {
    if (opened) setPaper({ ...opened, serverNow: Date.now() + to.state().ahead });
    else onStale();
  });
  useEffect(() => {
    if (begun) void read().then(onRead);
  }, [begun]);
  const settled = begun || end !== null;
  useEffect(() => {
    if (settled) settleAddress(aid);
  }, [aid, settled]);
  // Put back into the test later, they need a ticket given after that.
  const removed = end !== null && 'refused' in end && end.refused === 'removed';
  useEffect(() => {
    if (removed) void forget(aid);
  }, [aid, removed]);

  if (end) {
    if ('handedInAt' in end) return <HandedInAt aid={aid} kit={kit} end={end} />;
    return (
      <Said
        title={REFUSED[end.refused] ?? 'Start the test from its page, once you have read its rules.'}
        href={kit.path}
        back="Back to the test"
      />
    );
  }
  if (!sitting || !paper) {
    return (
      <Waiting>
        {state.opensAt
          ? `This test opens at ${formatTime(new Date(state.opensAt))}. Stay on this page.`
          : state.offline
            ? 'No connection. The test opens as soon as it is back.'
            : 'Opening your test…'}
      </Waiting>
    );
  }

  const deadline = new Date(sitting.deadlineAt);
  const attempt: AttemptDTO = {
    submissionId: kit.submissionId,
    assessmentId: aid,
    path: kit.path,
    title: kit.title,
    offeringTitle: null,
    takerName: kit.takerName,
    takerContact: '',
    proctoring: null,
    warnings: 0,
    timed: kit.timed,
    deadlineAt: deadline,
    sections: paper.sections.map(({ id, title, durationMin, locked }) => {
      const visit = sitting.visits.find((v) => v.sectionId === id);
      const visited = visit && {
        sectionId: id,
        startedAt: new Date(visit.startedAt),
        closedAt: visit.closedAt === null ? null : new Date(visit.closedAt),
      };
      return {
        id,
        title,
        durationMin,
        locked,
        questions: paper.items.filter((item) => item.sectionId === id).length,
        passage: null,
        ...sectionStanding({ id, durationMin, locked }, visited, new Date(state.at), deadline),
      };
    }),
    currentSectionId: sitting.currentSectionId,
    flags: [],
    languages: [],
    runCooldownSec: 0,
    items: paper.items,
    preview: false,
  };
  const owed = Object.keys(box.owed);
  const line: Line = {
    answers: Object.fromEntries(paper.items.map((item) => [item.id, box.items[item.id]?.answer ?? emptyOf(item)])),
    change: (item, answer) => to.change(item.id, item.sectionId, { answer }),
    flags: new Set(Object.keys(box.items).filter((id) => box.items[id].flagged)),
    flag: (item, flagged) => to.change(item.id, item.sectionId, { flagged }),
    looked: (item, seconds) => to.looked(item.id, item.sectionId, seconds),
    flush: to.flush,
    enter: to.enter,
    handIn: to.handIn,
    refresh: () => Promise.resolve(to.look()),
    status: state.offline ? 'offline' : state.refused ? 'error' : owed.length > 0 ? 'saving' : 'saved',
    isUnsaved: (itemId) => state.refused && itemId in box.owed,
    notice:
      state.handing && state.offline
        ? 'No connection. Your answers are kept on this device and handed in as soon as it is back. Keep this page open.'
        : state.notice,
    setNotice: to.notice,
    closed: null,
    setClosed: to.notice,
    live: {
      deadline,
      messages: sitting.messages.map(({ at, text }) => ({ id: String(at), text })),
      openOn: sitting.lastItemId,
      redrawn: state.redrawn,
    },
  };
  return (
    <Runner
      attempt={attempt}
      prompts={paper.prompts}
      seconds={paper.seconds}
      passages={paper.passages}
      serverNow={paper.serverNow}
      line={line}
    />
  );
}

// J1's end. On a shared computer the browser is signed out, as after a hand-in to our server; while that does not
// answer it is asked again.
function HandedInAt({ aid, kit, end }: { aid: string; kit: Kit; end: HandedIn }) {
  const { shared, atOnce } = kit;
  const { handedInAt, by } = end;
  useEffect(() => {
    void forget(aid);
    if (!shared) return;
    let timer = 0;
    const login = new URL('/login', window.location.href);
    login.searchParams.set('handed', String(handedInAt));
    async function leave() {
      const left = await leaveSharedComputer({}).catch(() => null);
      if (left) window.location.assign(login);
      else timer = window.setTimeout(() => void leave(), AGAIN_MS);
    }
    void leave();
    return () => window.clearTimeout(timer);
  }, [aid, shared, handedInAt]);
  return (
    <Said title={`Handed in at ${formatTime(new Date(handedInAt))}.`} href={kit.path} back="Back to the test">
      {by === 'teacher' && 'Your teacher ended the test. '}
      {resultComes(atOnce, 'on the test’s page')}
      {shared && ' You are being signed out of this computer.'}
    </Said>
  );
}
