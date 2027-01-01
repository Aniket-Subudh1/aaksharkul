import { afterEach, describe, expect, it, vi } from 'vitest';
import { attemptId, isOurCall, packKey, readTicket } from '@/lib/domain/sitting';
import type { HandIn, RoomPeople, Ticket } from '@/lib/schemas/sitting';

const KEY = 'a-key-both-sides-hold-for-these-tests';
const PAPER_KEY = 'a-key-only-our-server-holds-in-tests';
const whole = {
  EDGE_URL: 'https://edge.example' as string | undefined,
  EDGE_TICKET_KEY: KEY,
  EDGE_PAPER_KEY: PAPER_KEY,
  EDGE_QUEUE_ID: 'queue-1',
  CLOUDFLARE_ACCOUNT_ID: 'account-1',
  CLOUDFLARE_API_TOKEN: 'token-1',
};
const EDGE_QUEUE_API = 'https://queues.example/accounts';
const settings = vi.hoisted(() => ({ now: {} }));
vi.mock('@/lib/env', () => ({ env: () => settings.now }));

const edge = await import('./edge');
const { ackHandIns, attemptIdOf, hasEdge, packKeyOf, paperKeyName, pullHandIns, roomCounts, takeOut, ticketOf } = edge;

settings.now = { ...whole, EDGE_QUEUE_API };
const answer = (status: number, body: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));
const sent = (fetch: ReturnType<typeof answer>, n = 0) => {
  const [url, init] = fetch.mock.calls[n] ?? [];
  return {
    url: String(url),
    method: init?.method,
    headers: new Headers(init?.headers),
    body: String(init?.body ?? ''),
  };
};
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

afterEach(() => {
  vi.restoreAllMocks();
  settings.now = { ...whole, EDGE_QUEUE_API };
});

