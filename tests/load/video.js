import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import crypto from 'k6/crypto';
import exec from 'k6/execution';

// M22 (§12.5): students starting videos of an hour, 300 lists a second for ten minutes, while 3,000 more keep watching.
// A start asks for two lists: the video's qualities, then one quality's 600 pieces, each with a link of its own. Whoever
// watches says so every 30 seconds. It passes if the 95th percentile is under 800 ms and under 0.5 % fail.
//
//   1. The load database and its sessions (tests/load/pages.js, step 1), and its indexes (`npm run db:indexes` with
//      MONGODB_URI naming it).
//   2. The production build serving it, one process per core, e.g. on ports 3200 and 3201, with any S3_* values: the
//      links are only written, and nothing here follows one.
//   3. k6 run -e BASE_URLS=http://localhost:3200,http://localhost:3201 -e SITE_PORT=3100 tests/load/video.js
//
// RATE and DURATION shorten or scale a run (-e RATE=150 -e DURATION=1m). A student may start 60 videos in ten minutes;
// the sessions of the seed share the starts, about 40 each.
const sessions = new SharedArray('sessions', () => JSON.parse(open('./.sessions.json')));
const bases = (__ENV.BASE_URLS || 'http://localhost:3100').split(',');
const LISTS_A_START = 2;
const WATCHING = 3000;
const BEAT_SECONDS = 30;

const steady = (rate, vus) => ({
  executor: 'constant-arrival-rate',
  rate,
  timeUnit: '1s',
  duration: __ENV.DURATION || '10m',
  preAllocatedVUs: vus,
  maxVUs: 10 * vus,
});

export const options = {
  scenarios: {
    starts: { ...steady(Number(__ENV.RATE || 300) / LISTS_A_START, 150), exec: 'start' },
    beats: { ...steady(WATCHING / BEAT_SECONDS, 20), exec: 'beat' },
  },
  thresholds: {
    http_req_duration: ['p(95)<800'],
    'http_req_duration{name:qualities}': ['p(95)<800'],
    'http_req_duration{name:pieces}': ['p(95)<800'],
    'http_req_duration{name:still playing}': ['p(95)<800'],
    http_req_failed: ['rate<0.005'],
    checks: ['rate>0.995'],
  },
};

// A playback's id, as the player's `crypto.randomUUID()` writes it: the same text gives the same id.
function idOf(text) {
  const h = crypto.md5(text, 'hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
}

export function start() {
  // Each student in turn, so that all of them start the same number of videos.
  const turn = exec.scenario.iterationInTest;
  const session = sessions[turn % sessions.length];
  const at = `${bases[turn % bases.length]}/api/video/${session.lessonId}`;
  const headers = {
    Cookie: `lms_session=${session.cookie}`,
    Host: `${session.host}:${__ENV.SITE_PORT || '3100'}`,
    'Accept-Encoding': 'gzip',
  };
  const master = http.get(`${at}/master.m3u8?p=${idOf(`start ${Date.now()} ${turn}`)}`, {
    headers,
    tags: { name: 'qualities' },
  });
  const quality = /^480p\.m3u8\?k=.+$/m.exec(master.body);
  if (!check(master, { 'the qualities came': (r) => r.status === 200 && quality !== null })) return;
  const pieces = http.get(`${at}/${quality[0]}`, { headers, tags: { name: 'pieces' } });
  check(pieces, {
    'every piece has its link': (r) => r.status === 200 && r.body.split('.m4s?').length === 601,
  });
}

export function beat() {
  const turn = exec.scenario.iterationInTest;
  const response = http.post(
    `${bases[turn % bases.length]}/api/video/playing?p=${idOf(`beat ${turn % WATCHING}`)}`,
    null,
    {
      tags: { name: 'still playing' },
    },
  );
  check(response, { 'the server heard': (r) => r.status === 200 });
}
