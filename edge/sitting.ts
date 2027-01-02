import { DurableObject } from 'cloudflare:workers';
import {
  admit,
  alarmFor,
  applySave,
  deadlineOf,
  handedInAt,
  hex,
  isOver,
  lateAnswers,
  newest,
  newSheet,
  openSection,
  paperFile,
  partOf,
  readTicket,
  sheetsOf,
  spend,
  takeLate,
  type Admission,
  type Allowance,
} from '@/lib/domain/sitting';
import { drawSections } from '@/lib/domain/papers';
import {
  SITTING_LIMITS,
  SittingMessage,
  type Change,
  type HandedIn,
  type Late,
  type PackedItem,
  type Permission,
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
  // M27 (EXM-09): when the last change to the sheet came, and what came too late for it. A sitting stored before has
  // neither.
  heardAt?: number;
  late?: Late | null;
  handedIn: HandedIn | null;
  // Whether the room knows that it has begun.
  counted: boolean;
  // Whether the sheet was delivered with all that came late.
  sent: boolean;
};

// How long after a failed delivery the next is tried.
const RETRY_MS = 10_000;
// How long late answers wait for more of them: the first, and those after them, so that nobody makes us write files
// without end.
const LATE_MS = 5_000;
const LATER_MS = 60_000;

// What a device hears once it is handed in; `n`: the save this answers, all of which is kept.
function handedInReply({ sheet, late = null }: State, handedIn: HandedIn, n?: number): SittingReply {
  const answers = lateAnswers(sheet, late).length;
  return { t: 'handed-in', ...handedIn, n, late: late && answers > 0 ? { at: late.at, answers } : null };
}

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
  private counting = false;
  // What this student drew, for as long as the object is awake.
  private drawn: { pool: string; items: PackedItem[] } | null = null;

  private get state(): State | undefined {
    return this.ctx.storage.kv.get<State>('sitting');
  }
  private keep(state: State): State {
    this.ctx.storage.kv.put('sitting', state);
    return state;
  }
  // What the room said of this student before they begin.
  private get permission(): Permission | undefined {
    return this.ctx.storage.kv.get<Permission>('permission');
  }
  private room({ assessmentId, studentId }: Ticket) {
    return roomPart(this.env, assessmentId, partOf(studentId, this.env.PARTS));
  }
  private tellDevices(reply: SittingReply): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
    }
  }

  // A device connects, with a ticket the Worker has checked.
  async fetch(request: Request): Promise<Response> {
    const token = new URL(request.url).searchParams.get('ticket') ?? '';
    const ticket = await readTicket(token, this.env.EDGE_TICKET_KEY, Date.now());
    if (!ticket) return new Response(null, { status: 403 });
    // Now, and not at Start, when everyone would ask in one second (EXM-07). If it fails, Start asks.
    if (!this.state && !this.permission) await this.ask(ticket).catch((error) => this.log(ticket, 'not asked', error));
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
    this.ctx.waitUntil(this.count(state));
    if (state.handedIn) {
      if (said.t !== 'save') return handedInReply(state, state.handedIn);
      const kept = await this.keepLate(state, said.changes, now);
      return kept ? handedInReply(kept, state.handedIn, n) : refuse('too_big');
    }
    if (said.t === 'hand-in') {
      this.seal(state, 'student', now);
      await this.ctx.storage.setAlarm(now);
      return null;
    }
    if (isOver(state.deadlineAt, now)) return refuse('over');
    const { sheet, terms, deadlineAt, late = null, heardAt } = state;
    if (said.t === 'section') {
      const opened = openSection(sheet, said.to, terms, deadlineAt, now);
      if (!opened.ok) return refuse(opened.why);
      const { visits, currentSectionId } = this.keep({ ...state, sheet: opened.sheet }).sheet;
      return { t: 'section', visits, currentSectionId };
    }
    const { sheet: next, held, late: shutOut } = applySave(sheet, said.changes, terms, deadlineAt, now);
    const taken = takeLate(next, late, shutOut, now);
    const size = JSON.stringify(next).length + (late ? JSON.stringify(late.items).length : 0);
    if (!taken || size > SITTING_LIMITS.size) return refuse('too_big');
    if (next !== sheet || taken.late !== late) {
      this.keep({ ...state, sheet: next, late: taken.late, heardAt: next === sheet ? heardAt : now });
    }
    return { t: 'saved', n: said.n, held };
  }

  // M27 (EXM-09): what comes once the sheet is sealed stands beside it, and the sheet is delivered once more with it.
  // Null when it is too much.
  private async keepLate(state: State, changes: readonly Change[], now: number): Promise<State | null> {
    const { sheet, late = null, sent } = state;
    const taken = takeLate(sheet, late, changes, now);
    if (!taken) return null;
    if (taken.late === late) return state;
    const tells = lateAnswers(sheet, taken.late).length > 0 || lateAnswers(sheet, late).length > 0;
    const kept = this.keep({ ...state, late: taken.late, sent: sent && !tells });
    // When a delivery is still to come, or on its way, its own alarm stands.
    if (sent && tells) await this.ctx.storage.setAlarm(now + (late ? LATER_MS : LATE_MS));
    return kept;
  }

  private log({ submissionId }: Ticket, msg: string, error: unknown): void {
    console.error(JSON.stringify({ level: 'error', msg: `sitting: ${msg}`, submissionId, error: String(error) }));
  }

  private async ask(ticket: Ticket): Promise<void> {
    const { submissionId, studentId, chanceId } = ticket;
    const permission = await this.room(ticket).permit({ submissionId, studentId, chanceId });
    if (permission) await this.hold(permission);
  }

  // Kept until nobody can begin any more; from the start on, the sitting has its own clock.
  private async hold(told: Permission): Promise<void> {
    if (this.state) return;
    const permission = newest(this.permission, told);
    this.ctx.storage.kv.put('permission', permission);
    await this.ctx.storage.setAlarm(permission.terms?.closesAt ?? Date.now() + 60_000);
  }

  // Whether this student may begin, by what the room said before; asked again before anyone is refused.
  private async admitted(ticket: Ticket): Promise<Admission> {
    const held = this.permission;
    const admission = held && admit(held, ticket.givenAt, Date.now());
    if (admission?.ok) return admission;
    await this.ask(ticket);
    const { permission } = this;
    return permission ? admit(permission, ticket.givenAt, Date.now()) : { ok: false, why: 'not_open' };
  }

  // Tells the room that this one has begun, with nobody waiting for it, and again at each message and at the deadline
  // until it has heard: our server waits for the hand-ins of those the room counts.
  private async count({ ticket, counted }: State): Promise<void> {
    if (counted || this.counting) return;
    this.counting = true;
    try {
      const { submissionId, studentId, chanceId } = ticket;
      await this.room(ticket).began({ submissionId, studentId, chanceId });
      const { state } = this;
      if (state) this.keep({ ...state, counted: true });
    } catch (error) {
      this.log(ticket, 'not counted', error);
    } finally {
      this.counting = false;
    }
  }

  private async start(ticket: Ticket, agree: boolean): Promise<SittingReply> {
    let { state } = this;
    if (!state) {
      if (!agree) return { t: 'refused', why: 'rules' };
      const admission = await this.admitted(ticket);
      if (!admission.ok) return { t: 'refused', why: admission.why, opensAt: admission.opensAt };
      // Before the clock starts: nobody loses time to a file that cannot be read.
      if (!(await this.draw(ticket, admission.paper.pool))) return { t: 'refused', why: 'not_ready' };
      // The room may have changed the rules meanwhile.
      const latest = await this.admitted(ticket);
      if (!latest.ok) return { t: 'refused', why: latest.why, opensAt: latest.opensAt };
      const { terms } = latest;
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
          heardAt: startedAt,
          late: null,
          handedIn: null,
          counted: false,
          sent: false,
        });
        await this.ctx.storage.setAlarm(alarmFor(deadlineAt, ticket.submissionId));
      }
    }
    this.ctx.waitUntil(this.count(state));
    if (state.handedIn) return handedInReply(state, state.handedIn);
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
      this.log(ticket, 'no questions', error);
      return null;
    }
  }

  // A socket kept while its object sleeps does not answer a close by itself.
  async webSocketClose(ws: WebSocket): Promise<void> {
    ws.close();
  }

  // The room's word changed. Whoever has not begun will go by it. Answers whether this one had.
  async told(permission: Permission): Promise<boolean> {
    const begun = this.state !== undefined;
    if (!begun) await this.hold(permission);
    else if (permission.terms) await this.retime(permission.terms);
    return begun;
  }

  // The rules changed: minutes given, the window moved, a message, or the test ended by its teacher, which is an end
  // like any other: the devices send what they owe and hand in, and its alarm hands in whoever does not.
  async retime(terms: Terms): Promise<void> {
    const { state } = this;
    if (!state || state.handedIn || terms.at < state.terms.at) return;
    const { submissionId } = state.ticket;
    const deadlineAt = deadlineOf(state.startedAt, terms);
    this.keep({ ...state, terms, deadlineAt });
    await this.ctx.storage.setAlarm(alarmFor(deadlineAt, submissionId));
    this.tellDevices({ t: 'told', now: Date.now(), deadlineAt, messages: terms.messages });
  }

  // Closed in one step, before anything is waited for: a save that comes after it is late, so none is answered
  // "saved" and left out of the sheet. The sockets stay: a device may still owe answers, and closes its own.
  private seal(state: State, by: HandedIn['by'], now: number): State {
    const { deadlineAt, terms } = state;
    const handedIn = { handedInAt: handedInAt(deadlineAt, now), by: terms.endedAt === null ? by : 'teacher' };
    const sealed = this.keep({ ...state, handedIn });
    this.tellDevices(handedInReply(sealed, handedIn));
    return sealed;
  }

  // At its deadline, once it is handed in, after late answers, and when it has been kept long enough. The next is set
  // before anything is tried, so whatever fails is tried again for as long as it takes.
  async alarm(): Promise<void> {
    const { state } = this;
    // It never began, and the test is closed.
    if (!state) return this.ctx.storage.deleteAll();
    if (state.sent) {
      const until = this.keptUntil(state);
      await (Date.now() < until ? this.ctx.storage.setAlarm(until) : this.ctx.storage.deleteAll());
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
    await this.count(state);
    try {
      const sealed = state.handedIn ? state : await this.end(state.ticket);
      if (sealed) await this.deliver(sealed);
    } catch (error) {
      this.log(state.ticket, 'tried again', error);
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
    if (!isOver(deadlineAt, now)) {
      await this.retime(terms);
      return null;
    }
    return this.seal({ ...state, terms, deadlineAt }, 'deadline', now);
  }

  // At least once: the sheet's name holds its hash, so a second write is the same file, and our server drops a notice
  // it has had. What came late while it was on its way goes with the next, whose alarm is set already.
  private async deliver(state: State): Promise<void> {
    const { ticket, paper, startedAt, deadlineAt, terms, sheet, handedIn, heardAt, late = null } = state;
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
      heardAt,
      late,
    };
    const body = new TextEncoder().encode(JSON.stringify(sealed));
    const hash = hex(await crypto.subtle.digest('SHA-256', body));
    const sheetKey = `${sheetsOf(ticket)}${submissionId}-${hash}.json`;
    await this.env.SHEETS.put(sheetKey, body, { httpMetadata: { contentType: 'application/json' } });
    await this.env.HANDINS.send({ workspaceId, assessmentId, submissionId, sheetKey, startedAt, ...handedIn });
    await this.room(ticket).finish({ submissionId, studentId, chanceId });
    const after = this.state;
    if (!after || JSON.stringify(after.late ?? null) !== JSON.stringify(late)) return;
    await this.ctx.storage.setAlarm(this.keptUntil(this.keep({ ...after, sent: true })));
  }

  private keptUntil({ handedIn, deadlineAt }: State): number {
    return (handedIn?.handedInAt ?? deadlineAt) + this.env.KEEP_DAYS * 86_400_000;
  }
}
