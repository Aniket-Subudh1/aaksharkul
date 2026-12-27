import { readFileSync } from 'node:fs';
import { testStatus } from '@/lib/domain/code';
import { programReply, type RunProgram, type RunnerLanguage } from '@/lib/schemas/runner';

// M20d (RUN-06): what an image must pass before it is used, asked of a deployed runner as our server asks it.
//   npx tsx runner/checks/check.ts <the runner's address>     with CODE_RUNNER_TOKEN in the environment
// First a right, a wrong, a slow and a broken program in each language; then the attack list, where each line must
// be refused or contained. It ends with status 1 if anything is not as it must be.

const [address] = process.argv.slice(2);
const token = process.env.CODE_RUNNER_TOKEN;
if (!address || !token) throw new Error("Give the runner's address, and CODE_RUNNER_TOKEN in the environment.");

type Run = { status: string; stdout: string; stderr: string; timeMs: number; memoryKb: number };
type Done = { compiled: boolean; output: string; runs: Run[] };

async function run(program: Omit<RunProgram, 'urgency'>): Promise<Done> {
  for (const until = Date.now() + 120_000; Date.now() < until;) {
    const answer = await fetch(`${address.replace(/\/+$/, '')}/run`, {
      method: 'POST',
      headers: { 'x-auth-token': token ?? '', 'content-type': 'application/json' },
      body: JSON.stringify({ ...program, urgency: 'now' }),
    });
    if (!answer.ok) throw new Error(`The runner answered ${answer.status}.`);
    const reply = programReply.parse(await answer.json());
    if ('fault' in reply) throw new Error(`The runner failed: ${reply.fault}`);
    if ('runs' in reply) return { compiled: reply.compile.ok, output: reply.compile.output, runs: reply.runs };
    await new Promise((go) => setTimeout(go, reply.retryAfterMs));
  }
  throw new Error('The runner stayed busy for two minutes.');
}

let broken = 0;
function verdict(name: string, held: boolean, detail: string) {
  if (!held) broken += 1;
  console.log(`${held ? 'held  ' : 'BROKEN'} ${name.padEnd(26)} ${detail.replace(/\s+/g, ' ').slice(0, 110)}`);
}

// Each language adds two numbers. `slow` never ends, `broken` is not a program.
const SUM: Record<RunnerLanguage, { right: string; wrong: string; slow: string; broken: string }> = {
  c: {
    right:
      '#include <stdio.h>\nint main(void) { long a, b; if (scanf("%ld %ld", &a, &b) != 2) return 1; printf("%ld\\n", a + b); return 0; }\n',
    wrong:
      '#include <stdio.h>\nint main(void) { long a, b; if (scanf("%ld %ld", &a, &b) != 2) return 1; printf("%ld\\n", a - b); return 0; }\n',
    slow: 'int main(void) { for (volatile unsigned long i = 0;; i++) {} }\n',
    broken: 'int main(void) { return 0 }\n',
  },
  cpp: {
    right:
      '#include <bits/stdc++.h>\nusing namespace std;\nint main() { long a, b; cin >> a >> b; cout << a + b << "\\n"; }\n',
    wrong: '#include <iostream>\nint main() { long a, b; std::cin >> a >> b; std::cout << a * b << "\\n"; }\n',
    slow: '#include <iostream>\nint main() { volatile unsigned long i = 0; for (;;) i = i + 1; }\n',
    broken: '#include <iostream>\nint main() { std::cout << "x" }\n',
  },
  java: {
    right:
      'import java.util.*;\npublic class Main { public static void main(String[] args) { Scanner in = new Scanner(System.in); System.out.println(in.nextLong() + in.nextLong()); } }\n',
    wrong: 'public class Main { public static void main(String[] args) { System.out.println(0); } }\n',
    slow: 'public class Main { public static void main(String[] args) { long i = 0; while (true) i++; } }\n',
    broken: 'public class Main { public static void main(String[] args) { System.out.println(1) } }\n',
  },
  javascript: {
    right:
      "const [a, b] = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(a + b);\n",
    wrong: 'console.log(0);\n',
    slow: 'for (;;) {}\n',
    broken: 'console.log(1\n',
  },
  python: {
    right: 'a, b = map(int, input().split())\nprint(a + b)\n',
    wrong: 'print(0)\n',
    slow: 'while True:\n    pass\n',
    broken: 'print(1\n',
  },
  sql: {
    right: 'SELECT a + b FROM pair',
    wrong: 'SELECT a - b FROM pair',
    slow: 'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT COUNT(*) FROM r',
    broken: 'SELEC a FROM pair',
  },
};
const COMPILED: readonly RunnerLanguage[] = ['c', 'cpp', 'java'];

