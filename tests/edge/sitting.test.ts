import type { KVNamespace, R2Bucket } from '@cloudflare/workers-types';
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness, unstable_readConfig } from 'wrangler';
import { drawSections } from '@/lib/domain/papers';
import { paperFile, partOf, permissionFor, signCall, signTicket, termsFor } from '@/lib/domain/sitting';
import {
  Begun,
  HandIn,
  RoomCounts,
  SealedSheet,
  SittingReply,
  type Change,
  type PackedItem,
  type Permission,
  type Pool,
  type RoomOpening,
  type SittingMessage,
  type Terms,
  type Ticket,
} from '@/lib/schemas/sitting';

// M20c T2: the service on Cloudflare's local runtime, with nothing of Cloudflare's reached. Each test has a test of
// its own to sit, so they run side by side.
const KEY = 'a-key-for-these-tests';
// M27: the service while that key is being changed: its setting holds the new one, and this one for a while yet.
const NEW_KEY = 'the-key-that-takes-its-place';
// Our server's settings, for the adapter it calls the service with.
const settings = vi.hoisted(() => ({
  EDGE_URL: '',
  EDGE_TICKET_KEY: 'a-key-for-these-tests',
  EDGE_PAPER_KEY: 'a-key-the-service-does-not-have',
  EDGE_QUEUE_ID: 'q',
  CLOUDFLARE_ACCOUNT_ID: 'a',
  CLOUDFLARE_API_TOKEN: 't',
}));
vi.mock('@/lib/env', () => ({ env: () => settings }));
const { roomCounts, takeOut, tellRoom } = await import('@/lib/integrations/edge');
const consumer = {
  config: {
    name: 'consumer',
    main: './tests/edge/consumer.ts',
    compatibility_date: '2026-12-01',
    kv_namespaces: [{ binding: 'NOTICES', id: 'notices' }],
    queues: { consumers: [{ queue: 'aaksharkul-hand-ins', max_batch_timeout: 1 }] },
  },
};
const service = (KEEP_DAYS: number) =>
  createTestHarness({
    workers: [
      {
        configPath: './edge/wrangler.jsonc',
        vars: { PARTS, KEEP_DAYS },
        secrets: { EDGE_TICKET_KEY: `${NEW_KEY} ${KEY}` },
      },
      consumer,
    ],
  });
type Service = ReturnType<typeof service>;
type EdgeEnv = {
  SHEETS: R2Bucket;
  SITTING: {
    getByName: (name: string) => {
      retime: (terms: Terms) => Promise<void>;
      told: (permission: Permission) => Promise<boolean>;
    };
  };
  ROOM: {
    getByName: (name: string) => {
      began: (who: Pick<Ticket, 'submissionId' | 'studentId' | 'chanceId'>) => Promise<void>;
    };
  };
};

const PARTS = 4;
const kept = service(30);
const forgetful = service(0);
beforeAll(() => Promise.all([kept.listen(), forgetful.listen()]), 60_000);
afterAll(() => Promise.all([kept.close(), forgetful.close()]), 60_000);

const MINUTE = 60_000;
const id = () => randomBytes(12).toString('hex');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const PACK_KEY = sha256('the key of the paper');
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until<T>(find: () => Promise<T | null | undefined | false>, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) {
    const found = await find();
    if (found) return found;
  }
  throw new Error('It never came.');
}

const isA = <T extends SittingReply['t']>(reply: SittingReply, t: T): reply is Extract<SittingReply, { t: T }> =>
  reply.t === t;

class Device {
  private readonly waiting: SittingReply[] = [];
  readonly closed: Promise<void>;
  private constructor(private readonly ws: WebSocket) {
    ws.onmessage = (event) => this.waiting.push(SittingReply.parse(JSON.parse(String(event.data))));
    this.closed = new Promise((done) => ws.addEventListener('close', () => done()));
  }
  static async connect(on: Service, token: string): Promise<Device> {
    const { url } = await on.listen();
    const ws = new WebSocket(`ws://${url.host}/sit/ws?ticket=${token}`);
    const device = new Device(ws);
    await new Promise((done, fail) => {
      ws.onopen = done;
      ws.onerror = () => fail(new Error('refused'));
    });
    return device;
  }
  say(message: SittingMessage): this {
    this.ws.send(JSON.stringify(message));
    return this;
  }
  next = () => until(async () => this.waiting.shift());
  // The next answer of a kind; one of another kind before it is a failure, so nothing passes unnoticed.
  async hear<T extends SittingReply['t']>(t: T): Promise<Extract<SittingReply, { t: T }>> {
    const next = await this.next();
    if (!isA(next, t)) throw new Error(`Heard ${JSON.stringify(next)}, not ${t}.`);
    return next;
  }
  start = () => this.say({ t: 'start', agree: true }).hear('started');
  leave = () => this.ws.close();
}

