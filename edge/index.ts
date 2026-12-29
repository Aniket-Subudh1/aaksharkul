import { isOurCall, partOf, readTicket } from '@/lib/domain/sitting';
import { RoomCall, type Begun, type HandIn, type RoomCounts } from '@/lib/schemas/sitting';
import { Room } from './room';
import { Sitting } from './sitting';

// M20c (EXM-02): a test while it is taken, on Cloudflare. A device talks to a sitting of its own; our server opens the
// test's room and changes it. It holds no answer key, and nothing here is called by a page of ours.

export { Room, Sitting };

export type Env = {
  SITTING: DurableObjectNamespace<Sitting>;
  ROOM: DurableObjectNamespace<Room>;
  HANDINS: Queue<HandIn>;
  SHEETS: R2Bucket;
  EDGE_TICKET_KEY: string;
  // The parts of a test's room, and the days a sheet is kept here after it was handed in.
  PARTS: number;
  KEEP_DAYS: number;
};

export const roomPart = (env: Env, assessmentId: string, part: number) =>
  env.ROOM.getByName(`${assessmentId}:${part}`, { locationHint: 'apac' });

const ROOM_PATH = /^\/sit\/room\/([a-f\d]{24})(\/counts)?$/;
const answer = (status: number) => new Response(null, { status });

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    // A ticket is checked before its object is woken.
    if (url.pathname === '/sit/ws') {
      if (request.headers.get('upgrade') !== 'websocket') return answer(426);
      const ticket = await readTicket(url.searchParams.get('ticket') ?? '', env.EDGE_TICKET_KEY, Date.now());
      return ticket ? env.SITTING.getByName(ticket.submissionId).fetch(request) : answer(403);
    }

    const [, assessmentId, counts] = ROOM_PATH.exec(url.pathname) ?? [];
    if (!assessmentId) return answer(404);
    if (request.method !== (counts ? 'GET' : 'POST')) return answer(405);
    const body = await request.text();
    const call = { at: Number(request.headers.get('x-edge-at')), method: request.method, path: url.pathname, body };
    const signature = request.headers.get('x-edge-signature') ?? '';
    if (!(await isOurCall(call, signature, env.EDGE_TICKET_KEY, Date.now()))) return answer(403);

    const everyPart = [...Array(env.PARTS).keys()];
    const partAt = (part: number) => roomPart(env, assessmentId, part);
    if (counts) {
      const each = await Promise.all(everyPart.map((part) => partAt(part).counts()));
      const sum = (of: keyof RoomCounts) => each.reduce((total, part) => total + part[of], 0);
      return Response.json({ started: sum('started'), answering: sum('answering'), handedIn: sum('handedIn') });
    }
    const said = RoomCall.safeParse(JSON.parse(body));
    if (!said.success) return answer(400);
    const told = said.data;
    // One part that fails, fails the call: our server sends it again, and a part told twice is told once.
    if (told.t === 'open') {
      await Promise.all(everyPart.map((part) => partAt(part).open(told)));
      return answer(204);
    }
    const parts = Map.groupBy(told.studentIds, (studentId) => partOf(studentId, env.PARTS));
    const begun = await Promise.all(
      [...parts].map(([part, studentIds]) => partAt(part).takeOut({ ...told, studentIds })),
    );
    return Response.json({ begun: begun.flat() } satisfies Begun);
  },
} satisfies ExportedHandler<Env>;
