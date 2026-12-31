import { describe, expect, it } from 'vitest';
import { addressUrl, classifyHost, hostCookie, normalizeHost, ownUrl, sessionCookie } from './hosts';

// M19 §10.4.
describe('normalizeHost', () => {
  it.each([
    ['Aaksharkul.com.', 'aaksharkul.com'],
    ['asha.aaksharkul.com:443', 'asha.aaksharkul.com'],
    ['asha.localhost:3000', 'asha.localhost'],
    [' LMS.example.in ', 'lms.example.in'],
  ])('%s → %s', (raw, host) => {
    expect(normalizeHost(raw)).toBe(host);
  });

  it.each(['', 'a..b', '-asha.example.com', 'asha_.example.com', null, undefined])('%s is not a host', (raw) => {
    expect(normalizeHost(raw)).toBeNull();
  });
});

describe('classifyHost', () => {
  it.each([
    ['aaksharkul.com', 'aaksharkul.com', 'aaksharkul.com', { at: 'main' }],
    ['asha.aaksharkul.com', 'aaksharkul.com', 'aaksharkul.com', { at: 'address', slug: 'asha' }],
    ['www.aaksharkul.com', 'aaksharkul.com', 'aaksharkul.com', { at: 'address', slug: 'www' }],
    ['a.b.aaksharkul.com', 'aaksharkul.com', 'aaksharkul.com', null],
    ['asha.localhost', 'localhost', 'localhost', { at: 'address', slug: 'asha' }],
    ['localhost', 'localhost', 'localhost', { at: 'main' }],
    ['lms.example.in', 'lms.example.in', 'schools.example.in', { at: 'main' }],
    ['asha.schools.example.in', 'lms.example.in', 'schools.example.in', { at: 'address', slug: 'asha' }],
    ['schools.example.in', 'lms.example.in', 'schools.example.in', null],
    // M25: a name of somebody else's may be a workspace's own domain.
    ['learn.school.example', 'aaksharkul.com', 'aaksharkul.com', { at: 'own', host: 'learn.school.example' }],
    ['notaaksharkul.com', 'aaksharkul.com', 'aaksharkul.com', { at: 'own', host: 'notaaksharkul.com' }],
    ['asha.lms.example.in', 'lms.example.in', 'schools.example.in', { at: 'own', host: 'asha.lms.example.in' }],
    ['learn.school.test', 'localhost', 'localhost', { at: 'own', host: 'learn.school.test' }],
    // What is no domain: an IP address, a machine's bare name.
    ['127.0.0.1', 'aaksharkul.com', 'aaksharkul.com', null],
    ['localhost', 'aaksharkul.com', 'aaksharkul.com', null],
  ])('%s with main %s and site %s', (host, main, site, kind) => {
    expect(classifyHost(host, main, site)).toEqual(kind);
  });
});

describe('addressUrl', () => {
  it('keeps the main site scheme and port', () => {
    expect(addressUrl('asha', '/login', 'https://aaksharkul.com', 'aaksharkul.com')).toBe(
      'https://asha.aaksharkul.com/login',
    );
    expect(addressUrl('asha', '/t/x?otp=1', 'http://localhost:3100', 'localhost')).toBe(
      'http://asha.localhost:3100/t/x?otp=1',
    );
  });
});

describe('ownUrl', () => {
  it('keeps the main site scheme and port', () => {
    expect(ownUrl('learn.school.example', '/login', 'https://aaksharkul.com')).toBe(
      'https://learn.school.example/login',
    );
    expect(ownUrl('learn.school.test', '/c/x', 'http://localhost:3100')).toBe('http://learn.school.test:3100/c/x');
  });
});

describe('a cookie of one host alone', () => {
  it('is a __Host- cookie on https only', () => {
    expect(sessionCookie('https://aaksharkul.com')).toBe('__Host-lms_session');
    expect(sessionCookie('http://localhost:3000')).toBe('lms_session');
    expect(hostCookie('aak_market', 'https://aaksharkul.com')).toBe('__Host-aak_market');
    expect(hostCookie('aak_market', 'http://localhost:3000')).toBe('aak_market');
  });
});
