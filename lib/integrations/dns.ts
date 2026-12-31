import { Resolver } from 'node:dns/promises';
import { z } from 'zod';
import { AppError } from '@/lib/errors';

// M25 (SIT-02): what the public DNS says of a name somebody wants as their workspace's own domain. A name without the
// record asked for is an answer. No answer at all is one of two things: the domain's own DNS is broken, which is an
// answer too and its Owner's to put right, or our resolver is, which is an error, so that no domain is given up for
// trouble of our own. A name of ours asked of the same resolver tells the two apart.
const ABSENT = new Set(['ENOTFOUND', 'ENODATA']);

// What was answered, or null where nothing was (a failure of the name's servers, a refusal, no answer in time).
async function asked<T>(lookup: Promise<T[]>): Promise<T[] | null> {
  try {
    return await lookup;
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    return typeof code === 'string' && ABSENT.has(code) ? [] : null;
  }
}

const plain = (name: string) => name.toLowerCase().replace(/\.$/, '');

export type DomainLookup = { cname: string | null; addresses: number; main: boolean; silent: boolean };

// The name it points to (a CNAME), how many addresses it has (of either kind), and whether it is a domain's main
// name: a name with a CNAME never is, and a main name answers for the domain's own record of authority. `silent`: its
// DNS gave no answer, while the resolver answered for `ours`, a name of our own.
export async function lookupDomain(host: string, ours: string): Promise<DomainLookup> {
  const dns = new Resolver({ timeout: 5_000, tries: 2 });
  const [names, v4, v6] = await Promise.all([
    asked(dns.resolveCname(host)),
    asked(dns.resolve4(host)),
    asked(dns.resolve6(host)),
  ]);
  // The name it points to is the whole answer where there is one, whatever is said of that name's addresses.
  const cname = names?.[0] ? plain(names[0]) : null;
  if (cname) return { cname, addresses: (v4?.length ?? 0) + (v6?.length ?? 0), main: false, silent: false };
  if (names && v4 && v6) {
    // Whether it is a main name only sharpens the words: no answer to that question is "no", never a silent DNS.
    const soa = await asked(dns.resolveSoa(host).then((record) => [record]));
    return { cname, addresses: v4.length + v6.length, main: (soa ?? []).length > 0, silent: false };
  }
  if ((await asked(dns.resolve4(ours))) === null) {
    throw new AppError('INTEGRATION', 'We could not look the domain up. Try again in a few minutes.');
  }
  return { cname: null, addresses: 0, main: false, silent: true };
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
