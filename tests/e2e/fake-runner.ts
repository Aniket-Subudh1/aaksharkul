import { createServer } from 'node:http';
import { runProgram, type ProgramReply } from '@/lib/schemas/runner';

// M20d: a stand-in for our code runner, for the e2e run: CI has no Cloudflare, and the tests must not depend on a
// service on the internet. It checks a request as the runner does (so an expected output would be refused), accepts
// every run and prints its input: a test whose expected output equals its input passes.
const server = createServer((request, response) => {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (request.method === 'GET' && request.url === '/ready') return send(200, { ready: true });
  if (request.method !== 'POST' || request.url !== '/run' || !request.headers['x-auth-token']) return send(404, null);
  let body = '';
  request.on('data', (chunk: Buffer) => (body += chunk.toString()));
  request.on('end', () => {
    const program = runProgram.safeParse(JSON.parse(body));
    if (!program.success) return send(400, null);
    const reply: ProgramReply = {
      compile: { ok: true, output: '' },
      runs: program.data.inputs.map((input) => ({
        status: 'accepted',
        stdout: input,
        stderr: '',
        timeMs: 1,
        memoryKb: 1_000,
      })),
    };
    send(200, reply);
  });
});

server.listen(2358, () => console.log('fake runner listening on 2358'));
