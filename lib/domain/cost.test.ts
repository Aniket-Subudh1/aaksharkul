import { describe, expect, it } from 'vitest';
import { accountStorageCents, storageCents } from './cost';

// VID-14, worked by hand: $0.0185 a GB a month, 10 GB of the whole account free.
describe('what storage costs a month', () => {
  it.each([
    [0, 0],
    // 48.6 × 1.85 = 89.91
    [48_600_000_000, 90],
    // 1.7 GB, an hour of video with its original: 3.145
    [1_700_000_000, 3],
    [1_000_000_000_000, 1_850],
  ])('of a workspace: %i bytes, %i cents', (bytes, cents) => expect(storageCents(bytes)).toBe(cents));

  it.each([
    [0, 0],
    [10_000_000_000, 0],
    // 38.6 × 1.85 = 71.41
    [48_600_000_000, 71],
    // Ten teachers with 500 hours, 850 GB: 840 × 1.85
    [850_000_000_000, 1_554],
  ])('of the account: %i bytes, %i cents', (bytes, cents) => expect(accountStorageCents(bytes)).toBe(cents));
});