// One test, open now for an hour, thirty minutes each, and what our server does to it.
function sitTest(on: Service = kept) {
  const assessmentId = id();
  const now = Date.now();
  let opening: RoomOpening = {
    t: 'open',
    at: now,
    paper: { pack: sha256(assessmentId), pool: null, key: PACK_KEY },
    windows: [{ chanceId: null, opensAt: now - MINUTE, closesAt: now + 60 * MINUTE, endedAt: null }],
    durationMin: 30,
    sections: [],
    minutes: 0,
    people: [],
    messages: [],
  };
  const call = async (method: 'GET' | 'POST', path: string, body = '') => {
    const at = Date.now();
    const headers = { 'x-edge-at': String(at), 'x-edge-signature': await signCall({ at, method, path, body }, KEY) };
    return on.fetch(path, { method, headers, ...(body ? { body } : {}) });
  };
  const path = `/sit/room/${assessmentId}`;
  return {
    assessmentId,
    opening: () => opening,
    open: async (change: Partial<RoomOpening> = {}) => {
      opening = { ...opening, at: opening.at + 1, ...change };
      expect((await call('POST', path, JSON.stringify(opening))).status).toBe(204);
      return opening.at;
    },
    // Answers which of them had begun.
    takeOut: async (at: number, ...studentIds: string[]) =>
      Begun.parse(await (await call('POST', path, JSON.stringify({ t: 'people', at, studentIds }))).json()).begun,
    window: (opensAt: number, closesAt: number, endedAt: number | null = null) => ({
      windows: [{ chanceId: null, opensAt, closesAt, endedAt }],
    }),
    counts: async () => RoomCounts.parse(await (await call('GET', `${path}/counts`)).json()),
    // The end of an attempt's id is how long its hand-in waits (`handInDelay`): not at all, unless a test says so.
    student: (wait = '0000') => {
      const ticket: Ticket = {
        v: 1,
        workspaceId: id(),
        assessmentId,
        submissionId: `${id().slice(0, 20)}${wait}`,
        studentId: id(),
        attemptNo: 1,
        chanceId: null,
        givenAt: now - MINUTE,
        notAfter: now + 120 * MINUTE,
      };
      // Another ticket for the same sitting, given at `givenAt`.
      const device = async (givenAt = ticket.givenAt) =>
        Device.connect(on, await signTicket({ ...ticket, givenAt }, KEY));
      return { ...ticket, ticket, device };
    },
  };
}

async function notices(submissionId: string, on: Service = kept): Promise<HandIn[]> {
  const { NOTICES } = await on.getWorker<{ NOTICES: KVNamespace }>('consumer').getEnv();
  const { keys } = await NOTICES.list({ prefix: submissionId });
  return Promise.all(keys.map(async ({ name }) => HandIn.parse(await NOTICES.get(name, 'json'))));
}
const handIn = (submissionId: string) => until(async () => (await notices(submissionId)).at(0));
async function sheetAt(key: string): Promise<SealedSheet> {
  const { SHEETS } = await kept.getWorker<EdgeEnv>().getEnv();
  const file = await SHEETS.get(key);
  return SealedSheet.parse(await file?.json());
}

const option = id();
const other = id();
const change = (itemId: string, c: number, optionId = option, more: Partial<Change> = {}): Change => ({
  itemId,
  c,
  sectionId: null,
  answer: { type: 'mcq', optionId },
  flagged: false,
  spentSec: 5 * c,
  ...more,
});
const save = (n: number, ...changes: Change[]): SittingMessage => ({ t: 'save', n, changes });

