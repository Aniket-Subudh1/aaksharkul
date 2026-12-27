import { z } from 'zod';

// Stands in for the sandbox in a bench's machine: it speaks the same two calls and does what a test's input says.
// What it counts is read back by the tests at /counts.
const Asked = z.object({
  cmd: z.tuple([
    z.object({
      args: z.array(z.string()).min(1),
      files: z.tuple([z.object({ content: z.string() })], z.unknown()),
      copyIn: z.record(z.string(), z.object({ content: z.string().optional(), fileId: z.string().optional() })),
      copyOutCached: z.array(z.string()),
    }),
  ]),
});

const counts = { compiles: 0, runs: 0, atOnce: 0, mostAtOnce: 0 };
const kept = new Set<string>();
const done = (status: string, more: object = {}) =>
  Response.json([{ status, time: 1_000_000, memory: 1_048_576, ...more }]);

const sandbox = {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/version') return Response.json({ buildVersion: 'stand-in' });
    if (pathname === '/counts') return Response.json(counts);
    if (pathname !== '/run') return new Response(null, { status: 404 });
    const [{ args, files, copyIn, copyOutCached }] = Asked.parse(await request.json()).cmd;

    if (copyOutCached.length > 0) {
      counts.compiles += 1;
      const source = Object.values(copyIn)[0]?.content ?? '';
      if (source.includes('does not compile')) {
        return done('Nonzero Exit Status', { files: { stdout: '', stderr: 'main.c:1:1: error: expected a program' } });
      }
      if (source.includes('breaks the compiler')) return done('Internal Error');
      const fileId = `file-${counts.compiles}`;
      kept.add(fileId);
      return done('Accepted', { files: { stdout: '', stderr: '' }, fileIds: { [copyOutCached[0]]: fileId } });
    }

    for (const file of Object.values(copyIn)) if (file.fileId && !kept.has(file.fileId)) return done('File Error');
    counts.runs += 1;
    counts.atOnce += 1;
    counts.mostAtOnce = Math.max(counts.mostAtOnce, counts.atOnce);
    try {
      const input = files[0].content;
      if (args[0].endsWith('sqlite3'))
        return done('Accepted', { files: { stdout: JSON.stringify(args.slice(-2)), stderr: '' } });
      if (input.startsWith('wait ')) await new Promise((go) => setTimeout(go, Number(input.slice(5))));
      if (input === 'loop') return done('Time Limit Exceeded', { files: { stdout: '', stderr: '' } });
      if (input === 'crash') return done('Signalled', { files: { stdout: '', stderr: 'Segmentation fault' } });
      if (input === 'break the sandbox') return done('Internal Error', { error: 'execve: start: fork/exec' });
      if (input === 'flood') return done('Accepted', { files: { stdout: 'x'.repeat(100_000), stderr: '' } });
      return done('Accepted', { files: { stdout: `got ${input}`, stderr: '' } });
    } finally {
      counts.atOnce -= 1;
    }
  },
};
export default sandbox;
