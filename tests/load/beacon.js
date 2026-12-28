import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';

// M18 T6 / M11 T2 (c): 3,000 students each watching a lesson, whose player saves what was watched every 30 seconds. That
// is 100 beacons a second, four times what a web page has sent since M22 (every two minutes); it passes if the 95th
// percentile is under 800 ms and under 0.5 % fail.
//
// Needs `npm run db:seed:load -- --sessions 3000` (each student reports at most 20 times in ten minutes, under the
// limit of 120). Run as tests/load/pages.js is run.
const sessions = new SharedArray('sessions', () => JSON.parse(open('./.sessions.json')));
const bases = (__ENV.BASE_URLS || 'http://localhost:3100').split(',');
const EVERY_SECONDS = 30;

export const options = {
  scenarios: {
    beacons: {
      executor: 'constant-arrival-rate',
      rate: Math.round(sessions.length / EVERY_SECONDS),
      timeUnit: '1s',
      duration: __ENV.DURATION || '10m',
      preAllocatedVUs: 100,
      maxVUs: 1000,
    },
  },
  thresholds: { http_req_duration: ['p(95)<800'], http_req_failed: ['rate<0.005'] },
};

export default function report() {
  // Each student in turn, so every one reports once per round of the list.
  const turn = exec.scenario.iterationInTest;
  const session = sessions[turn % sessions.length];
  const from = (Math.floor(turn / sessions.length) * 25) % 575;
  const response = http.post(
    bases[turn % bases.length] + '/api/beacon',
    JSON.stringify({ kind: 'video', lessonId: session.lessonId, ranges: [[from, from + 25]] }),
    {
      headers: {
        Cookie: `lms_session=${session.cookie}`,
        Host: `${session.host}:${__ENV.SITE_PORT || '3100'}`,
        'Content-Type': 'application/json',
      },
      tags: { name: 'beacon' },
    },
  );
  check(response, { 'the beacon was taken': (r) => r.status === 204 });
}