describe.concurrent('a sitting', () => {
  it('begins once the test is open and the rules are agreed to, and its room counts it', async () => {
    const test = sitTest();
    const opensAt = Date.now() + 10 * MINUTE;
    await test.open(test.window(opensAt, opensAt + 60 * MINUTE));
    const student = test.student();
    const device = await student.device();
    expect(await device.say({ t: 'start', agree: true }).hear('refused')).toMatchObject({ why: 'not_open', opensAt });
    expect(await device.say(save(1, change(id(), 1))).hear('refused')).toMatchObject({ why: 'not_started', n: 1 });

    await test.open(test.window(Date.now() - 1, opensAt + 60 * MINUTE));
    expect(await device.say({ t: 'start', agree: false }).hear('refused')).toMatchObject({ why: 'rules' });
    const started = await device.start();
    expect(started).toMatchObject({ paper: test.opening().paper, drawn: [], items: {}, lastItemId: null });
    expect(started.deadlineAt - started.startedAt).toBe(30 * MINUTE);
    // The room hears of it in its own time: nobody waits for that.
    await vi.waitFor(async () => expect(await test.counts()).toEqual({ started: 1, answering: 1, handedIn: 0 }));
  });

  it('goes on where it was when the connection is lost, and on another device', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const [q1, q2] = [id(), id()];
    const phone = await student.device();
    const { startedAt, deadlineAt } = await phone.start();
    expect(await phone.say(save(1, change(q1, 1))).hear('saved')).toEqual({ t: 'saved', n: 1, held: {} });
    expect(await phone.say(save(2, change(q2, 1, other, { flagged: true }))).hear('saved')).toMatchObject({ n: 2 });
    phone.leave();
    await phone.closed;

    // Agreeing is asked once: a device that comes back only says that it is here.
    const brothers = await student.device();
    const again = await brothers.say({ t: 'start', agree: false }).hear('started');
    expect(again).toMatchObject({ startedAt, deadlineAt, lastItemId: q2 });
    expect(again.items).toEqual({
      [q1]: { c: 1, sectionId: null, answer: { type: 'mcq', optionId: option }, flagged: false, spentSec: 5 },
      [q2]: { c: 1, sectionId: null, answer: { type: 'mcq', optionId: other }, flagged: true, spentSec: 5 },
    });
    await pause(2_000);
    // The first save, sent again because its answer was lost, and one an older tab still held.
    expect(await brothers.say(save(1, change(q1, 1))).hear('saved')).toMatchObject({ held: {} });
    expect(await brothers.say(save(1, change(q1, 1, other))).hear('saved')).toMatchObject({
      held: { [q1]: { c: 1, answer: { optionId: option } } },
    });
    expect(await test.counts()).toMatchObject({ started: 1 });
  });

  it('keeps its answers when its object is put to sleep, and wakes for the next', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    await device.start();
    const [q1, q2] = [id(), id()];
    await device.say(save(1, change(q1, 1))).hear('saved');
    await kept.getWorker().evictDurableObject('Sitting', { name: student.submissionId, webSockets: 'hibernate' });
    await device.say(save(2, change(q2, 1))).hear('saved');
    expect(Object.keys((await device.start()).items)).toEqual([q1, q2]);
  });

  it('is handed in by the student: sealed in the bucket, told on the queue, and on every device', async () => {
    const test = sitTest();
    await test.open({ minutes: 5 });
    const student = test.student();
    const [phone, laptop] = [await student.device(), await student.device()];
    const { startedAt, deadlineAt } = await phone.start();
    await laptop.start();
    const q1 = id();
    await phone.say(save(1, change(q1, 1))).hear('saved');
    const sentAt = Date.now();
    await phone.say(save(2, change(q1, 2, other))).hear('saved');
    phone.say({ t: 'hand-in' });
    const { handedInAt } = await phone.hear('handed-in');
    expect(await laptop.hear('handed-in')).toEqual({ t: 'handed-in', handedInAt, by: 'student', late: null });

    const notice = await handIn(student.submissionId);
    const { workspaceId, assessmentId, submissionId, studentId } = student;
    expect(notice).toEqual({
      workspaceId,
      assessmentId,
      submissionId,
      sheetKey: notice.sheetKey,
      startedAt,
      handedInAt,
      by: 'student',
    });
    expect(notice.sheetKey).toMatch(
      new RegExp(`^${workspaceId}/sheets/${assessmentId}/${submissionId}-[a-f0-9]{64}.json$`),
    );
    const sealed = await sheetAt(notice.sheetKey);
    expect(sealed.heardAt).toBeGreaterThanOrEqual(sentAt);
    expect(sealed).toEqual({
      v: 1,
      workspaceId,
      assessmentId,
      submissionId,
      studentId,
      attemptNo: 1,
      chanceId: null,
      startedAt,
      deadlineAt,
      extraMin: 5,
      paper: { pack: test.opening().paper.pack, pool: null },
      handedInAt,
      by: 'student',
      items: {
        [q1]: { c: 2, sectionId: null, answer: { type: 'mcq', optionId: other }, flagged: false, spentSec: 10 },
      },
      lastItemId: q1,
      visits: [],
      currentSectionId: null,
      heardAt: sealed.heardAt,
      late: null,
    });
    await until(async () => (await test.counts()).handedIn === 1);
    // Whoever comes back learns that it is over; what they send is what the sheet has, and nothing is written again.
    const later = await student.device();
    expect(await later.say({ t: 'start', agree: true }).hear('handed-in')).toMatchObject({ handedInAt });
    const same = await later.say(save(3, change(q1, 2, other))).hear('handed-in');
    expect(same).toEqual({ t: 'handed-in', handedInAt, by: 'student', n: 3, late: null });
    await pause(6_000);
    expect(await notices(submissionId)).toHaveLength(1);
  });

  it('keeps what comes after the hand-in beside the sheet, and delivers both', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    await device.start();
    const [q1, q2, q3] = [id(), id(), id()];
    await device.say(save(1, change(q1, 1))).hear('saved');
    device.say({ t: 'hand-in' });
    await device.hear('handed-in');
    const first = await sheetAt((await handIn(student.submissionId)).sheetKey);

    // Question 1 as the sheet has it, question 2 answered, and question 3 only looked at.
    const sent = [change(q1, 1), change(q2, 1, other), change(q3, 1, option, { answer: null })];
    const told = await device.say(save(2, ...sent)).hear('handed-in');
    expect(told).toMatchObject({ n: 2, late: { answers: 1 }, handedInAt: first.handedInAt });
    // Once more, as after a lost answer: nothing is added.
    expect(await device.say(save(3, ...sent)).hear('handed-in')).toEqual({ ...told, n: 3 });
    const both = await until(async () => {
      const sheets = await Promise.all((await notices(student.submissionId)).map((n) => sheetAt(n.sheetKey)));
      return sheets.find((sheet) => sheet.late);
    });
    expect({ ...both, late: null }).toEqual(first);
    expect(both.late).toMatchObject({ at: told.late?.at, lastAt: told.late?.at });
    expect(both.late?.items).toEqual({
      [q2]: { c: 1, sectionId: null, answer: { type: 'mcq', optionId: other }, flagged: false, spentSec: 5 },
      [q3]: { c: 1, sectionId: null, answer: null, flagged: false, spentSec: 5 },
    });
    expect(await test.counts()).toEqual({ started: 1, answering: 0, handedIn: 1 });
    // Another device, or this one after a reload, hears the same.
    const laptop = await student.device();
    expect(await laptop.say({ t: 'start', agree: false }).hear('handed-in')).toEqual({ ...told, n: undefined });
  });

  it('delivers what came late while the sheet was on its way', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    await device.start();
    const q1 = id();
    device.say({ t: 'hand-in' }).say(save(1, change(q1, 1)));
    await device.hear('handed-in');
    expect(await device.hear('handed-in')).toMatchObject({ n: 1, late: { answers: 1 } });
    await until(async () => {
      const sheets = await Promise.all((await notices(student.submissionId)).map((n) => sheetAt(n.sheetKey)));
      return sheets.some((sheet) => sheet.late?.items[q1]);
    });
  });

  it('hands itself in at its deadline, with nobody there', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    const { startedAt } = await device.start();
    const q1 = id();
    await device.say(save(1, change(q1, 1))).hear('saved');
    device.leave();
    // The test's end is moved to forty seconds ago: past the grace and the spread.
    const closesAt = startedAt - 40_000;
    await test.open(test.window(startedAt - 60 * MINUTE, closesAt));
    const notice = await handIn(student.submissionId);
    expect(notice).toMatchObject({ handedInAt: closesAt, by: 'deadline' });
    expect(Object.keys((await sheetAt(notice.sheetKey)).items)).toEqual([q1]);
  });

  it('takes a save up to fifteen seconds after its deadline, and none later', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student('4e20'); // hands itself in twenty seconds after the grace ends
    const device = await student.device();
    const { startedAt } = await device.start();
    await test.open(test.window(startedAt - MINUTE, Date.now() - 10_000));
    await device.hear('told');
    await device.say(save(1, change(id(), 1))).hear('saved');
    await pause(5_500);
    const owed = change(id(), 1);
    expect(await device.say(save(2, owed)).hear('refused')).toMatchObject({ why: 'over', n: 2 });
    // The same once it is sealed: kept, beside the sheet.
    await until(async () => (await notices(student.submissionId)).at(0), 30_000);
    await device.hear('handed-in');
    expect(await device.say(save(3, owed)).hear('handed-in')).toMatchObject({ n: 3, late: { answers: 1 } });
  });

  it('takes late answers for as long as its ticket is good', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    await device.start();
    device.say({ t: 'hand-in' });
    await device.hear('handed-in');
    const day = 24 * 60 * MINUTE;
    const on = (from: number, notAfter: number) =>
      signTicket({ ...student.ticket, givenAt: Date.now() - from, notAfter }, KEY);
    const sixth = await Device.connect(kept, await on(6 * day, Date.now() + day));
    expect(await sixth.say(save(1, change(id(), 1))).hear('handed-in')).toMatchObject({ late: { answers: 1 } });
    await expect(Device.connect(kept, await on(8 * day, Date.now() - day))).rejects.toThrow('refused');
  });
});

