// M22b (VID-14): about what the store asks for what is kept in it, in US cents a month: R2's ordinary storage by its price
// from 15 March 2027. For the platform's own eyes; nobody is billed by it.
const BYTES_PER_GB = 1_000_000_000;
const CENTS_PER_GB = 1.85;
// Free every month, once for the whole account.
export const FREE_BYTES = 10 * BYTES_PER_GB;

export function storageCents(bytes: number): number {
  return Math.round((bytes / BYTES_PER_GB) * CENTS_PER_GB);
}

export function accountStorageCents(bytes: number): number {
  return storageCents(Math.max(0, bytes - FREE_BYTES));
}
