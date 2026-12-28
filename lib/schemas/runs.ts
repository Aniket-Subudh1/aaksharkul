// M23 (INS-03): adding students to a run from a file, in the worker: so many rows a file, handled so many at a time, and
// so many of those that failed kept to be shown, for so long.
export const RUN_INVITE = { rows: 10_000, chunk: 500, failures: 200, keepDays: 90 } as const;