describe.concurrent('a test that draws from a bank', () => {
  // Two sections over the same twelve questions, three each.
  function bank(): Pool {
    const items = Object.fromEntries(
      Array.from({ length: 12 }, () => {
        const item: PackedItem = {
          id: id(),
          type: 'mcq',
          prompt: null,
          maxMarks: 1,
          negativeMarks: 0,
          partialCredit: false,
          sectionId: null,
          options: [{ id: id(), text: 'Yes' }],
          template: null,
          pairs: null,
          second: { first: 'en', language: 'hi', prompt: '<p>क्या?</p>', template: null, texts: {} },
        };
        return [item.id, { paperId: id(), item }];
      }),
    );
    const section = (marksEach: number, negativeEach: number) => ({
      id: id(),
      rule: { count: 3, mix: { easy: 0, medium: 0, hard: 0 } },
      marksEach,
      negativeEach,
      pool: Object.keys(items).map((itemId) => ({ id: itemId, difficulty: null })),
    });
    return { v: 1, sections: [section(2, 0.5), section(4, 0)], items };
  }
  const named = (test: ReturnType<typeof sitTest>, pool: Pool) => {
    const name = sha256(JSON.stringify(pool));
    return { name, paper: { ...test.opening().paper, pool: name } };
  };
  const store = async (ticket: Ticket, name: string, pool: Pool) => {
    const { SHEETS } = await kept.getWorker<EdgeEnv>().getEnv();
    await SHEETS.put(paperFile(ticket, name, 'pool'), JSON.stringify(pool));
  };

  it('gives each student their own questions, the same on every device', async () => {
    const test = sitTest();
    const pool = bank();
    const { name, paper } = named(test, pool);
    await test.open({ paper });
    const student = test.student();
    await store(student, name, pool);
    const phone = await student.device();
    const { drawn } = await phone.start();
    const mine = [...(drawSections(pool.sections, student.submissionId) ?? [])];
    expect(drawn).toEqual(
      mine.flatMap(([sectionId, ids], n) =>
        ids.map((itemId) => ({
          ...pool.items[itemId].item,
          sectionId,
          maxMarks: [2, 4][n],
          negativeMarks: [0.5, 0][n],
        })),
      ),
    );
    expect(new Set(drawn.map((item) => item.id)).size).toBe(6);
    // Another device, once its object has slept and the test was packed again with another bank.
    await kept.getWorker().evictDurableObject('Sitting', { name: student.submissionId, webSockets: 'hibernate' });
    await test.open({ paper: { ...paper, pool: sha256('another bank') } });
    const laptop = await student.device();
    expect(await laptop.start()).toMatchObject({ drawn, paper });
    phone.say({ t: 'hand-in' });
    await phone.hear('told');
    await phone.hear('handed-in');
    expect((await sheetAt((await handIn(student.submissionId)).sheetKey)).paper).toEqual({
      pack: paper.pack,
      pool: name,
    });
  });

  it('starts no clock while the questions cannot be read', async () => {
    const test = sitTest();
    const pool = bank();
    const { name, paper } = named(test, pool);
    await test.open({ paper });
    const student = test.student();
    const device = await student.device();
    expect(await device.say({ t: 'start', agree: true }).hear('refused')).toMatchObject({ why: 'not_ready' });
    await pause(1_100);
    const ready = Date.now();
    await store(student, name, pool);
    const { startedAt, drawn } = await device.start();
    expect(startedAt).toBeGreaterThanOrEqual(ready);
    expect(drawn).toHaveLength(6);
  });
});

