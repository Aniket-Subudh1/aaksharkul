import { BUSY_WAIT_MS } from '@/lib/domain/runner';
import { runProgram, type ProgramReply, type RunProgram } from '@/lib/schemas/runner';
import { Bench } from './bench';
import { Desk } from './desk';

// M20d (RUN-01): the code runner, on Cloudflare. Our server sends a program and the inputs of its tests; a bench
// compiles it once and runs it on each. No expected output comes here, nothing is stored, and no person is named.

export { Bench, Desk };

export type Env = {
  BENCH: DurableObjectNamespace<Bench>;
  DESK: DurableObjectNamespace<Desk>;
  RUNNER_TOKEN: string;
  // Only in the service's own tests: a stand-in for a bench's machine.
  SANDBOX?: Fetcher;
};

// What this copy of the Worker asked of benches and was refused since it last told the desk, and how many benches the
// desk then said are open. A new copy starts from one bench and learns the number with its first program.
let open = 1;
let asked = 0;
let refused = 0;
let toldAt = 0;
const TELL_MS = 2_000;

const digest = async (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
const isOurs = async (given: string | null, token: string) =>
  given !== null && crypto.subtle.timingSafeEqual(await digest(given), await digest(token));

async function tell(env: Env): Promise<void> {
  const report = [asked, refused] as const;
  asked = 0;
  refused = 0;
  open = await env.DESK.getByName('desk').told(...report);
}

// Two different benches of those open, the lower number first: work that prefers the lower numbers lets the higher
// ones fall asleep.
function pair(): number[] {
  const one = Math.floor(Math.random() * open);
  if (open === 1) return [one];
  const other = (one + 1 + Math.floor(Math.random() * (open - 1))) % open;
  return one < other ? [one, other] : [other, one];
}

async function run(env: Env, program: RunProgram): Promise<ProgramReply> {
  for (const bench of [...pair(), ...pair()]) {
    const reply = await env.BENCH.getByName(`bench-${bench}`).run(bench, program);
    if (!('busy' in reply)) return reply;
  }
  refused += 1;
  return { busy: true, retryAfterMs: BUSY_WAIT_MS };
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    // Before anything is read or woken: the door is our server's alone.
    if (!(await isOurs(request.headers.get('x-auth-token'), env.RUNNER_TOKEN)))
      return new Response(null, { status: 404 });
    const { pathname } = new URL(request.url);

    if (pathname === '/run' && request.method === 'POST') {
      const program = runProgram.safeParse(await request.json().catch(() => null));
      if (!program.success) return new Response(null, { status: 400 });
      asked += 1;
      const reply = await run(env, program.data);
      if (Date.now() - toldAt >= TELL_MS) {
        toldAt = Date.now();
        ctx.waitUntil(tell(env));
      }
      return Response.json(reply);
    }

    // For the deploy's check and the load proof: how many benches are open and what each has done. Counts only.
    if (pathname === '/state' && request.method === 'GET') {
      await tell(env);
      const benches = await Promise.all(
        Array.from({ length: open }, (_, bench) => env.BENCH.getByName(`bench-${bench}`).state()),
      );
      return Response.json({ open, benches });
    }

    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