const test = 'a'.repeat(24);
const handIn: HandIn = {
  workspaceId: 'b'.repeat(24),
  assessmentId: test,
  submissionId: 'c'.repeat(24),
  sheetKey: 'w/sheets/a/s.json',
  startedAt: 1_000,
  handedInAt: 2_000,
  by: 'student',
};
// As the queue answered on 24 Dec 2026.
const message = (id: string, body: unknown) => ({
  id,
  lease_id: `lease-${id}`,
  timestamp_ms: 1,
  attempts: 1,
  metadata: { 'CF-Content-Type': 'json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const pulled = (...messages: unknown[]) => ({
  success: true,
  errors: [],
  messages: [],
  result: { metadata: {}, message_backlog_count: 0, messages },
});

describe('the edge service, from our side', () => {
  it('is there only with every one of its settings', async () => {
    expect(hasEdge()).toBe(true);
    for (const name of Object.keys(whole)) {
      settings.now = { ...whole, [name]: undefined };
      expect(hasEdge()).toBe(false);
    }
    const fetch = answer(204, null);
    await expect(roomCounts(test)).rejects.toThrow('not set up');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('signs a ticket the service reads', async () => {
    const id = 'd'.repeat(24);
    const ticket: Ticket = {
      v: 1,
      workspaceId: id,
      assessmentId: test,
      submissionId: id,
      studentId: id,
      attemptNo: 2,
      chanceId: null,
      givenAt: 100,
      notAfter: 200,
    };
    expect(await readTicket(await ticketOf(ticket), KEY, 150)).toEqual(ticket);
  });

  // M27: the service, which holds the tickets' key, can make neither.
  it('makes papers and attempts with a key the service does not have', async () => {
    const who = { assessmentId: test, studentId: 'd'.repeat(24), attemptNo: 1, chanceId: null };
    const pack = 'e'.repeat(64);
    const name = await paperKeyName();
    expect(await attemptIdOf(who, name)).toBe(await attemptId(who, PAPER_KEY));
    expect(await packKeyOf(test, pack, name)).toBe(await packKey(test, pack, PAPER_KEY));
    // A test packed before there were two goes on with the one there was.
    expect(await attemptIdOf(who, null)).toBe(await attemptId(who, KEY));
    expect(await packKeyOf(test, pack, undefined)).toBe(await packKey(test, pack, KEY));

    // Both changed: new tests get the new key, and those packed before keep theirs.
    settings.now = {
      ...whole,
      EDGE_TICKET_KEY: `a-new-ticket-key ${KEY}`,
      EDGE_PAPER_KEY: `a-new-paper-key ${PAPER_KEY}`,
    };
    expect(await attemptIdOf(who, await paperKeyName())).toBe(await attemptId(who, 'a-new-paper-key'));
    expect(await attemptIdOf(who, name)).toBe(await attemptId(who, PAPER_KEY));
    expect(await attemptIdOf(who, null)).toBe(await attemptId(who, KEY));
    settings.now = { ...whole, EDGE_PAPER_KEY: 'a-new-paper-key' };
    await expect(attemptIdOf(who, name)).rejects.toThrow('EDGE_PAPER_KEY');
  });

  it('signs what it tells a room', async () => {
    const begun = [handIn.submissionId];
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ begun }));
    const people: RoomPeople = { t: 'people', at: 5, studentIds: [handIn.submissionId] };
    expect(await takeOut(test, { at: people.at, studentIds: people.studentIds })).toEqual(begun);
    const { url, method = '', headers, body } = sent(fetch);
    expect(url).toBe(`https://edge.example/sit/room/${test}`);
    expect(JSON.parse(body)).toEqual(people);
    const call = { at: Number(headers.get('x-edge-at')), method, path: `/sit/room/${test}`, body };
    expect(await isOurCall(call, headers.get('x-edge-signature') ?? '', KEY, Date.now())).toBe(true);
  });

  it('says so when the service refuses or does not answer', async () => {
    const errors = quiet();
    answer(403, null);
    await expect(roomCounts(test)).rejects.toMatchObject({ code: 'INTEGRATION' });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no route'));
    await expect(roomCounts(test)).rejects.toMatchObject({ code: 'INTEGRATION' });
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it('waits for a room as long as it is told, and no longer', async () => {
    const errors = quiet();
    // A service that never answers: only the wait ends the call.
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_, refuse) => init?.signal?.addEventListener('abort', () => refuse(init.signal?.reason))),
    );
    const started = Date.now();
    await expect(roomCounts(test, 50)).rejects.toMatchObject({ code: 'INTEGRATION' });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

describe('the queue of hand-ins', () => {
  it('pulls a hundred, each with its lease', async () => {
    const fetch = answer(200, pulled(message('1', handIn)));
    expect(await pullHandIns()).toEqual([{ lease: 'lease-1', handIn }]);
    const { url, headers, body } = sent(fetch);
    expect(url).toBe('https://queues.example/accounts/account-1/queues/queue-1/messages/pull');
    expect(headers.get('authorization')).toBe('Bearer token-1');
    expect(JSON.parse(body)).toEqual({ batch_size: 100, visibility_timeout_ms: 120_000 });
  });

  it('reads a notice in base64 too, as the guide of the queue has it', async () => {
    answer(200, pulled(message('1', Buffer.from(JSON.stringify(handIn)).toString('base64'))));
    expect(await pullHandIns()).toEqual([{ lease: 'lease-1', handIn }]);
  });

  it('leaves what it cannot read on the queue, and says which it was', async () => {
    const errors = quiet();
    answer(200, pulled(message('1', 'not json'), message('2', { submissionId: 'x' }), message('3', handIn)));
    expect(await pullHandIns()).toEqual([{ lease: 'lease-3', handIn }]);
    expect(errors.mock.calls.map(([line]) => JSON.parse(String(line)).message)).toEqual(['1', '2']);
  });

  it('acknowledges a hundred at a time', async () => {
    const fetch = answer(200, { success: true, errors: [], result: { ackCount: 100, retryCount: 0, warnings: {} } });
    await ackHandIns(Array.from({ length: 150 }, (_, i) => `l${i}`));
    expect(sent(fetch).url).toMatch(/\/messages\/ack$/);
    expect(JSON.parse(sent(fetch).body).acks).toHaveLength(100);
    expect(JSON.parse(sent(fetch, 1).body).acks).toHaveLength(50);
    expect(JSON.parse(sent(fetch, 1).body).acks[0]).toEqual({ lease_id: 'l100' });
    fetch.mockClear();
    await ackHandIns([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throws when Cloudflare refuses, also inside a 200', async () => {
    const errors = quiet();
    answer(403, { success: false, errors: [{ code: 10000, message: 'Authentication error' }], result: null });
    await expect(pullHandIns()).rejects.toMatchObject({ code: 'INTEGRATION' });
    expect(String(errors.mock.calls[0]?.[0])).toContain('Authentication error');
    answer(200, { success: false, errors: [{ code: 1, message: 'no' }], result: null });
    await expect(ackHandIns(['l1'])).rejects.toMatchObject({ code: 'INTEGRATION' });
  });
});
