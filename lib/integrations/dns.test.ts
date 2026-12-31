import { afterEach, describe, expect, it, vi } from 'vitest';

type Answers = { cname?: string[] | string; a?: string[] | string; soa?: object | string };
const dns = vi.hoisted(() => ({ answers: {} as Answers, asked: [] as string[] }));
const answer = <T>(kind: string, value: T | string | undefined): Promise<T> => {
  dns.asked.push(kind);
  if (value === undefined || typeof value === 'string') {
    const code = typeof value === 'string' ? value : 'ENODATA';
    return Promise.reject(Object.assign(new Error(code), { code }));
  }
  return Promise.resolve(value);
};
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    resolveCname = () => answer('cname', dns.answers.cname);
    resolve4 = () => answer('a', dns.answers.a);
    resolveSoa = () => answer('soa', dns.answers.soa);
  },
}));

const { lookupDomain } = await import('./dns');

afterEach(() => {
  dns.answers = {};
  dns.asked = [];
});

describe('lookupDomain', () => {
  it('reads the name a domain points to, in small letters and without its last dot', async () => {
    dns.answers = { cname: ['7F3C.connect.Aaksharkul.com.'], a: ['203.0.113.7'] };
    expect(await lookupDomain('learn.acme.com')).toEqual({
      cname: '7f3c.connect.aaksharkul.com',
      addresses: 1,
      main: false,
    });
    // A name with a CNAME is never a domain's main name, so that is not asked.
    expect(dns.asked.sort()).toEqual(['a', 'cname']);
  });

  it('tells a domain’s main name from a name with addresses alone', async () => {
    dns.answers = { a: ['203.0.113.7', '203.0.113.8'], soa: { nsname: 'ns1.example.net' } };
    expect(await lookupDomain('acme.com')).toEqual({ cname: null, addresses: 2, main: true });
    dns.answers = { a: ['203.0.113.7'] };
    expect(await lookupDomain('learn.acme.com')).toEqual({ cname: null, addresses: 1, main: false });
  });

  it('answers nothing for a name nobody has set', async () => {
    dns.answers = { cname: 'ENOTFOUND', a: 'ENOTFOUND', soa: 'ENOTFOUND' };
    expect(await lookupDomain('nothing.acme.com')).toEqual({ cname: null, addresses: 0, main: false });
  });

  it('fails when the resolver itself does not answer, so that no domain is given up for it', async () => {
    dns.answers = { cname: 'ETIMEOUT', a: ['203.0.113.7'] };
    await expect(lookupDomain('learn.acme.com')).rejects.toMatchObject({ code: 'INTEGRATION' });
  });
});
