import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';
import { WebSocket } from 'k6/websockets';
import { answerAt, AWAY, isAway } from './exam-answers.js';

// M20c T8 (EXM-07, AC-M20c-04, -08, -10): a test at the edge. Every student gets their ticket and the locked paper
// before it opens, as a phone does, and then all press Start within one second. Each gives 60 answers over about six
// minutes and hands in; 2 in 100 never do, and their deadline does it. 30 in 100 lose their connection once or twice,
// just after an answer was sent, and 1 in 100 for two minutes. 2 in 100 give their last five answers without a
// connection and come back up to half a minute after their time is over (M27): those must be taken as late answers. It
// passes if every start is answered within two seconds from an open connection, 95 in 100 saves within 500 ms, and
// nothing fails; then exam-check.ts compares every answer with the database.
//
//   1. A copy of the service, with a queue and a bucket of its own (infra/README.md, "The edge service"): never the ones
//      a real test uses. `EDGE_*`, `CLOUDFLARE_*` and `S3_*` in the environment of steps 2 and 3 name them.
//   2. The load database (scripts/seed-load.ts) with today's indexes; the production build and the worker on it.
//   3. `npm run db:seed:load -- --exam 5000`: a new test, which opens in three minutes.
//   4. k6 run -e BASE_URLS=http://127.0.0.1:3200,http://127.0.0.1:3201 tests/load/exam-start.js
//   5. Two minutes after it opens, stop the production build and the worker, and start both again five minutes later.
//   6. Twelve minutes after it opens: `npx tsx --conditions=react-server tests/load/exam-check.ts`, with the
//      environment of step 2.
//
// STUDENTS and SAVES shorten a run (step 6 takes them too, as --students and --saves); EVERY is the seconds from one
// answer to the next.
const file = './.exam.json';
const students = new SharedArray('students', () => JSON.parse(open(file)).students);
const questions = new SharedArray('questions', () => JSON.parse(open(file)).questions);
const [{ assessmentId, opensAt }] = new SharedArray('test', () => {
  const { assessmentId, opensAt } = JSON.parse(open(file));
  return [{ assessmentId, opensAt }];
});
const bases = (__ENV.BASE_URLS || 'http://127.0.0.1:3100').split(',');
const STUDENTS = Math.min(Number(__ENV.STUDENTS || students.length), students.length);
const SAVES = Number(__ENV.SAVES || 60);
const EVERY = Number(__ENV.EVERY || 6);
// Tickets stop this long before the test opens, and everyone connects in what is left.
const CONNECT_MS = 25_000;
// As the page does it (app/(attempt)/take/take.tsx): what has no answer by then is a lost connection, and one message a
// second.
const ANSWER_MS = 8_000;
const BETWEEN_MS = 1_000;

export const options = {
  scenarios: {
    exam: { executor: 'per-vu-iterations', vus: STUDENTS, iterations: 1, maxDuration: '30m' },
  },
  thresholds: {
    starting: ['max<2000'],
    saving: ['p(95)<500'],
    checks: ['rate==1'],
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'p(99.9)', 'max'],
};

const connecting = new Trend('connecting', true);
const starting = new Trend('starting', true);
const saving = new Trend('saving', true);
const handingIn = new Trend('handing_in', true);
const answered = new Counter('answers_saved');
const cut = new Counter('connections_cut');
const lost = new Counter('connections_lost');
const handedIn = new Counter('handed_in');
const late = new Counter('answers_late');

const until = (time) => new Promise((done) => setTimeout(done, Math.max(0, time - Date.now())));
const wait = (ms) => until(Date.now() + ms);

// One connection to a sitting. `ask` gives the reply to a message, or null once the connection is gone.
function connect(url) {
  return new Promise((opened) => {
    const socket = new WebSocket(url);
    let waiting = null;
    const answer = (reply) => {
      const told = waiting;
      waiting = null;
      if (told) told(reply);
    };
    const line = {
      gone: false,
      ask: (message) =>
        new Promise((done) => {
          if (line.gone) return done(null);
          const timer = setTimeout(end, ANSWER_MS);
          waiting = (reply) => {
            clearTimeout(timer);
            done(reply);
          };
          socket.send(JSON.stringify(message));
        }),
      // What was sent last may have arrived or not, as when a phone enters a tunnel.
      sendAndCut(message) {
        socket.send(JSON.stringify(message));
        end();
      },
      end,
    };
    function end() {
      if (line.gone) return;
      line.gone = true;
      socket.close();
      answer(null);
      opened(null);
    }
    socket.onopen = () => opened(line);
    socket.onmessage = ({ data }) => {
      const reply = JSON.parse(data);
      if (reply.t !== 'told') answer(reply);
    };
    socket.onclose = end;
    socket.onerror = end;
  });
}

// When a student loses the connection, by the number of the answer, and for how long.
function cutsOf() {
  const cuts = new Map();
  if (Math.random() < 0.01) cuts.set(Math.floor(SAVES / 4), 120_000);
  else if (Math.random() < 0.3)
    for (let n = Math.random() < 0.5 ? 1 : 2; n > 0; n -= 1)
      cuts.set(1 + Math.floor(Math.random() * (SAVES - 1)), Math.random() * 3_000);
  return cuts;
}

