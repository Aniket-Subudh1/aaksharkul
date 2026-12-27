import 'server-only';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { programReply, type RunOutcome, type RunProgram } from '@/lib/schemas/runner';

// M20d: our own code runner on Cloudflare (`runner/`). Only this file talks to it. It compiles a program once and
// runs it on the input of each test; comparing an output with the expected one is ours, and the request has no
// field an expected output could be sent in.
export type Ran = { status: RunOutcome; stdout: string; stderr: string; timeMs: number; memoryKb: number };
export type ProgramResult = { compiled: true; runs: Ran[] } | { compiled: false; output: string };

// How long a full runner is asked again: while someone waits, and for marking, which can.
const WAIT_MS = { now: 20_000, later: 120_000 };
// One answer may take as long as the program's tests do, each in its turn for a seat.
const ANSWER_MS = { now: 60_000, later: 180_000 };

const busy = () => new AppError('INTEGRATION', 'The code runner is busy. Try again in a minute.');

// Runs one program on the inputs of its tests. A runner that is full is asked again as it says; one that fails, or
// does not answer, throws: a fault of the runner is never a result of a test (RUN-05).
export async function runProgram(program: RunProgram): Promise<ProgramResult> {
  const { CODE_RUNNER_URL: url, CODE_RUNNER_TOKEN: token } = env();
  if (!url || !token) throw new AppError('INTEGRATION', 'The code runner is not set up.');
  const until = Date.now() + WAIT_MS[program.urgency];
  for (;;) {
    let response: Response;
    try {
      response = await fetch(`${url.replace(/\/+$/, '')}/run`, {
        method: 'POST',
        body: JSON.stringify(program),
        headers: { 'Content-Type': 'application/json', 'X-Auth-Token': token },
        signal: AbortSignal.timeout(ANSWER_MS[program.urgency]),
      });
    } catch (error) {
      log.error('code runner request failed', { error });
      throw busy();
    }
    const reply = programReply.safeParse(response.ok ? await response.json() : null);
    if (!reply.success) {
      log.error('code runner answered', { status: response.status });
      throw busy();
    }
    if ('fault' in reply.data) {
      log.error('code runner fault', { fault: reply.data.fault });
      throw busy();
    }
    if ('runs' in reply.data) {
      const { compile, runs } = reply.data;
      if (!compile.ok) return { compiled: false, output: compile.output };
      if (runs.length !== program.inputs.length) {
        log.error('code runner answered', { runs: runs.length, tests: program.inputs.length });
        throw busy();
      }
      return { compiled: true, runs };
    }
    const wait = reply.data.retryAfterMs;
    if (Date.now() + wait > until) throw busy();
    await new Promise((done) => setTimeout(done, wait));
  }
}
