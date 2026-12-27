import http from 'k6/http';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

// M20d T5 (RUN-07, AC-M20d-09): programs sent to the code runner as our server sends them. 1,000 in a minute, then
// 10,000 in five, in the six languages, three tests each. A runner that answers "busy" is asked again as it says, as
// the adapter does. It passes if 95 in 100 programs have their result within 5 seconds of first being sent, none is
// lost (no result within 20 seconds, or a fault) and none is answered wrongly.
//
//   k6 run -e RUNNER_URL=<the runner's address> -e RUNNER_TOKEN=<its key> tests/load/code-run.js
//
// FIRST and THEN change the two numbers of programs (a short run: -e FIRST=100 -e THEN=0). Afterwards read the
// runner's /state and Cloudflare's usage for the cost (infra/README.md, "The code runner").
const URL = `${(__ENV.RUNNER_URL || '').replace(/\/+$/, '')}/run`;
const TOKEN = __ENV.RUNNER_TOKEN || '';
const FIRST = Number(__ENV.FIRST || 1000);
const THEN = Number(__ENV.THEN || 10000);
const WAIT_MS = 20_000;

const answered = new Trend('program_answered', true);
const busy = new Counter('program_busy_answers');
const lost = new Counter('program_lost');
const wrong = new Counter('program_wrong');
const done = new Counter('program_done');

const stage = (programs, seconds, startTime) => ({
  executor: 'constant-arrival-rate',
  rate: programs,
  timeUnit: `${seconds}s`,
  duration: `${seconds}s`,
  preAllocatedVUs: 200,
  maxVUs: 2000,
  startTime,
});
export const options = {
  scenarios: {
    ...(FIRST > 0 ? { first: stage(FIRST, 60, '0s') } : {}),
    ...(THEN > 0 ? { then: stage(THEN, 300, '60s') } : {}),
  },
  thresholds: {
    program_answered: ['p(95)<5000'],
    program_lost: ['count==0'],
    program_wrong: ['count==0'],
  },
};

// Each program adds two numbers; the mix is a coding test's, with most programs in C and C++.
const SOURCES = [
  [
    'c',
    30,
    '#include <stdio.h>\nint main(void) { long a, b; if (scanf("%ld %ld", &a, &b) != 2) return 1; printf("%ld\\n", a + b); return 0; }\n',
  ],
  [
    'cpp',
    25,
    '#include <bits/stdc++.h>\nusing namespace std;\nint main() { long a, b; cin >> a >> b; cout << a + b << "\\n"; }\n',
  ],
  [
    'java',
    15,
    'import java.util.*;\npublic class Main { public static void main(String[] args) { Scanner in = new Scanner(System.in); System.out.println(in.nextLong() + in.nextLong()); } }\n',
  ],
  ['python', 15, 'a, b = map(int, input().split())\nprint(a + b)\n'],
  [
    'javascript',
    10,
    "const [a, b] = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(a + b);\n",
  ],
  ['sql', 5, 'SELECT a + b FROM pair'],
];
const PICK = SOURCES.flatMap(([language, share, source]) =>
  Array.from({ length: share }, () => ({ language, source })),
);

export default function program() {
  const { language, source } = PICK[Math.floor(Math.random() * PICK.length)];
  // A comment of its own, so that no two programs are the same source and each is compiled.
  const mark = `${__VU}-${__ITER}-${Date.now()}`;
  const own =
    language === 'python'
      ? `${source}# ${mark}\n`
      : language === 'sql'
        ? `${source} -- ${mark}`
        : `${source}// ${mark}\n`;
  const pairs = [0, 1, 2].map(() => [Math.floor(Math.random() * 1000), Math.floor(Math.random() * 1000)]);
  const inputs = pairs.map(([a, b]) =>
    language === 'sql' ? `CREATE TABLE pair(a, b); INSERT INTO pair VALUES (${a}, ${b});` : `${a} ${b}\n`,
  );
  const body = JSON.stringify({ language, source: own, timeLimitSec: 2, memoryKb: 128000, inputs, urgency: 'now' });
  const began = Date.now();
  for (;;) {
    const res = http.post(URL, body, {
      headers: { 'content-type': 'application/json', 'x-auth-token': TOKEN },
      timeout: '60s',
      tags: { language },
    });
    const reply = res.status === 200 ? res.json() : null;
    if (reply && reply.busy) {
      busy.add(1);
      if (Date.now() - began + reply.retryAfterMs > WAIT_MS) {
        console.error(`lost (${language}): busy for 20 seconds`);
        return lost.add(1);
      }
      sleep(reply.retryAfterMs / 1000);
      continue;
    }
    if (!reply || !reply.runs || !reply.compile || !reply.compile.ok) {
      const why =
        reply && reply.fault
          ? `fault: ${reply.fault}`
          : reply && reply.compile
            ? `did not compile: ${reply.compile.output}`
            : `status ${res.status} ${res.error || ''}`;
      console.error(`lost (${language}): ${why.slice(0, 200)}`);
      return lost.add(1);
    }
    answered.add(Date.now() - began, { language });
    const right = reply.runs.every(
      (run, i) => run.status === 'accepted' && run.stdout.trim() === String(pairs[i][0] + pairs[i][1]),
    );
    (right ? done : wrong).add(1, { language });
    return;
  }
}
