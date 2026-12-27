import { z } from 'zod';

// M20d (RUN-01, RUN-02): what our server asks of the code runner, and what the runner answers. A request carries one
// program and the inputs of its tests. It has no field for an expected output and refuses a field it does not know,
// so an expected output cannot be sent: comparing stays with us.

export const RUNNER_LANGUAGES = ['c', 'cpp', 'java', 'javascript', 'python', 'sql'] as const;
export const runnerLanguage = z.enum(RUNNER_LANGUAGES);
export type RunnerLanguage = z.infer<typeof runnerLanguage>;

// A code question's own limits (lib/schemas/assessment.ts), which the runner checks again for itself.
export const RUNNER_LIMITS = { source: 64_000, input: 8_000, tests: 15, seconds: 10, memoryKb: 512_000 } as const;

export const runProgram = z.strictObject({
  language: runnerLanguage,
  // For SQL the learner's query, and each input is the tables of one test.
  source: z.string().max(RUNNER_LIMITS.source),
  timeLimitSec: z.number().int().min(1).max(RUNNER_LIMITS.seconds),
  memoryKb: z.number().int().min(64_000).max(RUNNER_LIMITS.memoryKb),
  inputs: z.array(z.string().max(RUNNER_LIMITS.input)).min(1).max(RUNNER_LIMITS.tests),
  // `now`: someone is waiting for the result. `later`: marking, which never takes a bench's last seat (RUN-04).
  urgency: z.enum(['now', 'later']),
});
export type RunProgram = z.infer<typeof runProgram>;

// What the runner can say of one test. Whether the output is the right one is not its to say.
export const RUN_OUTCOMES = ['accepted', 'time_limit', 'runtime_error'] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

const ran = z.object({
  status: z.enum(RUN_OUTCOMES),
  stdout: z.string(),
  stderr: z.string(),
  timeMs: z.number().int().nonnegative(),
  memoryKb: z.number().int().nonnegative(),
});

// One of three: the program ran (when it did not compile there are no runs), every bench is full for the moment, or
// the runner itself failed. A fault is never a result of a test (RUN-05).
export const programReply = z.union([
  z.object({ compile: z.object({ ok: z.boolean(), output: z.string() }), runs: z.array(ran) }),
  z.object({ busy: z.literal(true), retryAfterMs: z.number().int().min(100).max(5_000) }),
  z.object({ fault: z.string().max(200) }),
]);
export type ProgramReply = z.infer<typeof programReply>;
