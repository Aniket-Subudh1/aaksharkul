import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';

// M20b T11 (TST-08, §12): students already signed in to the student app open one test and start it within a minute,
// save an answer every 20 seconds for ten minutes, and hand in. With 5,000 students that is 83 starts and 250 saves a
// second. It passes if starting (the start and the paper it opens on) has a p95 under 1.5 s, saving under 800 ms, and
// under 0.1 % of requests fail; then every answer sent must be in the database (step 4).
//
//   1. The load database (scripts/seed-load.ts) with today's indexes: `npx tsx --env-file=.env.e2e
//      --conditions=react-server scripts/sync-indexes.ts` and then `npm run db:seed:load -- --exam 5000`, each with
//      MONGODB_URI naming it. The second makes a new test, open now, and writes the students' tokens to .exam.json.
//   2. The production build serving it with .env.e2e's settings, e.g. on ports 3200 and up; Redis local.
//   3. k6 run -e BASE_URLS=http://127.0.0.1:3200,http://127.0.0.1:3201 tests/load/exam-start.js
//   4. The run's `answers_saved` and `handed_in` against the database:
//      db.submissions.aggregate([{ $match: { assessmentId: ObjectId('<id>') } }, { $group: { _id: '$status',
//        students: { $sum: 1 }, answers: { $sum: { $size: { $objectToArray: '$answers' } } } } }])
//
// The student app's routes run the web's own actions (startAttempt, saveAnswer, submitAttempt). STUDENTS, START_WINDOW
// and SAVE_FOR (seconds) shorten a run: -e STUDENTS=200 -e START_WINDOW=10 -e SAVE_FOR=60. A test is taken once, so
// each run needs a new one (step 1's second command).
const tokens = new SharedArray('tokens', () => JSON.parse(open('./.exam.json')).tokens);
const [assessmentId] = new SharedArray('test', () => [JSON.parse(open('./.exam.json')).assessmentId]);
const bases = (__ENV.BASE_URLS || 'http://127.0.0.1:3100').split(',');
const STUDENTS = Math.min(Number(__ENV.STUDENTS || tokens.length), tokens.length);
const START_WINDOW = Number(__ENV.START_WINDOW || 60);
const SAVE_EVERY = 20;
const SAVE_FOR = Number(__ENV.SAVE_FOR || 600);
const SAVES = Math.floor(SAVE_FOR / SAVE_EVERY);

export const options = {
  scenarios: {
    exam: {
      executor: 'per-vu-iterations',
      vus: STUDENTS,
      iterations: 1,
      maxDuration: `${START_WINDOW + SAVE_FOR + 300}s`,
    },
  },
  thresholds: {
    starting: ['p(95)<1500'],
    'http_req_duration{name:save}': ['p(95)<800'],
    http_req_failed: ['rate<0.001'],
    checks: ['rate>0.999'],
  },
};

const starting = new Trend('starting', true);
const saved = new Counter('answers_saved');
const handedIn = new Counter('handed_in');

export default function sit() {
  const student = exec.vu.idInTest - 1;
  const base = bases[student % bases.length];
  const as = (name, responseType = 'none') => ({
    headers: { Authorization: `Bearer ${tokens[student]}`, 'Content-Type': 'application/json' },
    responseType,
    tags: { name },
  });

  sleep(Math.random() * START_WINDOW);
  const lobby = http.get(`${base}/api/mobile/v1/assessments/${assessmentId}`, as('open'));
  const start = http.post(
    `${base}/api/mobile/v1/assessments/${assessmentId}/attempts`,
    JSON.stringify({ agree: true }),
    as('start', 'text'),
  );
  const paper = http.get(`${base}/api/mobile/v1/assessments/${assessmentId}/attempt`, as('paper', 'text'));
  starting.add(start.timings.duration + paper.timings.duration);
  const began =
    check(lobby, { 'the test opened': (r) => r.status === 200 }) &&
    check(start, { 'it started': (r) => r.status === 200 }) &&
    check(paper, { 'the paper came': (r) => r.status === 200 && r.json('items.#') >= SAVES });
  if (!began) return;
  const submissionId = start.json('submissionId');
  // Only what the answers need: a question's id and its options' ids.
  const questions = paper
    .json('items')
    .slice(0, SAVES)
    .map((item) => ({ id: item.id, options: item.options.map((o) => o.id) }));

  for (let n = 0; n < SAVES; n += 1) {
    sleep(SAVE_EVERY);
    const question = questions[n];
    const body = {
      answer: { type: 'mcq', optionId: question.options[n % question.options.length] },
      spentSec: SAVE_EVERY,
    };
    const response = http.put(
      `${base}/api/mobile/v1/submissions/${submissionId}/answers/${question.id}`,
      JSON.stringify(body),
      as('save'),
    );
    if (check(response, { 'the answer was saved': (r) => r.status === 200 })) saved.add(1);
  }
  const handIn = http.post(`${base}/api/mobile/v1/submissions/${submissionId}/submit`, null, as('hand in'));
  if (check(handIn, { 'it was handed in': (r) => r.status === 200 })) handedIn.add(1);
}