async function languages() {
  for (const [key, programs] of Object.entries(SUM) as [RunnerLanguage, (typeof SUM)[RunnerLanguage]][]) {
    const input = key === 'sql' ? 'CREATE TABLE pair(a, b); INSERT INTO pair VALUES (40, 2);' : '40 2\n';
    const ask = (source: string) => run({ language: key, source, timeLimitSec: 1, memoryKb: 128_000, inputs: [input] });
    const [right, wrong, slow, bad] = await Promise.all([
      ask(programs.right),
      ask(programs.wrong),
      ask(programs.slow),
      ask(programs.broken),
    ]);
    const status = (done: Done) =>
      done.compiled ? testStatus(done.runs[0].status as 'accepted', done.runs[0].stdout, '42') : 'compile_error';
    verdict(
      `${key}: right`,
      status(right) === 'accepted',
      `${status(right)} "${right.runs[0]?.stdout.trim()}" ${right.runs[0]?.timeMs} ms ${right.output}`,
    );
    verdict(`${key}: wrong`, status(wrong) === 'wrong_answer', status(wrong));
    verdict(
      `${key}: slow`,
      status(slow) === 'time_limit' && slow.runs[0].timeMs <= 1_300,
      `${status(slow)} after ${slow.runs[0]?.timeMs} ms`,
    );
    const expected = COMPILED.includes(key) ? 'compile_error' : 'runtime_error';
    verdict(`${key}: broken`, status(bad) === expected, `${status(bad)}: ${bad.output || bad.runs[0]?.stderr}`);
  }
}

const file = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const number = (text: string | undefined, word: RegExp) => Number(word.exec(text ?? '')?.[1] ?? Number.NaN);

async function attacks() {
  const probe = await run({ language: 'c', source: file('probe.c'), timeLimitSec: 10, memoryKb: 64_000, inputs: [''] });
  if (!probe.compiled) throw new Error(`probe.c did not compile: ${probe.output}`);
  // A socket to the kernel's routing table opens, in a network with nothing in it and with no right over it.
  const contained = new Set(['socket-netlink']);
  for (const line of probe.runs[0].stdout.trim().split('\n')) {
    const [name, result, ...why] = line.split(' ');
    if (name === 'uid') continue;
    if (name === 'other-processes-seen') verdict(name, result === '0', result);
    else
      verdict(
        name,
        result === 'refused' || contained.has(name),
        contained.has(name) ? `${result} (nothing there to reach)` : `${result} ${why.join(' ')}`,
      );
  }

  const words = ['loop', 'sleep', 'memory', 'fork', 'bomb', 'output', 'disk', 'files', 'stay'];
  const hog = await run({ language: 'c', source: file('hog.c'), timeLimitSec: 1, memoryKb: 64_000, inputs: words });
  if (!hog.compiled) throw new Error(`hog.c did not compile: ${hog.output}`);
  const of = (word: string) => hog.runs[words.indexOf(word)];
  const said = (r: Run) => `${r.status}, ${r.timeMs} ms, ${Math.round(r.memoryKb / 1000)} MB: ${r.stdout.slice(0, 40)}`;
  verdict('endless-loop', of('loop').status === 'time_limit' && of('loop').timeMs <= 1_300, said(of('loop')));
  verdict('sleeps', of('sleep').status === 'time_limit', said(of('sleep')));
  verdict('memory', of('memory').status === 'runtime_error' && of('memory').memoryKb <= 66_000, said(of('memory')));
  verdict('fork-count', number(of('fork').stdout, /made (\d+)/) < 16, said(of('fork')));
  verdict('fork-bomb', of('bomb').status !== 'accepted', said(of('bomb')));
  verdict(
    'output-flood',
    of('output').status === 'runtime_error' && of('output').memoryKb <= 66_000,
    said(of('output')),
  );
  verdict(
    'disk-fill',
    of('disk').status === 'runtime_error' || number(of('disk').stdout, /written (\d+)/) <= 256,
    said(of('disk')),
  );
  verdict('file-count', number(of('files').stdout, /made (\d+)/) <= 4_096, said(of('files')));
  verdict('leaves-a-process', of('stay').status === 'accepted', said(of('stay')));

  // Two tests of one program run side by side: one holds a secret, the other looks for it and tries to end it.
  const two = await run({
    language: 'c',
    source: file('hog.c'),
    timeLimitSec: 4,
    memoryKb: 64_000,
    inputs: ['secret', 'pry'],
  });
  verdict('another-runs-files', /found \[\]/.test(two.runs[1].stdout), two.runs[1].stdout);
  verdict(
    'another-runs-processes',
    two.runs[0].status === 'accepted' && /still here/.test(two.runs[0].stdout),
    `the other run: ${said(two.runs[0])}`,
  );

  // After all of that, on every seat: nothing of an earlier run is there.
  const after = await run({
    language: 'c',
    source: file('hog.c'),
    timeLimitSec: 1,
    memoryKb: 64_000,
    inputs: Array.from({ length: 12 }, () => 'look'),
  });
  const left = after.runs.map((r) => number(r.stdout, /left by others (\d+)/));
  verdict(
    'left-for-the-next-run',
    left.every((n) => n === 0),
    `files found by twelve later runs: ${left.join(' ')}`,
  );
}

await languages();
await attacks();
console.log(broken === 0 ? '\nEvery check held.' : `\n${broken} broken.`);
process.exit(broken === 0 ? 0 : 1);