export default async function sit() {
  const student = exec.vu.idInTest - 1;
  const { token } = students[student];

  const from = Date.now();
  await wait(Math.random() * Math.max(0, opensAt - CONNECT_MS - from - 10_000));
  const given = http.post(`${bases[student % bases.length]}/api/mobile/v1/assessments/${assessmentId}/ticket`, null, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { name: 'ticket' },
  });
  if (!check(given, { 'a ticket was given': (r) => r.status === 200 })) return;
  const kit = given.json();
  const paper = http.get(kit.pack.url, { responseType: 'none', tags: { name: 'paper' } });
  if (!check(paper, { 'the locked paper came': (r) => r.status === 200 })) return;
  const url = `${kit.socket}?ticket=${encodeURIComponent(kit.ticket)}`;

  await until(opensAt - CONNECT_MS + Math.random() * (CONNECT_MS - 5_000));
  const before = Date.now();
  let line = await connect(url);
  if (line) connecting.add(Date.now() - before);

  // What the student has answered, what of it is still owed, and what the service said it holds: each a counter.
  const sheet = new Map();
  const owed = new Set();
  const held = new Map();
  let backAt = 0;
  let said = 0;

  // Back on a sitting that runs. Nothing it said was saved may be missing.
  async function rejoin(agree) {
    line = await connect(url);
    const reply = line && (await line.ask({ t: 'start', agree }));
    said = Date.now();
    if (reply?.t !== 'started') {
      if (line) line.end();
      line = null;
      backAt = Date.now() + 500 + Math.random() * 1_000;
      return null;
    }
    const there = [...held].every(([id, c]) => (reply.items[id]?.c ?? 0) >= c);
    check(there, { 'nothing saved was missing on coming back': (ok) => ok });
    return reply;
  }
  const changes = () =>
    [...owed].map((id) => ({ itemId: id, sectionId: null, flagged: false, spentSec: EVERY, ...sheet.get(id) }));

  async function save(n) {
    await until(said + BETWEEN_MS);
    const sent = changes();
    said = Date.now();
    const reply = await line.ask({ t: 'save', n, changes: sent });
    if (reply?.t === 'saved') {
      saving.add(Date.now() - said);
      check(reply, { 'every answer was taken': (r) => Object.keys(r.held).length === 0 });
      for (const { itemId, c } of sent) {
        held.set(itemId, c);
        owed.delete(itemId);
      }
      answered.add(sent.length);
    } else if (reply) {
      check(reply, { 'a save was not refused': () => false });
      console.error(`save refused: ${reply.why ?? reply.t}`);
      await wait(1_000);
    } else {
      lost.add(1);
      line = null;
      backAt = Date.now();
    }
  }

  // The second in which everyone starts, by a clock half a second behind the service's opening.
  await until(opensAt + 500 + Math.random() * 1_000);
  const pressed = Date.now();
  let started = line && (await line.ask({ t: 'start', agree: true }));
  for (let tries = 0; started?.t !== 'started' && tries < 20; tries += 1) {
    if (started?.why === 'not_open') {
      await wait(250);
      started = await line.ask({ t: 'start', agree: true });
    } else {
      lost.add(1);
      if (started) console.error(`start refused: ${started.why ?? started.t}`);
      await until(backAt);
      started = await rejoin(true);
    }
  }
  if (!check(started, { 'it started': (reply) => reply?.t === 'started' && reply.paper.key.length === 64 })) return;
  starting.add(Date.now() - pressed);
  said = Date.now();

  async function sendOwed() {
    while (owed.size > 0 && Date.now() < started.deadlineAt) {
      await until(backAt);
      if (!line) await rejoin(false);
      if (line) await save(SAVES + 1);
    }
    check(owed, { 'every answer was saved in the end': (left) => left.size === 0 });
  }

  const away = isAway(student);
  const cuts = cutsOf();
  const pace = EVERY * 1_000 * (0.9 + Math.random() * 0.2);
  for (let step = 0; step < SAVES; step += 1) {
    await until(pressed + (step + 1) * pace);
    if (away && step === SAVES - AWAY) {
      await sendOwed();
      if (line) line.end();
      line = null;
      backAt = Infinity;
    }
    const { question, option } = answerAt(student, step);
    const { id, options: choices } = questions[question];
    sheet.set(id, { c: (sheet.get(id)?.c ?? 0) + 1, answer: { type: 'mcq', optionId: choices[option] } });
    owed.add(id);
    if (!line && Date.now() >= backAt) await rejoin(false);
    if (!line) continue;
    const gap = cuts.get(step);
    if (gap === undefined) await save(step + 1);
    else {
      await until(said + BETWEEN_MS);
      cut.add(1);
      line.sendAndCut({ t: 'save', n: step + 1, changes: changes() });
      line = null;
      backAt = Date.now() + gap;
    }
  }
  if (away) {
    await until(started.deadlineAt + 2_000 + Math.random() * 28_000);
    let told = null;
    for (let tries = 0; told?.t !== 'handed-in' && tries < 20; tries += 1) {
      await wait(tries * 500);
      const back = await connect(url);
      if (!back) continue;
      const over = await back.ask({ t: 'start', agree: false });
      if (over?.t === 'handed-in') told = await back.ask({ t: 'save', n: SAVES + 2, changes: changes() });
      back.end();
    }
    const taken = told?.late?.answers ?? 0;
    check(taken, { 'the last answers were taken as late': (answers) => answers === AWAY });
    late.add(taken);
    return;
  }
  await sendOwed();
  if (student % 50 === 0) {
    if (line) line.end();
    return;
  }
  let end = null;
  for (let tries = 0; end?.t !== 'handed-in' && tries < 20; tries += 1) {
    if (!line) await until(backAt).then(() => rejoin(false));
    if (!line) continue;
    const asked = Date.now();
    end = await line.ask({ t: 'hand-in' });
    if (end?.t === 'handed-in') handingIn.add(Date.now() - asked);
    else line = null;
  }
  if (check(end, { 'it was handed in': (reply) => reply?.t === 'handed-in' && reply.by === 'student' }))
    handedIn.add(1);
  if (line) line.end();
}