// EXM-07: everyone presses Start in one second, so by then the room has nothing left to say.
describe.concurrent('a device that connects before the test opens', () => {
  async function waiting() {
    const test = sitTest();
    const opensAt = Date.now() + 1_500;
    await test.open(test.window(opensAt, opensAt + 60 * MINUTE));
    const student = test.student();
    return { test, student, device: await student.device(), opensAt, opens: () => pause(opensAt + 50 - Date.now()) };
  }
  // Its room knew nothing of the test when it connected: all it goes by is what it is told here.
  async function alone(opensAt: number, closesAt: number) {
    const test = sitTest();
    const student = test.student();
    const device = await student.device();
    const { SITTING } = await kept.getWorker<EdgeEnv>().getEnv();
    const permission = permissionFor({ ...test.opening(), ...test.window(opensAt, closesAt) }, student, null);
    await SITTING.getByName(student.submissionId).told(permission);
    return { test, device };
  }
  const refused = (device: Device) => device.say({ t: 'start', agree: true }).hear('refused');

  it('is told no key before, and is counted once it begins', async () => {
    const { test, device, opensAt, opens } = await waiting();
    expect(await refused(device)).toEqual({ t: 'refused', why: 'not_open', opensAt });
    expect(await test.counts()).toEqual({ started: 0, answering: 0, handedIn: 0 });
    await opens();
    await device.start();
    await vi.waitFor(async () => expect(await test.counts()).toEqual({ started: 1, answering: 1, handedIn: 0 }));
  });

  it('starts by what it was told, without asking the room', async () => {
    const { test, device } = await alone(Date.now() - MINUTE, Date.now() + 60 * MINUTE);
    // Asked now, the room would refuse; it has never heard of this student, so it could not tell them.
    const now = Date.now();
    await test.open(test.window(now - MINUTE, now, now));
    expect(await device.start()).toMatchObject({ paper: test.opening().paper });
    await vi.waitFor(async () => expect(await test.counts()).toMatchObject({ started: 1 }));
  });

  it('has asked the room by the time it is connected', async () => {
    const { test, student, device, opens } = await waiting();
    // Something older, which stands only where nothing is known yet.
    const { SITTING } = await kept.getWorker<EdgeEnv>().getEnv();
    const older = permissionFor({ ...test.opening(), at: test.opening().at - 1, minutes: 99 }, student, null);
    await SITTING.getByName(student.submissionId).told(older);
    await opens();
    const { deadlineAt, startedAt } = await device.start();
    expect(deadlineAt - startedAt).toBe(30 * MINUTE);
  });

  it('goes by what changed while it waited: the minutes, the messages, the paper', async () => {
    const { test, device, opens } = await waiting();
    const paper = { pack: sha256('another pack'), pool: null, key: sha256('its key') };
    const messages = [{ text: 'Question 3 has two right answers', at: Date.now() + 2_000 }];
    await test.open({ minutes: 10, paper, messages });
    await opens();
    const started = await device.start();
    expect(started).toMatchObject({ paper, messages });
    expect(started.deadlineAt - started.startedAt).toBe(40 * MINUTE);
  });

  it('cannot begin once it was taken out, or once the test was ended', async () => {
    const [out, over] = await Promise.all([waiting(), waiting()]);
    expect(await out.test.takeOut(Date.now(), out.student.studentId)).toEqual([]);
    const now = Date.now();
    await over.test.open(over.test.window(now - MINUTE, now, now));
    await out.opens();
    expect(await refused(out.device)).toMatchObject({ why: 'removed' });
    expect(await refused(over.device)).toMatchObject({ why: 'closed' });
    expect(await out.test.counts()).toMatchObject({ started: 0 });
  });

  it('is forgotten when the test closes and it never began', async () => {
    const { device } = await alone(Date.now() - MINUTE, Date.now() + 500);
    await pause(1_500);
    // Had it kept what it was told, it would say that the test has closed.
    expect(await refused(device)).toEqual({ t: 'refused', why: 'not_open' });
  });
});

