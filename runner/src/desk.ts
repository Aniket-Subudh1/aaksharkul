import { DurableObject } from 'cloudflare:workers';
import { QUIET_SECONDS, nextOpen } from '@/lib/domain/runner';
import type { Env } from './index';

// What the Worker's copies asked and were refused is gathered for this long before the number of benches moves, so
// that several copies reporting the same busy moment move it once.
const WINDOW_MS = 2_000;

// M20d (RUN-04): the one desk. It keeps how many benches are open, in memory only: a desk that restarts begins again
// from one bench, and the benches say for themselves whether they are full.
export class Desk extends DurableObject<Env> {
  private open = 1;
  private asked = 0;
  private refused = 0;
  private since = Date.now();
  private quietFrom = Date.now();

  // A copy of the Worker tells what it asked of benches and how much of it was refused, and reads how many are open.
  told(asked: number, refused: number): number {
    const now = Date.now();
    if (now - this.since >= WINDOW_MS) {
      if (this.asked > 0) {
        this.open = nextOpen(this.open, this.asked, this.refused, 0);
        this.quietFrom = now;
      } else {
        const next = nextOpen(this.open, 0, 0, Math.floor((now - this.quietFrom) / 1000));
        // Each bench closed has used up its 30 quiet seconds.
        this.quietFrom += (this.open - next) * QUIET_SECONDS * 1000;
        this.open = next;
      }
      this.asked = 0;
      this.refused = 0;
      this.since = now;
    }
    this.asked += asked;
    this.refused += refused;
    return this.open;
  }
}
