import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import openPage, { openAs, options as pages, pick } from './pages.js';

// M23 T14 (§15.4, AC-M23-16): the load of pages.js, 300 requests a second, half of it by students of one batch of 20,000,
// and beside it 20 a second by those who run the batch: its People, page by page and by search, its Overview, and the
// lists of batches and tests. It passes on the same terms: the 95th percentile under 800 ms, of each kind by itself,
// and under 0.5 % failed.
//
//   1. As for pages.js; then `npm run db:seed:load -- --batch 20000` on the same database.
//   2. k6 run -e BASE_URLS=http://localhost:3200,http://localhost:3201 -e SITE_PORT=3100 tests/load/big-batch.js
//
// STAFF_RATE scales the second kind as RATE does the first.
const batch = JSON.parse(open('./.batch.json'));
const inBatch = new SharedArray('students of the batch', () => JSON.parse(open('./.batch.json')).students);
const bases = (__ENV.BASE_URLS || 'http://localhost:3100').split(',');
const STUDENTS = 20_000;
// Students a page.
const PAGE = 10;

export const options = {
  scenarios: {
    students: { ...pages.scenarios.pages, exec: 'student' },
    staff: { ...pages.scenarios.pages, exec: 'staff', rate: Number(__ENV.STAFF_RATE || 20), preAllocatedVUs: 50 },
  },
  thresholds: {
    'http_req_duration{scenario:students}': ['p(95)<800'],
    'http_req_duration{scenario:staff}': ['p(95)<800'],
    http_req_failed: ['rate<0.005'],
    checks: ['rate>0.995'],
  },
};

export function student() {
  if (Math.random() < 0.5) openPage();
  else openAs(pick(inBatch));
}

export function staff() {
  const run = `/courses/${batch.offeringId}`;
  const nth = Math.floor(Math.random() * STUDENTS);
  // The last of each: what the page must hold. A search for a word of every name is the longest one there is.
  const [name, path, holds] = pick([
    ['people', `${run}/people?page=${1 + Math.floor(nth / PAGE)}`, 'load-batch-20000-'],
    ['people, by name', `${run}/people?q=${encodeURIComponent(`Load Student ${nth}`)}`, `-${nth}@load.test`],
    ['people, by a common word', `${run}/people?q=Student`, 'load-batch-20000-'],
    ['overview', run, batch.title],
    ['batches', '/batches', batch.title],
    ['a batch', `/batches?batch=${batch.offeringId}`, batch.title],
    ['its tests', `${run}/assessments`, batch.title],
  ]);
  const response = http.get(pick(bases) + path, {
    headers: { Cookie: `lms_session=${batch.owner}`, Host: `localhost:${__ENV.SITE_PORT || '3100'}` },
    redirects: 0,
    tags: { name },
  });
  check(response, {
    'the page came back': (r) => r.status === 200,
    'it holds what was asked for': (r) => typeof r.body === 'string' && r.body.includes(holds),
  });
}
