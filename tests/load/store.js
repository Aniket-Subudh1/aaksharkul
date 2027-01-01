import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';

// M21 T21 (§12.6): people who are not signed in looking at what is on sale: the marketplace and its search, teachers'
// own pages and the pages that sell, at 300 requests a second for ten minutes. It passes if the 95th percentile is
// under 800 ms and under 0.5 % of requests fail. Checkout and the webhook are proven by integration tests, not here:
// nothing in this script reaches the payment gateway.
//
//   1. The load database (tests/load/pages.js, step 1), its indexes (`npm run db:indexes` with MONGODB_URI naming it),
//      then `npm run db:seed:load -- --store`.
//   2. The production build serving it, one process per core, e.g. on ports 3200 and 3201, with any three PAYMENTS_*
//      values: without them the store is closed and the marketplace shows nothing.
//   3. k6 run -e BASE_URLS=http://localhost:3200,http://localhost:3201 -e SITE_PORT=3100 tests/load/store.js
//
// RATE and DURATION shorten or scale a run (-e RATE=150 -e DURATION=1m). M25 (AC-M25-18): every second workspace of
// the seed has a landing page published, which its address shows; with -e SITES=1 half of all requests ask for one.
const pages = new SharedArray('pages', () => JSON.parse(open('./.store.json')));
const bases = (__ENV.BASE_URLS || 'http://localhost:3100').split(',');
const port = __ENV.SITE_PORT || '3100';
const main = `localhost:${port}`;
const words = ['physics', 'organic chemistry', 'biology', 'maths', 'english', 'economics', 'python', 'history'];

export const options = {
  scenarios: {
    store: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 300),
      timeUnit: '1s',
      duration: __ENV.DURATION || '10m',
      preAllocatedVUs: 300,
      maxVUs: 3000,
    },
  },
  // A page that is missing, or a store that is closed, is quick: what came back must be the page that was asked for.
  thresholds: { http_req_duration: ['p(95)<800'], http_req_failed: ['rate<0.005'], checks: ['rate>0.995'] },
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const landing = pages.filter((page) => page.site);

export default function look() {
  const { host, slug, site } = pick(__ENV.SITES ? landing : pages);
  const own = `${host}:${port}`;
  // A workspace's own address shows its landing page where it has published one, else what it sells.
  const front = site ? ['landing page', own, '/', 'data-site="simple"'] : ['own page', own, '/', '/c/course-'];
  // Most people come by a teacher's link; a third look round the marketplace.
  const [name, at, path, holds] = pick([
    ['page on sale', own, `/c/${slug}`, 'What you will learn'],
    ['page on sale', own, `/c/${slug}`, 'What you will learn'],
    ['page on sale', own, `/c/${slug}`, 'What you will learn'],
    front,
    ...(__ENV.SITES ? [front, front, front, front] : []),
    ['marketplace', main, `/explore?page=${1 + Math.floor(Math.random() * 40)}`, '/explore/go/'],
    ['search', main, `/explore?q=${encodeURIComponent(pick(words))}`, '/explore/go/'],
  ]);
  const response = http.get(pick(bases) + path, { headers: { Host: at }, redirects: 0, tags: { name } });
  check(response, {
    'the page came back': (r) => r.status === 200,
    'with what is on sale': (r) => typeof r.body === 'string' && r.body.includes(holds),
  });
}
