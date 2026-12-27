import type { RunOutcome, RunnerLanguage } from '@/lib/schemas/runner';

// M20d: the code runner's rules, pure and shared by our server and the service in runner/. How an output is compared
// and what a test is worth are not here: they are lib/domain/code.ts.

const JAVA = '/opt/java/bin';
// One core, the simple collector and the quick compiler only: a learner's program is small and short-lived.
const JVM = ['-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-XX:ActiveProcessorCount=1'];
const SQLITE = ['/usr/bin/sqlite3', '-safe', '-batch', '-bail', '-noheader', '-list', '-nullvalue', 'NULL', ':memory:'];

type Language = {
  // As Settings and the editor name it.
  name: string;
  // The file the learner's source is put in; null where it is given on the command line.
  file: string | null;
  // The compiler's command and the one file it leaves, kept for every test; null where nothing is compiled.
  compile: { args: string[]; keeps: string } | null;
  run: (memoryKb: number) => string[];
  processes: number;
  // What the language's own machinery holds beyond the question's memory limit, in KB.
  beyondKb: number;
};

// The paths are the image's (runner/image/Dockerfile). The JVM was measured to hold 16 to 24 MB beyond its heap;
// its stack may take 64 MB more.
export const LANGUAGES: Record<RunnerLanguage, Language> = {
  c: {
    name: 'C (GCC 14)',
    file: 'main.c',
    compile: { args: ['/usr/bin/gcc', '-O2', '-std=c17', 'main.c', '-o', 'main', '-lm'], keeps: 'main' },
    run: () => ['main'],
    processes: 16,
    beyondKb: 0,
  },
  cpp: {
    name: 'C++ (G++ 14)',
    file: 'main.cpp',
    compile: { args: ['/usr/bin/g++', '-O2', '-std=c++17', 'main.cpp', '-o', 'main'], keeps: 'main' },
    run: () => ['main'],
    processes: 16,
    beyondKb: 0,
  },
  java: {
    name: 'Java (OpenJDK 25)',
    file: 'Main.java',
    compile: {
      args: [
        '/bin/sh',
        '-c',
        `${JAVA}/javac ${[...JVM, '-XX:AOTCache=/opt/aot/javac.aot'].map((flag) => `-J${flag}`).join(' ')} -proc:none -d out Main.java && cd out && /usr/bin/zip -qr ../main.jar .`,
      ],
      keeps: 'main.jar',
    },
    run: (memoryKb) => [
      `${JAVA}/java`,
      ...JVM,
      '-XX:AOTCache=/opt/aot/run.aot',
      `-Xmx${memoryKb}k`,
      '-Xss64m',
      '-cp',
      '/opt/aot/train.jar:main.jar',
      'Main',
    ],
    processes: 64,
    beyondKb: 128_000,
  },
  javascript: {
    name: 'JavaScript (Node.js 26)',
    file: 'main.js',
    compile: null,
    run: () => ['/opt/node/node', 'main.js'],
    processes: 32,
    beyondKb: 64_000,
  },
  python: {
    name: 'Python 3.13',
    file: 'main.py',
    compile: null,
    run: () => ['/usr/bin/python3', 'main.py'],
    processes: 16,
    beyondKb: 0,
  },
  sql: {
    name: 'SQL (SQLite 3.46)',
    file: null,
    compile: null,
    run: () => SQLITE,
    processes: 4,
    beyondKb: 0,
  },
};

// The languages as a screen lists them.
export const languageNames = (keys: readonly RunnerLanguage[]) =>
  keys.map((key) => ({ key, label: LANGUAGES[key].name }));

// One test's command and what it reads. For SQL the test's tables and then the learner's query are the last two
// arguments; the space before the query keeps a line that starts with a dot from being read as the tool's own
// command instead of SQL.
export function testCommand(
  language: RunnerLanguage,
  source: string,
  memoryKb: number,
  input: string,
): { args: string[]; stdin: string } {
  const args = LANGUAGES[language].run(memoryKb);
  return language === 'sql' ? { args: [...args, input, ` ${source}`], stdin: '' } : { args, stdin: input };
}

export const OUTPUT_BYTES = 64 * 1024;

// A seat is what one run may hold at most: the largest memory limit a question may set and Java's 128 MB beyond it.
export const SEAT_KB = 640_000;
export const COMPILE_LIMITS = { cpuMs: 10_000, clockMs: 20_000, memoryKb: SEAT_KB, processes: 128 } as const;

// A test is judged on the processor time it used. The clock allows twice that and a second, for a program that waits.
export function runLimits(language: RunnerLanguage, timeLimitSec: number, memoryKb: number) {
  return {
    cpuMs: timeLimitSec * 1000,
    clockMs: (2 * timeLimitSec + 1) * 1000,
    memoryKb: memoryKb + LANGUAGES[language].beyondKb,
    processes: LANGUAGES[language].processes,
  };
}

// What the sandbox says of a run, as we keep it. Anything else it says (a file it could not place, an error of its
// own, a word we do not know) is a fault of the runner, never a result.
export function outcomeOf(sandbox: string): RunOutcome | 'fault' {
  switch (sandbox) {
    case 'Accepted':
      return 'accepted';
    case 'Time Limit Exceeded':
      return 'time_limit';
    case 'Memory Limit Exceeded':
    case 'Output Limit Exceeded':
    case 'Nonzero Exit Status':
    case 'Signalled':
    case 'Dangerous Syscall':
      return 'runtime_error';
    default:
      return 'fault';
  }
}

// A bench: bench 0 is small, since it is the one awake on a quiet day; the others have four seats. A seat is a
// processor and SEAT_KB of memory, and the sandbox itself has 256 MiB.
export function benchSize(bench: number): { seats: number; vcpu: number; memoryMib: number; diskMb: number } {
  const seats = bench === 0 ? 2 : 4;
  return { seats, vcpu: seats, memoryMib: Math.ceil((seats * SEAT_KB) / 1024) + 256, diskMb: 2000 };
}

// A bench takes a program while it has a seat for it. Marking (`later`) never takes the last one, so someone
// pressing Run always finds it.
export function admits(inHand: number, seats: number, urgency: 'now' | 'later'): boolean {
  return inHand < (urgency === 'later' ? seats - 1 : seats);
}

export const MAX_OPEN = 64;
export const QUIET_SECONDS = 30;
// A bench is recycled after this many programs: the next one starts from a clean image.
export const RECYCLE_AFTER = 2_000;
// How long the caller is told to wait when every bench it tried was full.
export const BUSY_WAIT_MS = 500;

// How many benches are open next, from what the last moments asked: more when programs were refused, in proportion
// and at least one; one fewer for every 30 quiet seconds; never fewer than one, never more than `max`.
export function nextOpen(open: number, asked: number, refused: number, quietSeconds: number, max = MAX_OPEN): number {
  if (refused > 0) return Math.min(max, open + Math.max(1, Math.ceil((open * refused) / asked)));
  if (asked > 0) return open;
  return Math.max(1, open - Math.floor(quietSeconds / QUIET_SECONDS));
}
