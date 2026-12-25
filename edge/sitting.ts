import { DurableObject } from 'cloudflare:workers';
import {
  alarmFor,
  applySave,
  deadlineOf,
  handedInAt,
  hex,
  isOver,
  newSheet,
  openSection,
  paperFile,
  partOf,
  readTicket,
  sheetsOf,
  spend,
  type Allowance,
} from '@/lib/domain/sitting';
import { handInDelay } from '@/lib/domain/attempts';
import { drawSections } from '@/lib/domain/papers';
import {
  SITTING_LIMITS,
  SittingMessage,
  type HandedIn,
  type PackedItem,
  type Pool,
  type Refusal,
  type RoomOpening,
  type SealedSheet,
  type Sheet,
  type SittingReply,
  type Terms,
  type Ticket,
} from '@/lib/schemas/sitting';
import { roomPart, type Env } from './index';

type State = {
  ticket: Ticket;
  paper: RoomOpening['paper'];
  startedAt: number;
  deadlineAt: number;
  terms: Terms;
  sheet: Sheet;
  handedIn: HandedIn | null;
  sent: boolean;
};

// How long after a failed delivery the next is tried.
const RETRY_MS = 10_000;

function read(message: string | ArrayBuffer): SittingMessage | null {
  if (typeof message !== 'string') return null;
  try {
    return SittingMessage.safeParse(JSON.parse(message)).data ?? null;
  } catch {
    return null;
  }
}

// One attempt (EXM-02, EXM-03, EXM-04). It sleeps between messages, so all it knows is stored, as one value: a save is
// one write. What it sends leaves only once what it stored before is safe, so "saved" means kept.
export class Sitting extends DurableObject<Env> {
  private allowance: Allowance = { left: SITTING_LIMITS.burst, at: 0 };
  // The rules, when the room changed them while this sitting was still beginning.
  private told: Terms | null = null;
  // What this student drew, for as long as the object is awake.
  private drawn: { pool: string; items: PackedItem[] } | null = null;

  private get state(): State | undefined {
    return this.ctx.storage.kv.get<State>('sitting');
  }
  private keep(state: State): State {
    this.ctx.storage.kv.put('sitting', state);
    return state;
  }
  private room({ assessmentId, studentId }: Ticket) {
    return roomPart(this.env, assessmentId, partOf(studentId, this.env.PARTS));
  }
  private tellDevices(reply: SittingReply): WebSocket[] {
    const open = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    for (const ws of open) ws.send(JSON.stringify(reply));
    return open;
  }

  // A device connects, with a ticket the Worker has checked.
  async fetch(request: Request): Promise<Response> {
    const token = new URL(request.url).searchParams.get('ticket') ?? '';
    const ticket = await readTicket(token, this.env.EDGE_TICKET_KEY, Date.now());
    if (!ticket) return new Response(null, { status: 403 });
    const { 0: device, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours);
    ours.serializeAttachment(ticket);
    return new Response(null, { status: 101, webSocket: device });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const reply = await this.answer(ws.deserializeAttachment(), message);
    if (reply) ws.send(JSON.stringify(reply));
  }

  private async answer(ticket: Ticket, message: string | ArrayBuffer): Promise<SittingReply | null> {
    const tooBig = typeof message === 'string' && message.length > SITTING_LIMITS.size;
    const said = tooBig ? null : read(message);
    const n = said?.t === 'save' ? said.n : undefined;
    const refuse = (why: Refusal): SittingReply => ({ t: 'refused', why, n });
    const now = Date.now();
    if (said?.t !== 'hand-in') {
      const left = spend(this.allowance, now);
      if (!left) return refuse('too_fast');
      this.allowance = left;
    }
    if (!said) return refuse(tooBig ? 'too_big' : 'unreadable');
    if (said.t === 'start') return this.start(ticket, said.agree);

    const { state } = this;
    if (!state) return refuse('not_started');
    if (state.handedIn) return { t: 'handed-in', ...state.handedIn };
    if (said.t === 'hand-in') {
      this.seal(state, 'student', now);
      await this.ctx.storage.setAlarm(now);
      return null;
    }
    if (isOver(state.deadlineAt, now)) return refuse('over');
    const { sheet, terms, deadlineAt } = state;
    if (said.t === 'section') {
      const opened = openSection(sheet, said.to, terms, deadlineAt, now);
      if (!opened.ok) return refuse(opened.why);
      const { visits, currentSectionId } = this.keep({ ...state, sheet: opened.sheet }).sheet;
      return { t: 'section', visits, currentSectionId };
    }
    const { sheet: next, held } = applySave(sheet, said.changes, terms, deadlineAt, now);
    if (JSON.stringify(next).length > SITTING_LIMITS.size) return refuse('too_big');
    if (next !== sheet) this.keep({ ...state, sheet: next });
    return { t: 'saved', n: said.n, held };
  }