describe.concurrent('a room', () => {
  it('gives everyone minutes, or one student, while they sit', async () => {
    const test = sitTest();
    await test.open();
    const [riya, dev] = [test.student(), test.student()];
    const [one, two] = [await riya.device(), await dev.device()];
    const [first, second] = [await one.start(), await two.start()];
    await test.open({ minutes: 10 });
    expect((await one.hear('told')).deadlineAt).toBe(first.deadlineAt + 10 * MINUTE);
    expect((await two.hear('told')).deadlineAt).toBe(second.deadlineAt + 10 * MINUTE);
    await test.open({ people: [{ studentId: dev.studentId, minutes: 7 }] });
    expect((await one.hear('told')).deadlineAt).toBe(first.deadlineAt + 10 * MINUTE);
    expect((await two.hear('told')).deadlineAt).toBe(second.deadlineAt + 17 * MINUTE);
  });

  it('is asked once more at the deadline, so minutes that did not reach a sitting still count', async () => {
    const test = sitTest();
    const at = await test.open();
    const student = test.student();
    const device = await student.device();
    const { startedAt, deadlineAt } = await device.start();
    // The sitting alone believes the test ended long ago, so its alarm rings now; the room knows better.
    const { SITTING } = await kept.getWorker<EdgeEnv>().getEnv();
    const closesAt = startedAt - 40_000;
    const wrong = { at, closesAt, durationMin: 30, extraMin: 0, sections: [], messages: [], endedAt: null };
    await SITTING.getByName(student.submissionId).retime(wrong);
    expect((await device.hear('told')).deadlineAt).toBe(closesAt);
    expect((await device.hear('told')).deadlineAt).toBe(deadlineAt);
    await device.say(save(1, change(id(), 1))).hear('saved');
    expect(await test.counts()).toMatchObject({ answering: 1 });
  });

  it('tells everyone what the teacher wrote, also those who start later', async () => {
    const test = sitTest();
    await test.open();
    const [riya, dev] = [test.student(), test.student()];
    const device = await riya.device();
    const { deadlineAt, messages } = await device.start();
    expect(messages).toEqual([]);
    const told = [{ text: 'Question 12: read 5 for 6', at: Date.now() }];
    await test.open({ messages: told });
    expect(await device.hear('told')).toMatchObject({ deadlineAt, messages: told });
    expect((await (await dev.device()).start()).messages).toEqual(told);
    // Another device of the first student is told too.
    expect((await (await riya.device()).start()).messages).toEqual(told);
  });

  it('refuses the start of someone taken out, and takes a ticket given to them after that', async () => {
    const test = sitTest();
    await test.open();
    const [riya, dev, began] = [test.student(), test.student(), test.student()];
    const writing = await began.device();
    await writing.start();
    const at = Date.now();
    const both = [riya.studentId, began.studentId];
    expect(await test.takeOut(at, ...both)).toEqual([began.studentId]);
    const device = await riya.device();
    expect(await device.say({ t: 'start', agree: true }).hear('refused')).toMatchObject({ why: 'removed' });
    // An older call that comes late changes nothing.
    expect(await test.takeOut(riya.givenAt - 1, ...both)).toEqual([began.studentId]);
    expect(await device.say({ t: 'start', agree: true }).hear('refused')).toMatchObject({ why: 'removed' });
    // Someone else begins, whoever was writing goes on, and with a new ticket so does the one put back.
    await (await dev.device()).start();
    await writing.say(save(1, change(id(), 1))).hear('saved');
    await (await riya.device(at + 1)).start();
    await vi.waitFor(async () => expect(await test.counts()).toMatchObject({ started: 3 }));
  });

  it('says who has begun without taking anyone out, when asked for no time at all', async () => {
    const test = sitTest();
    const [riya, dev, done, never] = [test.student(), test.student(), test.student(), test.student()];
    const everyone = [riya, dev, done, never].map((student) => student.studentId);
    // Before the room is open nobody has.
    expect(await test.takeOut(0, ...everyone)).toEqual([]);
    await test.open();
    const [waiting, writing, leaving] = [await riya.device(), await dev.device(), await done.device()];
    await writing.start();
    await leaving.start();
    leaving.say({ t: 'hand-in' });
    await leaving.hear('handed-in');
    expect(new Set(await test.takeOut(0, ...everyone))).toEqual(new Set([dev.studentId, done.studentId]));
    // Whoever was only asked about begins with the ticket they had.
    await waiting.start();
    expect(await test.takeOut(0, riya.studentId)).toEqual([riya.studentId]);
  });

  it('never lets someone begin whom it said had not, though they press Start at that moment', async () => {
    const test = sitTest();
    await test.open();
    const starts = await Promise.all(
      Array.from({ length: 24 }, async (_, i) => {
        const student = test.student();
        const device = await student.device();
        await pause(i % 6);
        device.say({ t: 'start', agree: true });
        const [begun, reply] = await Promise.all([test.takeOut(Date.now(), student.studentId), device.next()]);
        return { said: begun.length === 1, began: reply.t === 'started' };
      }),
    );
    expect(starts.filter(({ said, began }) => said !== began)).toEqual([]);
  });

  it('counts a hand-in once, also when it hears of the start after it', async () => {
    const test = sitTest();
    await test.open();
    const { submissionId, studentId, chanceId, device } = test.student();
    const phone = await device();
    await phone.start();
    phone.say({ t: 'hand-in' });
    await phone.hear('handed-in');
    const done = { started: 1, answering: 0, handedIn: 1 };
    await vi.waitFor(async () => expect(await test.counts()).toEqual(done), 5_000);
    const { ROOM } = await kept.getWorker<EdgeEnv>().getEnv();
    const part = partOf(studentId, PARTS);
    await ROOM.getByName(`${test.assessmentId}:${part}`).began({ submissionId, studentId, chanceId });
    expect(await test.counts()).toEqual(done);
  });

  it('ends the test for everyone', async () => {
    const test = sitTest();
    await test.open();
    const [riya, dev] = [test.student(), test.student()];
    const device = await riya.device();
    await device.start();
    const q1 = id();
    await device.say(save(1, change(q1, 1))).hear('saved');
    // Everyone had been given minutes, which an end does not wait for.
    const endedAt = Date.now() - 1_000;
    await test.open({ ...test.window(endedAt - 60 * MINUTE, endedAt, endedAt), minutes: 10 });
    // The device hears the new end, sends what it owes, and hands in.
    expect(await device.hear('told')).toMatchObject({ deadlineAt: endedAt });
    const q2 = id();
    await device.say(save(2, change(q2, 1))).hear('saved');
    device.say({ t: 'hand-in' });
    const { handedInAt, by } = await device.hear('handed-in');
    expect(by).toBe('teacher');
    expect(handedInAt).toBe(endedAt);
    const late = await dev.device();
    expect(await late.say({ t: 'start', agree: true }).hear('refused')).toMatchObject({ why: 'closed' });
    const notice = await handIn(riya.submissionId);
    expect(notice).toMatchObject({ handedInAt, by: 'teacher' });
    expect(Object.keys((await sheetAt(notice.sheetKey)).items)).toEqual([q1, q2]);
  });

  it('hands in whoever does not hear that it was ended', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    await device.start();
    device.leave();
    const endedAt = Date.now();
    await test.open(test.window(endedAt - 60 * MINUTE, endedAt, endedAt));
    const notice = await until(async () => (await notices(student.submissionId)).at(0), 30_000);
    expect(notice).toMatchObject({ handedInAt: endedAt, by: 'teacher' });
  });

  it('keeps an answer to a section whose time ran out beside the sheet', async () => {
    const test = sitTest();
    const physics = id();
    const sections = [{ id: physics, durationMin: 20, locked: true }];
    await test.open({ sections });
    const student = test.student();
    const device = await student.device();
    await device.start();
    const q1 = id();
    await device.say(save(1, change(q1, 1, option, { sectionId: physics }))).hear('saved');
    // Its time is made to have run out before it began: the clock itself is tested with the rules.
    const { SITTING } = await kept.getWorker<EdgeEnv>().getEnv();
    const terms = termsFor(test.opening(), student);
    if (!terms) throw new Error('no terms');
    await SITTING.getByName(student.submissionId).retime({ ...terms, sections: [{ ...sections[0], durationMin: -1 }] });
    await device.hear('told');
    const owed = change(q1, 2, other, { sectionId: physics });
    expect(await device.say(save(2, owed)).hear('saved')).toMatchObject({ held: { [q1]: { c: 1 } } });
    device.say({ t: 'hand-in' });
    expect(await device.hear('handed-in')).toMatchObject({ late: { answers: 1 } });
    const sheet = await sheetAt((await handIn(student.submissionId)).sheetKey);
    expect([sheet.items[q1].c, sheet.late?.items[q1].c]).toEqual([1, 2]);
  });

  it('gives sections their own time and order', async () => {
    const test = sitTest();
    const [physics, chemistry] = [id(), id()];
    await test.open({
      sections: [
        { id: physics, durationMin: 20, locked: true },
        { id: chemistry, durationMin: null, locked: false },
      ],
    });
    const student = test.student();
    const device = await student.device();
    expect(await device.start()).toMatchObject({ currentSectionId: physics, visits: [{ sectionId: physics }] });
    const [q1, q2] = [id(), id()];
    const early = change(q2, 1, option, { sectionId: chemistry });
    await device.say(save(1, change(q1, 1, option, { sectionId: physics }))).hear('saved');
    expect(await device.say(save(2, early)).hear('saved')).toMatchObject({ held: { [q2]: null } });
    expect(await device.say({ t: 'section', to: chemistry }).hear('section')).toMatchObject({
      currentSectionId: chemistry,
    });
    expect(await device.say(save(3, early)).hear('saved')).toMatchObject({ held: {} });
    await pause(2_000);
    expect(await device.say({ t: 'section', to: physics }).hear('refused')).toMatchObject({ why: 'section_closed' });
    const back = change(q1, 2, other, { sectionId: physics });
    expect(await device.say(save(4, back)).hear('saved')).toMatchObject({ held: { [q1]: { c: 1 } } });
  });
});

