import { DurableObject } from 'cloudflare:workers';
import { lastEnd, permissionFor, termsFor } from '@/lib/domain/sitting';
import type { Permission, RoomCounts, RoomOpening, RoomPeople, Terms, Ticket } from '@/lib/schemas/sitting';
import type { Env } from './index';

type Sitter = Pick<Ticket, 'submissionId' | 'studentId' | 'chanceId'>;
// A sitting is known from its first connection, before it has begun.
type Entry = Sitter & { begun: boolean; handedIn: boolean };

// One part of a test's room (EXM-04, EXM-06): the test's rules as our server last told them, and of this part's
// students, who was taken out and when, and their sittings.
export class Room extends DurableObject<Env> {
  private readonly kv = this.ctx.storage.kv;

  private sittings(): Entry[] {
    return [...this.kv.list<Entry>({ prefix: 'sitting:' })].map(([, entry]) => entry);
  }

  private removedAt(studentId: string): number | null {
    return this.kv.get<number>(`removed:${studentId}`) ?? null;
  }

  async open(opening: RoomOpening): Promise<void> {
    const known = this.kv.get<RoomOpening>('opening');
    if (known && opening.at < known.at) return;
    this.kv.put('opening', opening);
    await this.ctx.storage.setAlarm(lastEnd(opening) + this.env.KEEP_DAYS * 86_400_000);
    await this.tellSittings((entry) => !entry.handedIn);
  }

  // Takes people out, and answers which of them had begun, in any attempt: they go on to the end. A sitting this part
  // has not heard begin is asked itself, so nobody else of them begins after the answer.
  async takeOut({ at, studentIds }: RoomPeople): Promise<string[]> {
    for (const studentId of studentIds) {
      if (at > (this.removedAt(studentId) ?? 0)) this.kv.put(`removed:${studentId}`, at);
    }
    const known = this.sittings().filter((entry) => entry.begun && studentIds.includes(entry.studentId));
    const found = await this.tellSittings((entry) => !entry.begun && studentIds.includes(entry.studentId));
    return [...new Set([...known, ...found].map((entry) => entry.studentId))];
  }

  // Answers which of them had begun. One that does not hear fails the call, and our server sends it again: a sitting
  // that has not begun goes by what it was told last.
  private async tellSittings(which: (entry: Entry) => boolean): Promise<Entry[]> {
    const opening = this.kv.get<RoomOpening>('opening');
    if (!opening) return [];
    const told = await Promise.all(
      this.sittings()
        .filter(which)
        .map(async (entry) => {
          const permission = permissionFor(opening, entry, this.removedAt(entry.studentId));
          return (await this.env.SITTING.getByName(entry.submissionId).told(permission)) ? [entry] : [];
        }),
    );
    return told.flat();
  }

  // Asked by a sitting when its device first connects. From then on it is told of every change.
  async permit(who: Sitter): Promise<Permission | null> {
    const opening = this.kv.get<RoomOpening>('opening');
    if (!opening) return null;
    const key = `sitting:${who.submissionId}`;
    if (!this.kv.get<Entry>(key)) this.kv.put(key, { ...who, begun: false, handedIn: false } satisfies Entry);
    return permissionFor(opening, who, this.removedAt(who.studentId));
  }

  // Told until it is heard, so it may come more than once, and after the hand-in.
  async began(who: Sitter): Promise<void> {
    const key = `sitting:${who.submissionId}`;
    const handedIn = this.kv.get<Entry>(key)?.handedIn ?? false;
    this.kv.put(key, { ...who, begun: true, handedIn } satisfies Entry);
  }

  async termsOf(who: Sitter): Promise<Terms | null> {
    const opening = this.kv.get<RoomOpening>('opening');
    return opening ? termsFor(opening, who) : null;
  }

  async finish(who: Sitter): Promise<void> {
    this.kv.put(`sitting:${who.submissionId}`, { ...who, begun: true, handedIn: true } satisfies Entry);
  }

  async counts(): Promise<RoomCounts> {
    const all = this.sittings().filter((entry) => entry.begun);
    const handedIn = all.filter((entry) => entry.handedIn).length;
    return { started: all.length, answering: all.length - handedIn, handedIn };
  }

  // The test is long over.
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