  private async start(ticket: Ticket, agree: boolean): Promise<SittingReply> {
    let { state } = this;
    if (!state) {
      if (!agree) return { t: 'refused', why: 'rules' };
      const { submissionId, studentId, chanceId, givenAt } = ticket;
      const admission = await this.room(ticket).begin({ submissionId, studentId, chanceId }, givenAt);
      if (!admission.ok) return { t: 'refused', why: admission.why, opensAt: admission.opensAt };
      // Before the clock starts: nobody loses time to a file that cannot be read.
      if (!(await this.draw(ticket, admission.paper.pool))) return { t: 'refused', why: 'not_ready' };
      const terms = this.told && this.told.at > admission.terms.at ? this.told : admission.terms;
      if (terms.endedAt !== null) return { t: 'refused', why: 'closed' };
      // Another device of this student may have begun it while this one waited.
      state = this.state;
      if (!state) {
        const startedAt = Date.now();
        const deadlineAt = deadlineOf(startedAt, terms);
        const sheet = newSheet(terms, startedAt);
        state = this.keep({
          ticket,
          paper: admission.paper,
          startedAt,
          deadlineAt,
          terms,
          sheet,
          handedIn: null,
          sent: false,
        });
        await this.ctx.storage.setAlarm(alarmFor(deadlineAt, submissionId));
      }
    }
    if (state.handedIn) return { t: 'handed-in', ...state.handedIn };
    const { paper, startedAt, deadlineAt, terms, sheet } = state;
    const drawn = await this.draw(ticket, paper.pool);
    if (!drawn) return { t: 'refused', why: 'not_ready' };
    const { messages } = terms;
    return { t: 'started', now: Date.now(), startedAt, deadlineAt, paper, drawn, messages, ...sheet };
  }

  // The questions this student draws, by the attempt's id: the same each time, and those our server works out when it
  // marks them. None for a test with only questions of its own; null when they cannot be read.
  private async draw(ticket: Ticket, pool: string | null): Promise<PackedItem[] | null> {
    if (!pool) return [];
    if (this.drawn?.pool === pool) return this.drawn.items;
    try {
      const file = await this.env.SHEETS.get(paperFile(ticket, pool, 'pool'));
      if (!file) throw new Error('no such pool');
      const { sections, items } = await file.json<Pool>();
      const drawn = drawSections(sections, ticket.submissionId);
      if (!drawn) throw new Error('the pool is short');
      const mine = sections.flatMap(({ id: sectionId, marksEach: maxMarks, negativeEach: negativeMarks }) =>
        (drawn.get(sectionId) ?? []).map((id) => ({ ...items[id].item, sectionId, maxMarks, negativeMarks })),
      );
      this.drawn = { pool, items: mine };
      return mine;
    } catch (error) {
      const { submissionId } = ticket;
      console.error(
        JSON.stringify({ level: 'error', msg: 'sitting: no questions', submissionId, error: String(error) }),
      );
      return null;
    }
  }

  // A socket kept while its object sleeps does not answer a close by itself.
  async webSocketClose(ws: WebSocket): Promise<void> {
    ws.close();
  }

