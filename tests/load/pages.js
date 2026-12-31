import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';

// M18 T6 / M11 T2 (a), M19 T10 (§15.4): signed-in students of many workspaces opening their commonest pages at 300
// requests a second for ten minutes. It passes if the 95th percentile is under 800 ms and under 0.5 % of requests fail.
//
//   1. An empty local database named *_load: `npm run db:seed:load -- --sessions 3000` with MONGODB_URI naming it.
//   2. The production build serving it, one process per core, e.g. on ports 3200 and 3201.
//   3. k6 run -e BASE_URLS=http://localhost:3200,http://localhost:3201 -e SITE_PORT=3100 tests/load/pages.js
//
// M24 T13: with `--college` in step 1 the students are those of one college of 2,400, which keeps marks and outcomes and
// has a survey open in every class.
//
// A student signs in at their workspace's address (M19 T7b), so each request names that address as its host, with the
// port the app's own address has (SITE_PORT).
//
// RATE and DURATION shorten or scale a run (-e RATE=150 -e DURATION=1m). Signing in itself is not exercised: the
// sessions are sealed by the seed script, so the login rate limit (Q-33) does not shape the result.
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
  // A page for an address nobody has, or a session that no longer holds, is the sign-in page, and quick: it must fail.
  thresholds: { http_req_duration: ['p(95)<800'], http_req_failed: ['rate<0.005'], checks: ['rate>0.995'] },
};

export const pick = (list) => list[Math.floor(Math.random() * list.length)];

// One of the pages this student opens most.
export function openAs(session) {
  const course = `/courses/${pick(session.offeringIds)}`;
  const [name, path] = pick([
    ['home', '/home'],
    ['my courses', '/courses'],
    ['course overview', course],
    ['lessons', `${course}/content`],
    ['assessments', `${course}/assessments`],
    ['notifications', '/notifications'],
    ['tests', '/tests'],
    ...(session.records
      ? [
          ['marks', `${course}/marks`],
          ['outcomes', `${course}/outcomes`],
        ]
      : []),
  ]);
  const response = http.get(pick(bases) + path, {
    headers: { Cookie: `lms_session=${session.cookie}`, Host: `${session.host}:${__ENV.SITE_PORT || '3100'}` },
    redirects: 0,
    tags: { name },
  });
  check(response, {
    'the page came back': (r) => r.status === 200,
    'signed in': (r) => typeof r.body === 'string' && !r.body.includes('<title>Sign in</title>'),
  });
}

export default function openPage() {
  openAs(pick(sessions));
}
