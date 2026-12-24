import type { KVNamespace, R2Bucket } from '@cloudflare/workers-types';
import { createServer, type IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import { createTestHarness } from 'wrangler';
import { putObject } from '@/lib/integrations/storage';
import { env } from '@/lib/env';
import { HandIn } from '@/lib/schemas/sitting';

// M20c: the edge service of the browser tests. The service itself is the real one, on Cloudflare's local runtime; what
// stands in for Cloudflare is its queue's API, which our worker asks, and the bucket: the runtime has one of its own, so
// a sheet is copied to the tests' file store before its notice is given out. A pool of bank questions is not copied: no
// browser test draws from one.
const PORT = 2360;
const harness = createTestHarness({
  workers: [
    {
      configPath: './edge/wrangler.jsonc',
      vars: { PARTS: 4, KEEP_DAYS: 30 },
      secrets: { EDGE_TICKET_KEY: env().EDGE_TICKET_KEY ?? '' },
    },
    {
      config: {
        name: 'consumer',
        main: './tests/edge/consumer.ts',
        compatibility_date: '2026-12-01',
        kv_namespaces: [{ binding: 'NOTICES', id: 'notices' }],
        queues: { consumers: [{ queue: 'aaksharkul-hand-ins', max_batch_timeout: 1 }] },
      },
    },
  ],
});
const { url } = await harness.listen();
const [{ SHEETS }, { NOTICES }] = await Promise.all([
  harness.getWorker<{ SHEETS: R2Bucket }>('aaksharkul-edge').getEnv(),
  harness.getWorker<{ NOTICES: KVNamespace }>('consumer').getEnv(),
]);

async function pull() {
  const { keys } = await NOTICES.list({ limit: 100 });
  const messages = await Promise.all(
    keys.map(async ({ name }) => {
      const body = (await NOTICES.get(name)) ?? '';
      const { sheetKey } = HandIn.parse(JSON.parse(body));
      const sheet = await SHEETS.get(sheetKey);
      if (!sheet) throw new Error(`no sheet at ${sheetKey}`);
      await putObject(sheetKey, new Uint8Array(await sheet.arrayBuffer()), 'application/json');
      return { id: name, lease_id: name, body };
    }),
  );
  return { messages };
}

async function ack(body: string) {
  const { acks }: { acks: { lease_id: string }[] } = JSON.parse(body);
  await Promise.all(acks.map(({ lease_id }) => NOTICES.delete(lease_id)));
  return { ackCount: acks.length };
}

async function read(request: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of request) body += String(chunk);
  return body;
}

const server = createServer(async (request, response) => {
  const path = request.url ?? '/';
  try {
    if (path === '/ready') return void response.end('ready');
    const body = await read(request);
    const asked = /\/messages\/(pull|ack)$/.exec(path)?.[1];
    if (asked) {
      const result = await (asked === 'pull' ? pull() : ack(body));
      return void response.end(JSON.stringify({ success: true, errors: [], result }));
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers))
      if (typeof value === 'string') headers.set(name, value);
    const answer = await fetch(new URL(path, url), { method: request.method, headers, ...(body && { body }) });
    response.writeHead(answer.status);
    response.end(await answer.text());
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
});
// A device's socket goes to the service as it is.
server.on('upgrade', (request, device, head) => {
  const service = connect(Number(url.port), url.hostname, () => {
    const lines = Array.from({ length: request.rawHeaders.length / 2 }, (_, i) =>
      [request.rawHeaders[2 * i], request.rawHeaders[2 * i + 1]].join(': '),
    );
    service.write(`GET ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    service.write(head);
    device.pipe(service).pipe(device);
  });
  service.on('error', () => device.destroy());
  device.on('error', () => service.destroy());
});
server.listen(PORT, () => console.log(`fake edge listening on ${PORT}`));
