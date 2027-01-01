import { defineConfig, devices } from '@playwright/test';

// Fixture passwords live only in .env.e2e; the specs read E2E_PASSWORD from the environment.
process.loadEnvFile('.env.e2e');
// M04b (TP-09), M20d: the app and the worker run code on tests/e2e/fake-runner.ts, never on a service on the
// internet. The environment wins over --env-file, so this applies to both.
process.env.CODE_RUNNER_URL = 'http://localhost:2358';
process.env.CODE_RUNNER_TOKEN = 'a-token-for-the-fake-runner';
// M20c: tests of objective questions are taken at the edge, on tests/e2e/fake-edge.ts, as on the live site.
Object.assign(process.env, {
  EDGE_URL: 'http://localhost:2360',
  EDGE_TICKET_KEY: 'a-key-of-the-browser-tests-and-nothing-else',
  EDGE_PAPER_KEY: 'another-key-of-the-browser-tests-and-nothing-else',
  EDGE_QUEUE_ID: 'hand-ins',
  EDGE_QUEUE_API: 'http://localhost:2360/accounts',
  CLOUDFLARE_ACCOUNT_ID: 'browser-tests',
  CLOUDFLARE_API_TOKEN: 'browser-tests',
});

// M21: payments go to tests/e2e/fake-gateway.ts. Its key and secrets are made up here and open nothing anywhere.
Object.assign(process.env, {
  PAYMENTS_API: 'http://localhost:2362/v1',
  PAYMENTS_KEY_ID: 'key_of_the_browser_tests',
  PAYMENTS_KEY_SECRET: 'a-secret-of-the-browser-tests-and-nothing-else',
  PAYMENTS_WEBHOOK_SECRET: 'a-webhook-secret-of-the-browser-tests',
});

// Sandboxes with a preinstalled Chromium of another revision set PW_CHROMIUM_PATH.
const executablePath = process.env.PW_CHROMIUM_PATH;
// Each run gets its own client IP (clientIp() reads X-Forwarded-For), so repeated runs never share rate-limit counters.
const second = Math.floor(Date.now() / 1000);
const runIp = `10.${(second >> 16) & 255}.${(second >> 8) & 255}.${second & 255}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // On GitHub each failure is also a note on the run, which can be read without signing in to its log.
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
    extraHTTPHeaders: { 'x-forwarded-for': runIp },
    // M03: the live class asks for a camera and microphone; Chromium grants fake ones without a prompt. M25: a name
    // under `.example`, which nobody can own, opens this computer, as a workspace's own domain opens our server.
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--host-resolver-rules=MAP *.example localhost',
      ],
      ...(executablePath ? { executablePath } : {}),
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'npx tsx tests/e2e/fake-runner.ts', url: 'http://localhost:2358/ready', timeout: 30_000 },
    {
      command: 'npx tsx --env-file=.env.e2e --conditions=react-server tests/e2e/fake-edge.ts',
      url: 'http://localhost:2360/ready',
      timeout: 60_000,
    },
    { command: 'npx tsx tests/e2e/fake-gateway.ts', url: 'http://localhost:2362/ready', timeout: 30_000 },
    {
      command: 'npm run start:e2e',
      url: 'http://localhost:3100/login',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    // The worker sends the invitation and reset emails that the tests read from Mailpit.
    { command: 'npm run worker:e2e', wait: { stdout: /worker started/ }, timeout: 60_000 },
  ],
});
