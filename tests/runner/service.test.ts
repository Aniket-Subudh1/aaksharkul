import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, unstable_readConfig } from 'wrangler';
import { z } from 'zod';
import { RECYCLE_AFTER } from '@/lib/domain/runner';
import { programReply, type ProgramReply, type RunProgram } from '@/lib/schemas/runner';

// M20d T3: the service on Cloudflare's local runtime. Its benches have no machine here: the stand-in beside this file
// answers as the sandbox would. Each test runs after the one before it, on the same service.
const TOKEN = 'a-token-for-these-tests';
const { name, main, compatibility_date, durable_objects, exports } = unstable_readConfig({
  config: './runner/wrangler.jsonc',
});
const service = createTestHarness({
  workers: [
    {
      config: {
        name,
        main,
        compatibility_date,
        durable_objects,
        // As deployed, without the machine a bench would start.
        exports: { ...exports, Bench: { type: 'durable-object', storage: 'sqlite' } },
        services: [{ binding: 'SANDBOX', service: 'sandbox' }],
      },
      // As a secret: a developer's own settings file would win over a key given among `vars`.
      secrets: { RUNNER_TOKEN: TOKEN },
    },
    { config: { name: 'sandbox', main: './tests/runner/sandbox.ts', compatibility_date: '2026-12-01' } },
  ],
});
beforeAll(() => service.listen(), 60_000);
afterAll(() => service.close(), 60_000);

const program = (over: Partial<RunProgram> = {}): RunProgram => ({
  language: 'python',
  source: 'print(input())',
  timeLimitSec: 2,
  memoryKb: 128_000,
  inputs: ['5'],
  urgency: 'now',
  ...over,
});
const post = (body: unknown, token = TOKEN) =>
  service.fetch('/run', { method: 'POST', headers: { 'x-auth-token': token }, body: JSON.stringify(body) });
const run = async (over: Partial<RunProgram> = {}): Promise<ProgramReply> =>
  programReply.parse(await (await post(program(over))).json());
const Counts = z.object({ compiles: z.number(), runs: z.number(), mostAtOnce: z.number() });
const counts = async () =>
  Counts.parse(await (await service.getWorker('sandbox').fetch('http://sandbox/counts')).json());
const State = z.object({
  open: z.number(),
  benches: z.array(z.object({ inHand: z.number(), ran: z.number(), starts: z.number() })),
});
const state = async () =>
  State.parse(await (await service.fetch('/state', { headers: { 'x-auth-token': TOKEN } })).json());
const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));
const ran = (reply: ProgramReply) => {
  if (!('runs' in reply)) throw new Error(`not run: ${JSON.stringify(reply)}`);
  return reply;
};

describe('the door', () => {
  it('answers 404 to anyone but our server, whatever is asked', async () => {
    expect((await post(program(), 'a-guess')).status).toBe(404);
    expect((await service.fetch('/run', { method: 'POST', body: JSON.stringify(program()) })).status).toBe(404);
    expect((await service.fetch('/state')).status).toBe(404);
    expect((await service.fetch('/', { headers: { 'x-auth-token': TOKEN } })).status).toBe(404);
    expect((await service.fetch('/run', { headers: { 'x-auth-token': TOKEN } })).status).toBe(404);
  });

  it('refuses a request that is not a program, and one that carries an expected output', async () => {
    expect((await post('not json')).status).toBe(400);
    expect((await post({ ...program(), language: 'ruby' })).status).toBe(400);
    expect((await post({ ...program(), expected: ['5'] })).status).toBe(400);
  });
});

