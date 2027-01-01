import 'server-only';
import { z } from 'zod';
import { attemptId, keyName, keysOf, packKey, signCall, signTicket } from '@/lib/domain/sitting';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { Begun, HandIn, RoomCounts, type RoomOpening, type RoomPeople, type Ticket } from '@/lib/schemas/sitting';

// M20c (02 §12.5): the service in `edge/`, where a test is taken, and the queue of Cloudflare's its hand-ins come back
// on. Only this file knows the service's address or the queue's API
// (developers.cloudflare.com/queues/configuration/pull-consumers/).
// What one pull and one acknowledgement take at most.
const BATCH = 100;
// How long a pulled hand-in is ours: one that is not acknowledged by then is given out again.
const LEASE_MS = 120_000;
const WAIT_MS = 15_000;

function settings() {
  const { EDGE_URL: url, EDGE_TICKET_KEY: key, EDGE_QUEUE_ID: queue, CLOUDFLARE_ACCOUNT_ID: account } = env();
  const { EDGE_PAPER_KEY: paperKey, CLOUDFLARE_API_TOKEN: token } = env();
  return url && key && paperKey && queue && account && token ? { url, key, paperKey, queue, account, token } : null;
}

// Without every one of its settings there is no service, and a test is taken through our own server.
export const hasEdge = () => settings() !== null;

function service() {
  const set = settings();
  if (!set) throw new Error('The edge service is not set up: EDGE_*, CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.');
  return set;
}

function failed(operation: string, fields: Record<string, unknown>): never {
  log.error('edge request failed', { operation, ...fields });
  throw new AppError('INTEGRATION', 'The test service is not answering. Try again in a minute.');
}

// Where a device speaks to its sitting.
export const sittingAddress = () => new URL('/sit/ws', service().url.replace(/^http/, 'ws')).href;

export const ticketOf = (ticket: Ticket) => signTicket(ticket, service().key);

// M27: papers and attempts' ids are made with a key the service does not have. A test says by its name which key that is
// (`pack.keyName`), and keeps it, since devices hold ids and papers made with it. One packed before M27 names none: it
// goes on with the key its tickets had then.
type KeyName = string | null | undefined;
export const paperKeyName = () => keyName(keysOf(service().paperKey)[0]);

async function paperKey(name: KeyName): Promise<string> {
  const { key, paperKey: setting } = service();
  if (!name) return keysOf(key).at(-1) ?? key;
  for (const one of keysOf(setting)) if ((await keyName(one)) === name) return one;
  throw new Error(`EDGE_PAPER_KEY no longer holds the key named ${name}, which a test was packed with.`);
}
export const attemptIdOf = async (who: Parameters<typeof attemptId>[0], name: KeyName) =>
  attemptId(who, await paperKey(name));
export const packKeyOf = async (assessmentId: string, pack: string, name: KeyName) =>
  packKey(assessmentId, pack, await paperKey(name));
// A paper a hand-in names, which may be from before its test was packed again: each key it can have been locked with.
export async function packKeysOf(assessmentId: string, pack: string): Promise<string[]> {
  const { key, paperKey: setting } = service();
  return Promise.all([...keysOf(setting), ...keysOf(key)].map((one) => packKey(assessmentId, pack, one)));
}

async function call(method: 'GET' | 'POST', path: string, body = '', waitMs = WAIT_MS): Promise<Response> {
  const { url, key } = service();
  const at = Date.now();
  const response = await fetch(new URL(path, url), {
    method,
    headers: { 'x-edge-at': String(at), 'x-edge-signature': await signCall({ at, method, path, body }, key) },
    ...(body ? { body } : {}),
    signal: AbortSignal.timeout(waitMs),
  }).catch((error: unknown) => failed(method, { path, error }));
  if (!response.ok) failed(method, { path, status: response.status });
  return response;
}

