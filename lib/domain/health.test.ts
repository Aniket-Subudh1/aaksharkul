import { describe, expect, it } from 'vitest';
import { platformProblems, type QueueReading, type Readings, type WorkerReading } from './health';

const NOW = new Date('2027-01-04T10:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const queue = (over: Partial<QueueReading> = {}): QueueReading => ({
  ...{ name: 'mail', running: 0, waitingSince: null, lastDone: null, failedLately: 0 },
  ...over,
});
const worker = (over: Partial<WorkerReading> = {}): WorkerReading => ({
  ...{ host: 'main', queues: ['mail', 'compute'], usedPct: 40, at: ago(1) },
  ...over,
});
const problems = (over: Partial<Readings>) =>
  platformProblems(NOW, {
    ...{ queues: [], errors: 0, stuckOrders: 0, complaintBy: null, workers: [worker()] },
    ...over,
  });

describe('what is wrong with the platform', () => {
  it('is nothing on a quiet day', () => {
    expect(problems({ queues: [queue(), queue({ name: 'compute' })] })).toEqual([]);
  });

  it('is a queue no worker has reported for in three minutes, and says that alone of it', () => {
    const queues = [queue(), queue({ name: 'media', waitingSince: ago(60) })];
    const nobody = ['Nothing is working on the media queue.'];
    expect(problems({ queues })).toEqual(nobody);
    const media = (minutes: number) => worker({ host: 'video', queues: ['media'], at: ago(minutes) });
    expect(problems({ queues: [queue(), queue({ name: 'media' })], workers: [worker(), media(3)] })).toEqual([]);
    expect(problems({ queues, workers: [worker(), media(3.1)] })).toEqual(nobody);
  });

  it('is a queue that stands still with work waiting, not one that is busy or only behind', () => {
    const still = 'The mail queue has stood still for over 10 minutes.';
    expect(problems({ queues: [queue({ waitingSince: ago(11), lastDone: ago(11) })] })).toEqual([still]);
    expect(problems({ queues: [queue({ waitingSince: ago(11) })] })).toEqual([still]);
    expect(problems({ queues: [queue({ waitingSince: ago(10), lastDone: ago(30) })] })).toEqual([]);
    // One long video, and a notice to thousands of people.
    expect(problems({ queues: [queue({ waitingSince: ago(90), lastDone: ago(90), running: 1 })] })).toEqual([]);
    expect(problems({ queues: [queue({ waitingSince: ago(90), lastDone: ago(1) })] })).toEqual([]);
  });

  it('is over twenty failed jobs in an hour, of all the queues together', () => {
    expect(problems({ queues: [queue({ failedLately: 12 }), queue({ failedLately: 8 })] })).toEqual([]);
    expect(problems({ queues: [queue({ failedLately: 12 }), queue({ failedLately: 9 })] })).toEqual([
      'More than 20 jobs failed in the last hour.',
    ]);
  });

  it('is ten errors in five minutes, and an order that waits', () => {
    expect(problems({ errors: 9 })).toEqual([]);
    expect(problems({ errors: 10, stuckOrders: 2 })).toEqual([
      '10 errors in the last 5 minutes.',
      'Paid orders have waited for you for over an hour: 2.',
    ]);
  });

  it('is a complaint within six hours of its deadline, or past it', () => {
    expect(problems({ complaintBy: ago(-360) })).toEqual([]);
    expect(problems({ complaintBy: ago(-359) })).toEqual(['A complaint is due within 6 hours.']);
    expect(problems({ complaintBy: ago(1) })).toEqual(['A complaint is past its deadline.']);
  });

  it('is a disk over 85 % full, while its server still reports', () => {
    expect(problems({ workers: [worker({ usedPct: 85 })] })).toEqual([]);
    expect(
      problems({ workers: [worker({ usedPct: 85.6 }), worker({ host: 'gone', usedPct: 97, at: ago(4) })] }),
    ).toEqual(['The disk of main is 86 % full.']);
  });
});
