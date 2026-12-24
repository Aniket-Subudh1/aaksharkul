import { DurableObject } from 'cloudflare:workers';
import { admit, lastEnd, termsFor } from '@/lib/domain/sitting';
import type { RoomCall, RoomCounts, RoomOpening, Terms, Ticket } from '@/lib/schemas/sitting';
import type { Env } from './index';

type Sitter = Pick<Ticket, 'submissionId' | 'studentId' | 'chanceId'>;
type Entry = Sitter & { handedIn: boolean };
type Person = { at: number; removed: boolean };

// One part of a test's room (EXM-04, EXM-06): the test's rules as our server last told them, who was taken out, and
// the sittings of this part.
export class Room extends DurableObject<Env> {
  private readonly kv = this.ctx.storage.kv;

  private sittings(): Entry[] {
    return [...this.kv.list<Entry>({ prefix: 'sitting:' })].map(([, entry]) => entry);
  }

  async tell(call: RoomCall): Promise<void> {
    if (call.t === 'people') {
      for (const studentId of call.studentIds) {
        const known = this.kv.get<Person>(`person:${studentId}`);
        if (!known || call.at >= known.at)
          this.kv.put(`person:${studentId}`, { at: call.at, removed: call.removed } satisfies Person);
      }
      return;
    }
    const known = this.kv.get<RoomOpening>('opening');
    if (known && call.at < known.at) return;
    this.kv.put('opening', call);
    await this.ctx.storage.setAlarm(lastEnd(call) + this.env.KEEP_DAYS * 86_400_000);
    await Promise.all(
      this.sittings().map(async (entry) => {
        const terms = entry.handedIn ? null : termsFor(call, entry);
        if (terms) await this.env.SITTING.getByName(entry.submissionId).retime(terms);
      }),
    );
  }

  // Asked by a sitting that begins, and again if it was cut off before it kept the answer.
  async begin(who: Sitter): Promise<ReturnType<typeof admit>> {
    const opening = this.kv.get<RoomOpening>('opening');
    if (!opening) return { ok: false, why: 'not_open' };
    const removed = this.kv.get<Person>(`person:${who.studentId}`)?.removed ?? false;
    const admission = admit(opening, who, removed, Date.now());
    if (admission.ok) this.kv.put(`sitting:${who.submissionId}`, { ...who, handedIn: false } satisfies Entry);
    return admission;
  }

  async termsOf(who: Sitter): Promise<Terms | null> {
    const opening = this.kv.get<RoomOpening>('opening');
    return opening ? termsFor(opening, who) : null;
  }

  async finish(who: Sitter): Promise<void> {
    this.kv.put(`sitting:${who.submissionId}`, { ...who, handedIn: true } satisfies Entry);
  }

  async counts(): Promise<RoomCounts> {
    const all = this.sittings();
    const handedIn = all.filter((entry) => entry.handedIn).length;
    return { started: all.length, answering: all.length - handedIn, handedIn };
  }

  // The test is long over.
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
