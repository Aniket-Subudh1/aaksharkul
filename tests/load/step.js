import http from 'k6/http';
import { SharedArray } from 'k6/data';
import { openAs, pick } from './pages.js';

// M26 P10 (LCH-02): how many pages a second a server holds. The students of pages.js, a little more of them each minute;
// the summary says of each step how fast its pages came, and names the last step that kept to the bar. It runs on extra
// processes beside the real ones, with a database named *_load and a Redis number of their own (infra/README.md, "The
// load a server holds"), and stops at once when the real site, asked once a second, takes over two seconds.
//
//   k6 run -e BASE_URLS=http://127.0.0.1:3200,http://127.0.0.1:3201 -e REAL=https://aaksharkul.com/api/health \
//     tests/load/step.js
//
// STEPS (pages a second, commas between) and SECONDS (of each) change its shape.
const sessions = new SharedArray('sessions', () => JSON.parse(open('./.sessions.json')));
const steps = (__ENV.STEPS || '10,20,40,60,80,100,130,160,200,250,300').split(',').map(Number);
const seconds = Number(__ENV.SECONDS || 60);
const BAR = 800;

const scenarios = Object.fromEntries(
  steps.map((rate, i) => [
    `at_${rate}`,
    {
      executor: 'constant-arrival-rate',
      exec: 'page',
      rate,
      timeUnit: '1s',
      duration: `${seconds}s`,
      startTime: `${i * seconds}s`,
      gracefulStop: '5s',
      preAllocatedVUs: Math.max(20, rate),
      maxVUs: rate * 10,
    },
  ]),
);
if (__ENV.REAL) {
  scenarios.real = {
    executor: 'constant-arrival-rate',
    exec: 'real',
    rate: 1,
    timeUnit: '1s',
    duration: `${steps.length * seconds}s`,
    preAllocatedVUs: 5,
  };
}
export const options = {
  scenarios,
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max', 'count'],
  // A threshold on each step's own requests makes the summary hold them apart; a step past the bar is what is looked for.
  thresholds: {
    ...Object.fromEntries(
      steps.flatMap((rate) => [
        [`http_req_duration{scenario:at_${rate}}`, [`p(95)<${BAR}`]],
        [`http_req_failed{scenario:at_${rate}}`, ['rate<0.005']],
        [`checks{scenario:at_${rate}}`, ['rate>0.995']],
      ]),
    ),
    ...(__ENV.REAL && { 'http_req_duration{scenario:real}': [{ threshold: 'max<2000', abortOnFail: true }] }),
  },
};

export const page = () => openAs(pick(sessions));
export const real = () => http.get(__ENV.REAL, { tags: { name: 'the real site' } });

export function handleSummary({ metrics }) {
  const of = (name, rate) => metrics[`${name}{scenario:at_${rate}}`]?.values;
  let holds = 0;
  let past = false;
  const lines = steps.flatMap((rate) => {
    const [time, failed, checks] = ['http_req_duration', 'http_req_failed', 'checks'].map((name) => of(name, rate));
    if (!time?.count) return [];
    // Fewer than were due: the server fell behind before the pages were slow.
    const kept = time.count >= rate * seconds * 0.98;
    const good = kept && time['p(95)'] < BAR && failed.rate < 0.005 && checks.rate > 0.995;
    if (good && !past) holds = rate;
    if (!good) past = true;
    const ms = (value) => `${Math.round(value)} ms`.padStart(9);
    return `${String(rate).padStart(4)} a second:${ms(time.med)} median${ms(time['p(95)'])} p95${ms(time['p(99)'])} p99, ${time.count} pages, ${(failed.rate * 100).toFixed(2)} % failed${good ? '' : '  past the bar'}`;
  });
  const slowest = metrics['http_req_duration{scenario:real}']?.values.max;
  const beside = slowest === undefined ? '' : `The real site's slowest answer meanwhile: ${Math.round(slowest)} ms.\n`;
  return { stdout: `${lines.join('\n')}\nIt holds ${holds} pages a second.\n${beside}` };
}