// Opens a test's room, or changes it. A call that failed may have reached some parts of the room: sent again, it reaches
// the rest and changes nothing twice.
export async function tellRoom(assessmentId: string, opening: RoomOpening): Promise<void> {
  await call('POST', `/sit/room/${assessmentId}`, JSON.stringify(opening));
}

// Takes people out of a test's room, and answers which of them had begun: they go on to the end, and none of the others
// begins with a ticket given before `at`. An `at` of 0 takes nobody out and only asks.
export async function takeOut(
  assessmentId: string,
  who: Pick<RoomPeople, 'at' | 'studentIds'>,
  waitMs?: number,
): Promise<string[]> {
  const told = JSON.stringify({ t: 'people', ...who } satisfies RoomPeople);
  return Begun.parse(await (await call('POST', `/sit/room/${assessmentId}`, told, waitMs)).json()).begun;
}

// `waitMs`: how long whoever asks can wait. A page that only shows the counts gives less than an action that decides by
// them (M18b, SPD-06).
export async function roomCounts(assessmentId: string, waitMs?: number): Promise<RoomCounts> {
  return RoomCounts.parse(await (await call('GET', `/sit/room/${assessmentId}/counts`, '', waitMs)).json());
}

const Answer = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
});

async function queue<T extends z.ZodType>(operation: 'pull' | 'ack', body: unknown, result: T): Promise<z.output<T>> {
  const { account, queue: id, token } = service();
  const response = await fetch(`${env().EDGE_QUEUE_API}/${account}/queues/${id}/messages/${operation}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(WAIT_MS),
  }).catch((error: unknown) => failed(operation, { error }));
  const answer = Answer.safeParse(await response.json().catch(() => null));
  const said = answer.success && answer.data.success ? result.safeParse(answer.data.result) : null;
  if (!response.ok || !said?.success) {
    return failed(operation, { status: response.status, errors: answer.data?.errors, unread: said?.error?.message });
  }
  return said.data;
}

const Pulled = z.object({
  messages: z.array(z.object({ id: z.string(), lease_id: z.string(), body: z.string() })),
});
// The queue hands JSON to a puller as it is (seen 24 Dec 2026), while its guide says base64: either is read.
const Notice = z
  .string()
  .transform((body, ctx): unknown => {
    try {
      return JSON.parse(body.startsWith('{') ? body : Buffer.from(body, 'base64').toString('utf8'));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Not JSON.' });
      return z.NEVER;
    }
  })
  .pipe(HandIn);

export type PulledHandIn = { lease: string; handIn: HandIn };

// Up to a hundred hand-ins that wait. An empty answer does not mean that none do (M20c §8.1). One that cannot be read
// is not ours to drop: it is logged and stays on the queue, which gives it out again.
export async function pullHandIns(): Promise<PulledHandIn[]> {
  const { messages } = await queue('pull', { batch_size: BATCH, visibility_timeout_ms: LEASE_MS }, Pulled);
  return messages.flatMap(({ id, lease_id: lease, body }) => {
    const handIn = Notice.safeParse(body);
    if (handIn.success) return [{ lease, handIn: handIn.data }];
    log.error('a hand-in that cannot be read', { message: id, error: handIn.error.message });
    return [];
  });
}

const Acknowledged = z.object({ ackCount: z.number(), warnings: z.record(z.string(), z.string()).nullish() });

// Takes hand-ins off the queue once they are written. One whose lease has run out comes again, and is written once.
export async function ackHandIns(leases: readonly string[]): Promise<void> {
  for (let at = 0; at < leases.length; at += BATCH) {
    const acks = leases.slice(at, at + BATCH).map((lease_id) => ({ lease_id }));
    const { ackCount, warnings } = await queue('ack', { acks }, Acknowledged);
    if (ackCount < acks.length) {
      log.warn('hand-ins not acknowledged', { sent: acks.length, taken: ackCount, why: Object.values(warnings ?? {}) });
    }
  }
}
