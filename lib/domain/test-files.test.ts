import { describe, expect, it } from 'vitest';
import { codeFromBytes, earnsCertificate, scriptRuns } from './test-files';

describe('codeFromBytes', () => {
  it.each([
    [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'ABCDE-FGHJK'],
    [[31, 30, 29, 28, 27, 26, 25, 24, 23, 22], '98765-432ZY'],
    // Only the low 5 bits count: 32, 224 and 64 are 0; 255 and 63 are 31; 33 is 1.
    [[32, 255, 224, 63, 64, 96, 128, 160, 192, 33], 'A9A9A-AAAAB'],
  ])('%j → %s', (bytes, code) => {
    expect(codeFromBytes(Uint8Array.from(bytes))).toBe(code);
  });

  it('reads only the first 10 bytes and refuses fewer', () => {
    expect(codeFromBytes(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 6]))).toBe('AAAAA-AAAAA');
    expect(() => codeFromBytes(Uint8Array.from([1, 2, 3]))).toThrow();
  });

  it('never uses a character that reads as another', () => {
    const all = Array.from({ length: 32 }, (_, i) => codeFromBytes(Uint8Array.from({ length: 10 }, () => i))[0]);
    expect(new Set(all).size).toBe(32);
    expect(all.join('')).not.toMatch(/[IO01]/);
  });
});

describe('scriptRuns', () => {
  const runs = (text: string) => scriptRuns(text).map((run) => `${run.script}:${run.text}`);

  it.each([
    ['Riya Patnaik', 'Riya Patnaik'],
    ['José Müller · 78%', 'José Müller · 78%'],
    ['“Quoted” – en dash … €5', '“Quoted” – en dash … €5'],
    ['Inorder → sorted', 'Inorder -> sorted'],
    ['−0.5 ≤ x ≥ 2', '-0.5 <= x >= 2'],
    ['tab\there\u0007bell\nline', 'tab herebell\nline'],
    // A letter that no font here holds, and a joiner with nothing to join.
    ['😀 ok', '? ok'],
    ['پریا', '????'],
    ['a\u200db', 'ab'],
  ])('%s is set in the built-in fonts as %s', (text, set) => {
    expect(scriptRuns(text)).toEqual([{ script: 'Latin', text: set }]);
  });

  it.each([
    ['प्रिया', 'Devanagari'],
    ['প্রিয়া', 'Bengali'],
    ['ਪ੍ਰੀਤ', 'Gurmukhi'],
    ['પ્રિયા', 'Gujarati'],
    ['ପ୍ରିୟା', 'Oriya'],
    ['பிரியா', 'Tamil'],
    ['ప్రియ', 'Telugu'],
    ['ಪ್ರಿಯಾ', 'Kannada'],
    ['പ്രിയ', 'Malayalam'],
  ])('%s is %s', (text, script) => {
    expect(scriptRuns(text)).toEqual([{ script, text: text.normalize('NFC') }]);
  });

  it.each([
    // A space stays with the letters before it; digits, signs and Latin letters go to the built-in fonts.
    ['अनन्या दास', ['Devanagari:अनन्या दास']],
    ['Dr. ପ୍ରିୟା ଦାସ (B.Ed.)', ['Latin:Dr. ', 'Oriya:ପ୍ରିୟା ଦାସ ', 'Latin:(B.Ed.)']],
    ['5 + 3 = 8 है?', ['Latin:5 + 3 = 8 ', 'Devanagari:है', 'Latin:?']],
    // Two Indian scripts in one line, as a language paper has.
    ['हिंदी में ବହି', ['Devanagari:हिंदी में ', 'Oriya:ବହି']],
    // The full stop of Hindi and Odia, and the rupee sign, belong to no one script: they stay with the letters before.
    ['ଏହା ସତ।', ['Oriya:ଏହା ସତ।']],
    ['कीमत ₹500', ['Devanagari:कीमत ₹', 'Latin:500']],
    ['Fee ₹500', ['Latin:Fee ', 'Devanagari:₹', 'Latin:500']],
    // A joiner decides how the letters beside it are drawn, so it stays between them.
    ['क्\u200dष', ['Devanagari:क्\u200dष']],
    ['ന്\u200d', ['Malayalam:ന്\u200d']],
    ['', []],
  ])('%s → %j', (text, set) => {
    expect(runs(text)).toEqual(set);
  });
});

describe('earnsCertificate', () => {
  it.each([
    [78, 60, true],
    [60, 60, true],
    [59.99, 60, false],
    [100, null, false],
    [0, 0, true],
  ])('%d %% with a threshold of %s → %s', (pct, from, earns) => {
    expect(earnsCertificate(pct, from)).toBe(earns);
  });
});
