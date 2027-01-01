import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';

const KEY = 'a-key-both-sides-hold-for-these-tests';
const PAPER_KEY = 'a-key-only-our-server-holds-in-tests';
const read = async (set: Record<string, string | undefined>) => {
  vi.resetModules();
  const example = parseEnv(readFileSync('.env.example', 'utf8'));
  for (const [name, value] of Object.entries({ ...example, ...set })) vi.stubEnv(name, value);
  return (await import('./env')).env();
};
afterEach(() => vi.unstubAllEnvs());

// M27: a server without its own key for the papers would leave the hand-ins of running tests at the edge.
describe('the keys of the edge service', () => {
  it('are two, or the server does not start', async () => {
    await expect(read({ EDGE_TICKET_KEY: KEY, EDGE_PAPER_KEY: undefined })).rejects.toThrow('EDGE_PAPER_KEY');
    await expect(read({ EDGE_TICKET_KEY: KEY, EDGE_PAPER_KEY: KEY })).rejects.toThrow('EDGE_PAPER_KEY');
    expect(await read({ EDGE_TICKET_KEY: KEY, EDGE_PAPER_KEY: PAPER_KEY })).toMatchObject({
      EDGE_PAPER_KEY: PAPER_KEY,
    });
    expect((await read({ EDGE_TICKET_KEY: undefined, EDGE_PAPER_KEY: undefined })).EDGE_TICKET_KEY).toBeUndefined();
  });

  it('may each be the new one and the old, and none of them short', async () => {
    const both = `a-new-key-that-is-as-long-as-it-must-be ${KEY}`;
    expect((await read({ EDGE_TICKET_KEY: both, EDGE_PAPER_KEY: PAPER_KEY })).EDGE_TICKET_KEY).toBe(both);
    await expect(read({ EDGE_TICKET_KEY: `short ${KEY}`, EDGE_PAPER_KEY: PAPER_KEY })).rejects.toThrow('32 characters');
  });
});
