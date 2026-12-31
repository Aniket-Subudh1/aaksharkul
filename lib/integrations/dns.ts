import { Resolver } from 'node:dns/promises';
import { z } from 'zod';
import { AppError } from '@/lib/errors';

// M25 (SIT-02): what the public DNS says of a name somebody wants as their workspace's own domain. A name without the
// record asked for is an answer; a resolver that does not answer is an error, so that no domain is given up for trouble
// of our own.
const ABSENT = new Set(['ENOTFOUND', 'ENODATA']);

async function asked<T>(lookup: Promise<T[]>): Promise<T[]> {
  try {
    return await lookup;
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string' && ABSENT.has(error.code))
      return [];
    throw new AppError('INTEGRATION', 'We could not look the domain up. Try again in a few minutes.');
  }
}

const plain = (name: string) => name.toLowerCase().replace(/\.$/, '');

// The name it points to (a CNAME), how many addresses it has, and whether it is a domain's main name: a name with a
// CNAME never is, and a main name answers for the domain's own record of authority.
export async function lookupDomain(host: string): Promise<{ cname: string | null; addresses: number; main: boolean }> {
  const dns = new Resolver({ timeout: 5_000, tries: 2 });
  const [names, addresses] = await Promise.all([asked(dns.resolveCname(host)), asked(dns.resolve4(host))]);
  const cname = names[0] ? plain(names[0]) : null;
  const main = cname === null && (await asked(dns.resolveSoa(host).then((soa) => [soa]))).length > 0;
  return { cname, addresses: addresses.length, main };
}

const Healthy = z.object({ ok: z.literal(true) });

// Whether a name answers as our own site over a connection its certificate secures. The first ask of a new name makes
// our server fetch that certificate, which takes longer than we wait here: "not yet" is this function's answer then, and
// the next look finds it. `address` is the site's own health page at that name.
export async function domainAnswers(address: string): Promise<boolean> {
  try {
    const answer = await fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(25_000) });
    return answer.ok && Healthy.safeParse(await answer.json()).success;
  } catch {
    return false;
  }
}