describe.concurrent('the door', () => {
  it('opens to our server, through its adapter', async () => {
    const test = sitTest();
    settings.EDGE_URL = (await kept.listen()).url.origin;
    await tellRoom(test.assessmentId, test.opening());
    const { studentId, device } = test.student();
    await (await device()).start();
    expect(await roomCounts(test.assessmentId)).toEqual({ started: 1, answering: 1, handedIn: 0 });
    expect(await takeOut(test.assessmentId, { at: 0, studentIds: [studentId, id()] })).toEqual([studentId]);
  });

  it('opens to a ticket of ours only', async () => {
    const test = sitTest();
    await test.open();
    const { ticket } = test.student();
    const token = await signTicket(ticket, KEY);
    await expect(Device.connect(kept, '')).rejects.toThrow('refused');
    await expect(Device.connect(kept, `${token.slice(0, -1)}x`)).rejects.toThrow('refused');
    await expect(Device.connect(kept, await signTicket(ticket, 'another key'))).rejects.toThrow('refused');
    await (await Device.connect(kept, await signTicket(ticket, NEW_KEY))).start();
    await expect(Device.connect(kept, await signTicket({ ...ticket, notAfter: Date.now() }, KEY))).rejects.toThrow();
    expect((await kept.fetch(`/sit/ws?ticket=${token}`)).status).toBe(426);
  });

  it('refuses a call that is not signed, or was signed for another test', async () => {
    const test = sitTest();
    const path = `/sit/room/${test.assessmentId}`;
    const at = Date.now();
    const signature = await signCall({ at, method: 'GET', path: `/sit/room/${id()}/counts`, body: '' }, KEY);
    const signed = { 'x-edge-at': String(at), 'x-edge-signature': signature };
    expect((await kept.fetch(`${path}/counts`)).status).toBe(403);
    expect((await kept.fetch(`${path}/counts`, { headers: signed })).status).toBe(403);
    expect((await kept.fetch(path, { method: 'POST', body: '{"t":"open"}' })).status).toBe(403);
    expect((await kept.fetch(path)).status).toBe(405);
    expect((await kept.fetch('/sit/anything')).status).toBe(404);
  });

  it('takes a few messages at once, then one a second, and always a hand-in', async () => {
    const test = sitTest();
    await test.open();
    const student = test.student();
    const device = await student.device();
    await device.start();
    const q1 = id();
    for (let n = 1; n <= 4; n++) await device.say(save(n, change(q1, n))).hear('saved');
    expect(await device.say(save(5, change(q1, 5))).hear('refused')).toMatchObject({ why: 'too_fast', n: 5 });
    device.say({ t: 'hand-in' });
    await device.hear('handed-in');
    expect((await sheetAt((await handIn(student.submissionId)).sheetKey)).items[q1].c).toBe(4);
  });
});

