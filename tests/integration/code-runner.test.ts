import { afterEach, describe, expect, it, vi } from 'vitest';
import { runProgram } from '@/lib/integrations/code-runner';
import type { ProgramReply, RunProgram } from '@/lib/schemas/runner';

// M20d: the adapter against a stand-in for our runner, which gives the replies listed, one a request.
const program = (over: Partial<RunProgram> = {}): RunProgram => ({
  language: 'c',
  source: 'int main(void) { return 0; }',
  timeLimitSec: 2,
  memoryKb: 128_000,
  inputs: ['1', '2'],
  urgency: 'now',
  ...over,
});
const ran = (stdout: string) => ({ status: 'accepted' as const, stdout, stderr: '', timeMs: 12, memoryKb: 3_100 });
const done: ProgramReply = { compile: { ok: true, output: '' }, runs: [ran('1\n'), ran('2\n')] };
const full: ProgramReply = { busy: true, retryAfterMs: 100 };

function runner(replies: (ProgramReply | Response | Error)[]) {
  const asked: { url: string; headers: Headers; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      asked.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      const reply = replies[asked.length - 1] ?? replies[replies.length - 1];
      if (reply instanceof Error) throw reply;
      return reply instanceof Response ? reply : Response.json(reply);
    }),
  );
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('runProgram', () => {
  it('sends one request a program, with our key and no expected output, and reads each test’s run', async () => {
    const asked = runner([done]);
    expect(await runProgram(program())).toEqual({ compiled: true, runs: done.runs });
    expect(asked).toHaveLength(1);
    expect(asked[0].url).toBe('http://runner.test/run');
    expect(asked[0].headers.get('x-auth-token')).toBe('a-token-for-the-runner');
    expect(asked[0].body).toEqual(program());
    expect(JSON.stringify(asked[0].body)).not.toContain('expected');
  });

  it('gives the compiler’s message when the program does not compile', async () => {
    runner([{ compile: { ok: false, output: 'main.c:1: error' }, runs: [] }]);
    expect(await runProgram(program())).toEqual({ compiled: false, output: 'main.c:1: error' });
  });

  it('asks a full runner again, as long as it was told to wait', async () => {
    const asked = runner([full, full, done]);
    const began = Date.now();
    expect(await runProgram(program())).toMatchObject({ compiled: true });
    expect(asked).toHaveLength(3);
    expect(Date.now() - began).toBeGreaterThanOrEqual(190);
  });

  it('gives up on a runner that stays full: after 20 seconds for someone waiting, 2 minutes for marking', async () => {
    vi.useFakeTimers();
    const asked = runner([{ busy: true, retryAfterMs: 1_000 }]);
    const now = expect(runProgram(program())).rejects.toMatchObject({ code: 'INTEGRATION' });
    await vi.advanceTimersByTimeAsync(21_000);
    await now;
    expect(asked.length).toBeGreaterThanOrEqual(19);
    expect(asked.length).toBeLessThanOrEqual(21);
    const before = asked.length;
    const later = expect(runProgram(program({ urgency: 'later' }))).rejects.toMatchObject({ code: 'INTEGRATION' });
    await vi.advanceTimersByTimeAsync(121_000);
    await later;
    expect(asked.length - before).toBeGreaterThanOrEqual(119);
  });

  const failures: [string, () => ProgramReply | Response | Error][] = [
    ['a fault of the runner', () => ({ fault: 'running: Internal Error' })],
    ['an answer it cannot read', () => Response.json({ runs: 'yes' })],
    ['a refusal', () => new Response(null, { status: 404 })],
    ['no answer', () => new Error('fetch failed')],
    ['fewer runs than tests', () => ({ compile: { ok: true, output: '' }, runs: [ran('1\n')] })],
  ];
  it.each(failures)('throws on %s, so that nothing is taken for a result', async (_, reply) => {
    runner([reply()]);
    await expect(runProgram(program())).rejects.toMatchObject({
      code: 'INTEGRATION',
      message: 'The code runner is busy. Try again in a minute.',
    });
  });
});
