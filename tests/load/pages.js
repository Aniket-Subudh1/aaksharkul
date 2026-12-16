import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';

// M18 T6 / M11 T2 (a), 02 §11: signed-in students opening their commonest pages at 300 requests a second for ten
// minutes. It passes if the 95th percentile is under 800 ms and under 0.5 % of requests fail.
//
//   1. A local database named *_load: `scripts/seed.ts --e2e`, then `npm run db:seed:load -- --sessions 3000`.
//   2. The production build serving it, one process per core, e.g. on ports 3200 and 3201.
//   3. k6 run -e BASE_URLS=http://localhost:3200,http://localhost:3201 tests/load/pages.js
//
// RATE and DURATION shorten or scale a run (-e RATE=150 -e DURATION=1m). Signing in itself is not exercised: the
// sessions are sealed by the seed script, so the login rate limit (09 §4, Q-33) does not shape the result.
const sessions = new SharedArray('sessions', () => JSON.parse(open('./.sessions.json')));
const bases = (__ENV.BASE_URLS || 'http://localhost:3100').split(',');

export const options = {
  scenarios: {
    pages: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 300),
      timeUnit: '1s',
      duration: __ENV.DURATION || '10m',
      preAllocatedVUs: 300,
      maxVUs: 3000,
    },
  },
  thresholds: { http_req_duration: ['p(95)<800'], http_req_failed: ['rate<0.005'] },
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export default function openPage() {
  const session = pick(sessions);
  const course = `/courses/${pick(session.offeringIds)}`;
  const [name, path] = pick([
    ['home', '/home'],
    ['my courses', '/courses'],
    ['course overview', course],
    ['lessons', `${course}/content`],
    ['assessments', `${course}/assessments`],
    ['notifications', '/notifications'],
    ['tests', '/tests'],
  ]);
  const response = http.get(pick(bases) + path, {
    headers: { Cookie: `lms_session=${session.cookie}` },
    redirects: 0,
    tags: { name },
  });
  check(response, { 'the page came back': (r) => r.status === 200 });
}
