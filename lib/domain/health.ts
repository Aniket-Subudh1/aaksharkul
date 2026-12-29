// M26 (LCH-03): what is wrong with the platform now, each in one line, for the monitor outside and the superadmin's
// Health page. The lines name no person and no workspace: the monitor's messages leave the platform.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STILL_MS = 10 * MINUTE;
const FAILED_JOBS = 20;
const ERRORS = 10;
const DISK_PCT = 85;
const COMPLAINT_MS = 6 * HOUR;
// A worker reports every minute.
const SILENT_MS = 3 * MINUTE;

export type QueueReading = {
  name: string;
  running: number;
  // When the job that waits longest was added, and when one was last finished; null for none.
  waitingSince: Date | null;
  lastDone: Date | null;
  failedLately: number;
};
// What a server's worker last said of itself: the queues it works on, and how full its disk is.
export type WorkerReading = { host: string; queues: readonly string[]; usedPct: number; at: Date };
export type Readings = {
  queues: readonly QueueReading[];
  // Errors of ours in the last five minutes. One broken page can make several.
  errors: number;
  // Orders that have waited for a person for over an hour.
  stuckOrders: number;
  // By when the next open complaint must be settled; null for none.
  complaintBy: Date | null;
  workers: readonly WorkerReading[];
};

export function platformProblems(now: Date, of: Readings): string[] {
  const at = now.getTime();
  const older = (date: Date | null, ms: number) => date === null || at - date.getTime() > ms;
  const working = of.workers.filter((worker) => !older(worker.at, SILENT_MS));
  const failedJobs = of.queues.reduce((sum, queue) => sum + queue.failedLately, 0);
  return [
    ...of.queues.flatMap((queue) => {
      if (!working.some((worker) => worker.queues.includes(queue.name)))
        return [`Nothing is working on the ${queue.name} queue.`];
      const waits = queue.waitingSince !== null && older(queue.waitingSince, STILL_MS);
      return waits && queue.running === 0 && older(queue.lastDone, STILL_MS)
        ? [`The ${queue.name} queue has stood still for over 10 minutes.`]
        : [];
    }),
    ...(failedJobs > FAILED_JOBS ? [`More than ${FAILED_JOBS} jobs failed in the last hour.`] : []),
    ...(of.errors >= ERRORS ? [`${of.errors} errors in the last 5 minutes.`] : []),
    ...(of.stuckOrders > 0 ? [`Paid orders have waited for you for over an hour: ${of.stuckOrders}.`] : []),
    ...(of.complaintBy && of.complaintBy.getTime() - at < COMPLAINT_MS
      ? [of.complaintBy < now ? 'A complaint is past its deadline.' : 'A complaint is due within 6 hours.']
      : []),
    ...working
      .filter((worker) => worker.usedPct > DISK_PCT)
      .map((worker) => `The disk of ${worker.host} is ${Math.round(worker.usedPct)} % full.`),
  ];
}