  // The room's rules changed: minutes given, the window moved, a message, or the test ended by its teacher.
  async retime(terms: Terms): Promise<void> {
    const { state } = this;
    if (!state) {
      this.told = terms;
      return;
    }
    if (state.handedIn || terms.at < state.terms.at) return;
    const { submissionId } = state.ticket;
    const now = Date.now();
    const deadlineAt = deadlineOf(state.startedAt, terms);
    if (terms.endedAt !== null) {
      this.seal({ ...state, terms, deadlineAt }, 'teacher', now);
      await this.ctx.storage.setAlarm(now + handInDelay(submissionId));
      return;
    }
    this.keep({ ...state, terms, deadlineAt });
    await this.ctx.storage.setAlarm(alarmFor(deadlineAt, submissionId));
    this.tellDevices({ t: 'told', now, deadlineAt, messages: terms.messages });
  }

  // Closed in one step, before anything is waited for: a save that comes after it is refused, so none is answered
  // "saved" and left out of the sheet.
  private seal(state: State, by: HandedIn['by'], now: number): State {
    const handedIn = { handedInAt: handedInAt(state.deadlineAt, now), by };
    const sealed = this.keep({ ...state, handedIn });
    for (const ws of this.tellDevices({ t: 'handed-in', ...handedIn })) ws.close(1000);
    return sealed;
  }

  // Three times in a sitting's life: at its deadline, once it is handed in, and when it has been kept long enough. The
  // next is set before anything is tried, so whatever fails is tried again for as long as it takes.
  async alarm(): Promise<void> {
    const { state } = this;
    if (!state) return;
    if (state.sent) {
      const until = this.keptUntil(state);
      await (Date.now() < until ? this.ctx.storage.setAlarm(until) : this.ctx.storage.deleteAll());
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
    try {
      const sealed = state.handedIn ? state : await this.end(state.ticket);
      if (sealed) await this.deliver(sealed);
    } catch (error) {
      const { submissionId } = state.ticket;
      console.error(
        JSON.stringify({ level: 'error', msg: 'sitting: tried again', submissionId, error: String(error) }),
      );
    }
  }

  // The deadline, asked of the room once more: a test given minutes at the last moment goes on. Null when it does.
  private async end(ticket: Ticket): Promise<State | null> {
    const { submissionId, studentId, chanceId } = ticket;
    const latest = await this.room(ticket).termsOf({ submissionId, studentId, chanceId });
    const { state } = this;
    if (!state || state.handedIn) return state ?? null;
    const terms = latest && latest.at >= state.terms.at ? latest : state.terms;
    const now = Date.now();
    const deadlineAt = deadlineOf(state.startedAt, terms);
    if (terms.endedAt === null && !isOver(deadlineAt, now)) {
      await this.retime(terms);
      return null;
    }
    return this.seal({ ...state, terms, deadlineAt }, terms.endedAt === null ? 'deadline' : 'teacher', now);
  }

  // At least once: the sheet's name holds its hash, so a second write is the same file, and our server drops a second
  // notice by the attempt's id.
  private async deliver(state: State): Promise<void> {
    const { ticket, paper, startedAt, deadlineAt, terms, sheet, handedIn } = state;
    if (!handedIn) return;
    const { workspaceId, assessmentId, submissionId, studentId, attemptNo, chanceId } = ticket;
    const sealed: SealedSheet = {
      v: 1,
      workspaceId,
      assessmentId,
      submissionId,
      studentId,
      attemptNo,
      chanceId,
      startedAt,
      deadlineAt,
      extraMin: terms.extraMin,
      paper: { pack: paper.pack, pool: paper.pool },
      ...handedIn,
      ...sheet,
    };
    const body = new TextEncoder().encode(JSON.stringify(sealed));
    const hash = hex(await crypto.subtle.digest('SHA-256', body));
    const sheetKey = `${sheetsOf(ticket)}${submissionId}-${hash}.json`;
    await this.env.SHEETS.put(sheetKey, body, { httpMetadata: { contentType: 'application/json' } });
    await this.env.HANDINS.send({ workspaceId, assessmentId, submissionId, sheetKey, startedAt, ...handedIn });
    await this.room(ticket).finish({ submissionId, studentId, chanceId });
    await this.ctx.storage.setAlarm(this.keptUntil(this.keep({ ...state, sent: true })));
  }

  private keptUntil({ handedIn, deadlineAt }: State): number {
    return (handedIn?.handedInAt ?? deadlineAt) + this.env.KEEP_DAYS * 86_400_000;
  }
}
