import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/health/platform/route';
import { GET as mobileTests } from '@/app/api/mobile/v1/tests/route';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { countFailure, failuresLately } from '@/lib/failures';
import { Complaint } from '@/lib/models/complaint';
import { Order } from '@/lib/models/order';
import { computeQueue, mailQueue, mediaQueue, nearRedis, redis, reportWorker, syncQueue } from '@/lib/queue';
import { newId } from '../factories';

// M26 P4 (LCH-03): the address the monitor outside asks, with each thing that can be wrong made wrong once. The rules
// are tested beside `lib/domain/health.ts`.

const KEY = 'a-key-only-the-monitor-and-this-test-know';
const HOUR = 60 * 60_000;
const ask = async (key?: string) => {
  const url = new URL('http://localhost/api/health/platform');
  if (key !== undefined) url.searchParams.set('key', key);
  const answer = await GET(new Request(url));
  return { status: answer.status, body: answer.status === 404 ? null : await answer.json() };
};
const problems = async (): Promise<string[]> => (await ask(KEY)).body.problems;

// Written past the models: an order and a complaint hold far more than this rule reads.
const order = (over: Record<string, unknown>) =>
  Order.collection.insertOne({ workspaceId: newId(), ref: String(newId()), updatedAt: new Date(), ...over });
const complaint = (resolveBy: Date, status = 'open') =>
  Complaint.collection.insertOne({ number: String(newId()), status, resolveBy });

beforeAll(async () => {
  await db();
});
beforeEach(async () => {
  Object.assign(env(), { HEALTH_KEY: KEY });
  await Promise.all([Order.collection.deleteMany({}), Complaint.collection.deleteMany({})]);
  await redis().del('ops:workers');
  await nearRedis().del(...(await nearRedis().keys('failures:*')), 'failures:0');
  for (const queue of [mailQueue(), computeQueue(), mediaQueue(), syncQueue()]) await queue.obliterate({ force: true });
});
afterAll(async () => {
  await Promise.all([mailQueue().close(), computeQueue().close(), mediaQueue().close(), syncQueue().close()]);
  await Promise.all([redis().quit(), nearRedis().quit()]);
});

describe('the address the monitor asks', () => {
  it('does not exist without its key, nor where none is set', async () => {
    expect((await ask()).status).toBe(404);
    expect((await ask(`${KEY}x`)).status).toBe(404);
    Object.assign(env(), { HEALTH_KEY: undefined });
    expect((await ask('')).status).toBe(404);
    expect((await ask('undefined')).status).toBe(404);
  });

  it('names each queue nobody works on, and is well once every one has a worker', async () => {
    await reportWorker('main', { queues: ['mail', 'sync', 'compute'], usedPct: 40, at: Date.now() });
    expect(await ask(KEY)).toEqual({
      status: 503,
      body: { ok: false, problems: ['Nothing is working on the media queue.'] },
    });
    await reportWorker('video', { queues: ['media'], usedPct: 40, at: Date.now() });
    expect(await ask(KEY)).toEqual({ status: 200, body: { ok: true, problems: [] } });
  });

  it('names a queue that stands still with work waiting', async () => {
    await reportWorker('main', { queues: ['mail', 'sync', 'compute', 'media'], usedPct: 40, at: Date.now() });
    await syncQueue().add('githubNightly', {}, { timestamp: Date.now() - 11 * 60_000 });
    expect(await problems()).toEqual(['The sync queue has stood still for over 10 minutes.']);
  });

  it('names an order that waits for a person, after an hour, and not one that settles by itself', async () => {
    const line = (n: number) => `Paid orders have waited for you for over an hour: ${n}.`;
    const long = new Date(Date.now() - HOUR - 1_000);
    await order({ status: 'refunded', problem: 'full', updatedAt: long });
    await order({ status: 'paid', problem: 'amount' });
    expect((await problems()).filter((problem) => problem.startsWith('Paid orders'))).toEqual([]);
    await order({ status: 'paid', problem: 'amount', updatedAt: long });
    await order({ status: 'refunding', problem: 'refund', updatedAt: long });
    expect(await problems()).toContain(line(2));
  });

  it('names the complaint whose deadline is nearest, while it is open', async () => {
    await complaint(new Date(Date.now() - HOUR), 'resolved');
    await complaint(new Date(Date.now() + 48 * HOUR));
    expect((await problems()).filter((problem) => problem.startsWith('A complaint'))).toEqual([]);
    await complaint(new Date(Date.now() + 2 * HOUR));
    expect(await problems()).toContain('A complaint is due within 6 hours.');
  });

  it('names a disk that fills up, by its server', async () => {
    await reportWorker('main', { queues: [], usedPct: 40.2, at: Date.now() });
    await reportWorker('video', { queues: [], usedPct: 91.4, at: Date.now() });
    expect((await problems()).filter((problem) => problem.startsWith('The disk'))).toEqual([
      'The disk of video is 91 % full.',
    ]);
  });

  it('names errors once there are ten, and counts no refusal as one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (let i = 0; i < 9; i += 1) await countFailure();
    expect((await problems()).filter((problem) => problem.includes('errors in'))).toEqual([]);
    await countFailure();
    expect(await problems()).toContain('10 errors in the last 5 minutes.');
    // One that is refused, as nobody is signed in, is not.
    expect(
      (await mobileTests(new Request('http://localhost/api/mobile/v1/tests'), { params: Promise.resolve({}) })).status,
    ).toBe(401);
    expect(await failuresLately()).toBe(10);
  });
});
