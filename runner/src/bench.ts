import { DurableObject } from 'cloudflare:workers';
import { BUSY_WAIT_MS, RECYCLE_AFTER, admits, benchSize } from '@/lib/domain/runner';
import type { ProgramReply, RunProgram } from '@/lib/schemas/runner';
import type { Env } from './index';
import { Fault, compile, test } from './sandbox';

const PORT = 5050;
// A bench's machine sleeps this long after the bench was last asked for anything (RUN-03).
const SLEEP_MS = 60_000;
const START_MS = 60_000;
// A compiled program is used again for this long (Run, then the hand-in's marking); the sandbox keeps its file for
// five minutes (the image's `-file-timeout`), so a program that began in time finds it.
const KEEP_MS = 120_000;
const KEPT = 64;

const busy: ProgramReply = { busy: true, retryAfterMs: BUSY_WAIT_MS };

const hashOf = async (program: Pick<RunProgram, 'language' | 'source'>) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${program.language}\n${program.source}`)),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

// M20d (RUN-01 to RUN-05): one bench. It holds a machine of its own with the sandbox in it, takes as many programs as
// it has seats, and gives every compilation and every test a seat in turn. All it knows is in memory.
export class Bench extends DurableObject<Env> {
  private inHand = 0;
  // Programs since the machine last started, and how often it has started.
  private ran = 0;
  private starts = 0;
  // Set by a fault of the sandbox and at RECYCLE_AFTER programs: nothing new is taken, and when the last program in
  // hand is done the machine is destroyed, so that the next program starts a clean one.
  private retiring = false;
  private ready: Promise<void> | null = null;
  private free: number | null = null;
  private readonly waiting: (() => void)[] = [];
  private readonly kept = new Map<string, { files: Record<string, { fileId: string }>; until: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A bench that was put out of memory forgets the sleep it set; its machine may still be running.
    if (ctx.container?.running) ctx.waitUntil(ctx.container.setInactivityTimeout(SLEEP_MS));
  }

  // The sandbox: in the machine, or in the service's own tests a stand-in bound as SANDBOX.
  private sandbox(): Fetcher {
    const box = this.ctx.container;
    if (this.env.SANDBOX) return this.env.SANDBOX;
    if (!box) throw new Fault('this bench has no machine');
    return box.getTcpPort(PORT);
  }

  private async start(bench: number): Promise<void> {
    const box = this.ctx.container;
    const began = Date.now();
    if (box && !box.running) {
      const { vcpu, memoryMib, diskMb } = benchSize(bench);
      // A machine just destroyed may refuse for a moment.
      for (;;) {
        try {
          box.start({ image: box.images.bench, instance: { vcpu, memoryMib, diskMb }, enableInternet: false });
          break;
        } catch (error) {
          if (Date.now() - began > 5_000) throw error;
          await scheduler.wait(100);
        }
      }
      await box.setInactivityTimeout(SLEEP_MS);
    }
    this.starts += 1;
    this.ran = 0;
    this.kept.clear();
    // `start` returns before the sandbox listens.
    while (Date.now() - began < START_MS) {
      try {
        const answer = await this.sandbox().fetch('http://bench/version');
        await answer.body?.cancel();
        if (answer.ok) return;
      } catch (error) {
        if (error instanceof Fault) throw error;
      }
      await scheduler.wait(25);
    }
    throw new Fault('the sandbox did not start');
  }

  private awake(bench: number): Promise<void> {
    // The machine went to sleep, or was destroyed, since the last program.
    if (this.ctx.container && !this.ctx.container.running) this.ready = null;
    this.ready ??= this.start(bench).catch((error: unknown) => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  // One seat for as long as `work` takes; a waiting piece of work is given the seat the moment it is free.
  private async seat<T>(seats: number, work: () => Promise<T>): Promise<T> {
    this.free ??= seats;
    if (this.free > 0) this.free -= 1;
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.free += 1;
    }
  }

  private async compiled(seats: number, program: RunProgram) {
    const key = await hashOf(program);
    const now = Date.now();
    const known = this.kept.get(key);
    if (known && known.until > now) return { ok: true as const, output: '', files: known.files };
    const result = await this.seat(seats, () => compile(this.sandbox(), program));
    if (result.ok && result.kept) {
      for (const [old, entry] of this.kept) if (entry.until <= now || this.kept.size >= KEPT) this.kept.delete(old);
      this.kept.set(key, { files: result.kept, until: now + KEEP_MS });
    }
    return result;
  }

  async run(bench: number, program: RunProgram): Promise<ProgramReply> {
    const { seats } = benchSize(bench);
    if (this.retiring || !admits(this.inHand, seats, program.urgency)) return busy;
    this.inHand += 1;
    try {
      await this.awake(bench);
      const made = await this.compiled(seats, program);
      if (!made.ok) return { compile: { ok: false, output: made.output }, runs: [] };
      const runs = await Promise.all(
        program.inputs.map((input) => this.seat(seats, () => test(this.sandbox(), program, made.files, input))),
      );
      return { compile: { ok: true, output: made.output }, runs };
    } catch (error) {
      this.retiring = true;
      console.error('bench fault', bench, error instanceof Error ? error.message : 'unknown');
      return { fault: error instanceof Fault ? error.message.slice(0, 200) : 'the bench failed' };
    } finally {
      this.inHand -= 1;
      this.ran += 1;
      if (this.ran >= RECYCLE_AFTER) this.retiring = true;
      if (this.retiring && this.inHand === 0) await this.retire();
    }
  }

  // Nothing is taken until the machine is gone: `retiring` stays set while it is being destroyed.
  private async retire(): Promise<void> {
    this.ready = null;
    this.kept.clear();
    try {
      if (this.ctx.container?.running) await this.ctx.container.destroy();
    } finally {
      this.retiring = false;
    }
  }

  // For the deploy's check and the load proof: counts only.
  state() {
    return { running: this.ctx.container?.running ?? false, inHand: this.inHand, ran: this.ran, starts: this.starts };
  }
}
