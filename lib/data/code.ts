import 'server-only';
import { requireModule } from '@/lib/auth/modules';
import { getSettings } from '@/lib/data/settings';
import { testStatus } from '@/lib/domain/code';
import { AppError } from '@/lib/errors';
import { runProgram } from '@/lib/integrations/code-runner';
import type { RunStatus } from '@/lib/schemas/assessment';
import type { RunnerLanguage } from '@/lib/schemas/runner';

// What a student sees of one run of a visible test: nothing from a hidden test ever comes here. Outputs are
// cut at 4 KB.
export type SampleRun = {
  id: string;
  status: RunStatus;
  stdout: string;
  // The compiler's message for a compile error, else the program's error output.
  error: string;
  timeMs: number | null;
  memoryKb: number | null;
};

const SHOWN = 4_000;

// TP-09 (LAB-02): "Run sample tests" — the code as it stands on a code question's visible tests (the caller passes
// only those), compared with their expected outputs. Called by runCode once it has checked the attempt. M20d: one
// program for all of them, so it is compiled once; a SQL answer's rows are compared as the question says.
export async function runSamples(
  samples: readonly { _id: { toString(): string }; input: string; expected: string }[],
  limits: { language: RunnerLanguage; timeLimitSec: number; memoryKb: number; rowOrder: boolean },
  source: string,
): Promise<SampleRun[]> {
  await requireModule('lab');
  const { language, timeLimitSec, memoryKb } = limits;
  const result = await runProgram({
    language,
    source,
    timeLimitSec,
    memoryKb,
    inputs: samples.map((sample) => sample.input),
    urgency: 'now',
  });
  const rows = language === 'sql' ? { ordered: limits.rowOrder } : undefined;
  return samples.map((sample, i) => {
    const id = sample._id.toString();
    if (!result.compiled) {
      return {
        id,
        status: 'compile_error',
        stdout: '',
        error: result.output.slice(0, SHOWN),
        timeMs: null,
        memoryKb: null,
      };
    }
    const run = result.runs[i];
    return {
      id,
      status: testStatus(run.status, run.stdout, sample.expected, rows),
      stdout: run.stdout.slice(0, SHOWN),
      error: run.stderr.slice(0, SHOWN),
      timeMs: run.timeMs,
      memoryKb: run.memoryKb,
    };
  });
}

// TP-09: a code question offers only languages the codeRunner setting has now (a test's or a bank's).
export async function requireOfferedLanguages(items: readonly { code?: { languages: readonly string[] } | null }[]) {
  const asked = items.flatMap((item) => item.code?.languages ?? []);
  if (asked.length === 0) return;
  const offered = new Set<string>((await getSettings('codeRunner')).languages);
  if (asked.some((key) => !offered.has(key))) {
    throw new AppError('VALIDATION', 'Pick languages that are offered now.', {
      'language[]': ['Pick languages that are offered now.'],
    });
  }
}
