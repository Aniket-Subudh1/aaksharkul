import { z } from 'zod';
import { COMPILE_LIMITS, LANGUAGES, OUTPUT_BYTES, outcomeOf, runLimits, testCommand } from '@/lib/domain/runner';
import type { RunOutcome, RunProgram } from '@/lib/schemas/runner';

// M20d: the sandbox's own words (go-judge 1.14.2, its REST interface), kept to this file. A command is a program to
// run with its limits; the reply says what became of it. Times are nanoseconds and sizes bytes there.

const ENV = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/tmp', 'LANG=C.UTF-8'];
// What is read of a run's output before it is cut to OUTPUT_BYTES: a run that writes more than this has failed.
const COLLECTED = 1024 * 1024;

type Kept = Record<string, { fileId: string }>;
type Files = Record<string, { content: string }> | Kept;
type Limits = { cpuMs: number; clockMs: number; memoryKb: number; processes: number };

const command = (args: string[], stdin: string, limits: Limits, copyIn: Files, keeps: string[]) => ({
  args,
  env: ENV,
  files: [{ content: stdin }, { name: 'stdout', max: COLLECTED }, { name: 'stderr', max: COLLECTED }],
  cpuLimit: limits.cpuMs * 1_000_000,
  clockLimit: limits.clockMs * 1_000_000,
  memoryLimit: limits.memoryKb * 1024,
  procLimit: limits.processes,
  copyIn,
  copyOut: ['stdout', 'stderr'],
  copyOutCached: keeps,
});

const Reply = z
  .array(
    z.object({
      status: z.string(),
      error: z.string().optional(),
      time: z.number(),
      memory: z.number(),
      files: z.record(z.string(), z.string()).optional(),
      fileIds: z.record(z.string(), z.string()).optional(),
    }),
  )
  .length(1);

// The sandbox failed, not the program: never a result (RUN-05).
export class Fault extends Error {}

const cut = (text: string | undefined) => (text ?? '').slice(0, OUTPUT_BYTES);

async function ask(sandbox: Fetcher, cmd: ReturnType<typeof command>) {
  const answer = await sandbox.fetch('http://bench/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: [cmd] }),
  });
  const reply = Reply.safeParse(answer.ok ? await answer.json() : null);
  if (!reply.success) throw new Fault(`the sandbox answered ${answer.status}`);
  return reply.data[0];
}

// Compiles a program where its language compiles. `files` is what each of its tests is then given: the source itself,
// or the compiled file by its id in the sandbox's store, which is then `kept` too, for the same source asked again.
export async function compile(
  sandbox: Fetcher,
  program: Pick<RunProgram, 'language' | 'source'>,
): Promise<{ ok: true; output: string; files: Files; kept: Kept | null } | { ok: false; output: string }> {
  const { file, compile: step } = LANGUAGES[program.language];
  const source = file ? { [file]: { content: program.source } } : {};
  if (!step) return { ok: true, output: '', files: source, kept: null };
  const result = await ask(sandbox, command(step.args, '', COMPILE_LIMITS, source, [step.keeps]));
  const output = cut([result.files?.stderr, result.files?.stdout].filter(Boolean).join('\n'));
  const outcome = outcomeOf(result.status);
  if (outcome === 'fault') throw new Fault(`compiling: ${result.status}`);
  if (outcome !== 'accepted') {
    return { ok: false, output: output || `The compiler stopped: ${result.status.toLowerCase()}.` };
  }
  const fileId = result.fileIds?.[step.keeps];
  if (!fileId) throw new Fault('compiling: nothing was kept');
  const kept = { [step.keeps]: { fileId } };
  return { ok: true, output, files: kept, kept };
}

export type Ran = { status: RunOutcome; stdout: string; stderr: string; timeMs: number; memoryKb: number };

// Runs the program on one test's input.
export async function test(
  sandbox: Fetcher,
  program: Pick<RunProgram, 'language' | 'source' | 'timeLimitSec' | 'memoryKb'>,
  files: Files,
  input: string,
): Promise<Ran> {
  const { args, stdin } = testCommand(program.language, program.source, program.memoryKb, input);
  const limits = runLimits(program.language, program.timeLimitSec, program.memoryKb);
  const result = await ask(sandbox, command(args, stdin, limits, files, []));
  const status = outcomeOf(result.status);
  if (status === 'fault') throw new Fault(`running: ${result.status}`);
  return {
    status,
    stdout: cut(result.files?.stdout),
    stderr: cut(result.files?.stderr),
    timeMs: Math.round(result.time / 1_000_000),
    memoryKb: Math.round(result.memory / 1024),
  };
}