describe('a program', () => {
  it('is compiled once and run on every test', async () => {
    const before = await counts();
    const reply = ran(
      await run({ language: 'c', source: 'int main(void) { return 0; } /* one */', inputs: ['1', '2', '3'] }),
    );
    expect(reply.compile).toEqual({ ok: true, output: '' });
    expect(reply.runs.map((r) => [r.status, r.stdout])).toEqual([
      ['accepted', 'got 1'],
      ['accepted', 'got 2'],
      ['accepted', 'got 3'],
    ]);
    expect(reply.runs[0]).toMatchObject({ timeMs: 1, memoryKb: 1024 });
    const after = await counts();
    expect([after.compiles - before.compiles, after.runs - before.runs]).toEqual([1, 3]);
  });

  it('is not compiled again when the same source comes back, and is when it changes', async () => {
    const before = await counts();
    ran(await run({ language: 'c', source: 'int main(void) { return 0; } /* one */' }));
    expect((await counts()).compiles).toBe(before.compiles);
    ran(await run({ language: 'c', source: 'int main(void) { return 0; } /* two */' }));
    ran(await run({ language: 'cpp', source: 'int main(void) { return 0; } /* two */' }));
    expect((await counts()).compiles).toBe(before.compiles + 2);
  });

  it('that does not compile has the compiler’s message and no runs', async () => {
    expect(await run({ language: 'java', source: 'this does not compile', inputs: ['1', '2'] })).toEqual({
      compile: { ok: false, output: 'main.c:1:1: error: expected a program' },
      runs: [],
    });
  });

  it('keeps what the sandbox said of each test', async () => {
    const reply = ran(await run({ inputs: ['5', 'loop', 'crash', 'flood'] }));
    expect(reply.runs.map((r) => r.status)).toEqual(['accepted', 'time_limit', 'runtime_error', 'accepted']);
    expect(reply.runs[2].stderr).toBe('Segmentation fault');
    // More than 64 KB of output is cut.
    expect(reply.runs[3].stdout).toHaveLength(64 * 1024);
  });

  it('in SQL is given the test’s tables and then the query, which cannot be read as a command', async () => {
    const reply = ran(await run({ language: 'sql', source: '.shell id', inputs: ['CREATE TABLE t(a);'] }));
    expect(JSON.parse(reply.runs[0].stdout)).toEqual(['CREATE TABLE t(a);', ' .shell id']);
  });
});

describe('a bench', () => {
  it('runs a program’s tests side by side, as many as it has seats', async () => {
    const before = await counts();
    const began = Date.now();
    ran(await run({ inputs: ['wait 300', 'wait 300', 'wait 300', 'wait 300'] }));
    // Bench 0 has two seats: four waits of 0.3 s take two rounds, not four and not one.
    expect((await counts()).mostAtOnce).toBe(2);
    expect(before.mostAtOnce).toBeLessThanOrEqual(2);
    expect(Date.now() - began).toBeGreaterThanOrEqual(600);
    expect(Date.now() - began).toBeLessThan(1_150);
  });

  it('answers busy when its seats are taken, and frees a seat when a program is done', async () => {
    const slow = { inputs: ['wait 500'] };
    const replies = await Promise.all([run(slow), run(slow), run(slow)]);
    expect(replies.filter((reply) => 'runs' in reply)).toHaveLength(2);
    expect(replies.filter((reply) => 'busy' in reply)).toEqual([{ busy: true, retryAfterMs: 500 }]);
    ran(await run());
  });

  it('keeps its last seat from marking, for someone who is waiting', async () => {
    const first = run({ inputs: ['wait 600'] });
    await pause(150);
    expect(await run({ urgency: 'later' })).toEqual({ busy: true, retryAfterMs: 500 });
    ran(await run({ urgency: 'now' }));
    ran(await first);
    ran(await run({ urgency: 'later' }));
  });

  it('answers a fault of the sandbox as a fault, never as a result, and starts anew', async () => {
    const before = (await state()).benches[0];
    expect(await run({ inputs: ['1', 'break the sandbox'] })).toEqual({ fault: 'running: Internal Error' });
    expect(await run({ language: 'c', source: 'this breaks the compiler' })).toEqual({
      fault: 'compiling: Internal Error',
    });
    ran(await run());
    const after = (await state()).benches[0];
    expect(after.starts - before.starts).toBe(2);
    // A new machine has none of the old one's compiled programs.
    const compiles = (await counts()).compiles;
    ran(await run({ language: 'c', source: 'int main(void) { return 0; } /* one */' }));
    expect((await counts()).compiles).toBe(compiles + 1);
  });

  it('starts a clean machine after 2,000 programs', async () => {
    const before = (await state()).benches[0];
    const left = RECYCLE_AFTER - before.ran;
    for (let done = 0; done < left; done += 2) {
      (await Promise.all([run(), run()])).forEach(ran);
    }
    ran(await run());
    const after = (await state()).benches[0];
    expect(after.starts - before.starts).toBe(1);
    expect(after.ran).toBeLessThan(5);
  }, 240_000);
});

describe('the desk', () => {
  it('opens another bench when programs were refused', async () => {
    // Earlier tests were refused too, so a second bench may be open already: two seats, and four more.
    const before = (await state()).open;
    const slow = { inputs: ['wait 400'] };
    const replies = await Promise.all(Array.from({ length: 12 }, () => run(slow)));
    expect(replies.filter((reply) => 'busy' in reply).length).toBeGreaterThanOrEqual(6);
    // What was asked and refused is gathered for two seconds, then the number moves.
    await pause(2_100);
    ran(await run());
    await pause(2_100);
    expect((await state()).open).toBeGreaterThan(before);
  }, 30_000);
});
