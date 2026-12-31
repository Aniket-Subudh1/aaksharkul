import { afterEach, describe, expect, it, vi } from 'vitest';

// An answer of each kind for the domain, and of our own name (`ours`): a list, an error's code, or nothing (ENODATA).
type Answers = {
  cname?: string[] | string;
  a?: string[] | string;
  aaaa?: string[] | string;
  soa?: object | string;
  ours?: string[] | string;
};
const OURS = '7f3c.connect.aaksharkul.com';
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
    resolve4 = (name: string) => (name === OURS ? answer('ours', dns.answers.ours) : answer('a', dns.answers.a));
    resolve6 = () => answer('aaaa', dns.answers.aaaa);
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
    expect(await lookupDomain('learn.acme.com', OURS)).toEqual({
      cname: '7f3c.connect.aaksharkul.com',
      addresses: 1,
      main: false,
      silent: false,
    });
    // A name with a CNAME is never a domain's main name, so that is not asked, and neither is our own name.
    expect(dns.asked.sort()).toEqual(['a', 'aaaa', 'cname']);
  });

  it('tells a domain’s main name from a name with addresses alone', async () => {
    dns.answers = { a: ['203.0.113.7', '203.0.113.8'], soa: { nsname: 'ns1.example.net' } };
    expect(await lookupDomain('acme.com', OURS)).toEqual({ cname: null, addresses: 2, main: true, silent: false });
    dns.answers = { a: ['203.0.113.7'] };
    expect(await lookupDomain('learn.acme.com', OURS)).toEqual({
      cname: null,
      addresses: 1,
      main: false,
      silent: false,
    });
  });

  it('counts an address of either kind: one of the newer kind alone is an address', async () => {
    dns.answers = { aaaa: ['2001:db8::7'] };
    expect(await lookupDomain('learn.acme.com', OURS)).toMatchObject({ cname: null, addresses: 1 });
    dns.answers = { a: ['203.0.113.7'], aaaa: ['2001:db8::7', '2001:db8::8'] };
    expect(await lookupDomain('learn.acme.com', OURS)).toMatchObject({ cname: null, addresses: 3 });
  });

  it('answers nothing for a name nobody has set', async () => {
    dns.answers = { cname: 'ENOTFOUND', a: 'ENOTFOUND', aaaa: 'ENOTFOUND', soa: 'ENOTFOUND' };
    expect(await lookupDomain('nothing.acme.com', OURS)).toEqual({
      cname: null,
      addresses: 0,
      main: false,
      silent: false,
    });
    expect(dns.asked).not.toContain('ours');
  });

  it('says a domain’s DNS is silent when it gives no answer and our own name gets one', async () => {
    dns.answers = { cname: 'ESERVFAIL', a: 'ESERVFAIL', aaaa: 'ESERVFAIL', soa: 'ESERVFAIL', ours: ['203.0.113.1'] };
    const silent = { cname: null, addresses: 0, main: false, silent: true };
    expect(await lookupDomain('learn.acme.com', OURS)).toEqual(silent);
    // One question without an answer is enough, and "no such name" is an answer for our own name.
    dns.answers = { a: ['203.0.113.7'], aaaa: 'ETIMEOUT', ours: 'ENOTFOUND' };
    expect(await lookupDomain('learn.acme.com', OURS)).toEqual(silent);
    // The record of authority is asked only of a name that answered, and no answer to that is "not a main name".
    expect(dns.asked).not.toContain('soa');
    dns.answers = { a: ['203.0.113.7'], soa: 'EBADRESP' };
    expect(await lookupDomain('learn.acme.com', OURS)).toEqual({
      cname: null,
      addresses: 1,
      main: false,
      silent: false,
    });
  });

  it('takes the name a domain points to as its answer, whatever is said of that name’s addresses', async () => {
    dns.answers = { cname: ['old.host.example.'], a: 'ESERVFAIL', aaaa: 'ESERVFAIL' };
    expect(await lookupDomain('learn.acme.com', OURS)).toEqual({
      cname: 'old.host.example',
      addresses: 0,
      main: false,
      silent: false,
    });
    expect(dns.asked).not.toContain('ours');
  });

  it('fails when the resolver answers for no name at all, so that no domain is given up for it', async () => {
    dns.answers = { cname: 'ETIMEOUT', a: 'ETIMEOUT', aaaa: 'ETIMEOUT', soa: 'ETIMEOUT', ours: 'ETIMEOUT' };
    await expect(lookupDomain('learn.acme.com', OURS)).rejects.toMatchObject({ code: 'INTEGRATION' });
    dns.answers = { cname: 'ECONNREFUSED', a: ['203.0.113.7'], ours: 'ECONNREFUSED' };
    await expect(lookupDomain('learn.acme.com', OURS)).rejects.toMatchObject({ code: 'INTEGRATION' });
  });
});