describe.concurrent('afterwards', () => {
  it('forgets a sitting once it was kept long enough, and only then', async () => {
    const again = async (on: Service) => {
      const test = sitTest(on);
      await test.open();
      const student = test.student();
      const device = await student.device();
      await device.start();
      device.say({ t: 'hand-in' });
      await device.hear('handed-in');
      await until(async () => (await notices(student.submissionId, on)).at(0));
      await pause(1_500);
      return (await student.device()).say({ t: 'start', agree: false });
    };
    const [forgotten, remembered] = await Promise.all([again(forgetful), again(kept)]);
    // Kept for no days, its object knows nothing of it; kept for thirty, it still says when it was handed in.
    expect(await forgotten.hear('refused')).toMatchObject({ why: 'rules' });
    expect(await remembered.hear('handed-in')).toMatchObject({ by: 'student' });
  });

  it('delivers a sheet that could not be delivered, once it can', async () => {
    // The service as it is set up, first without its bucket.
    const { name, main, compatibility_date, durable_objects, migrations, queues, r2_buckets } = unstable_readConfig({
      config: './edge/wrangler.jsonc',
    });
    const vars = { PARTS: 1, KEEP_DAYS: 30 };
    const base = { name, main, compatibility_date, durable_objects, migrations, queues, vars };
    // The key as a secret, as above: a developer's own settings file would win over one given among `vars`.
    const worker = (buckets: typeof r2_buckets) => ({
      workers: [{ config: { ...base, r2_buckets: buckets }, secrets: { EDGE_TICKET_KEY: KEY } }, consumer],
    });
    const on = createTestHarness(worker([]));
    try {
      await on.listen();
      const test = sitTest(on);
      await test.open();
      const student = test.student();
      const device = await student.device();
      await device.start();
      await device.say(save(1, change(id(), 1))).hear('saved');
      device.say({ t: 'hand-in' });
      // The student is told at once: the sheet is safe in its object, wherever it goes next.
      await device.hear('handed-in');
      await until(async () => on.getLogs().some((line) => line.message.includes('sitting: tried again')));
      expect(await notices(student.submissionId, on)).toEqual([]);
      await on.update(worker(r2_buckets));
      const notice = await until(async () => (await notices(student.submissionId, on)).at(0), 25_000);
      expect(notice).toMatchObject({ by: 'student' });
    } finally {
      await on.close();
    }
  });
});
